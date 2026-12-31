#!/bin/bash
# Ручной переход на MySQL после нескольких дней STORAGE_MODE=dual.
# Не запускать, пока сверка checksum в логе API стабильно ok.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "нет $ENV_FILE" >&2
  exit 1
fi
echo "Останавливаю vpn-admin-api"
systemctl stop vpn-admin-api
cd "$ROOT"
sudo -u vpnadm npx tsx scripts/import-json-documents.ts
sudo -u vpnadm npx tsx scripts/verify-json-documents.ts
if grep -q '^STORAGE_MODE=' "$ENV_FILE"; then
  sed -i 's/^STORAGE_MODE=.*/STORAGE_MODE=mysql/' "$ENV_FILE"
else
  printf '\nSTORAGE_MODE=mysql\n' >> "$ENV_FILE"
fi
systemctl start vpn-admin-api
echo "STORAGE_MODE=mysql. Откат: STORAGE_MODE=json и systemctl restart vpn-admin-api"
