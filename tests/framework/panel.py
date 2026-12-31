"""Запуск настоящего бэкенда панели (tsx src/index.ts) во временной папке данных."""
from __future__ import annotations

import os
import signal
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Dict, Optional

import allure
import requests

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"

ADMIN_USER = "qa-admin"
ADMIN_PASSWORD = "qa-password-123"
BOT_TOKEN = "123456:QA-test-bot-token"
WEBHOOK_SECRET = "qa-webhook-secret"
ADMIN_TG_ID = 777000


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class PanelProcess:
    def __init__(self, telegram_base: str, extra_env: Optional[Dict[str, str]] = None) -> None:
        self.data_dir = Path(tempfile.mkdtemp(prefix="vpn-qa-"))
        self.port = _free_port()
        self.log_path = self.data_dir / "panel.log"
        self._proc: Optional[subprocess.Popen] = None
        self._env = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": os.environ.get("HOME", ""),
            "DOTENV_CONFIG_PATH": str(self.data_dir / "no.env"),
            "DATA_PATH": str(self.data_dir / "data.json"),
            "PANEL_SETTINGS_PATH": str(self.data_dir / "panel_settings.json"),
            "PANEL_SECRETS_PATH": str(self.data_dir / "panel_secrets.json"),
            "QA_REPORT_DIR": str(self.data_dir / "qa-report"),
            "PORT": str(self.port),
            "ADMIN_USER": ADMIN_USER,
            "ADMIN_PASSWORD": ADMIN_PASSWORD,
            "SESSION_SECRET": "qa-session-secret-0123456789abcdef",
            "APP_SECRET": "qa-app-secret-0123456789abcdef",
            "COOKIE_SECURE": "0",
            "LOGIN_2FA_DISABLED": "1",
            "FRONTEND_ORIGIN": "http://127.0.0.1:5173",
            "PANEL_TEST_HOOKS": "1",
            "TELEGRAM_API_BASE": telegram_base,
            "TELEGRAM_BOT_TOKEN": BOT_TOKEN,
            "TELEGRAM_WEBHOOK_SECRET": WEBHOOK_SECRET,
            "TELEGRAM_ADMIN_IDS": str(ADMIN_TG_ID),
            "TZ": "Europe/Moscow",
        }
        self._env.update(extra_env or {})

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self) -> None:
        with allure.step(f"Запустить панель на :{self.port}"):
            log = open(self.log_path, "ab")
            self._proc = subprocess.Popen(
                [str(BACKEND_DIR / "node_modules" / ".bin" / "tsx"), "src/index.ts"],
                cwd=str(BACKEND_DIR),
                env=self._env,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            self._wait_healthy()

    def _wait_healthy(self, timeout: float = 60.0) -> None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self._proc is not None and self._proc.poll() is not None:
                raise RuntimeError(f"Панель упала при старте:\n{self.log_tail()}")
            try:
                if requests.get(f"{self.base_url}/api/health", timeout=1).ok:
                    return
            except requests.RequestException:
                pass
            time.sleep(0.2)
        raise RuntimeError(f"Панель не ответила за {timeout}s:\n{self.log_tail()}")

    def stop(self) -> None:
        if self._proc is None:
            return
        with allure.step("Остановить панель"):
            try:
                os.killpg(self._proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                self._proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(self._proc.pid, signal.SIGKILL)
                self._proc.wait(timeout=5)
            self._proc = None

    def restart(self) -> None:
        with allure.step("Перезапустить процесс панели (все кеши в памяти теряются)"):
            self.stop()
            self.start()

    def env(self, key: str) -> str:
        return self._env.get(key, "")

    def set_env(self, **values: str) -> None:
        """Меняет окружение; применяется при следующем start()."""
        self._env.update(values)

    def run_script(self, name: str, *args: str) -> "subprocess.CompletedProcess[str]":
        """Скрипт из backend/scripts с тем же окружением, что у панели (как на проде при остановленном API)."""
        with allure.step(f"Скрипт {name} {' '.join(args)}"):
            res = subprocess.run(
                [str(BACKEND_DIR / "node_modules" / ".bin" / "tsx"), f"scripts/{name}.ts", *args],
                cwd=str(BACKEND_DIR),
                env=self._env,
                capture_output=True,
                text=True,
                timeout=600,
            )
            allure.attach(
                f"exit {res.returncode}\n\nstdout:\n{res.stdout}\n\nstderr:\n{res.stderr}",
                f"{name}.log",
                allure.attachment_type.TEXT,
            )
            return res

    def log_tail(self, lines: int = 80) -> str:
        if not self.log_path.exists():
            return ""
        return "\n".join(self.log_path.read_text("utf-8", "replace").splitlines()[-lines:])
