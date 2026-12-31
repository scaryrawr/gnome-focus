# Optional Fedora Cua Space

Cua Spaces provide an isolated Linux environment without changing the host's GNOME session. They are optional:
local source edits, linting, and packaging do not require Cua.

For a desktop, use the custom image in `.cua/fedora45/`, not plain `fedora:45`. A plain image gets Cua's headless-only
daemon: its viewer fails with `capability missing: desktop_stream`, and retrying cannot fix it. The custom image is
built on the generic Fedora Cua desktop `ghcr.io/scaryrawr/fedora-base/cua:45`, which supplies the full daemon,
unprivileged desktop user, X11/Openbox desktop, audio and volume helper. This repository adds GNOME Shell/Mutter,
Node/pnpm, extension packaging tools and a nested GNOME Wayland session. It is an extension-development environment,
not a complete Fedora Workstation login or a substitute for testing on a real GNOME desktop.

## Baseline

- **Base:** `ghcr.io/scaryrawr/fedora-base/cua:45`; pin it by digest in the Dockerfile and bump the digest deliberately.
  The local derivative is `gnome-focus-fedora45:dev`.
- **Base already provides:** full `cua-spacesd` 0.28.3, the `cua` UID/GID 1000 user, root volume helper and the
  outer X11 desktop. Do not reinstall those or add a second desktop user in this derivative.
- **Derived image adds:** GNOME Shell 51/Mutter devkit, GTK4/libadwaita, Node 26/pnpm 12, persistence/compression tools and
  the official Cua image manifest/fixtures. Python GObject/Cairo are present only because the official fixtures need them.
- **Location:** local; start with 2 CPUs and 4096 MiB RAM.
- **Suggested name:** `gnome-focus-fedora45`.
- **Toolchain:** Node 26 and the exact pnpm version in `package.json`.
- **GNOME target:** Fedora 45 provides GNOME 51; verify the installed version rather than assuming it.

The Cua image catalog does not currently list a Fedora desktop image. The local Cua container runtime can inject
`cua-spacesd` into a generic image, but that supplies file and command access, **not a GNOME desktop or GUI capture**.
The `fedora-base` Cua image is the explicit desktop-enabled parent used here. Do not treat a successful build or an
installed `gnome-shell` package as a runtime test. Image tags move: record the resolved base digest, derived image ID
and installed package versions when reporting verification.

## Provision and populate

With Cua tools available, list existing Spaces first. Verify the image and purpose before reuse; a relay computer
may be someone's real desktop. Build the desktop image from the repository root:

```sh
docker build -t gnome-focus-fedora45:dev -f .cua/fedora45/Dockerfile .
```

Run `cua runtime doctor` first (`cua-spaces runtime doctor` when that is the installed CLI name). If Cua uses
Colima, build directly into its engine rather than the old managed engine below, without changing Docker's
global context:

```sh
docker --host "unix://$HOME/.colima/default/docker.sock" \
  build -t gnome-focus-fedora45:dev -f .cua/fedora45/Dockerfile .
```

Use the socket reported by runtime doctor; this example is not a requirement to install or switch to Colima.

With Apple's `container` CLI, use its native builder instead of a Docker compatibility shim when diagnosing
build failures; `--progress plain` retains the package-manager output:

```sh
container build --memory 4G --cpus 2 --progress plain \
  --tag gnome-focus-fedora45:dev --file .cua/fedora45/Dockerfile .
```

If the builder's default DNS cannot resolve Fedora mirrors, `container build --dns 1.1.1.1 ...` worked in the
development environment. This is a per-build DNS setting, not a host DNS change or a host-network requirement.
The root `.dockerignore` whitelists only `package.json` and the desktop image files; it does not send source
history, dependencies, or credentials to the builder. The image build checks that its pnpm pin matches
`package.json`. Bump the build argument with that pin when updating the package manager.

