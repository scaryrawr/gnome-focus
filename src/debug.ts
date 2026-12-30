import type Meta from 'gi://Meta';

let debug_enabled = false;

/** Enables or disables the opt-in per-window diagnostic channel. */
export function set_debug_enabled(enabled: boolean): void {
  debug_enabled = enabled;
}

/** Returns whether opt-in diagnostics are currently enabled. */
export function is_debug_enabled(): boolean {
  return debug_enabled;
}

/** Opt-in diagnostic line using message-level output visible in GNOME Shell. */
export function debug_log(message: string): void {
  if (!debug_enabled) {
    return;
  }

  // oxlint-disable-next-line no-console -- console.log is visible in GNOME Shell without G_MESSAGES_DEBUG.
  console.log(`[Focus] ${message}`);
}

/** Opt-in diagnostic line whose message is built only when logging is enabled. */
export function debug_log_lazy(build_message: () => string): void {
  if (!debug_enabled) {
    return;
  }

  debug_log(build_message());
}

/** Human-readable window identity for log lines. */
export function window_identity(window: Meta.Window | null | undefined): string {
  if (!window) {
    return 'window=none';
  }

  return `seq=${window.get_stable_sequence()}`;
}
