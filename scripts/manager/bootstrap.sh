#!/usr/bin/env bash
# FREE-VPN bootstrap. Read the entire function before taking stdin from the terminal.
set -euo pipefail
bootstrap() {
  if (( EUID != 0 )); then echo 'Запустите установщик через sudo bash' >&2; exit 1; fi
  if [[ -x /usr/local/bin/free-vpn && -f /etc/free-vpn/managed-v1 ]]; then
    exec /usr/local/bin/free-vpn </dev/tty
  fi
  [[ -d /run/systemd/system ]] && command -v apt-get >/dev/null || {
    echo 'Нужны Debian или Ubuntu с systemd и apt'; exit 1;
  }
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
  umask 077
  local root
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  if ! command -v python3 >/dev/null; then
    apt-get update
    apt-get -y --no-remove install python3
  fi
  local source=official
  if [[ -n "$0" && -f "$0" && "$0" == *install.sh ]]; then
    source=local
    root=$(cd "$(dirname "$0")/.." && pwd)
    tar --exclude=.git --exclude=node_modules --exclude=dist --exclude=.env --exclude=.venv \
      --exclude=__pycache__ --exclude=coverage --exclude=test-results --exclude=playwright-report --exclude=data --exclude=backups --exclude=uploads --exclude=receipts \
      -czf "$tmp/source.tar.gz" -C "$root" backend frontend scripts LICENSE package.json
    cp -R "$root/scripts/manager" "$tmp/manager"
  else
    curl -fsSL --retry 2 https://codeload.github.com/tzzelensky/FREE-VPN/tar.gz/refs/heads/main -o "$tmp/source.tar.gz"
    tar -xzf "$tmp/source.tar.gz" -C "$tmp" --strip-components=2 --wildcards '*/scripts/manager/*.py'
  fi
  /usr/bin/python3 -I -c 'import sys,runpy; sys.path.insert(0,sys.argv[1]); runpy.run_module("manager",run_name="__main__")' \
    "$tmp/manager" "$tmp/source.tar.gz" "$source" "$@" </dev/tty
}
bootstrap "$@"