Then create **one** local Space, using the locally built image if the installed Cua runtime can resolve it.
Discover its image-import/pull support rather than publishing an image to a registry without authorization.
An image built by Apple's `container` lives in a different store from Cua's managed gVisor runtime. In that
configuration, export it and load it into the managed runtime first (verify the socket exists and the runtime
is running with `cua runtime doctor`; do not change the user's Docker context):

```sh
container image save --output /path/to/gnome-focus-image.tar gnome-focus-fedora45:dev
docker --host "unix://${CUA_HOME:-$HOME/.cua}/runtimes/linux/vm/cua/docker.sock" \
  load -i /path/to/gnome-focus-image.tar
```

This is a local import, not a registry upload. A registry on the Mac's `localhost` is not a substitute: the
managed engine's `localhost` is inside its Linux VM. Keep image archives outside the repository. Other Cua
runtimes may use another image store; do not assume this macOS managed-runtime socket exists everywhere.

The desktop-capable creation parameters are:

```json
{
  "on": "local",
  "name": "gnome-focus-fedora45",
  "image": "gnome-focus-fedora45:dev",
  "kind": "container",
  "spacesd": true,
  "cpus": 2,
  "memory_mb": 4096
}
```

With Cua CLI 0.36.23 the equivalent command is:

```sh
cua-spaces spaces create gnome-focus-fedora45:dev --on local \
  --name gnome-focus-fedora45 --kind container --cpus 2 --memory-mb 4096 --json
```

Observed with 0.36.23 and `cua-spacesd` 0.28.3: creation can store a local Space record before the daemon handshake
completes. If `cua-spaces spaces ls` shows no version/features (and the daemon log says the Space's `cua-spacesd`
“predates the volume”), stop and start the Space once:

```sh
cua-spaces spaces stop gnome-focus-fedora45
cua-spaces spaces start gnome-focus-fedora45
```

After that handshake refresh the Space reported `cua-spacesd` 0.28.3 with 46 features and mounted `/home/cua/Cua Volume`.
On this engine that stop/start is suspend/resume and keeps memory; it is not a cold reboot.

Discover the installed tool's current signature first. Do not automatically switch to a paid cloud or another
computer when local provisioning fails. If tools are missing, configure Cua with `cua agents setup` and
`cua auth login`; the repository can still be built locally.

The derived entrypoint starts system/outer/inner D-Bus, an authenticated Xvfb display, Openbox, an outer compositor,
PipeWire/WirePlumber/Pulse compatibility with virtual audio devices, nested GNOME's development kit and the inherited
authenticated full Cua daemon in the same container. It overrides the base entrypoint only to supervise the additional
nested session; the base image still supplies the daemon binary, desktop packages, user and volume helper. A separate
root Cua Volume helper accepts requests only from UID 1000. It does not require another `add_space` entry or
port-forwarded desktop alias. Deleting the single Space deletes the whole development environment. The daemon and
desktop applications run as the base image's unprivileged `cua` user (UID/GID 1000, home `/home/cua`). Startup logs
are in root-owned `/var/log/gnome-focus-space/`; `CUA_DESKTOP_USER=cua` and
`CUA_DESKTOP_RUNTIME_DIR=/run/user/1000` are baked into the image.

Upload a reviewed source snapshot into a new guest directory. Include intended uncommitted changes, but exclude
`.git`, `node_modules`, `dist`, generated ZIPs/compiled schemas, credentials, and unrelated untracked files. Do not
upload the entire checkout indiscriminately or substitute a remote clone when testing local changes.

From that guest repository root in the prepared desktop image:

```sh
pnpm install --frozen-lockfile
pnpm build:package
```

For inner GNOME commands, prefix them with `bash /opt/gnome-focus/desktop.sh session`, for example:

```sh
bash /opt/gnome-focus/desktop.sh session gnome-extensions prefs focus@scaryrawr.github.io
```

For an explicitly requested **build-only** plain Fedora Space, the separate bootstrap remains available. Run it
as root from the guest repository root; it does not start a desktop:

```sh
sh .agents/skills/gnome-focus-spaces/scripts/bootstrap-fedora.sh
sh .agents/skills/gnome-focus-spaces/scripts/bootstrap-fedora.sh --gnome
```

The bootstrap uses DNF's `tsflags=nocaps` because gVisor cannot write RPM file capabilities (notably
`gst-ptp-helper` from GStreamer). This avoids a failed package transaction without adding host privileges;
capability-dependent tools are not suitable for this sandbox.

## Runtime verification is a separate gate

A minimal container does not boot systemd/GDM or provide a logged-in GNOME user session. Running a compositor
also needs a working graphics backend, session D-Bus, and a valid runtime directory. Inspect the installed
Shell's supported options before attempting a headless or nested Wayland session. Such a session still needs
test applications, input, and capture before it can establish user-visible behavior.

