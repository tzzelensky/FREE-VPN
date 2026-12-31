from __future__ import annotations

import itertools
import os
import subprocess
from pathlib import Path
from typing import Callable, Dict, Iterator

import allure
import pytest

from framework.api import ApiClient
from framework.fake_telegram import FakeTelegram
from framework.panel import ADMIN_PASSWORD, ADMIN_USER, BOT_TOKEN, REPO_ROOT, PanelProcess
from framework.steps.common import reset_panel
from framework.telegram_user import TelegramUser

from framework.storage import storage_env
from framework.testdb import TestDb


def _git_commit() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=REPO_ROOT, stderr=subprocess.DEVNULL, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def pytest_sessionstart(session: pytest.Session) -> None:
    results = Path(session.config.getoption("--alluredir") or "allure-results")
    results.mkdir(parents=True, exist_ok=True)
    env = storage_env()
    (results / "environment.properties").write_text(
        "\n".join(
            [
                f"storage_mode={env['STORAGE_MODE']}",
                f"commit={_git_commit()}",
            ]
        ),
        "utf-8",
    )


@pytest.fixture(scope="session")
def fake_tg() -> Iterator[FakeTelegram]:
    tg = FakeTelegram().start()
    yield tg
    tg.stop()


@pytest.fixture(scope="session")
def panel(fake_tg: FakeTelegram) -> Iterator[PanelProcess]:
    env = storage_env()
    if env["STORAGE_MODE"] != "json":
        conn = TestDb(env)
        conn.wipe()
        conn.close()
    proc = PanelProcess(fake_tg.base_url, env)
    proc.start()
    yield proc
    proc.stop()


@pytest.fixture(scope="session")
def admin(panel: PanelProcess) -> ApiClient:
    client = ApiClient(panel.base_url)
    client.login(ADMIN_USER, ADMIN_PASSWORD)
    return client


@pytest.fixture(autouse=True)
def clean_state(admin: ApiClient, fake_tg: FakeTelegram) -> None:
    allure.dynamic.label("storage_mode", os.environ.get("QA_STORAGE_MODE", "json"))
    reset_panel(admin)
    fake_tg.reset()


@pytest.fixture
def restart_panel(panel: PanelProcess, admin: ApiClient) -> Callable[[], None]:
    def _restart() -> None:
        panel.restart()
        admin.login(ADMIN_USER, ADMIN_PASSWORD)

    return _restart


_tg_ids = itertools.count(5_000_001)


@pytest.fixture
def tg_user() -> Callable[..., TelegramUser]:
    def _make(username: str = "", first_name: str = "Клиент") -> TelegramUser:
        uid = next(_tg_ids)
        return TelegramUser(id=uid, username=username or f"qa_user_{uid}", first_name=first_name, bot_token=BOT_TOKEN)

    return _make


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo) -> Iterator[None]:
    outcome = yield
    report = outcome.get_result()
    if report.when == "call" and report.failed:
        proc = item.funcargs.get("panel") if hasattr(item, "funcargs") else None
        if isinstance(proc, PanelProcess):
            allure.attach(proc.log_tail(200), "panel.log (хвост)", allure.attachment_type.TEXT)
