"""The contract of the shared module teilen a second time, for a **shared vault** (no owner): the contract tests read
one adapter per run (``NEXTEILEN_ADAPTER``), and ``tests/nexteilen_adapter.py`` takes the personal vault. This runs
``tests/nexteilen`` with ``tests/nexteilen_adapter_shared.py`` in a process of its own (its own empty data folder), so
that every full run and CI prove both forms."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def test_the_contract_holds_for_a_shared_vault_too() -> None:
    environment = {key: value for key, value in os.environ.items() if not key.startswith(("PYTEST_", "NEXPAPER_"))}
    environment["NEXTEILEN_ADAPTER"] = str(BACKEND / "tests" / "nexteilen_adapter_shared.py")
    run = subprocess.run(
        [sys.executable, "-m", "pytest", "tests/nexteilen", "-q", "-p", "no:cacheprovider", "-p", "no:xdist",
         "-W", "ignore::DeprecationWarning"],
        cwd=BACKEND, env=environment, capture_output=True, text=True, timeout=600, check=False)
    assert run.returncode == 0, run.stdout[-4000:] + run.stderr[-2000:]
    assert " passed" in run.stdout and "failed" not in run.stdout
