import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { load_config } from './config.js';
import { GnomeFocusManager } from './GnomeFocusManager.js';

import { get_settings } from './settings.js';

export default class GnomeFocus extends Extension {
  private config_cancellable: Gio.Cancellable | undefined;
  private focus_manager: GnomeFocusManager | undefined;
  private pending_window_actors: Set<Meta.WindowActor> | undefined;

  private focus_changed = (): void => {
    this.focus_manager?.refresh();
  };

  private window_created = (_display: Meta.Display, window: Meta.Window): void => {
    // Mutter creates the window actor before emitting ::window-created.
    const window_actor = window.get_compositor_private();

    if (!(window_actor instanceof Meta.WindowActor) || window_actor.is_destroyed()) {
      return;
    }

    this.pending_window_actors?.add(window_actor);
    window_actor.connectObject(
      'first-frame',
      () => {
        window_actor.disconnectObject(this);
        if (this.pending_window_actors?.delete(window_actor)) {
          this.focus_manager?.refresh(window_actor);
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
      return;
    }
    this.config_cancellable = undefined;

    const settings = get_settings(this.getSettings());
    settings.normalize_special_focus_windows();
    settings.normalize_excluded_windows();
    this.focus_manager = new GnomeFocusManager(settings, special_focus, ignore_focus, pending_window_actors);

    this.focus_manager.refresh();
  }

  disable() {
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
