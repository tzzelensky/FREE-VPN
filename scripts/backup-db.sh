#!/usr/bin/env bash
# Ежедневный бэкап MariaDB и критичных JSON-файлов Сервис.
# Ротация: последние 14 ежедневных копий.
# Только локальное хранение.
# СЕКРЕТЫ НЕ ПЕЧАТАТЬ!

set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/opt/vpn-admin/backups}"
DATA_DIR="${DATA_DIR:-/opt/vpn-admin/data}"
ENV_FILE="${ENV_FILE:-/opt/vpn-admin/backend/.env}"
KEEP_COPIES="${KEEP_COPIES:-14}"

TS="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# Безопасно подхватываем нужные переменные из .env (без вывода в лог)
if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r k v; do
    k="${k#"${k%%[![:space:]]*}"}"
    k="${k#export }"
    k="${k#"${k%%[![:space:]]*}"}"
    k="${k%"${k##*[![:space:]]}"}"
    [[ -z "$k" || "$k" =~ ^# ]] && continue
    v="${v%$'\r'}"
    if [[ "$v" == \"*\" ]]; then
      v="${v#\"}"; v="${v%\"}"
      v="${v//\\\"/\"}"
      v="${v//\\\\/\\}"
    elif [[ "$v" == \'*\' ]]; then
      v="${v#\'}"; v="${v%\'}"
    fi
    case "$k" in
      MYSQL_HOST|MYSQL_PORT|MYSQL_USER|MYSQL_PASSWORD|MYSQL_DATABASE|DATABASE_URL|STORAGE_MODE)
        if [[ -z "${!k:-}" ]]; then
          export "$k=$v"
        fi
        ;;
    esac
  done < "$ENV_FILE"
fi

# Разбор DATABASE_URL (mysql://user:pass@host:port/db) при необходимости
if [[ -n "${DATABASE_URL:-}" && -z "${MYSQL_DATABASE:-}" ]]; then
  eval "$(python3 - "$DATABASE_URL" <<'PY'
import sys, urllib.parse, shlex
u = urllib.parse.urlparse(sys.argv[1])
if u.scheme.startswith("mysql"):
    print(f"export MYSQL_HOST={shlex.quote(u.hostname or '127.0.0.1')}")
    print(f"export MYSQL_PORT={shlex.quote(str(u.port or 3306))}")
    if u.username: print(f"export MYSQL_USER={shlex.quote(urllib.parse.unquote(u.username))}")
    if u.password: print(f"export MYSQL_PASSWORD={shlex.quote(urllib.parse.unquote(u.password))}")
    db = (u.path or '').lstrip('/')
    if db: print(f"export MYSQL_DATABASE={shlex.quote(db)}")
PY
)"
fi

CNF_TMP=""
DUMP_TMP=""
JSON_TMP=""
cleanup_tmp() {
  if [[ -n "$CNF_TMP" ]]; then rm -f "$CNF_TMP"; fi
  if [[ -n "$DUMP_TMP" ]]; then rm -f "$DUMP_TMP"; fi
  if [[ -n "$JSON_TMP" ]]; then rm -f "$JSON_TMP"; fi
}
trap cleanup_tmp EXIT

DUMP_FILE=""
if [[ "${STORAGE_MODE:-json}" == "mysql" || -n "${MYSQL_DATABASE:-}" ]]; then
  DB_NAME="${MYSQL_DATABASE:-vpn_admin}"
  DB_HOST="${MYSQL_HOST:-127.0.0.1}"
  DB_PORT="${MYSQL_PORT:-3306}"
  DB_USER="${MYSQL_USER:-root}"
  DUMP_BIN="$(command -v mariadb-dump || command -v mysqldump)"
  DUMP_FILE="${BACKUP_DIR}/vpn_admin-${TS}.sql.gz"
  DUMP_TMP="${DUMP_FILE}.tmp"
  CNF_TMP="$(mktemp)"
  chmod 600 "$CNF_TMP"
  {
    echo "[client]"
    echo "host=${DB_HOST}"
    echo "port=${DB_PORT}"
    echo "user=${DB_USER}"
    if [[ -n "${MYSQL_PASSWORD:-}" ]]; then
      ESC_PASS="${MYSQL_PASSWORD//\\/\\\\}"
      ESC_PASS="${ESC_PASS//\"/\\\"}"
      echo "password=\"${ESC_PASS}\""
    fi
  } > "$CNF_TMP"
  "$DUMP_BIN" --defaults-extra-file="$CNF_TMP" --single-transaction --quick --routines "$DB_NAME" | gzip -9 > "$DUMP_TMP"
  chmod 600 "$DUMP_TMP"
  gzip -t "$DUMP_TMP"
  mv -f "$DUMP_TMP" "$DUMP_FILE"
  DUMP_TMP=""
  SIZE_BYTES="$(wc -c < "$DUMP_FILE" | tr -d ' ')"
  echo "[backup-db] MariaDB dump OK: $(basename "$DUMP_FILE") (${SIZE_BYTES} bytes)"
fi

# Include all state (including new document types and attachments).
[[ -d "$DATA_DIR" && "$DATA_DIR" != "/" ]] || { echo "Invalid DATA_DIR" >&2; exit 1; }
case "$(cd "$BACKUP_DIR" && pwd -P)/" in
  "$(cd "$DATA_DIR" && pwd -P)/"*) echo "Backup must be outside DATA_DIR" >&2; exit 1 ;;
esac
  JSON_ARCHIVE="${BACKUP_DIR}/vpn_json-${TS}.tar.gz"
  JSON_TMP="${JSON_ARCHIVE}.tmp"
  tar -czf "$JSON_TMP" -C "$DATA_DIR" .
  chmod 600 "$JSON_TMP"
  gzip -t "$JSON_TMP"
  mv -f "$JSON_TMP" "$JSON_ARCHIVE"
  JSON_TMP=""
  echo "[backup-db] JSON archive OK: $(basename "$JSON_ARCHIVE")"

[[ "$KEEP_COPIES" =~ ^[1-9][0-9]*$ ]] || exit 1
python3 - "$BACKUP_DIR" "$KEEP_COPIES" <<'ROTATE'
import pathlib, sys
for pattern in ("vpn_admin-*.sql.gz", "vpn_json-*.tar.gz"):
    for old in sorted(pathlib.Path(sys.argv[1]).glob(pattern), reverse=True)[int(sys.argv[2]):]:
        old.unlink()
ROTATE
