"""Sharing a vault through the shared module teilen (``services/teilen_store.py``), beyond its contract
(``tests/nexteilen``): what is nexpaper's own.

- **The vaults of before, unchanged:** the levels in ``vault_members`` were always ``read``/``edit``/``manage``, the
  module's names (T2: nexpaper keeps its values), so no row is turned over; members written the way 1.14.3 wrote them
  (its routes, and straight into the table) read the same on the module's routes and on ``/api/v1``.
- **The published iPhone app** (``/api/v1`` only): ``GET /api/v1/vaults`` keeps its form, its feed still hears
  ``vault_refresh`` and ``vault_lost`` when the module shares or takes back; ``hello.features`` names ``shares``.
- **Personal vaults** keep their person: the owner is never a share, never removed, never leaves; another manager of a
  personal vault shares it too.
- **Shared vaults** keep a manager, and their only person stays (``share_alone``).
- **No guest link** for a vault (decision 7) and nothing of the document links (T9) on the module's routes.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app import clock
from app.db import SessionLocal
from app.models import MEMBER, OPERATOR, Account, Vault, VaultMember
from app.services import settings_service, vaults

from .conftest import make_account, new_client
from .papers import add_document


def _own_vault(account_id: int) -> int:
    with SessionLocal() as db:
        found = db.scalar(select(Vault.id).where(Vault.personal_of == account_id))
    assert found is not None
    return found


def _named(name: str, role: str = MEMBER) -> Account:
    row = make_account(name, role)
    with SessionLocal() as db:
        found = db.get(Account, row.id)
        assert found is not None
        found.display_name = name.capitalize()
        found.email = f"{name}@example.com"
        found.email_confirmed_at = clock.now()
        db.commit()
    return row


@pytest.fixture
def family() -> Iterator[dict[str, TestClient | Account]]:
    olga = _named("olga", OPERATOR)
    finn = _named("finn")
    mia = _named("mia")
    with new_client(olga) as o, new_client(finn) as f, new_client(mia) as m:
        yield {"olga": olga, "finn": finn, "mia": mia, "o": o, "f": f, "m": m}


def _members(vault_id: int) -> dict[int, str]:
    with SessionLocal() as db:
        return dict(db.execute(select(VaultMember.user_id, VaultMember.right)
                               .where(VaultMember.vault_id == vault_id)).all())


def _levels(answer: dict) -> dict[int, str]:
    return {row["person"]["id"]: row["level"] for row in answer["people"]}


# --- The vaults of before -------------------------------------------------------------------------------------------


def test_members_written_by_the_routes_of_before_read_the_same_on_the_module_s_routes(family: dict) -> None:
    olga, finn, mia = family["olga"], family["finn"], family["mia"]
    shared = family["o"].post("/api/v1/vaults", json={"name": "Haushalt", "icon": "home"})
    assert shared.status_code == 201, shared.text
    vault_id = shared.json()["id"]
    # As 1.14.3's page saved them: all at once on the old route.
    old = family["o"].put(f"/api/v1/vaults/{vault_id}/members", json={"members": [
        {"user_id": olga.id, "right": "manage"}, {"user_id": finn.id, "right": "edit"},
        {"user_id": mia.id, "right": "read"}]})
    assert old.status_code == 200, old.text
    before = _members(vault_id)
    answer = family["o"].get(f"/api/sharing/vault/{vault_id}")
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body["owner"] is None and body["levels"] == ["read", "edit", "manage"]
    assert _levels(body) == {olga.id: "manage", finn.id: "edit", mia.id: "read"}
    assert body["me"]["level"] == "manage" and body["guest"]["offered"] is False
    # Reading changed nothing, and the old route still says the same.
    assert _members(vault_id) == before
    listed = {v["id"]: v for v in family["o"].get("/api/v1/vaults").json()}[vault_id]
    assert {m["user_id"]: m["right"] for m in listed["members"]} == before


def test_rows_as_1_14_3_stored_them_are_taken_as_they_are(family: dict) -> None:
    """Straight into the table as the version before wrote it (also a blocked member): no row is turned over, the
    module reads the stored words, the blocked one is not named but still holds the vault."""
    olga, finn, mia = family["olga"], family["finn"], family["mia"]
    with SessionLocal() as db:
        operator = db.get(Account, olga.id)
        assert operator is not None
        vault = vaults.create_shared(db, operator, "Praxis", "briefcase")
        vault_id = vault.id
        db.execute(text("INSERT INTO vault_members (vault_id, user_id, \"right\") VALUES (:v, :f, 'manage'), "
                        "(:v, :m, 'edit')"), {"v": vault_id, "f": finn.id, "m": mia.id})
        blocked = db.get(Account, mia.id)
        assert blocked is not None
        blocked.blocked_at = clock.now()
        db.commit()
    before = _members(vault_id)
    body = family["o"].get(f"/api/sharing/vault/{vault_id}").json()
    assert _levels(body) == {olga.id: "manage", finn.id: "manage"}
    assert _members(vault_id) == before == {olga.id: "manage", finn.id: "manage", mia.id: "edit"}


# --- The published iPhone app ---------------------------------------------------------------------------------------


def test_hello_names_shares() -> None:
    from app.main import app

    with TestClient(app, base_url="http://testserver") as program:
        hello = program.get("/api/app/1/hello")
    assert hello.status_code == 200 and "shares" in hello.json()["features"]


def _feed(client: TestClient, since: int) -> tuple[list[dict], int]:
    answer = client.get("/api/v1/changes", params={"since": since})
    assert answer.status_code == 200, answer.text
    return answer.json()["items"], answer.json()["next"]


def test_the_feed_of_api_v1_hears_a_share_and_its_end(family: dict) -> None:
    olga, finn = family["olga"], family["finn"]
    vault_id = _own_vault(olga.id)
    # Finn's app holds something already (a program that starts from 0 gets no markers): a document of his own.
    add_document(_own_vault(finn.id), finn, "Strom", content=None)
    _items, since = _feed(family["f"], 0)
    assert since > 0
    shared = family["o"].put(f"/api/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "edit"})
    assert shared.status_code == 200, shared.text
    items, since = _feed(family["f"], since)
    assert [(i["type"], i["vault_id"]) for i in items] == [("vault_refresh", vault_id)]
    listed = {v["id"]: v for v in family["f"].get("/api/v1/vaults").json()}
    assert listed[vault_id]["my_right"] == "edit" and listed[vault_id]["personal_of"] == olga.id
    taken = family["o"].delete(f"/api/sharing/vault/{vault_id}/people/{finn.id}")
    assert taken.status_code == 200, taken.text
    items, _since = _feed(family["f"], since)
    assert [(i["type"], i["vault_id"]) for i in items] == [("vault_lost", vault_id)]
    assert vault_id not in {v["id"] for v in family["f"].get("/api/v1/vaults").json()}


def test_a_device_still_changes_no_rights_on_the_routes_of_api_v1(family: dict) -> None:
    """The old routes stay for the browser only; a device shares on the module's ``/api/app/1/sharing``."""
    from app.main import app

    olga, finn = family["olga"], family["finn"]
    vault_id = _own_vault(olga.id)
    shown = family["o"].post("/api/v1/app-pairing", json={"address": "http://testserver"}).json()
    with TestClient(app, base_url="http://testserver") as phone:
        key = phone.post("/api/app/1/pairing/code", json={"code": shown["code"], "device_name": "iPhone"}).json()["key"]
        phone.headers["Authorization"] = f"Bearer {key}"
        old = phone.put(f"/api/v1/vaults/{vault_id}/members/{finn.id}", json={"right": "read"})
        assert old.status_code == 403 and old.json()["detail"]["code"] == "browser_only"
        new = phone.put(f"/api/app/1/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "read"})
        assert new.status_code == 200, new.text
        # A device does not reach the page's routes, nor the page the device's.
        assert phone.get(f"/api/sharing/vault/{vault_id}").status_code == 403
    assert family["o"].get(f"/api/app/1/sharing/vault/{vault_id}").status_code == 401
    assert _members(vault_id)[finn.id] == "read"


# --- Personal vaults ------------------------------------------------------------------------------------------------


def test_a_personal_vault_keeps_its_person(family: dict) -> None:
    olga, finn, mia = family["olga"], family["finn"], family["mia"]
    vault_id = _own_vault(finn.id)
    body = family["f"].get(f"/api/sharing/vault/{vault_id}").json()
    assert body["owner"]["id"] == finn.id and body["owner"]["name"] == "Finn" and body["people"] == []
    assert body["thing"]["name"] == "Finn" and body["me"] == {
        "id": finn.id, "level": "owner", "operator": False, "may_leave": False, "leave_refused": "share_owner"}
    # The owner's own row stays in the table and is no share.
    assert family["f"].put(f"/api/sharing/vault/{vault_id}/people/{mia.id}", json={"level": "manage"}).status_code == 200
    assert _levels(family["f"].get(f"/api/sharing/vault/{vault_id}").json()) == {mia.id: "manage"}
    # Another manager of a personal vault shares it, but never touches its person.
    assert family["m"].put(f"/api/sharing/vault/{vault_id}/people/{olga.id}", json={"level": "read"}).status_code == 200
    refused = family["m"].delete(f"/api/sharing/vault/{vault_id}/people/{finn.id}")
    assert refused.status_code == 422 and refused.json()["detail"]["code"] == "share_owner"
    refused = family["m"].put(f"/api/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "read"})
    assert refused.status_code == 422 and refused.json()["detail"]["code"] == "share_owner"
    assert family["f"].delete(f"/api/sharing/vault/{vault_id}/people/{finn.id}").status_code == 422
    assert _members(vault_id) == {finn.id: "manage", mia.id: "manage", olga.id: "read"}
    # Nobody else learns of a personal vault (the operator neither).
    with new_client(make_account("noor")) as noor:
        assert noor.get(f"/api/sharing/vault/{vault_id}").status_code == 404


def test_a_reader_neither_sees_who_else_has_it_nor_shares_but_leaves(family: dict) -> None:
    olga, finn, mia = family["olga"], family["finn"], family["mia"]
    vault_id = _own_vault(olga.id)
    family["o"].put(f"/api/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "edit"})
    seen = family["f"].get(f"/api/sharing/vault/{vault_id}")
    assert seen.status_code == 403 and seen.json()["detail"]["code"] == "share_not_allowed"
    assert family["f"].put(f"/api/sharing/vault/{vault_id}/people/{mia.id}", json={"level": "read"}).status_code == 403
    assert family["f"].delete(f"/api/sharing/vault/{vault_id}/people/{finn.id}").status_code == 204
    assert finn.id not in _members(vault_id)


# --- Shared vaults --------------------------------------------------------------------------------------------------


def test_a_shared_vault_keeps_a_manager_and_its_only_person(family: dict) -> None:
    olga, finn = family["olga"], family["finn"]
    with SessionLocal() as db:
        operator = db.get(Account, olga.id)
        assert operator is not None
        vault_id = vaults.create_shared(db, operator, "Verein", "folder").id
    alone = family["o"].get(f"/api/sharing/vault/{vault_id}").json()["me"]
    assert alone["may_leave"] is False and alone["leave_refused"] == "share_alone"
    refused = family["o"].delete(f"/api/sharing/vault/{vault_id}/people/{olga.id}")
    assert refused.status_code == 409 and refused.json()["detail"]["code"] == "share_alone"
    family["o"].put(f"/api/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "read"})
    refused = family["o"].delete(f"/api/sharing/vault/{vault_id}/people/{olga.id}")
    assert refused.status_code == 409 and refused.json()["detail"]["code"] == "share_last_manager"
    family["o"].put(f"/api/sharing/vault/{vault_id}/people/{finn.id}", json={"level": "manage"})
    assert family["o"].delete(f"/api/sharing/vault/{vault_id}/people/{olga.id}").status_code == 204
    assert _members(vault_id) == {finn.id: "manage"}


# --- Neither guest links nor the document's links -------------------------------------------------------------------


def test_a_vault_has_no_guest_link_even_when_links_are_allowed(family: dict) -> None:
    with SessionLocal() as db:
        settings_service.save(db, {"links_allowed": True})
    vault_id = _own_vault(family["olga"].id)
    refused = family["o"].put(f"/api/sharing/vault/{vault_id}/guest-link", json={"expires_on": None})
    assert refused.status_code == 409 and refused.json()["detail"]["code"] == "share_guest_not_offered"
    assert family["o"].get(f"/api/sharing/vault/{vault_id}").json()["guest"] == {
        "offered": False, "allowed": False, "link": None}
    # Another kind (a document) is nothing the module knows here: its links stay nexpaper's own.
    assert family["o"].get("/api/sharing/document/1").status_code == 404
