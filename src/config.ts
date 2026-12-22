import type { Extension } from '@girs/gnome-shell/extensions/extension';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export type ExtensionMetadata = Extension['metadata'];

export type ConfigName = 'special_focus.json' | 'ignore_focus.json';

function query_file_type(file: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileType> {
  return new Promise((resolve, reject) => {
    file.query_info_async(
      Gio.FILE_ATTRIBUTE_STANDARD_TYPE,
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (_source, result) => {
        try {
          resolve(file.query_info_finish(result).get_file_type());
        } catch (error) {
          reject(error);
        }
      }
    );
  });
}

function load_file_contents(file: Gio.File, cancellable: Gio.Cancellable): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    file.load_contents_async(cancellable, (_source, result) => {
      try {
        const [success, content] = file.load_contents_finish(result);
        if (!success) {
          reject(new Error(`Failed to read ${file.get_path() ?? file.get_uri()}`));
          return;
        }
        resolve(content);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function is_io_error(error: unknown, code: number): boolean {
  return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, code);
}

async function query_file_type_or_missing(
  file: Gio.File,
  cancellable: Gio.Cancellable
): Promise<Gio.FileType | undefined> {
  try {
    const file_type = await query_file_type(file, cancellable);
    return cancellable.is_cancelled() ? undefined : file_type;
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.NOT_FOUND) || is_io_error(error, Gio.IOErrorEnum.CANCELLED)) {
      return undefined;
    }
    console.warn(`Failed to inspect ${file.get_path() ?? file.get_uri()}: ${error}`);
    return undefined;
  }
}

/** Resolves the configuration directory, preferring the UUID path over the legacy path. */
export async function resolve_configuration_dir(
  metadata: ExtensionMetadata,
  cancellable: Gio.Cancellable
): Promise<string | undefined> {
  const config_dir = GLib.get_user_config_dir();
  const preferred_dir = GLib.build_filenamev([config_dir, metadata.uuid]);
  const legacy_dir = GLib.build_filenamev([config_dir, metadata.name]);

  const preferred_type = await query_file_type_or_missing(Gio.File.new_for_path(preferred_dir), cancellable);
  if (cancellable.is_cancelled()) {
    return undefined;
  }
  if (preferred_type === Gio.FileType.DIRECTORY) {
    return preferred_dir;
  }

  const legacy_type = await query_file_type_or_missing(Gio.File.new_for_path(legacy_dir), cancellable);
  if (cancellable.is_cancelled()) {
    return undefined;
  }

  return legacy_type === Gio.FileType.DIRECTORY ? legacy_dir : preferred_dir;
}

function parse_config(content: Uint8Array, file_path: string): string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(content));
  } catch (error) {
    console.warn(
      `Ignoring invalid configuration file ${file_path}: ${error}. Expected a JSON array containing only strings.`
    );
    return undefined;
  }

  if (!Array.isArray(parsed) || !parsed.every(value => typeof value === 'string')) {
    console.warn(`Ignoring invalid configuration file ${file_path}: expected a JSON array containing only strings.`);
    return undefined;
  }

  return parsed;
}

export type ConfigFileContents = {
  criteria: string[] | undefined;
  etag: string | null;
};

/** Reads one configuration file together with its etag so later writes can detect intervening changes. */
export function read_config_file(config_dir: string, name: ConfigName): ConfigFileContents {
  const file_path = GLib.build_filenamev([config_dir, name]);
  const file = Gio.File.new_for_path(file_path);
  try {
    const [success, content, etag] = file.load_contents(null);
    if (!success) {
      console.warn(`Failed to read configuration file ${file_path}`);
      return { criteria: undefined, etag: null };
    }
    return { criteria: parse_config(content, file_path), etag: etag ?? null };
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.NOT_FOUND)) {
      return { criteria: undefined, etag: null };
    }
    console.warn(`Failed to read configuration file ${file_path}: ${error}`);
    return { criteria: undefined, etag: null };
  }
}