GNOME 49+ replaces the old `--nested` option with `--devkit --wayland`. Fedora packages the corresponding
development-kit window separately as `mutter-devkit`. One possible container path is an outer X11 virtual
display captured by a full Cua daemon, showing the GNOME Wayland development-kit window. This must be tested;
neither installing `mutter-devkit` nor replacing the daemon alone proves streaming or input works.

### Implementation notes and verification

The recipe was exercised on Fedora 45 ARM64 with GNOME Shell 51.2, Node 26.15.1, pnpm 11.11.0, and the full
`cua-spacesd` 0.25.2. The following details matter:

- Run Xvfb on `:1` with an Xauthority cookie and `-nolisten tcp`, an Openbox outer window manager, and
  `xcompmgr -a`. The outer compositor is important: GTK development-kit windows initially captured as black.
- Run the GNOME session as the base image's unprivileged `cua` user (UID/GID 1000) with a mode-0700 runtime
  directory, its own session D-Bus, and `LIBGL_ALWAYS_SOFTWARE=1 GSK_RENDERER=cairo`:
  `gnome-shell --devkit --wayland --no-x11 --wayland-display focus-0`. Disabling the inner XWayland avoids the
  development-kit viewer inheriting the wrong Xauthority cookie. Native Wayland apps, including Focus's GTK4
  preferences, still work; inner X11 apps do not.
- Provide a system D-Bus (`/run/dbus` must exist), PipeWire, and WirePlumber. Keep PipeWire/WirePlumber on a
  stable outer session bus. The recipe uses fixed inner/outer bus sockets rather than inheriting temporary
  addresses across Shell restarts. Without WirePlumber the development-kit viewer did not show a usable monitor.
- Fedora RPM scriptlets created `/run/systemd/seats` even though systemd/logind was not running. In this
  disposable container only, moving that directory aside when `/run/systemd/system` was absent let GNOME use
  its built-in non-systemd login-manager fallback. Do not do this on a real desktop, or patch Shell sources.
- Use a **full desktop-enabled** Cua daemon. The base image pins `cua-spacesd` 0.28.3 (protocol 1.15, linked
  driver 0.89.0, 38 tools, including OpenH264); the derived manifest verifies those build-info facts. The original
  prototype used 0.25.2, whose build-info listed OpenH264 and 36 tools; the injected headless daemon listed no
  codecs and zero tools. Unset the inherited `CUA_ENV_NO_DESKTOP` and `CUA_ENV_NO_DRIVER` flags for the full daemon.
  The entrypoint requires Cua's token and scrubs it from desktop-application environments. Never start a tokenless
  service on a non-loopback interface.
- After the inner Wayland socket exists, use the inner D-Bus with `WAYLAND_DISPLAY=focus-0` and
  `XDG_RUNTIME_DIR` set, then run `dbus-update-activation-environment WAYLAND_DISPLAY XDG_RUNTIME_DIR`.
  Otherwise GNOME's D-Bus-activated extension preferences service could not open its display.
- Install the packaged extension as the session user, compile its schemas, enable it, and restart the nested
  Shell. `gnome-extensions info focus@scaryrawr.github.io` reported **Enabled: Yes / State: ACTIVE**. Its
  preferences rendered in the nested session. Targeted input switched to its Excluded Windows tab; keyboard
  input opened GNOME's Run dialog and entered sample text without executing it. Use explicit foreground
  delivery to the development-kit window for automation, and allow nested rendering to catch up before reading
  a fresh capture. For precise pointer automation, hover the target before clicking it. The batch's immediate
  screenshot can predate the change. These checks do not prove semantic AT-SPI automation, all input modes,
  or a complete effects/cleanup regression pass.

The single-image Space was stopped and started through Cua, retained the installed extension/settings, and
reported Focus **ACTIVE** again. A desktop H.264 media session opened at 1440×1000. Actual preferences captures
were inspected. The older two-entry prototype is obsolete: do not recreate a build Space plus a desktop alias.

Build evidence is separate: Fedora lint/type/format checks passed, but Rolldown exited with signal 11 / code
139 in this ARM64 sandbox. The same source packaged successfully on macOS, and that ZIP was transferred for
runtime checks. Do not report the Fedora package build as passing or infer the cause of the native crash.

