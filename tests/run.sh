#!/usr/bin/env bash
# Локальная регрессия. Для SQL укажите отдельную тестовую БД с суффиксом _test.
set -euo pipefail
cd "$(dirname "$0")"
[[ $# -eq 0 ]] || { echo "Запуск без аргументов" >&2; exit 2; }
if [[ ! -x .venv/bin/python3 ]]; then
  python3 -m venv .venv
fi
.venv/bin/python3 -m pip install -q -r requirements.txt
.venv/bin/python3 -m pytest
