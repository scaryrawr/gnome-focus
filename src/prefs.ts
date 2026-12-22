import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
  load_config,
  resolve_configuration_dir,
  save_config,
  type ConfigName,
  type ExtensionMetadata
} from './config.js';
import { FocusSettings, get_settings, normalize_window_criterion, normalize_window_criteria } from './settings.js';

type PercentageRowOptions = {
  title: string;
  subtitle: string;
  value: number;
  step: number;
  set_value: (value: number) => void;
};

/** Creates an integer percentage row aligned with the schema's 0..100 range. */
function create_percentage_row({ title, subtitle, value, step, set_value }: PercentageRowOptions): Adw.SpinRow {
  const row = Adw.SpinRow.new_with_range(0, 100, step);
  row.set_title(title);
  row.set_subtitle(subtitle);
  row.set_value(value);
  row.connect('notify::value', () => {
    const rounded_value = Math.round(row.get_value());
    if (rounded_value !== row.get_value()) {
      row.set_value(rounded_value);
      return;
    }
    set_value(rounded_value);
  });
  return row;
}

/** Adds the appearance controls to the preferences window. */
function add_appearance_page(window: Adw.PreferencesWindow, settings: FocusSettings): void {
  const page = new Adw.PreferencesPage({
    title: 'Appearance',
    icon_name: 'applications-graphics-symbolic'
  });
  const opacity_group = new Adw.PreferencesGroup({
    title: 'Opacity',
    description: 'Set window opacity as a percentage.'
  });

  opacity_group.add(
    create_percentage_row({
      title: 'Focused windows',
      subtitle: 'Opacity for the active window',
      value: settings.focus_opacity,
      step: 5,
      set_value: value => settings.set_focus_opacity(value)
    })
  );
  opacity_group.add(
    create_percentage_row({
      title: 'Inactive windows',
      subtitle: 'Opacity for windows that do not have focus',
      value: settings.inactive_opacity,
      step: 5,
      set_value: value => settings.set_inactive_opacity(value)
    })
  );
  opacity_group.add(
    create_percentage_row({
      title: 'Special focus windows',
      subtitle: 'Focused opacity for windows listed under Special Focus Windows',
      value: settings.special_focus_opacity,
      step: 5,
      set_value: value => settings.set_special_focus_opacity(value)
    })
  );

  const effects_group = new Adw.PreferencesGroup({
    title: 'Inactive Window Effects'
  });
  const blur_row = new Adw.SwitchRow({
    title: 'Blur',
    subtitle: 'Blur inactive windows',
    active: settings.is_background_blur
  });
  blur_row.connect('notify::active', () => {
    settings.set_is_background_blur(blur_row.get_active());
  });
  effects_group.add(blur_row);

  const desaturate_row = new Adw.SwitchRow({
    title: 'Desaturate',
    subtitle: 'Remove color from inactive windows',
    active: settings.is_desaturate_enabled
  });
  desaturate_row.connect('notify::active', () => {
    settings.set_is_desaturate_enabled(desaturate_row.get_active());
  });
  effects_group.add(desaturate_row);
  effects_group.add(
    create_percentage_row({
      title: 'Desaturation',
      subtitle: 'Amount of color removed from inactive windows',
      value: settings.desaturate_percentage,
      step: 10,
      set_value: value => settings.set_desaturate_percentage(value)
    })
  );

  page.add(opacity_group);
  page.add(effects_group);
  window.add(page);
}

type WindowListGroupOptions = {
  group_title: string;
  description: string;
  entry_title: string;
  row_subtitle: string;
  get_criteria: () => string[];
  set_criteria: (criteria: readonly string[]) => boolean;
  normalize_criteria: () => string[];
};

/** Reports a failed configuration save in the preferences window. */
function report_save_failure(window: Adw.PreferencesWindow, file_path: string): void {
  const dialog = new Adw.MessageDialog({
    transient_for: window,
    modal: true,
    heading: 'Could Not Save',
    body: `Focus could not write changes to ${file_path}. Check that the directory is writable and has space available.`
  });
  dialog.add_response('close', '_Close');
  dialog.set_default_response('close');
  dialog.present();
}

/** Adds one removable exact-match window criterion row. */
function add_window_criterion_row(
  group: Adw.PreferencesGroup,
  criterion: string,
  options: WindowListGroupOptions,
  on_removed: () => void
): void {
  const row = new Adw.ActionRow({
    title: criterion,
    subtitle: options.row_subtitle,
    subtitle_selectable: true,
    use_markup: false
  });
  const remove_button = new Gtk.Button({
    icon_name: 'edit-delete-symbolic',
    tooltip_text: `Remove ${criterion}`,
    valign: Gtk.Align.CENTER
  });
  remove_button.add_css_class('flat');
  remove_button.connect('clicked', () => {
    if (!options.set_criteria(options.get_criteria().filter(value => value !== criterion))) {
      return;
    }
    group.remove(row);
    on_removed();
  });
  row.add_suffix(remove_button);
  row.set_activatable_widget(remove_button);
  group.add(row);
}