/** Loads an optional string-list configuration, preferring the UUID path over the legacy path. */
export async function load_config(
  metadata: ExtensionMetadata,
  name: ConfigName,
  cancellable: Gio.Cancellable
): Promise<string[] | undefined> {
  const config_dir = await resolve_configuration_dir(metadata, cancellable);
  if (!config_dir || cancellable.is_cancelled()) {
    return undefined;
  }

  const file_path = GLib.build_filenamev([config_dir, name]);
  const file = Gio.File.new_for_path(file_path);
  try {
    const content = await load_file_contents(file, cancellable);
    if (cancellable.is_cancelled()) {
      return undefined;
    }
    return parse_config(content, file_path);
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.CANCELLED) || is_io_error(error, Gio.IOErrorEnum.NOT_FOUND)) {
      return undefined;
    }

    console.warn(`Failed to read configuration file ${file_path}: ${error}`);
    return undefined;
  }
}

/** Resolves the configuration directory and creates it when missing so it can be watched or written. */
export async function ensure_config_dir(
  metadata: ExtensionMetadata,
  cancellable: Gio.Cancellable
): Promise<string | undefined> {
  const config_dir = await resolve_configuration_dir(metadata, cancellable);
  if (!config_dir || cancellable.is_cancelled()) {
    return undefined;
  }

  try {
    Gio.File.new_for_path(config_dir).make_directory_with_parents(null);
  } catch (error) {
    if (!is_io_error(error, Gio.IOErrorEnum.EXISTS)) {
      console.warn(`Failed to create configuration directory ${config_dir}: ${error}`);
    }
  }

  return cancellable.is_cancelled() ? undefined : config_dir;
}

export type ConfigSaveOutcome = 'saved' | 'conflict' | 'failed';

export type ConfigSaveResult = {
  outcome: ConfigSaveOutcome;
  etag: string | null;
};

/**
 * Writes a string-list configuration file, creating its directory when needed. Pass the etag
 * returned by read_config_file to reject the write when the file changed since that read --
 * including the file being created or deleted in the meantime. A conflicting write leaves the
 * file untouched so the caller can reload it instead.
 */
export function save_config(
  config_dir: string,
  name: ConfigName,
  criteria: readonly string[],
  etag: string | null
): ConfigSaveResult {
  try {
    Gio.File.new_for_path(config_dir).make_directory_with_parents(null);
  } catch (error) {
    if (!is_io_error(error, Gio.IOErrorEnum.EXISTS)) {
      console.warn(`Failed to create configuration directory ${config_dir}: ${error}`);
      return { outcome: 'failed', etag: null };
    }
  }

  const file_path = GLib.build_filenamev([config_dir, name]);
  const file = Gio.File.new_for_path(file_path);
  const contents = new TextEncoder().encode(`${JSON.stringify(criteria, null, 2)}\n`);
  try {
    // GIO only compares the etag when the file already exists, so check the two states a
    // plain etag cannot express: a file created since the read (null etag) or deleted since
    // the read (non-null etag). Both calls are synchronous, so the window between the check
    // and the write stays narrow.
    const file_exists = file.query_exists(null);
    const should_exist = etag !== null;
    if (file_exists !== should_exist) {
      return { outcome: 'conflict', etag: null };
    }

    const [success, new_etag] = file.replace_contents(contents, etag, false, Gio.FileCreateFlags.NONE, null);
    if (!success) {
      console.warn(`Failed to write configuration file ${file_path}`);
      return { outcome: 'failed', etag: null };
    }
    return { outcome: 'saved', etag: new_etag ?? null };
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.WRONG_ETAG)) {
      return { outcome: 'conflict', etag: null };
    }
    console.warn(`Failed to write configuration file ${file_path}: ${error}`);
    return { outcome: 'failed', etag: null };
  }
}
