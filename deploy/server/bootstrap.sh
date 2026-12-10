#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 host for nostr.buzz. Safe to run again.
# Usage (as root): bash bootstrap.sh
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
ROOT=/opt/nostr-buzz
SITE=/srv/nostr-buzz/site

apt-get update -q
apt-get install -yq ca-certificates curl git ufw brotli sqlite3 jq python3 unattended-upgrades age fail2ban python3-systemd

# Docker Engine from Docker's own repository.
if ! command -v docker > /dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

# Rotated logs, and containers that keep running while dockerd restarts.
daemon='{
  "log-driver": "local",
  "log-opts": { "max-size": "20m", "max-file": "5" },
  "live-restore": true
}'
if [ "$(cat /etc/docker/daemon.json 2> /dev/null)" != "$daemon" ]; then
  echo "$daemon" > /etc/docker/daemon.json
  systemctl restart docker
fi

# Security updates install themselves. Docker's packages are left to planned updates.
cat > /etc/apt/apt.conf.d/20auto-upgrades << 'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

# Room for bursts of media packets (LiveKit and coturn).
cat > /etc/sysctl.d/60-nostr-buzz.conf << 'EOF'
net.core.rmem_max = 5000000
net.core.wmem_max = 5000000
EOF
sysctl --system > /dev/null

# Firewall for what listens on the host itself: SSH, the web edge and TURN.
# LiveKit's published media ports are opened by Docker's own rules.
ufw default deny incoming > /dev/null
ufw default allow outgoing > /dev/null
for rule in 22/tcp 80/tcp 443/tcp 443/udp 3478/tcp 3478/udp 49160:49360/udp; do
  ufw allow "$rule" > /dev/null
done
ufw --force enable > /dev/null

# SSH takes keys only, once root has one (a fresh host may still be reached by password).
# Password guessing starts within minutes of a server going online. sshd keeps the first value
# it reads, and this file is read before 50-cloud-init.conf, which allows passwords.
ssh_policy='# nostr.buzz (bootstrap.sh): sign in with a key only.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password'
if [ -s /root/.ssh/authorized_keys ] && [ "$(cat /etc/ssh/sshd_config.d/00-nostr-buzz.conf 2> /dev/null)" != "$ssh_policy" ]; then
  echo "$ssh_policy" > /etc/ssh/sshd_config.d/00-nostr-buzz.conf
  if ! sshd -t; then
    rm -f /etc/ssh/sshd_config.d/00-nostr-buzz.conf
    echo "sshd refused the key-only settings; left SSH as it was." >&2
    exit 1
  fi
  systemctl try-reload-or-restart ssh
fi

# Addresses that keep failing to sign in are blocked: an hour at first, longer each time they return.
# Ubuntu names the service ssh.service, not the sshd.service fail2ban looks for by default.
jail='[sshd]
enabled = true
backend = systemd
journalmatch = _SYSTEMD_UNIT=ssh.service + _COMM=sshd
mode = aggressive
maxretry = 5
findtime = 10m
bantime = 1h
bantime.increment = true
bantime.maxtime = 1w'
if [ "$(cat /etc/fail2ban/jail.d/nostr-buzz.conf 2> /dev/null)" != "$jail" ]; then
  echo "$jail" > /etc/fail2ban/jail.d/nostr-buzz.conf
  systemctl enable fail2ban > /dev/null 2>&1
  systemctl restart fail2ban
fi

# Folders. Data folders belong to the user each container runs as.
install -d -m 0755 "$ROOT" "$ROOT/bin" "$ROOT/edge" "$SITE" "$SITE/releases"
install -d -m 0700 "$ROOT/secrets" "$ROOT/backups" "$ROOT/data"
install -d -m 0700 "$ROOT/data/caddy" "$ROOT/data/caddy-config"
install -d -m 0700 -o 1000 -g 1000 "$ROOT/data/push" "$ROOT/data/wallet-host"
install -d -m 0700 -o 10001 -g 10001 "$ROOT/data/calls" "$ROOT/data/relay" "$ROOT/data/media"
install -d -m 0755 "$ROOT/relay" "$ROOT/media"