### Cua compatibility audit (2026-12-30)

The Space was recreated on this Mac after an intentional Docker-engine switch. Cua CLI 0.36.23 used Colima's
gVisor runtime, 2 CPUs and 4096 MiB RAM. Fedora 45 ARM64 supplied Shell 51.2, Node 26.15.1 and pnpm 11.11.0.
The earlier standalone image pinned full `cua-spacesd` 0.28.2 (protocol 1.15, linked driver 0.89.0, 38 tools).
The first repaired image used by the retained Space had ID
`sha256:51e2f95c07a59e68d2569eeb1cb82dc1c90f0e8ac91db6dc79d2a9e71bc767dd`, based on Fedora digest
`sha256:a7d72ba2745b100a3351087472e5ee7b2450af7cf331e7673007e3817612839c`. Cua's registry returned empty image
fields, so these IDs were verified through the selected Docker engine, not inferred from the Space name.

The investigation reproduced and addressed these image prerequisites:

| Symptom                                                                      | Cause and correction                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repeated `volume-mount: Permission denied (os error 13)` during registration | The unprivileged daemon had no root mount helper. Start `cua-spacesd volume-helper --allow-uid 1000` before the daemon. Do not solve this with a privileged container or unrestricted sudo.                                                                               |
| Token-file contract warning                                                  | Keep `/run/cua/env-token` `root:cua` mode `0640`, not user-owned `0600`.                                                                                                                                                                                                  |
| AT-SPI health warning, then GUID mismatches/empty trees in a real GTK app    | Activate accessibility before probing. The inner activation bus must not inherit outer `DISPLAY=:1`; otherwise both accessibility services replace the same `at-spi/bus_1` socket. Pre-activate the inner service without DISPLAY so it uses its own `at-spi/bus` socket. |
| `pactl info` unavailable                                                     | Install `pipewire-pulseaudio` and `pulseaudio-utils`, start `pipewire-pulse`, and provide `cua_desktop`, `cua_mic_in` and `cua_mic` virtual devices.                                                                                                                      |
| QUIC disabled                                                                | Stop passing `--quic-port 0`; the guest listener now binds UDP 3212. WebSocket `/media` remains the verified external streaming path. A bound guest listener does not prove end-to-end remote QUIC connectivity.                                                          |
| Container exited with only status 1                                          | Log the required service's name and exit status before cleanup. Historical exits were not OOM kills; their original guest logs were lost when the Space was deleted, so their exact cause remains unknown.                                                                |

Verification commands (use the installed CLI name):

```sh
cua-spaces doctor local:gnome-focus-fedora45 --no-host --effects none --strict
```

The initial smoke check reported **48 passed, 0 warnings, 0 failed, 12 skipped**, including H.264 media delivery,
screenshots, authenticated viewer access, token isolation, files, PTY/process execution and the audio backend.
That was before adding the image manifest and official fixture suite below; it was not certification of every
advertised capability. Hardware encoding is not tested.

Do not run Doctor's effectful volume test against the live mounted user volume: the 0.28.2 external test run
replaced/re-attached it and raced Cua's automatic remount, producing a missing-file warning. Instead, inside the
guest, test an isolated in-process service with a throwaway volume:

```sh
/usr/local/bin/cua-spacesd doctor --in-process --only volume --effects virtual --timeout 40
```

That test reported **2 passed, 0 warnings, 0 failed**, including a FUSE read/write round-trip. A separate marker
written in this Space's own mounted Volume folder was read back successfully after a cold container restart.
Root-filesystem persistence and automatic desktop/volume startup also passed. Cua's stop/start returned
**suspended/resumed** on this engine; a separate targeted Docker restart tested cold startup. Do not call a
suspend/resume a reboot.

Registration readiness precedes the asynchronous Volume attachment. Check `mountpoint -q "$HOME/Cua Volume"`
before using it; a directory by that name is not proof of a mount. An early probe before attachment correctly
failed, then the mount-readiness gate and the same read/write probe passed. A final-image fault-injection test
terminated only `xcompmgr`: the container exited 1 and logged `Required service compositor exited with status
143`. Starting it again restored both rootfs and mounted-Volume markers. This verifies fail-fast diagnostics;
it does not identify the cause of the historical crashes.

