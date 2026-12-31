"""Режим хранения панели в тестах: QA_STORAGE_MODE=json|mysql (документы целиком)."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Dict

TESTS_DIR = Path(__file__).resolve().parents[1]


def load_env_test() -> Dict[str, str]:
    path = TESTS_DIR / ".env.test"
    out: Dict[str, str] = {}
    if not path.exists():
        return out
    for line in path.read_text("utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        out[key.strip()] = value.strip()
    return out


def storage_env() -> Dict[str, str]:
    env: Dict[str, str] = {}
    storage_mode = os.environ.get("QA_STORAGE_MODE", "json")
    env["STORAGE_MODE"] = storage_mode
    if storage_mode != "json":
        creds = load_env_test()
        for key in ("MYSQL_HOST", "MYSQL_PORT", "MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_DATABASE"):
            val = os.environ.get(key) or creds.get(key)
            if not val:
                raise RuntimeError(f"tests/.env.test или env: нет {key} для режима {storage_mode}")
            env[key] = val
        if not env["MYSQL_DATABASE"].endswith("_test"):
            raise RuntimeError("Тесты работают только с базой *_test")
    return env
