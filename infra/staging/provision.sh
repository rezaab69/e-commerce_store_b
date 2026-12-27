#!/usr/bin/env bash
# Prepares a new server for StoreBuilder (P0.8.1, ADR-023): Ubuntu 24.04 or Debian 13, from any
# provider, with nothing else on it. Run it as root; running it again repairs what is missing and
# changes nothing else. The runbook is docs/operations/staging.md.
#
#   provision.sh --deploy-key 'ssh-ed25519 AAAA… staging-deploy'
#
# It installs Docker from Docker's own packages, opens only SSH and the web, makes the user
# `deploy`, whose key can do nothing but deploy a release, and starts the timers of the backups.
set -euo pipefail

ROOT=/opt/storebuilder
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
key=''
while [ $# -gt 0 ]; do
  case $1 in
    --deploy-key) key=${2:?} && shift 2 ;;
    *) sed -n '2,/^set -euo/s/^# \{0,1\}//p' "$0" && exit 2 ;;
  esac
done
fail() { echo "FAILED: $*" >&2 && exit 1; }
step() { printf '\n== %s\n' "$*"; }

[ "$(id -u)" = 0 ] || fail "run it as root"
# shellcheck source=/dev/null
. /etc/os-release
case "$ID:$VERSION_ID" in ubuntu:24.04 | ubuntu:26.04 | debian:13) ;; *) fail "$PRETTY_NAME is not supported" ;; esac
if [ -n "$key" ] && ! [[ $key =~ ^(ssh-ed25519|ecdsa-sha2-nistp256)\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]]; then
  fail "--deploy-key must be one public key"
fi
# Somebody else's web server would lose its ports, and this one never get them.
if [ ! -d "$ROOT" ] && ss -Hltn 'sport = :80 or sport = :443' | grep -q .; then
  fail "something already listens on port 80 or 443; this needs a server of its own"
fi

step "Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy ca-certificates curl openssl rsync sudo ufw unattended-upgrades util-linux
if ! command -v docker >/dev/null; then
  install -m 755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -qy docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi
systemctl enable --now docker
# Security updates install themselves.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
  >/etc/apt/apt.conf.d/20auto-upgrades

step "Firewall"
# Docker opens the ports it publishes by itself: only the edge publishes any to the outside.
# Whatever port SSH listens on: closing it would lock everybody out.
while read -r port; do ufw allow "$port/tcp"; done < <(sshd -T | awk '$1 == "port" { print $2 }')
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

step "Memory"
if [ "$(swapon --show --noheadings | wc -l)" = 0 ]; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
# Valkey writes its file from a copy of itself, which needs memory promised, not used.
printf 'vm.overcommit_memory = 1\nvm.swappiness = 10\n' >/etc/sysctl.d/60-storebuilder.conf
sysctl --quiet --system

step "StoreBuilder"
install -m 711 -d "$ROOT"
install -m 700 -d "$ROOT/config" "$ROOT/state" "$ROOT/releases"
install -m 755 "$HERE/bin/storebuilder-shim" /usr/local/sbin/storebuilder
ln -sfn storebuilder /usr/local/sbin/storebuilder-deploy
if [ ! -f "$ROOT/config/site.env" ]; then
  install -m 600 "$HERE/site.env.example" "$ROOT/config/site.env"
fi

if [ -n "$key" ]; then
  id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
  # No password: the key is the only way in.
  passwd --lock deploy >/dev/null
  install -m 700 -o deploy -g deploy -d /home/deploy/.ssh
  # `restrict` takes away forwarding and a terminal; the command replaces whatever is asked for.
  printf 'restrict,command="/usr/local/sbin/storebuilder ssh" %s\n' "$key" >/home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys
  chmod 600 /home/deploy/.ssh/authorized_keys
  # That command takes a commit and nothing else, and checks that it is one. No pattern here:
  # Ubuntu 26.04's sudo knows none.
  printf 'deploy ALL=(root) NOPASSWD: /usr/local/sbin/storebuilder-deploy\n' >/etc/sudoers.d/storebuilder.new
  chmod 440 /etc/sudoers.d/storebuilder.new
  visudo -cqf /etc/sudoers.d/storebuilder.new
  mv /etc/sudoers.d/storebuilder.new /etc/sudoers.d/storebuilder
fi

timer() { # <name> <command> <when>
  cat >"/etc/systemd/system/storebuilder-$1.service" <<EOF
[Unit]
Description=StoreBuilder: $1
After=docker.service
ConditionPathExists=$ROOT/current

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/storebuilder $2
EOF
  cat >"/etc/systemd/system/storebuilder-$1.timer" <<EOF
[Unit]
Description=StoreBuilder: $1

[Timer]
$3
Persistent=true

[Install]
WantedBy=timers.target
EOF
}
timer backup backup 'OnCalendar=*-*-* 01:17:00 UTC'
timer watch watch 'OnCalendar=*:0/5'
timer checkout-page checkout-page 'OnCalendar=*-*-* 03:47:00 UTC'
systemctl daemon-reload
systemctl enable --now storebuilder-backup.timer storebuilder-watch.timer storebuilder-checkout-page.timer

step "Ready"
echo "Next: fill in $ROOT/config/site.env, point the domains here, then deploy (docs/operations/staging.md)."
echo "This server's key, for the pipeline (STAGING_HOST_KEY):"
sed 's/ [^ ]*$//' /etc/ssh/ssh_host_ed25519_key.pub
