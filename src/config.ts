import type { Extension } from '@girs/gnome-shell/extensions/extension';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { debug_log } from './debug.js';

type ExtensionMetadata = Extension['metadata'];

type ConfigName = 'special_focus.json' | 'ignore_focus.json';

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

async function resolve_configuration_dir(
  metadata: ExtensionMetadata,
  cancellable: Gio.Cancellable
): Promise<string | undefined> {
  const config_dir = GLib.get_user_config_dir();
  const preferred_dir = GLib.build_filenamev([config_dir, metadata.uuid]);
  const legacy_dir = GLib.build_filenamev([config_dir, metadata.name]);
  const preferred_file = Gio.File.new_for_path(preferred_dir);

  try {
    const file_type = await query_file_type(preferred_file, cancellable);
    if (cancellable.is_cancelled()) {
      return undefined;
    }

    const chosen_dir = file_type === Gio.FileType.DIRECTORY ? preferred_dir : legacy_dir;
    debug_log(`config-dir path=${chosen_dir}`);

    return chosen_dir;
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.CANCELLED)) {
      return undefined;
    }
    if (!is_io_error(error, Gio.IOErrorEnum.NOT_FOUND)) {
      console.warn(`Failed to inspect configuration directory ${preferred_dir}: ${error}`);
    }
    return legacy_dir;
  }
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

    const parsed = parse_config(content, file_path);
    if (parsed) {
      debug_log(`config-loaded path=${file_path} entries=${parsed.length}`);
    }

    return parsed;
  } catch (error) {
    if (is_io_error(error, Gio.IOErrorEnum.CANCELLED) || is_io_error(error, Gio.IOErrorEnum.NOT_FOUND)) {
      return undefined;
    }

    console.warn(`Failed to read configuration file ${file_path}: ${error}`);
    return undefined;
  }
}
