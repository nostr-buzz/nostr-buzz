# The machine a GitHub Actions job gets on nostr.buzz's own runners (README.md).
# Ubuntu 22.04 on purpose: the Linux app must also start on systems of that age.
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 \
    ANDROID_HOME=/opt/android-sdk ANDROID_SDK_ROOT=/opt/android-sdk \
    APPIMAGE_EXTRACT_AND_RUN=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor -o /usr/share/keyrings/node.gpg \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/gh.gpg \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/chrome.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/node.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/node.list \
 && echo "deb [signed-by=/usr/share/keyrings/gh.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/gh.list \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      git jq gh nodejs python3 openssl openssh-client file zip unzip xz-utils zstd rsync wget procps \
      build-essential pkg-config cmake clang libssl-dev libicu70 zlib1g \
      openjdk-17-jdk-headless \
      google-chrome-stable fonts-liberation fonts-noto-color-emoji fonts-noto-core \
      libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf rpm desktop-file-utils libfuse2 xdg-utils

# The runner's own user on the server, with the same numbers: it owns the mounted folders.
RUN groupadd -g 986 runner && useradd -m -u 997 -g 986 -s /bin/bash runner \
 && mkdir -p "$ANDROID_HOME" && chown runner:runner "$ANDROID_HOME"

USER runner
RUN curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip \
 && unzip -q /tmp/tools.zip -d "$ANDROID_HOME/cmdline-tools" \
 && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest" \
 && (yes || true) | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null \
 && "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;android-36" "build-tools;35.0.0" "build-tools;36.0.0" "platform-tools" > /dev/null

# run.sh, not the service script: it also restarts the runner after its own updates.
ENV RUNNER_MANUALLY_TRAP_SIG=1
CMD ["./run.sh"]
