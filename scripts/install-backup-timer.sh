#!/usr/bin/env bash
# Установка systemd service + timer для ежедневного бэкапа MariaDB (03:30 UTC).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_SCRIPT="${SCRIPT_DIR}/backup-db.sh"

chmod +x "$BACKUP_SCRIPT"

cat >/etc/systemd/system/vpn-admin-backup.service <<EOF
[Unit]
Description=Panel Daily Database Backup
After=network-online.target mariadb.service mysql.service

[Service]
Type=oneshot
ExecStart=${BACKUP_SCRIPT}
Environment=BACKUP_DIR=/opt/vpn-admin/backups
Environment=DATA_DIR=/opt/vpn-admin/data
Environment=ENV_FILE=/opt/vpn-admin/backend/.env
Environment=KEEP_COPIES=14
EOF

cat >/etc/systemd/system/vpn-admin-backup.timer <<'EOF'
[Unit]
Description=Run Panel Daily Database Backup at 03:30 UTC

[Timer]
OnCalendar=*-*-* 03:30:00 UTC
Persistent=true
RandomizedDelaySec=5m

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now vpn-admin-backup.timer
systemctl list-timers --no-pager vpn-admin-backup.timer
