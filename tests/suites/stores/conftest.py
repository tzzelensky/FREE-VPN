from __future__ import annotations

import os
from typing import Iterator, Optional

import pytest

from framework.storage import storage_env
from framework.testdb import TestDb


@pytest.fixture
def db() -> Iterator[Optional[TestDb]]:
    """Прямой доступ к MySQL только в прогонах QA_STORAGE_MODE=mysql (для отладки документов)."""
    if os.environ.get("QA_STORAGE_MODE", "json") != "mysql":
        yield None
        return
    conn = TestDb(storage_env())
    yield conn
    conn.close()
