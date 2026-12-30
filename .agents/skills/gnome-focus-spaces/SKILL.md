---
name: gnome-focus-spaces
description: Set up or use an optional Cua Space for this repo's Fedora build, packaging, or GNOME Shell runtime checks. Use when asked about Spaces, a Fedora test environment, or isolated Linux verification; also consult before extension runtime checks from macOS. Not required for ordinary source edits or local linting.
---

# Focus in Cua Spaces

Read `AGENTS.md`, `package.json`, `metadata.json`, and `docs/spaces.md`. Resolve bundled paths relative to this skill; do not assume a machine-specific install path.

## Discover before provisioning

If the user wants a usable desktop, a plain `fedora:45` Space does **not** satisfy the request. Its injected daemon is a headless build without desktop codecs or tools. Do not hand it off as ready or ask the user to retry the viewer. Require a working session, a desktop-enabled daemon, successful streaming, and an observed input action before calling the desktop usable. Build-only provisioning below is a separate capability, not a substitute.

1. Discover the Cua tools and call `list_spaces` first. If unavailable, explain that Spaces are optional, suggest `cua agents setup` / `cua auth login`, and continue with authorized local checks. Never claim Linux runtime coverage from a macOS build.
2. Inspect candidate OS, image, architecture, capabilities, and session before reuse. A registered relay computer may be the user's actual desktop, not a disposable sandbox: do not install packages or the extension there without permission. A matching name alone is not proof of suitability.
3. Prefer a suitable existing disposable Space. For a desktop request, follow the custom image workflow in `.cua/fedora45/` and `docs/spaces.md`: the derived image builds on `ghcr.io/scaryrawr/fedora-base/cua:45` for Cua daemon/user/desktop enablement and adds GNOME/Mutter plus Node/pnpm. Full daemon and nested GNOME live in **one** Space named `gnome-focus-fedora45`, initially 2 CPUs and 4096 MiB RAM. Confirm the runtime can resolve/import the local image; never silently publish it. Plain `fedora:45` plus the bootstrap is only for an explicitly build-only request. Check the current tool signature first. Generic `reuse: true` may return an unrelated image; select and verify explicitly. If a freshly created Space lists no daemon version/features or says `cua-spacesd` predates the volume, run `cua-spaces spaces stop <name>` then `start <name>` once to refresh the handshake before testing.
4. Do not select paid clouds, another host, privileged containers, relaxed networking, session teleportation, or a host hotspot without explicit approval. Do not change extension compatibility metadata merely because an image is newer.

## Transfer and build

- Use a fresh guest checkout directory for each snapshot. Transfer the current working tree, including intended uncommitted changes, without `.git`, dependencies, generated files, secrets, or unrelated files. Review untracked files before including them. Never upload the entire host home or assume a GitHub clone contains the current changes.
- The custom desktop image already has Node 26, pinned pnpm, and GNOME; do not run the root bootstrap as its unprivileged desktop user. For a plain build-only Fedora Space, run `sh .agents/skills/gnome-focus-spaces/scripts/bootstrap-fedora.sh` as guest root from the repository root. Add `--gnome` only for requested GNOME experiments. Never run this package installer on the host.
- Use `space_job` with `notify: true` and a descriptive name for installation, builds, or anything likely to exceed a minute. Only promise to resume on its completion if wake-up into this harness is confirmed; posting to the Space thread is not enough. When the harness cannot be woken, use bounded log follows with `follow_ms` as the Cua skill permits. Do not leave an unfinished setup indefinitely waiting, sleep in guest shells, or start duplicate jobs.
- Run `pnpm install --frozen-lockfile` and `pnpm build:package`. Record versions, snapshot identity, exit statuses, and the archive path. Keep outputs in the guest unless the user needs a selected artifact.

## Gate runtime claims

`gnome-shell --version` proves package availability, not a working desktop. A minimal Fedora container has no GNOME session or Cua desktop capture by default. Inspect `gnome-shell --help`, D-Bus, the graphics backend, the Wayland socket, and Cua desktop capabilities before choosing a supported headless/nested session or proposing a Fedora Workstation VM. GNOME 49+ uses `--devkit --wayland` for its development-kit session, with Fedora's separate `mutter-devkit` package; verify flags against the installed Shell. The development-kit window still needs a capture/input-capable outer display and a desktop-enabled Cua daemon. Never assume the Ubuntu/Xfce Cua desktop itself tests GNOME Shell.

Before installing Focus, confirm the Shell major is in `metadata.json` and the session is disposable. Install as the session's user, not blindly as root. Then follow `gnome-extension-review`: restart the test session after changing Shell JavaScript, check focus changes between multiple real windows, live preferences and lists, enable-disable-enable cleanup, and logs. Load `ui-showcase` and the appropriate GUI skill for visual checks, and capture the actual tested session. If a session or capture cannot be established, mark those checks **not_run**, explain the blocker, and do not call the runtime verified.

Consult the prototype findings in `docs/spaces.md` before attempting the desktop path. A second registered desktop connection into a build sandbox shares its lifetime: explicitly warn that deleting the underlying sandbox destroys the desktop too. Treat a sandbox disappearing unexpectedly as a blocker; establish whether removal was intentional before recreating it. Installed/active Focus and a visible preferences window do not prove precise input, effects correctness, or cleanup.

## Finish

Report the Space name, Fedora/Shell/Node/pnpm versions, build versus runtime results, and what remains running. Retain the requested local development Space; stop task-owned processes when finished. Do not delete reused Spaces. Remove temporary paid Spaces you created when done.

For demo videos, download the MP4 into the workspace's ignored `target/demos/` directory. Prefer a native chat attachment when available; in OpenCode Desktop, use `browser.tabs.open({ path: ... })` to show the MP4 in the session's file panel and include its workspace path in the response. Confirm the file was shown before saying it is available in the session.

If a web link is needed, use `cua share` only after verifying that the recipient's intended client can load the artifact. An authenticated `check.ok` does not establish ordinary browser access: private links may return a sign-in error. If you cannot verify access, use the workspace file and state any client limitation. Do not switch to public access without explicit approval. Append `- Generated with AI 🤖` once to agent-authored text only if publishing it to an external system; do not publish without authorization.
