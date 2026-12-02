"""nexteilen contract tests: nexpaper's adapter (copied once from the module's template, now nexpaper's file).

The contract tests in ``backend/tests/nexteilen/`` run the module inside nexpaper: its configuration
(``app/services/teilen_store.py``), its routes under ``/api/sharing`` (a signed-in browser) and ``/api/app/1/sharing``
(a device's key from the module geraete), a vault as the thing (``read``/``edit``/``manage``, no guest link: decision
7), the vaults of ``GET /api/v1/vaults`` as what a person sees. The database is the one of the test session
(``tests/conftest.py`` empties it before every test).

This adapter takes the **personal vault** of the role "owner": a thing with an owner. The second form, a **shared
vault** without an owner (made by the operator, who manages it alone at first), runs the same contract through
``tests/nexteilen_adapter_shared.py`` (``NEXTEILEN_ADAPTER``, started by ``tests/test_teilen_shared_contract.py``).
"""

from __future__ import annotations

import itertools
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from teilen_contract import StandardAdapter

ROLES = ("owner", "friend", "other")
_runs = itertools.count()
BASE = "https://paper.example.com"


class Adapter(StandardAdapter):
    package = "app.vendor.nexteilen"
    post_package = "app.vendor.nexpost"
    prefix = "/api/sharing"
    app_prefix: str | None = "/api/app/1/sharing"
    hello: str | None = "/api/app/1/hello"
    has_owner = True
    # Since 0.1.3: the page's sources hold every word people read about sharing (the mails of the server are the
    # module's own, the guide is the README).
    words_places: tuple[str, ...] = ("frontend/src",)
    old_words_kept: tuple[tuple[str, str, str], ...] = ()

    def start(self) -> None:
        from app import clock
        from app.db import SessionLocal
        from app.models import MEMBER, OPERATOR, Account
        from app.services import settings_service, teilen_store
        from app.vendor.nexkonten.brake import BRAKE
        from tests.conftest import make_account

        teilen_store.configure()
        BRAKE.forget()
        self.ids: dict[str, int] = {}
        self.clients: list[Any] = []
        run = next(_runs)
        with SessionLocal() as db:
            # A mail server in the settings: the module's mail goes into the outbox (``catch_mail`` keeps it).
            settings_service.save(db, {"smtp_host": "mail.example.com", "smtp_from": "paper@example.com",
                                       "public_url": BASE})
        for role in ROLES:
            row = make_account(f"teilen{run}{role}", OPERATOR if role == "owner" else MEMBER)
            with SessionLocal() as db:
                found = db.get(Account, row.id)
                assert found is not None
                found.display_name = f"{role.capitalize()} {run}"
                found.email = f"{role}{run}@example.com"
                found.email_confirmed_at = clock.now()
                db.commit()
            self.ids[role] = row.id

    def stop(self) -> None:
        for found in self.clients:
            found.close()

    def client(self, role: str) -> Any:
        from fastapi.testclient import TestClient

        from app.db import SessionLocal
        from app.main import app
        from app.models import Account
        from tests.conftest import new_client

        if role not in self.ids:
            made = TestClient(app, base_url="http://testserver")
        else:
            with SessionLocal() as db:
                row = db.get(Account, self.ids[role])
                assert row is not None
                db.expunge(row)
            made = new_client(row)
        self.clients.append(made)
        return made

    def device(self, role: str) -> Any:
        from fastapi.testclient import TestClient

        from app.main import app

        browser = self.client(role)
        shown = browser.post("/api/v1/app-pairing", json={"address": "http://testserver"})
        assert shown.status_code == 201, shown.text
        phone = TestClient(app, base_url="http://testserver")
        paired = phone.post("/api/app/1/pairing/code", json={"code": shown.json()["code"], "device_name": "iPhone"},
                            headers={"X-Nex-App": "nexpaper-ios/2.0.0 (iPhone 16; iOS 26.1)"})
        assert paired.status_code == 200, paired.text
        phone.headers["Authorization"] = f"Bearer {paired.json()['key']}"
        self.clients.append(phone)
        return phone

    def account_id(self, role: str) -> Any:
        return self.ids[role]

    def address(self, role: str) -> str:
        from app.db import SessionLocal
        from app.models import Account

        with SessionLocal() as db:
            row = db.get(Account, self.ids[role])
            assert row is not None
            return row.email

    def thing(self) -> tuple[str, Any]:
        """The owner's personal vault (made with the account; one per person). A person has only one, so a test that
        asks for a further new thing (the mail of a share, since 0.1.3) gets the personal vault of a new account, which
        the role "owner" manages as well (P1: another manager of a personal vault shares it too)."""
        from sqlalchemy import select

        from app.db import SessionLocal
        from app.models import MANAGE, Vault, VaultMember
        from tests.conftest import make_account

        self.things = getattr(self, "things", 0) + 1
        whose = self.ids["owner"]
        if self.things > 1:
            whose = make_account(f"teilen{next(_runs)}more").id
        with SessionLocal() as db:
            found = db.scalar(select(Vault.id).where(Vault.personal_of == whose))
            assert found is not None
            if whose != self.ids["owner"]:
                db.add(VaultMember(vault_id=found, user_id=self.ids["owner"], right=MANAGE))
                db.commit()
        return "vault", found

    def sees(self, role: str, kind: str, thing_id: Any) -> bool:
        answer = self.client(role).get("/api/v1/vaults")
        assert answer.status_code == 200, answer.text
        return any(str(vault["id"]) == str(thing_id) for vault in answer.json())

    def guest_opens(self, url: str) -> bool:
        return False

    def allow_guest_links(self, allowed: bool) -> None:
        return None

    def switch_share_mail(self, role: str, on: bool) -> None:
        """As on My account › Notifications: ``PUT /api/v1/me/reminders`` with ``share_mail`` alone."""
        answer = self.client(role).put("/api/v1/me/reminders", json={"share_mail": on})
        assert answer.status_code == 200, answer.text
        assert answer.json()["share_mail"] is on

    def block(self, role: str) -> None:
        from app import clock
        from app.db import SessionLocal
        from app.models import Account

        with SessionLocal() as db:
            row = db.get(Account, self.ids[role])
            assert row is not None
            row.blocked_at = clock.now()
            db.commit()

    @contextmanager
    def store(self) -> Iterator[Any]:
        from app.db import SessionLocal
        from app.services.teilen_store import TeilenStore

        with SessionLocal() as db:
            yield TeilenStore(db, base=BASE)