A real disposable GTK4 probe on the **outer X11 desktop** yielded complete AT-SPI controls; token-based text
entry and button activation produced a verified result label and `INPUT_VERIFIED` log. Foreground keyboard
input into the **inner GNOME** Run dialog was observed in screenshots and video (the sample text was not
executed). Independent 440 Hz tone tests passed from `cua_desktop` to its monitor and from `cua_mic_in` to
`cua_mic`, each reading 96,000 samples with a peak of 12,000. These test the guest audio graph, not remote
viewer audio transport. Recordings and captures belong in ignored `target/demos/`.

#### Manifest and official acceptance fixtures

The recipe additionally installs Cua's official manifest generator and all five Linux fixtures (`grid`, `form`,
`http`, `tone`, `avsync`) from revision `18f20547a81b68192217fa1662c9ac993548e33e`, the `cua-spacesd-v0.28.3`
release. (The same files were originally pinned at `ffac1888352f16931c2b0b666a102870f15efe76`, the 0.28.2 release;
their hashes are identical.) The twelve source/license files are checked against `.cua/fedora45/upstream.sha256`;
no source checkout, host credentials or unreviewed host directory enters the image. Fedora's `python3-gobject` and
`python3-cairo` packages are required for these GTK3 fixtures; a namespace-only `gi` directory was not a working
PyGObject installation.

`.cua/fedora45/image.json` is the source contract. The official generator measures the baked daemon's version,
protocol, driver version and tool-schema hash and writes `/etc/cua-image/manifest.json` during the build. The
contract declares eighteen required capabilities for the **outer desktop**, lists the remaining capabilities
as optional, pins the Node/pnpm/Shell major toolchain, and records the actual display/audio defaults. It does not
claim Workstation integration or per-inner-Wayland-window automation. Cua classifies the custom Bash PID 1 as
`unknown`; that explicit field is detector agreement, not verification of a standard init/restart policy. The
independent service-failure and cold-start tests above cover the entrypoint's actual fail-fast behavior.

Run the expanded suite without replacing the live user's mounted Volume:

```sh
cua-spaces doctor local:gnome-focus-fedora45 --no-host --effects virtual \
  --skip volume --strict --timeout 180
```

Result: **114 passed, 0 warnings, 0 failed, 7 skipped**. The seven skips are the optional hardware-encoder
capability, five hardware-encoder exercises and the absent standalone driver (the driver is linked into the
daemon). All required capability declarations were reported supported; the explicitly excluded Volume behavior
group passed separately using the isolated command above (**2 passed, 0 warnings, 0 failed**, strict).

Newly exercised behavior includes exact color-grid screenshot pixels, window enumeration/movement, pointer
click/scroll/drag landing positions, text entry and Backspace, an AT-SPI tree/action with a logged submit,
application launch, streamed Opus decode (100 packets / 2 seconds, a detected tone), the microphone uplink
route, and four fixture flash/beep pairs within the 80 ms guest budget. These are outer-X11/local-service
checks, not a proof of remote viewer A/V synchronization or inner Wayland semantic automation. A negative
control deliberately changed the daemon version in a temporary manifest: `meta.spacesd.pin` correctly failed
with exit 1, proving the contract enforces its pin rather than merely documenting it.

The first launch probe exposed a test configuration issue: Fedora's `/etc/bashrc` rewrites xterm's window
title in `PROMPT_COMMAND`. The probe now launches `/usr/bin/xterm -title "CUA Doctor launch probe" -e /bin/sh`,
so the exact-title assertion remains meaningful without changing the user's shell configuration.

The earlier standalone `fedora:45` derivative built locally as `gnome-focus-fedora45:dev` and `:conformance` with
ID `sha256:11a4938e970da292fef2d68f6bfc93b4f5b9fb06c40d9e06bba176ccf3e32730`. Its manifest, entrypoint,
generator and fixture files were compared against the baked image in a network-disabled, short-lived gVisor
container: **all fourteen files matched**. The generated manifest SHA-256 was
`6c9fdd6512458bffc8d65bf3340f9f6a2ab65280c13dd093625cbc59b6a81b75`. That standalone derivative was subsequently
replaced by the Cua-base derivative below.

