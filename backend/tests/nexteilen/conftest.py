"""Loads the app's adapter (``backend/tests/nexteilen_adapter.py``, or the file named by ``NEXTEILEN_ADAPTER``) and
gives every contract test a fresh app. Copied unchanged into every app."""

from __future__ import annotations

import importlib
import importlib.util
import os
import sys
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

# Imported by name after the path is set: a plain import statement here would sit below code.
contract = importlib.import_module("teilen_contract")


def _adapter_module() -> ModuleType:
    path = Path(os.environ.get("NEXTEILEN_ADAPTER") or HERE.parent / "nexteilen_adapter.py")
    if not path.is_file():
        raise RuntimeError(
            f"the contract tests need the app's adapter at {path} (template: tests-fuer-apps/adapter_template.py)"
        )
    spec = importlib.util.spec_from_file_location("nexteilen_adapter", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["nexteilen_adapter"] = module
    spec.loader.exec_module(module)
    return module


ADAPTER = _adapter_module()


@pytest.fixture
def app() -> Iterator[Any]:
    adapter = ADAPTER.Adapter()
    adapter.start()
    try:
        yield adapter
    finally:
        adapter.stop()


@pytest.fixture
def owner(app: Any) -> Any:
    return app.client("owner")


@pytest.fixture
def friend(app: Any) -> Any:
    return app.client("friend")


@pytest.fixture
def other(app: Any) -> Any:
    return app.client("other")


@pytest.fixture
def anonymous(app: Any) -> Any:
    return app.client("anonymous")