# The relay and the media server are built from private repositories (server-update.py), each read
# with its own read-only deploy key. A new key is printed once: add it to its repository (README.md).
install -d -m 0700 "$ROOT/secrets/deploy-keys"
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' \
  > "$ROOT/secrets/deploy-keys/known_hosts"
for name in relay media; do
  key="$ROOT/secrets/deploy-keys/$name"
  if [ ! -f "$key" ]; then
    ssh-keygen -q -t ed25519 -N '' -C "nostr.buzz server: $name" -f "$key"
    echo "New deploy key for $name; add it, read-only, to its repository: $(cat "$key.pub")"
  fi
done

# Sign-in keys for the relay's and the media server's admin pages. The key stays here, for root;
# the service only gets its SHA-256.
for name in relay media; do
  key="$ROOT/secrets/$name-admin.key"
  [ -s "$key" ] || (umask 077 && openssl rand -hex 32 | tr -d '\n' > "$key")
  printf %s "$(tr -d '\n' < "$key" | sha256sum | cut -d' ' -f1)" > "$ROOT/secrets/$name-admin.sha256"
  chown root:10001 "$ROOT/secrets/$name-admin.sha256"
  chmod 0440 "$ROOT/secrets/$name-admin.sha256"
done

# Off-server copies: a user that can only fetch the encrypted backups (bin/backup-serve.sh is
# forced for its key). Its authorized_keys line comes from backup-pull.sh --keys on the Mac.
id buzz-backup > /dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/buzz-backup --shell /bin/sh buzz-backup
install -d -m 0700 -o buzz-backup -g buzz-backup /var/lib/buzz-backup/.ssh
install -d -m 0750 -o root -g buzz-backup "$ROOT/offsite"

# Website updates from GitHub, every minute.
cat > /etc/systemd/system/nostr-buzz-site.service << EOF
[Unit]
Description=Update the nostr.buzz website from GitHub
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $ROOT/bin/site-update.py
EOF
cat > /etc/systemd/system/nostr-buzz-site.timer << 'EOF'
[Unit]
Description=Check for a new nostr.buzz website every minute

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF

# The services follow each tested commit (server-update.py), checked every minute.
cat > /etc/systemd/system/nostr-buzz-server.service << EOF
[Unit]
Description=Update nostr.buzz's services from GitHub
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
TimeoutStartSec=90min
ExecStart=/usr/bin/python3 $ROOT/bin/server-update.py
EOF
cat > /etc/systemd/system/nostr-buzz-server.timer << 'EOF'
[Unit]
Description=Check for a new nostr.buzz commit every minute

[Timer]
OnBootSec=2min
OnUnitInactiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF

# Nightly backups.
cat > /etc/systemd/system/nostr-buzz-backup.service << EOF
[Unit]
Description=Back up nostr.buzz data

[Service]
Type=oneshot
ExecStart=/usr/bin/bash $ROOT/bin/backup.sh
EOF
cat > /etc/systemd/system/nostr-buzz-backup.timer << 'EOF'
[Unit]
Description=Back up nostr.buzz data every night

[Timer]
OnCalendar=*-*-* 03:30:00 UTC
Persistent=true
RandomizedDelaySec=10m

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload

# Updates and backups start once the server has its secrets (README.md, "Fresh install").
# A timer that is already enabled is left as it is, so one stopped on purpose stays stopped.
if [ -f "$ROOT/secrets/push.env" ]; then
  for timer in nostr-buzz-site.timer nostr-buzz-server.timer nostr-buzz-backup.timer; do
    systemctl is-enabled --quiet "$timer" || systemctl enable --now "$timer" 2> /dev/null
  done
fi

echo "Host ready: $(docker --version), firewall $(ufw status | head -1 | cut -d' ' -f2)"