#### gVisor/bubblewrap follow-up (2026-12-30)

The retained Colima Space originally used `runsc release-20260921.0`. As uid 1000, a stock Fedora
`bubblewrap 0.13.1` sandbox failed during loopback setup with
`bwrap: loopback: Failed RTM_NEWADDR: No such file or directory`; a real Adwaita SVG load through
`Gly.Loader` failed for the same reason. gVisor fixed the sequential loopback setup in
[issue #13438](https://github.com/gvisor/gvisor/issues/13438) /
[PR #15008](https://github.com/gvisor/gvisor/pull/15008), which is present in the official
`release-20261109.0` runtime.

That release was evaluated through a temporary Docker runtime before promotion, then installed into the Colima
VM's `/usr/bin/runsc` together with its matching shim and `gvisor-bin` helpers after digest verification. The
`runsc` binary SHA-256 is `5b09965feae8a37465e510986b6c447a36396393f921f395eaf0b893f3c7cd18`.
The retained Space kept the same Docker runtime arguments (`--allow-suid --overlay2=none --host-uds=create`)
and no container privilege or seccomp relaxation. The original 20260921 runtime is archived in the Colima VM at
`/var/tmp/gvisor-20260921.0-backup.tar.gz` for rollback.

The latest tested official release, `release-20261230.0`, was not selected. It changes `--oci-seccomp` to true
by default; under normal Docker seccomp, uid 1000 then gets `unshare: Operation not permitted` and bubblewrap
reports `No permissions to create a new namespace`. Avoiding that requires disabling the newer OCI seccomp
default, and it still does not fix concurrent bubblewrap launches.

After restarting the retained Space on `release-20261109.0`:

- 100/100 sequential uid-1000 `bwrap --unshare-all` launches passed. A real Adwaita SVG loaded through
  `Gly.Loader` (128×128 frame, 65,536-byte pixel buffer); the GNOME overview rendered XTerm and Settings icons
  while their `glycin-svg`/`glycin-image-rs` loaders ran under `bwrap`, with no loopback warning in Shell logs.
- The expanded strict suite still reported **114 passed, 0 warnings, 0 failed, 7 skipped**, and the isolated
  strict Volume test reported **2 passed, 0 warnings, 0 failed**. Reports and the icon capture are in
  `target/demos/fedora-gvisor-upgrade-*.json` and `fedora-gvisor-upgrade-icons.png`.
- **Concurrency remains unfixed upstream.** The open gVisor
  [issue #17813](https://github.com/gvisor/gvisor/issues/17813) explains that netlink port IDs are sandbox-wide
  instead of per network namespace, so simultaneous `bwrap --unshare-pid --unshare-net` launches collide. On
  20261109.0, 8 concurrent workers produced **27 failed launches out of 200**, all with the original loopback
  warning. `release-20261230.0` reproduced the same failure (80/100 and 88/100 passed in two 8-worker runs).
  A separate-process Glycin icon probe also exposed it: **179 of 192 loads passed and 13 failed** when 8
  processes loaded SVG icons simultaneously. Do not disable Glycin's sandbox, remove Docker seccomp, or enable
  host privileges to hide these failures.

Thus an official gVisor upgrade fixes the observed sequential warning and ordinary SVG icon rendering on this
Docker/Colima Space without a VM. It is not yet a complete concurrency-safe fix. Keep the runtime requirement
documented when sharing this image: rebuilding the Fedora image does not upgrade the host VM's `runsc`.

#### Generic Fedora Cua base migration (2026-12-30)

The standalone `fedora:45` recipe was replaced with a derivative of the generic Fedora Cua desktop:

```dockerfile
FROM ghcr.io/scaryrawr/fedora-base/cua:45@sha256:eb792a4e092d099c05eaca756e2868bdc52c8acd943443b614635896008529ad
```

The base resolved to image ID `sha256:eb792a4e092d099c05eaca756e2868bdc52c8acd943443b614635896008529ad` for
`linux/arm64`. It supplies Cua CLI–compatible full `cua-spacesd` 0.28.3 (protocol 15, driver 0.89.0, 38 tools),
the `cua` UID/GID 1000 account and home, Xvfb/Openbox/xcompmgr, PipeWire and the restricted volume helper. It does
not include Node, pnpm, GNOME Shell/Mutter, GTK4/libadwaita or Python fixtures.

The derivative therefore installs only Node 26.15.1/pnpm 11.11.0, GNOME Shell/Mutter devkit 51.2,
GTK4/libadwaita, zip/unzip, and `python3-gobject`/`python3-cairo` for the official fixtures. The duplicate
desktop package transaction, separate `focus` user and second daemon download were removed. The manifest/fixture
source revision is now `18f20547a81b68192217fa1662c9ac993548e33e` (`cua-spacesd-v0.28.3`); every file hash matched
the previous pin byte-for-byte, so `.cua/fedora45/upstream.sha256` is unchanged. The derived entrypoint uses the
base's `cua` account and overrides its entrypoint to supervise the added nested GNOME session.

The rebuilt `gnome-focus-fedora45:dev` and `:conformance` image is
`sha256:ed3f8a3f8741ac8f7bdcbd2fb3706cd6f18b3c229ed7084ba7dadb0be964749d`. Its generated manifest SHA-256 is
`04ab72ca60b42c49635c4ab6b6c6c165bf35f833546702084ce7f3ac97322b05`.

Verification on a disposable Space from this image and then the recreated primary
`local:gnome-focus-fedora45`:

- Strict expanded Doctor: **114 passed, 0 warnings, 0 failed, 7 skipped**. Isolated strict Volume Doctor:
  **2 passed, 0 warnings, 0 failed**. Reports are in `target/demos/fedora-cua-base-*.json`.
- The Space runs as `cua` UID/GID 1000, reports `cua-spacesd 0.28.3` with 46 features, mounts
  `/home/cua/Cua Volume`, and reports Fedora 45, GNOME Shell 51.2, Node 26.15.1 and pnpm 11.11.0.
- A real Adwaita SVG through `Gly.Loader` returned a 128×128 frame with 65,536 bytes. The GNOME overview rendered
  XTerm and Settings icons while `glycin-svg`/`glycin-image-rs` ran under `bwrap`. See
  `target/demos/fedora-cua-base-appgrid.png` and `fedora-cua-base-start.png`.
- On the disposable Space, a targeted Docker cold restart reattached the Volume. Installing the previously built
  Focus ZIP as `cua`, compiling its schemas and cold-restarting let `gnome-extensions info` report
  **Enabled: Yes / State: ACTIVE**, and `gnome-extensions prefs` rendered the GTK4 Appearance settings in the nested
  session (`target/demos/fedora-cua-base-prefs.png`). This checks the existing ZIP and runtime integration; the full
  `pnpm build:package` and Focus effects/cleanup regression suite were not rerun in this migration pass.
- The new base logs an additional harmless `mdk-WARNING ... Failed to initialize launch environment` during startup.
  GNOME Shell started, icons rendered, extension activation and preferences worked.

The earlier gVisor sequential-loopback fix and the concurrent-bubblewrap limitation below still apply to this image.

For standalone manual fixture work, `cua-fixtures` reads the outer session's credential-free
`$CUA_DESKTOP_RUNTIME_DIR/desktop.env`. The recipe sets `CUA_DESKTOP_USER=cua` and
`CUA_DESKTOP_RUNTIME_DIR=/run/user/1000`; set them explicitly when using a retained container created before
those environment defaults were added. Stop manual fixtures with `cua-fixtures stop ...`. They are interactive
applications, not test jobs that should be cancelled with failure notifications. Doctor cleans up its own
fixtures. Save reports and captures in ignored `target/demos/`.

Remaining gaps before claiming full Fedora Workstation compatibility:

- **Concurrent bwrap under gVisor:** sequential sandbox creation works on 20261109.0 and icons render, but the
  open upstream netlink-port bug above still makes concurrent sandbox starts fail intermittently. This affects
  multiple Glycin-using processes starting at once, not just synthetic `bwrap` loops. A future official gVisor
  fix is needed for a complete Docker-only solution; a separately approved bootable Fedora VM avoids this
  particular gVisor limitation. Do not weaken sandboxing to mask it.
- **Nested-session semantics:** Cua sees the Mutter Development Kit outer window, not each inner Wayland app
  as an independent X11 window. Its AT-SPI fallback was empty even after fixing outer GTK accessibility. Full
  inner-window semantic inspection, background input and independent window streams are not verified.
- **Workstation services:** GDM registration and screen-lock warnings are expected without a GDM login;
  NetworkManager/bolt policy, authentication-agent and application-usage warnings also remain. IBus and the
  default Ptyxis application are absent. Do not start a pretend GDM service or patch Shell internals just to
  silence these messages.
- **Privileged new-machine operations:** Cua's registration log still reports `machine-id` rewriting denied
  through its sudo helper. The entrypoint generates a unique machine ID when empty, but unprivileged runtime
  identity reset is not fully supported. Do not grant general sudo to resolve it. Snapshot/fork identity renewal
  needs an approved, narrowly scoped upstream helper or a suitable VM image.
- **Acceptance coverage:** the manifest and official fixture suite now cover the outer desktop. Test remote
  QUIC/audio and inner GNOME automation separately before claiming those paths work. This audit did not rebuild
  the extension or repeat the Focus effects/cleanup regression suite.

For full Workstation integration, prefer a disposable Fedora 45 Workstation VM. An arbitrary OCI Fedora container
is not a bootable VM disk; it cannot be converted to Workstation by changing `kind` to `vm`. No Fedora VM image
is provided by this repo.
Confirm the supported Cua image/import and desktop-driver path before proposing one. Never install packages,
replace the window manager, or install Focus on an existing user desktop without permission.

Catalog discovery during this audit found Ubuntu QEMU disk images and amd64-only Omarchy disk images, but no
Fedora desktop/VM entry. Cua supports bootable OCI containerDisks under QEMU; that is an image format/runtime
path, not an available Fedora Workstation image. Its shared `libs/images/common/vm/Dockerfile` is explicitly an
Ubuntu rootfs layer using apt/dpkg and cannot be applied unchanged to Fedora. Full Workstation testing therefore
needs a separately prepared Fedora boot disk with a supported capture/input session and the full daemon. Do
not substitute an Ubuntu VM or treat switching this OCI rootfs to `kind=vm` as Fedora coverage.

Once a compatible disposable GNOME session exists:

1. Confirm its Shell major appears in `metadata.json`; Fedora 45 covers GNOME 51, not the separate GNOME 50 target.
2. Build/package first, then run `bash /opt/gnome-focus/desktop.sh session pnpm package:install` as the session user.
   A ZIP built on the host can instead be transferred and installed with the session wrapper's `gnome-extensions
   install --force /absolute/path/to/extension.zip`; compile the installed schemas afterward.
3. Stop/start the Space through Cua so it loads new extension JavaScript, or implement an explicitly owned
   nested-session restart. In this image, a required service exiting stops the desktop rather than leaving a
   misleading healthy daemon. Do not try to restart a Wayland Shell in place.
4. Follow `.agents/skills/gnome-extension-review/SKILL.md`: test multiple real windows, focus transitions,
   preferences/live settings, exclusions and special-focus lists, and repeated enable-disable-enable cleanup.
5. Inspect Shell/GJS logs and capture actual screenshots or video. State any missing session, input, or capture
   capability explicitly and mark unperformed runtime/visual checks `not_run`.

## Lifecycle and reporting

Record the Space name, image digest, architecture, OS/Shell/Node/pnpm versions, snapshot contents, build exit
status, and separate runtime results. Keep a requested local development Space for reuse and say whether it is
running. Stop task-owned test processes when finished; do not delete reused Spaces. Delete temporary paid
Spaces you created after use. Download demo videos to the ignored `target/demos/` directory and prefer a chat
attachment or the OpenCode Desktop file preview. A private `cua share` link can pass its authenticated check
and still require sign-in in a browser. Verify access in the intended client before presenting it as a web link.

`notify: true` posts job completion to the Space thread, but does not by itself prove the current coding-agent
conversation will resume. Verify that wake-up integration before ending a turn on its promise. If this harness
cannot be woken, use bounded `space_job` log follows (`follow_ms`, up to 25000) as the Cua skill permits; do not
leave an unfinished setup waiting indefinitely or sleep in a foreground guest shell.

The repo skill `.agents/skills/gnome-focus-spaces/SKILL.md` guides agents through discovery, setup, and these gates
when Cua is available. Its eval cases are review fixtures; model-backed eval execution requires separate approval
and an externally isolated environment.
