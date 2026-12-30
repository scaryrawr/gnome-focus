#!/bin/bash
# Container entrypoint for the GNOME extension environment. It extends the
# generic Fedora Cua desktop with a supervised nested GNOME Wayland session.
# Root only supervises; desktop applications and the daemon run as uid 1000.
set -euo pipefail

export DISPLAY=:1 XAUTHORITY=/home/cua/.Xauthority XDG_RUNTIME_DIR=/run/user/1000
outer_bus="unix:path=$XDG_RUNTIME_DIR/gnome-focus-outer-bus"
inner_bus="unix:path=$XDG_RUNTIME_DIR/gnome-focus-inner-bus"
inner_wayland=focus-0

if [[ ${1:-} == inner ]]; then
  export DBUS_SESSION_BUS_ADDRESS="$inner_bus"
  export XDG_CURRENT_DESKTOP=GNOME LIBGL_ALWAYS_SOFTWARE=1 GSK_RENDERER=cairo
  unset WAYLAND_DISPLAY
  exec gnome-shell --devkit --wayland --no-x11 --wayland-display "$inner_wayland"
fi

if [[ ${1:-} == session ]]; then
  # For commands run by the agent or in an outer terminal: target inner GNOME.
  export DBUS_SESSION_BUS_ADDRESS="$inner_bus" WAYLAND_DISPLAY="$inner_wayland" GDK_BACKEND=wayland
  shift
  exec "$@"
fi

if [[ $(id -u) != 0 ]] || [[ ! -f /etc/gnome-focus-space-image ]] || [[ ! -f /etc/cua-desktop-image ]] || [[ ! -x /usr/local/bin/cua-spacesd ]]; then
  echo 'This entrypoint requires the disposable Fedora Cua desktop image.' >&2
  exit 1
fi

install -d -m 0755 /run/dbus /run/cua
if [[ ! -s /etc/machine-id ]]; then dbus-uuidgen > /etc/machine-id; fi
install -d -o cua -g cua -m 0700 "$XDG_RUNTIME_DIR"
runuser -u cua -- install -d -m 0755 /home/cua/.config /home/cua/.local /home/cua/.local/state /home/cua/.local/share
log_dir=/var/log/gnome-focus-space
install -d -o root -g root -m 0755 "$log_dir"
# A stopped container keeps /run on some runtimes. Only remove this
# entrypoint's well-known stale sockets before starting any child process.
for socket in /run/dbus/system_bus_socket "$XDG_RUNTIME_DIR/gnome-focus-outer-bus" \
  "$XDG_RUNTIME_DIR/gnome-focus-inner-bus"; do
  if [[ -S $socket ]]; then rm -- "$socket"; fi
done

# Cua owns the token; never print it or let desktop applications inherit it.
token_file=/run/cua/env-token
if [[ -n ${CUA_ENV_TOKEN:-} ]]; then
  (umask 077; printf '%s' "$CUA_ENV_TOKEN" > "$token_file")
fi
if [[ ! -s $token_file ]]; then
  echo 'Cua must supply CUA_ENV_TOKEN or /run/cua/env-token before startup.' >&2
  exit 1
fi
chown root:cua "$token_file"
chmod 0640 "$token_file"
unset CUA_ENV_TOKEN CUA_SPACESD_TOKEN CUA_GUESTD_TOKEN
unset CUA_ENV_NO_DRIVER CUA_ENV_NO_DESKTOP AT_SPI_BUS_ADDRESS WAYLAND_DISPLAY
# Official fixture launchers read the outer session, never inner GNOME or
# Cua credentials. Keep this explicit even when called outside ProcessService.
runuser -u cua -- bash -c '
  set -euo pipefail
  umask 077
  tmp=$(mktemp -- "$XDG_RUNTIME_DIR/desktop.env.XXXXXX")
  trap "rm -f -- $tmp" EXIT
  cat >"$tmp"
  mv -fT -- "$tmp" "$XDG_RUNTIME_DIR/desktop.env"
  trap - EXIT
' <<EOF
export DISPLAY=$DISPLAY
export XAUTHORITY=$XAUTHORITY
export XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR
export DBUS_SESSION_BUS_ADDRESS=$outer_bus
export GDK_BACKEND=x11
unset WAYLAND_DISPLAY AT_SPI_BUS_ADDRESS
EOF

# RPM-created seats must not falsely advertise logind in a container.
if [[ -d /run/systemd/seats && ! -d /run/systemd/system ]]; then rmdir /run/systemd/seats; fi
if [[ ! -f $XAUTHORITY ]]; then
  runuser -u cua -- xauth -f "$XAUTHORITY" add :1 . "$(mcookie)"
