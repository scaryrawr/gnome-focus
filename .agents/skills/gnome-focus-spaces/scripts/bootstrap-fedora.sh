#!/bin/sh
# Run only inside a disposable Fedora 45 Space, from the repository root.
set -eu

with_gnome=false
case "${1:-}" in
  '') ;;
  --gnome) with_gnome=true ;;
  *) echo "Usage: sh $0 [--gnome]" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then
  echo "Usage: sh $0 [--gnome]" >&2
  exit 2
fi

if [ ! -r /etc/os-release ]; then
  echo 'Run this inside a disposable Fedora 45 Space, not on the host.' >&2
  exit 1
fi
. /etc/os-release
if [ "${ID:-}" != fedora ] || [ "${VERSION_ID:-}" != 45 ] || [ "$(id -u)" != 0 ]; then
  echo 'Requires root inside a disposable Fedora 45 Space.' >&2
  exit 1
fi
if [ ! -r package.json ]; then
  echo 'Run from the gnome-focus repository root.' >&2
  exit 1
fi
pnpm_version=$(sed -n 's/.*"packageManager": "pnpm@\([^"]*\)".*/\1/p' package.json)
case "$pnpm_version" in
  11.*) ;;
  *) echo 'Expected package.json to pin pnpm 11; review the bootstrap for toolchain changes.' >&2; exit 1 ;;
esac

# gVisor does not support RPM file capabilities. Suppress those metadata writes
# in this disposable container rather than requesting additional host privileges.
dnf -y --setopt=install_weak_deps=False --setopt=tsflags=nocaps install nodejs26 nodejs26-npm git-core glib2 zip unzip
install -d /usr/local/bin
# Fedora's versioned Node package provides node-26 rather than node.
if [ -e /usr/local/bin/node ] || [ -L /usr/local/bin/node ]; then
  if [ "$(/usr/local/bin/node -p 'process.versions.node.split(".")[0]')" != 26 ]; then
    echo 'Refusing to replace an existing non-26 /usr/local/bin/node.' >&2
    exit 1
  fi
else
  ln -s /usr/bin/node-26 /usr/local/bin/node
fi
PATH="/usr/local/bin:$PATH"
export PATH
if ! command -v pnpm >/dev/null 2>&1 || [ "$(pnpm --version)" != "$pnpm_version" ]; then
  npm-26 install --global --prefix /usr/local "pnpm@$pnpm_version"
fi

if [ "$with_gnome" = true ]; then
  dnf -y --setopt=install_weak_deps=False --setopt=tsflags=nocaps install gnome-shell gjs gtk4 libadwaita dbus-daemon mesa-dri-drivers
  gnome-shell --version
fi
node --version
pnpm --version
printf '%s\n' 'Tooling installed. A GNOME session and runtime verification are separate steps.'
