"""nexteilen contract tests, the second form: a **shared vault** without an owner (``has_owner`` false, teilen 0.1.1).

The role "owner" is the operator, who makes a shared vault and manages it alone at first (``vaults.create_shared``);
everything else as in ``nexteilen_adapter.py``. The last person with ``manage`` stays while others are in it, and the
only person in a shared vault stays too (``share_alone``: a shared vault goes by "Delete vault", never by being left).
Run with ``NEXTEILEN_ADAPTER=tests/nexteilen_adapter_shared.py pytest tests/nexteilen``
(``tests/test_teilen_shared_contract.py`` does it in every full run).
"""

from __future__ import annotations

import importlib.util
import itertools
from pathlib import Path
from typing import Any

_spec = importlib.util.spec_from_file_location("nexteilen_adapter_owned", Path(__file__).with_name(
    "nexteilen_adapter.py"))
assert _spec is not None and _spec.loader is not None
_owned = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_owned)
_names = itertools.count()


class Adapter(_owned.Adapter):  # type: ignore[name-defined, misc]
    has_owner = False

    def thing(self) -> tuple[str, Any]:
        from app.db import SessionLocal
        from app.models import Account
        from app.services import vaults

        with SessionLocal() as db:
            operator = db.get(Account, self.ids["owner"])
            assert operator is not None
            made = vaults.create_shared(db, operator, f"Family {next(_names)}", "home")
            return "vault", made.id
