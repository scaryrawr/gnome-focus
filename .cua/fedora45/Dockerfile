# Build on the generic Fedora Cua desktop. It already supplies the privileged
# startup dependencies, unprivileged `cua` user, full daemon and X11 desktop;
# keep this derived image limited to GNOME/Mutter and extension tooling.
FROM ghcr.io/scaryrawr/fedora-base/cua:45@sha256:eb792a4e092d099c05eaca756e2868bdc52c8acd943443b614635896008529ad

ARG TARGETARCH
ARG PNPM_VERSION=11.11.0
LABEL ai.cua.spacesd="true" \
      ai.cua.env-driver="true" \
      ai.cua.image.os="linux" \
      ai.cua.image.variant="rootfs"

# Add only what this GNOME/Mutter extension environment needs beyond the base.
# nocaps keeps package installation and nested session tools compatible with gVisor.
RUN dnf -y --setopt=install_weak_deps=False --setopt=tsflags=nocaps install \
      nodejs26 nodejs26-npm zip unzip \
      gnome-shell gjs gtk4 libadwaita mutter-devkit \
      python3-gobject python3-cairo \
    && dnf clean all \
    && rm -rf /var/cache/libdnf5 /var/cache/dnf /var/log/dnf5.log* /var/log/hawkey.log \
    && ln -sfn /usr/bin/node-26 /usr/local/bin/node \
    && npm-26 install --global --prefix /usr/local "pnpm@${PNPM_VERSION}"

# Keep the official acceptance fixtures matched to the daemon release baked
# into the base. Every downloaded source file is pinned and verified.
ARG CUA_IMAGE_TOOLS_REVISION=18f20547a81b68192217fa1662c9ac993548e33e
COPY .cua/fedora45/upstream.sha256 /opt/gnome-focus/upstream.sha256
RUN mkdir -p /var/tmp/cua-image-tools \
    && cd /var/tmp/cua-image-tools \
    && while read -r sha path; do \
         mkdir -p "$(dirname "$path")"; \
         curl -fsSL --retry 3 "https://raw.githubusercontent.com/trycua/cua/${CUA_IMAGE_TOOLS_REVISION}/$path" -o "$path"; \
         printf '%s  %s\n' "$sha" "$path" | sha256sum -c - || exit 1; \
       done </opt/gnome-focus/upstream.sha256 \
    && install -d /opt/cua/bin /opt/cua/fixtures/bin /opt/cua/fixtures/web /usr/share/licenses/cua-image-tools \
    && install -m 0755 libs/images/common/tools/cua-image-manifest /opt/cua/bin/cua-image-manifest \
    && install -m 0755 libs/images/linux/fixtures/bin/cua-fixtures /opt/cua/fixtures/bin/cua-fixtures \
    && install -m 0644 libs/images/linux/fixtures/*.py /opt/cua/fixtures/ \
    && install -m 0644 libs/images/linux/fixtures/web/index.html /opt/cua/fixtures/web/index.html \
    && install -m 0644 LICENSE.md /usr/share/licenses/cua-image-tools/LICENSE.md \
    && ln -s /opt/cua/fixtures/bin/cua-fixtures /usr/local/bin/cua-fixtures \
    && python3 -m py_compile /opt/cua/fixtures/*.py \
    && cd / \
    && rm -r /var/tmp/cua-image-tools

COPY package.json /opt/gnome-focus/package.json
COPY .cua/fedora45/desktop.sh /opt/gnome-focus/desktop.sh
COPY .cua/fedora45/image.json /etc/cua-image/image.json
RUN test "$(sed -n 's/.*"packageManager": "\([^"]*\)".*/\1/p' /opt/gnome-focus/package.json)" = "pnpm@${PNPM_VERSION}" \
    && chmod 0755 /opt/gnome-focus/desktop.sh \
    && touch /etc/gnome-focus-space-image \
    && truncate -s 0 /etc/machine-id \
    && rm -f /var/lib/dbus/machine-id

RUN case "${TARGETARCH:-$(uname -m)}" in \
      arm64|aarch64) arch=arm64 ;; \
      amd64|x86_64) arch=amd64 ;; \
      *) exit 1 ;; \
    esac \
    && /opt/cua/bin/cua-image-manifest generate --image-json /etc/cua-image/image.json \
         --variant rootfs --arch "$arch" --spacesd-source release --ref gnome-focus-fedora45:dev \
         --out /etc/cua-image/manifest.json

ENV DISPLAY=:1 XAUTHORITY=/home/cua/.Xauthority XDG_RUNTIME_DIR=/run/user/1000 \
    CUA_DESKTOP_USER=cua CUA_DESKTOP_RUNTIME_DIR=/run/user/1000
EXPOSE 3211 3212/udp
STOPSIGNAL SIGTERM
ENTRYPOINT ["/bin/bash", "/opt/gnome-focus/desktop.sh"]