/** Adds a preferences group for one exact-match window list. */
function add_window_list_group(page: Adw.PreferencesPage, options: WindowListGroupOptions): void {
  const group = new Adw.PreferencesGroup({
    title: options.group_title,
    description: options.description
  });
  const entry_row = new Adw.EntryRow({
    title: options.entry_title
  });
  const add_button = new Gtk.Button({
    icon_name: 'list-add-symbolic',
    tooltip_text: 'Add criterion',
    valign: Gtk.Align.CENTER
  });
  add_button.add_css_class('flat');
  entry_row.add_suffix(add_button);
  group.add(entry_row);

  const update_add_button = (): void => {
    const criterion = normalize_window_criterion(entry_row.get_text());
    const is_duplicate = criterion ? options.get_criteria().includes(criterion) : false;
    add_button.set_sensitive(!!criterion && !is_duplicate);
    add_button.set_tooltip_text(is_duplicate ? 'Criterion already exists' : 'Add criterion');
  };
  const add_criterion = (): void => {
    const criterion = normalize_window_criterion(entry_row.get_text());
    if (!criterion || options.get_criteria().includes(criterion)) {
      return;
    }

    if (!options.set_criteria([...options.get_criteria(), criterion])) {
      return;
    }
    add_window_criterion_row(group, criterion, options, update_add_button);
    entry_row.set_text('');
  };

  entry_row.connect('changed', update_add_button);
  entry_row.connect('entry-activated', add_criterion);
  add_button.connect('clicked', add_criterion);
  update_add_button();

  for (const criterion of options.normalize_criteria()) {
    add_window_criterion_row(group, criterion, options, update_add_button);
  }

  page.add(group);
}

/** Adds the editor for windows that remain transparent while focused. */
function add_special_focus_page(window: Adw.PreferencesWindow, settings: FocusSettings): void {
  const page = new Adw.PreferencesPage({
    title: 'Special Focus Windows',
    icon_name: 'starred-symbolic'
  });
  add_window_list_group(page, {
    group_title: 'Exact Matches',
    description:
      'Special focus windows use the special focused opacity while active. Matching is exact and case-sensitive against WM_CLASS, its instance, or the full window title.',
    entry_title: 'Add WM_CLASS, instance, or title',
    row_subtitle: 'Uses special focused opacity when active',
    get_criteria: () => settings.special_focus_windows,
    set_criteria: criteria => {
      settings.set_special_focus_windows(criteria);
      return true;
    },
    normalize_criteria: () => settings.normalize_special_focus_windows()
  });
  window.add(page);
}

/** Adds the editor for windows excluded from all focus effects. */
function add_exclusions_page(window: Adw.PreferencesWindow, settings: FocusSettings): void {
  const page = new Adw.PreferencesPage({
    title: 'Excluded Windows',
    icon_name: 'action-unavailable-symbolic'
  });
  add_window_list_group(page, {
    group_title: 'Exact Matches',
    description:
      'Excluded windows keep their normal appearance. Matching is exact and case-sensitive against WM_CLASS, its instance, or the full window title.',
    entry_title: 'Add WM_CLASS, instance, or title',
    row_subtitle: 'Matches WM_CLASS, WM_CLASS instance, or window title',
    get_criteria: () => settings.excluded_windows,
    set_criteria: criteria => {
      settings.set_excluded_windows(criteria);
      return true;
    },
    normalize_criteria: () => settings.normalize_excluded_windows()
  });
  window.add(page);
}

type ConfigFileGroupOptions = {
  window: Adw.PreferencesWindow;
  config_dir: string;
  file_name: ConfigName;
  criteria: string[];
  description: string;
  row_subtitle: string;
};

/** Adds a group that reads and writes one legacy JSON window list. */
function add_config_file_group(page: Adw.PreferencesPage, options: ConfigFileGroupOptions): void {
  let current_criteria = options.criteria;
  const file_path = GLib.build_filenamev([options.config_dir, options.file_name]);
  add_window_list_group(page, {
    group_title: options.file_name,
    description: `${options.description} Stored in ${file_path}.`,
    entry_title: 'Add WM_CLASS, instance, or title',
    row_subtitle: options.row_subtitle,
    get_criteria: () => current_criteria,
    set_criteria: criteria => {
      const normalized = normalize_window_criteria(criteria);
      if (!save_config(options.config_dir, options.file_name, normalized)) {
        report_save_failure(options.window, file_path);
        return false;
      }
      current_criteria = normalized;
      return true;
    },
    normalize_criteria: () => current_criteria
  });
}

/** Adds the editor for the legacy JSON window lists stored in the configuration directory. */
async function add_config_files_page(window: Adw.PreferencesWindow, metadata: ExtensionMetadata): Promise<void> {
  const cancellable = new Gio.Cancellable();
  const config_dir = await resolve_configuration_dir(metadata, cancellable);
  if (!config_dir) {
    return;
  }

  const [special_focus, ignore_focus] = await Promise.all([
    load_config(metadata, 'special_focus.json', cancellable),
    load_config(metadata, 'ignore_focus.json', cancellable)
  ]);

  const page = new Adw.PreferencesPage({
    title: 'Config Files',
    icon_name: 'text-x-generic-symbolic'
  });

  add_config_file_group(page, {
    window,
    config_dir,
    file_name: 'special_focus.json',
    criteria: normalize_window_criteria(special_focus ?? []),
    description:
      'Special focus windows use the special focused opacity while active. These criteria merge with the Special Focus Windows preferences.',
    row_subtitle: 'Uses special focused opacity when active'
  });

  add_config_file_group(page, {
    window,
    config_dir,
    file_name: 'ignore_focus.json',
    criteria: normalize_window_criteria(ignore_focus ?? []),
    description:
      'Excluded windows keep their normal appearance. These criteria merge with the Excluded Windows preferences.',
    row_subtitle: 'Matches WM_CLASS, WM_CLASS instance, or window title'
  });

  window.add(page);
}

export default class GnomeFocusPreferences extends ExtensionPreferences {
  async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    const settings = get_settings(this.getSettings());
    window.set_search_enabled(true);
    add_appearance_page(window, settings);
    add_special_focus_page(window, settings);
    add_exclusions_page(window, settings);
    await add_config_files_page(window, this.metadata);
  }
}
