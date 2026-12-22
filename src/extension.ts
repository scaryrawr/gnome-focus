import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ensure_config_dir, load_config, type ConfigName } from './config.js';
import { GnomeFocusManager, is_valid_window_type } from './GnomeFocusManager.js';

import { get_settings } from './settings.js';

export default class GnomeFocus extends Extension {
  private config_cancellable: Gio.Cancellable | undefined;
  private config_monitor: Gio.FileMonitor | undefined;
  private config_reload_generations: Record<ConfigName, number> = {
    'special_focus.json': 0,
    'ignore_focus.json': 0
  };
  private focus_manager: GnomeFocusManager | undefined;
  private pending_window_actors: Set<Meta.WindowActor> | undefined;

  private focus_changed = (): void => {
    this.focus_manager?.refresh(this.pending_window_actors);
  };

  private on_config_changed = (
    _monitor: Gio.FileMonitor,
    file: Gio.File,
    _other_file: Gio.File | null,
    _event_type: Gio.FileMonitorEvent
  ): void => {
    const criterion_file = file.get_basename();
    if (criterion_file === 'special_focus.json') {
      void this.reload_config_list('special_focus.json');
    } else if (criterion_file === 'ignore_focus.json') {
      void this.reload_config_list('ignore_focus.json');
    }
  };

  private reload_config_list = async (name: ConfigName): Promise<void> => {
    const cancellable = this.config_cancellable;
    if (!cancellable || cancellable.is_cancelled()) {
      return;
    }

    const generation = ++this.config_reload_generations[name];
    const criteria = await load_config(this.metadata, name, cancellable);
    if (this.config_cancellable !== cancellable || cancellable.is_cancelled()) {
      return;
    }
    if (this.config_reload_generations[name] !== generation) {
      return;
    }

    if (name === 'special_focus.json') {
      this.focus_manager?.update_legacy_special_focus(criteria);
    } else {
      this.focus_manager?.update_legacy_ignore_inactive(criteria);
    }
  };

  private window_created = (_display: Meta.Display, window: Meta.Window): void => {
    if (!is_valid_window_type(window)) {
      return;
    }

    const window_actor = window.get_compositor_private() as Meta.WindowActor | null;
    if (!window_actor || window_actor.is_destroyed()) {
      return;
    }

    this.pending_window_actors?.add(window_actor);
    window_actor.connectObject(
      'first-frame',
      () => {
        window_actor.disconnectObject(this);
        if (this.pending_window_actors?.delete(window_actor)) {
          this.focus_manager?.refresh(this.pending_window_actors);
        }
      },
      'destroy',
      () => {
        window_actor.disconnectObject(this);
        this.pending_window_actors?.delete(window_actor);
      },
      this
    );
  };

  async enable() {
    const cancellable = new Gio.Cancellable();
    this.config_cancellable = cancellable;

    const config_dir = await ensure_config_dir(this.metadata, cancellable);
    if (this.config_cancellable !== cancellable || cancellable.is_cancelled() || !config_dir) {
      return;
    }

    // Watch before the initial reads so changes during startup still generate
    // events; reloads that land before the manager exists are re-read by the
    // final sync below.
    this.setup_config_monitor(config_dir);

    const [special_focus, ignore_focus] = await Promise.all([
      load_config(this.metadata, 'special_focus.json', cancellable),
      load_config(this.metadata, 'ignore_focus.json', cancellable)
    ]);

    if (this.config_cancellable !== cancellable || cancellable.is_cancelled()) {
      return;
    }

    const settings = get_settings(this.getSettings());
    settings.normalize_special_focus_windows();
    settings.normalize_excluded_windows();
    const pending_window_actors = new Set<Meta.WindowActor>();
    this.pending_window_actors = pending_window_actors;
    this.focus_manager = new GnomeFocusManager(settings, special_focus, ignore_focus, pending_window_actors);

    global.display.connectObject(
      'notify::focus-window',
      this.focus_changed,
      'window-created',
      this.window_created,
      this
    );

    await Promise.all([this.reload_config_list('special_focus.json'), this.reload_config_list('ignore_focus.json')]);
    if (this.config_cancellable !== cancellable || cancellable.is_cancelled()) {
      return;
    }

    this.focus_manager?.refresh(this.pending_window_actors);
  }

  private setup_config_monitor(config_dir: string): void {
    try {
      const monitor = Gio.File.new_for_path(config_dir).monitor_directory(Gio.FileMonitorFlags.NONE, null);
      if (monitor) {
        this.config_monitor = monitor;
        monitor.connectObject('changed', this.on_config_changed, this);
      } else {
        console.warn(`Failed to monitor configuration directory ${config_dir}`);
      }
    } catch (error) {
      console.warn(`Failed to monitor configuration directory ${config_dir}: ${error}`);
    }
  }

  disable() {
    this.config_cancellable?.cancel();
    this.config_cancellable = undefined;

    if (this.config_monitor) {
      this.config_monitor.disconnectObject(this);
      this.config_monitor.cancel();
      this.config_monitor = undefined;
    }

    global.display.disconnectObject(this);

    for (const window_actor of this.pending_window_actors ?? []) {
      window_actor.disconnectObject(this);
    }
    this.pending_window_actors?.clear();
    this.pending_window_actors = undefined;

    if (this.focus_manager) {
      this.focus_manager.disable();
      this.focus_manager = undefined;
    }
  }
}
