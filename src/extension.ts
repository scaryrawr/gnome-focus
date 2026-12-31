import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { load_config } from './config.js';
import { debug_log, debug_log_lazy, set_debug_enabled, window_identity } from './debug.js';
import { GnomeFocusManager } from './GnomeFocusManager.js';

import { get_settings } from './settings.js';

export default class GnomeFocus extends Extension {
  private config_cancellable: Gio.Cancellable | undefined;
  private focus_manager: GnomeFocusManager | undefined;
  private pending_window_actors: Set<Meta.WindowActor> | undefined;

  private focus_changed = (display: Meta.Display): void => {
    debug_log_lazy(() => `focus-window ${window_identity(display.focus_window)}`);
    this.focus_manager?.refresh();
  };

  private window_created = (_display: Meta.Display, window: Meta.Window): void => {
    // Mutter creates the window actor before emitting ::window-created.
    const window_actor = window.get_compositor_private();

    if (!(window_actor instanceof Meta.WindowActor) || window_actor.is_destroyed()) {
      debug_log_lazy(() => `window-created-skip ${window_identity(window)} actor=missing-or-destroyed`);

      return;
    }

    this.pending_window_actors?.add(window_actor);
    debug_log_lazy(() => `window-created ${window_identity(window)}`);
    window_actor.connectObject(
      'first-frame',
      () => {
        window_actor.disconnectObject(this);

        if (this.pending_window_actors?.delete(window_actor)) {
          debug_log_lazy(() => `first-frame ${window_identity(window)}`);
          this.focus_manager?.refresh(window_actor);
        }
      },
      'destroy',
      () => {
        window_actor.disconnectObject(this);
        this.pending_window_actors?.delete(window_actor);
        debug_log_lazy(() => `destroy-before-first-frame ${window_identity(window)}`);
      },
      this
    );
  };

  async enable() {
    const cancellable = new Gio.Cancellable();
    this.config_cancellable = cancellable;
    const debug_enabled = GLib.getenv('GNOME_FOCUS_DEBUG') === '1';
    set_debug_enabled(debug_enabled);

    // Track new actors while config loads, since focus can precede the first frame.
    const pending_window_actors = new Set<Meta.WindowActor>();
    this.pending_window_actors = pending_window_actors;
    global.display.connectObject(
      'notify::focus-window',
      this.focus_changed,
      'window-created',
      this.window_created,
      this
    );

    const [special_focus, ignore_focus] = await Promise.all([
      load_config(this.metadata, 'special_focus.json', cancellable),
      load_config(this.metadata, 'ignore_focus.json', cancellable)
    ]);

    if (this.config_cancellable !== cancellable || cancellable.is_cancelled()) {
      debug_log('enable-cancelled configuration load superseded');

      return;
    }
    this.config_cancellable = undefined;

    debug_log(
      `enabled debug=${debug_enabled ? 'on' : 'off'} special-focus=${special_focus?.length ?? 0} ignore-focus=${
        ignore_focus?.length ?? 0
      }`
    );

    const settings = get_settings(this.getSettings());
    settings.normalize_special_focus_windows();
    settings.normalize_excluded_windows();
    this.focus_manager = new GnomeFocusManager(settings, special_focus, ignore_focus, pending_window_actors);
    this.focus_manager.refresh();
  }

  disable() {
    debug_log(`disabled pending=${this.pending_window_actors?.size ?? 0}`);
    set_debug_enabled(false);
    this.config_cancellable?.cancel();
    this.config_cancellable = undefined;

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