fi

pids=()
service_names=()
# Invoked indirectly by the EXIT trap.
# shellcheck disable=SC2329
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  wait || true
}
trap cleanup EXIT
trap 'exit 0' INT TERM

start() {
  local name=$1
  shift
  setsid "$@" >"$log_dir/$name.log" 2>&1 &
  pids+=("$!")
  service_names+=("$name")
}

ready() {
  local attempt
  for ((attempt=0; attempt<100; attempt++)); do
    if "$@" >/dev/null 2>&1; then return; fi
    sleep 0.1
  done
  echo "Startup prerequisite failed: $*. See $log_dir" >&2
  exit 1
}

start system-bus dbus-daemon --system --nofork --nopidfile
ready test -S /run/dbus/system_bus_socket
# gVisor cannot elevate the desktop user with setuid/sudo. The base helper only
# mounts for uid 1000; the command daemon remains unprivileged.
start volume-helper /usr/local/bin/cua-spacesd volume-helper --allow-uid 1000
ready test -S /run/cua/volume.sock
start outer-bus runuser -u cua -- dbus-daemon --session --nofork --address="$outer_bus"
# Do not let the inner activation bus inherit outer DISPLAY: AT-SPI otherwise
# creates the same bus_1 socket for both sessions with different GUIDs.
start inner-bus runuser -u cua -- env -u DISPLAY -u XAUTHORITY dbus-daemon --session --nofork --address="$inner_bus"
ready test -S "$XDG_RUNTIME_DIR/gnome-focus-outer-bus"
ready test -S "$XDG_RUNTIME_DIR/gnome-focus-inner-bus"
# Activate accessibility before probing it (a running D-Bus alone is not enough).
runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" \
  dbus-send --session --print-reply --dest=org.a11y.Bus /org/a11y/bus org.a11y.Bus.GetAddress >"$log_dir/accessibility.log"
runuser -u cua -- env -u DISPLAY -u XAUTHORITY DBUS_SESSION_BUS_ADDRESS="$inner_bus" \
  dbus-send --session --print-reply --dest=org.a11y.Bus /org/a11y/bus org.a11y.Bus.GetAddress >"$log_dir/accessibility-inner.log"
start xvfb runuser -u cua -- Xvfb :1 -screen 0 1440x1000x24 -nolisten tcp -auth "$XAUTHORITY" -s 0
ready runuser -u cua -- xdotool getdisplaygeometry
start openbox runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" openbox
start compositor runuser -u cua -- xcompmgr -a
start pipewire runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" pipewire
ready test -S "$XDG_RUNTIME_DIR/pipewire-0"
start wireplumber runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" wireplumber
start pipewire-pulse runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" pipewire-pulse
ready runuser -u cua -- pactl info
# No physical sound card exists in this image. Provide both desktop playback
# and an uplink feed using the Pulse protocol already served by PipeWire.
runuser -u cua -- pactl load-module module-null-sink sink_name=cua_desktop >"$log_dir/audio-devices.log"
runuser -u cua -- pactl load-module module-null-sink sink_name=cua_mic_in >>"$log_dir/audio-devices.log"
runuser -u cua -- pactl load-module module-remap-source master=cua_mic_in.monitor source_name=cua_mic >>"$log_dir/audio-devices.log"
runuser -u cua -- pactl set-default-sink cua_desktop
runuser -u cua -- pactl set-default-source cua_mic
start gnome runuser -u cua -- bash /opt/gnome-focus/desktop.sh inner
ready test -S "$XDG_RUNTIME_DIR/$inner_wayland"
runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$inner_bus" WAYLAND_DISPLAY="$inner_wayland" \
  dbus-update-activation-environment WAYLAND_DISPLAY XDG_RUNTIME_DIR

# The full daemon from the base image serves this SAME Space.
start desktop runuser -u cua -- env DBUS_SESSION_BUS_ADDRESS="$outer_bus" XDG_SESSION_TYPE=x11 \
  /usr/local/bin/cua-spacesd --listen 0.0.0.0:3211 --token-file "$token_file"
printf '%s\n' "GNOME desktop started. Logs: $log_dir"
# Stop our own process groups if any required service fails. Do not silently
# leave a dead desktop behind a healthy-looking command service.
exited_pid=
status=0
wait -n -p exited_pid "${pids[@]}" || status=$?
for index in "${!pids[@]}"; do
  if [[ ${pids[$index]} == "$exited_pid" ]]; then
    echo "Required service ${service_names[$index]} exited with status $status. See $log_dir/${service_names[$index]}.log" >&2
    break
  fi
done
exit 1
