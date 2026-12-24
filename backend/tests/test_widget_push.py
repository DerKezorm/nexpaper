"""The push to the app's widgets, nexpaper's part (``services/widget_push.py``): what its widgets draw, that every way it
can change is heard of, who is told, and that many documents at once cost few pushes. When and how often one goes, and
what happens when the relay refuses, is the shared module's (``tests/nexgeraete``, and its own tests)."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.config import get_settings
from app.db import SessionLocal
from app.models import Account
from app.services import changes, deadlines, geraete_store, jobs, widget_push
from app.services.widget_push import MANY, WIDGETS, picture

from .conftest import make_account, new_client
from .files import make_pdf
from .papers import add_document, own_vault, shared_vault
from .test_devices import bearer, pair, program

#: Long enough for the next push to the same account.
NEXT = WIDGETS.gap + WIDGETS.quiet


class Relay:
    """What went out to widgets."""

    def __init__(self) -> None:
        self.posts: list[dict[str, Any]] = []
        self.now = 1000.0

    def send(self, url: str, body: dict[str, Any]) -> int:
        if body.get("widget"):
            assert url.endswith("/v1/send")
            self.posts.append(body)
        return 200

    def after(self, seconds: float = NEXT) -> list[str]:
        """The tickets told once ``seconds`` have passed."""
        self.now += seconds
        self.posts.clear()
        WIDGETS.flush()
        return sorted(post["ticket"] for post in self.posts)


@pytest.fixture
def relay(monkeypatch: pytest.MonkeyPatch) -> Iterator[Relay]:
    found = Relay()
    monkeypatch.setattr(geraete_store, "SEND", found.send)
    monkeypatch.setattr(WIDGETS, "clock", lambda: found.now)
    widget_push.forget()
    yield found
    widget_push.forget()


class Home:
    """jule and tom share "Haushalt" (jule manages, tom edits); each has a browser, and jule's iPhone has widgets."""

    def __init__(self, operator: Account, relay: Relay) -> None:
        self.relay = relay
        self.jule, self.tom = make_account("jule"), make_account("tom")
        self.house = shared_vault("Haushalt", operator, (self.jule, "manage"), (self.tom, "edit"))
        self.jules, self.toms = new_client(self.jule), new_client(self.tom)
        self.phone = self.with_widgets(self.jules, "w-jule")
        with SessionLocal() as db:
            row = db.get(Account, self.jule.id)
            assert row is not None
            self.today = deadlines.today_of(row)
        relay.after()

    @staticmethod
    def with_widgets(browser: TestClient, ticket: str) -> TestClient:
        token, _uid = pair(browser)
        phone = program()
        phone.headers.update(bearer(token))
        assert phone.put("/api/app/1/widgets/push", json={"ticket": ticket}).status_code == 204
        return phone

    def day(self, ahead: int) -> str:
        return (self.today + timedelta(days=ahead)).isoformat()

    def add(self, title: str = "Strom", vault: int | None = None, **fields: Any) -> int:
        """A document of tom's, past the person's own step (the server put it there)."""
        fields.setdefault("status", "filed")
        return add_document(vault or self.house, self.tom, title, content=None, **fields)

    def picture(self) -> dict[str, Any]:
        with SessionLocal() as db:
            return picture(geraete_store.GeraeteStore(db), self.jule.id)


@pytest.fixture
def home(client: TestClient, operator: Account, relay: Relay) -> Iterator[Home]:
    found = Home(operator, relay)
    yield found
    for one in (found.jules, found.toms, found.phone):
        one.close()


def ok(answer: Any) -> Any:
    assert answer.is_success, answer.text
    return answer


def test_the_way_is_named_only_while_there_is_a_relay(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    for address, named in (("https://relay.example", True), ("", False)):
        monkeypatch.setattr(get_settings(), "push_relay", address)
        features = client.get("/api/app/1/hello").json()["features"]
        assert "shares" in features and ("widget_push" in features) is named


def test_every_way_a_deadline_or_the_inbox_changes_is_told(home: Home, operator: Account) -> None:
    toms, jules, relay = home.toms, home.jules, home.relay
    ids: dict[str, int] = {}
    path = "/api/v1/documents"

    def bring() -> None:
        ok(toms.post(path, params={"vault_id": home.house},
                     files={"file": ("Brief.pdf", make_pdf(("Rechnung der Stadtwerke",)), "application/pdf")}))

    def new_deadline() -> None:
        ids["bill"] = home.add("Strom", dates=[("due", home.today + timedelta(days=3))], amount=8420)

    def patch(name: str, **fields: Any) -> Callable[[], None]:
        return lambda: ok(toms.patch(f"{path}/{ids[name]}", json=fields)) and None

    def paper() -> None:
        ids["paper"] = home.add("Zeugnis", status="inbox")

    def rename_sender() -> None:
        listed = jules.get("/api/v1/order/senders").json()["items"]
        [sender] = [one for one in listed if one["name"] == "Schule"]
        ok(jules.patch(f"/api/v1/senders/{sender['id']}", json={"name": "Grundschule"}))

    def shared_alone() -> None:
        ids["toms"] = add_document(own_vault(home.tom), home.tom, "Toms Vertrag", content=None, status="filed",
                                   dates=[("due", home.today)])
        ok(toms.put(f"{path}/{ids['toms']}/shares/{home.jule.id}", json={"right": "edit"}))

    def by_rule_of_time() -> None:
        """The server itself moves the end of a contract on (nobody's hand)."""
        with SessionLocal() as db:
            assert deadlines.renew_due(db, home.today + timedelta(days=5)) == 1

    def contract() -> None:
        ids["contract"] = home.add("Mobilfunk", dates=[("contract_end", home.today + timedelta(days=4))])
        ok(toms.patch(f"{path}/{ids['contract']}", json={"dates": [
            {"kind": "contract_end", "date": home.day(4), "renew_months": 12}]}))

    def date(kind: str, way: str, verb: str = "post", who: TestClient = toms, **body: Any) -> Callable[[], None]:
        def run() -> None:
            ok(who.request(verb, f"{path}/{ids['bill']}/dates/{kind}/{way}", json=body or None))
        return run

    steps: list[tuple[str, Callable[[], None]]] = [
        ("a file comes in", bring),
        ("a new deadline", new_deadline),
        ("its title", patch("bill", title="Stromrechnung")),
        ("its amount", patch("bill", amount=9000)),
        ("its day", patch("bill", dates=[{"kind": "due", "date": home.day(2)}])),
        ("paid", date("due", "done")),
        ("open again", date("due", "done", "delete")),
        ("later, for oneself", date("due", "snooze", "put", jules, days=3)),
        ("later no more", date("due", "snooze", "delete", jules)),
        ("a contract", contract),
        ("renewed by itself", by_rule_of_time),
        ("a paper in the inbox", paper),
        ("its sender", patch("paper", sender="Schule")),
        ("the sender's name", rename_sender),
        ("filed", patch("paper", status="filed")),
        ("back into the inbox", patch("paper", status="inbox")),
        ("filed with others", lambda: ok(toms.post("/api/v1/inbox/file", json={"ids": [ids["paper"]]})) and None),
        ("in the trash", lambda: ok(toms.delete(f"{path}/{ids['bill']}")) and None),
        ("out of the trash", lambda: ok(toms.post(f"{path}/{ids['bill']}/restore")) and None),
        ("many in the trash", lambda: ok(toms.post(f"{path}/bulk", json={"ids": [ids["bill"]], "action": "trash"}))
            and None),
        ("and back", lambda: ok(toms.post(f"{path}/{ids['bill']}/restore")) and None),
        ("moved where jule sees nothing", lambda: ok(toms.post(f"{path}/{ids['bill']}/move",
                                                               json={"vault_id": own_vault(home.tom)})) and None),
        ("and back to her", lambda: ok(toms.post(f"{path}/{ids['bill']}/move", json={"vault_id": home.house})) and None),
        ("shared alone", shared_alone),
        ("shared no more", lambda: ok(toms.delete(f"{path}/{ids['toms']}/shares/{home.jule.id}")) and None),
        ("only to read from now on", lambda: ok(new_client(operator).put(
            f"/api/v1/vaults/{home.house}/members/{home.jule.id}", json={"right": "read"})) and None),
        ("to change again", lambda: ok(new_client(operator).put(
            f"/api/v1/vaults/{home.house}/members/{home.jule.id}", json={"right": "edit"})) and None),
        ("out of the vault", lambda: ok(jules.post(f"/api/v1/vaults/{home.house}/leave")) and None),
    ]
    for name, step in steps:
        step()
        assert relay.after() == ["w-jule"], f"nobody was told of: {name}"
        assert all(set(post) == {"ticket", "widget", "collapse"} for post in relay.posts)


def test_only_what_a_widget_draws_counts(home: Home) -> None:
    bill = home.add("Strom", dates=[("due", home.today + timedelta(days=3))])
    for number in range(widget_push.LINES + 1):
        home.add(f"Brief {number}", status="inbox")
    home.relay.after()
    oldest = home.jules.get("/api/v1/inbox", params={"sort": "old", "limit": 1}).json()["items"][0]["id"]
    path = f"/api/v1/documents/{bill}"
    ok(home.toms.post("/api/v1/documents", params={"vault_id": home.house},
                      files={"file": ("Brief.pdf", make_pdf(("Rechnung der Stadtwerke",)), "application/pdf")}))
    assert home.relay.after() == ["w-jule"]
    assert jobs.run_pending()
    assert home.relay.after() == [], "read, and nothing of it is drawn before it is filed"
    steps: dict[str, Callable[[], Any]] = {
        "a tag": lambda: home.toms.patch(path, json={"tags": ["Haus"]}),
        "a note": lambda: home.toms.post(f"{path}/notes", json={"text": "Ablage im Keller"}),
        "a deadline far off": lambda: home.toms.patch(path, json={"dates": [
            {"kind": "due", "date": home.day(3)}, {"kind": "warranty_end", "date": home.day(200)}]}),
        "until when it is kept": lambda: home.toms.patch(path, json={"dates": [
            {"kind": "due", "date": home.day(3)}, {"kind": "keep_until", "date": home.day(4)}]}),
        "a line below the last one": lambda: home.toms.patch(f"/api/v1/documents/{oldest}", json={"title": "Anders"}),
        "tom's later": lambda: home.toms.put(f"{path}/dates/due/snooze", json={"days": 3}),
    }
    for name, step in steps.items():
        ok(step())
        assert home.relay.after() == [], f"a push was spent on: {name}"
    # A document of tom's own vault is none of hers.
    add_document(own_vault(home.tom), home.tom, "Toms Brief", content=None, status="inbox")
    assert home.relay.after() == []


def test_the_picture_is_what_the_widgets_get_when_they_ask(home: Home) -> None:
    """The same deadlines and lines as ``GET /deadlines`` and ``GET /inbox``, picked as ``DeadlineWidget.pick`` does."""
    for title, ahead in (("Mahnung", -2), ("Strom", 0), ("Wasser", 7), ("Gas", 8), ("Später", 1)):
        ident = home.add(title, dates=[("due", home.today + timedelta(days=ahead))], amount=100)
        if title == "Später":
            ok(home.jules.put(f"/api/v1/documents/{ident}/dates/due/snooze", json={"days": 7}))
    for number in range(8):
        home.add(f"Brief {number}", status="inbox")
    page = home.phone.get("/api/v1/deadlines").json()
    asked = [one for part in ("overdue", "soon", "later") for one in page[part]["items"]
             if one["days"] <= widget_push.DAYS and not one["snoozed_until"]]
    shown = home.picture()
    assert [row[:4] for row in shown["deadlines"]] == [
        [one["document_id"], one["title"], one["what"], one["date"]] for one in asked]
    assert [row[1] for row in shown["deadlines"]] == ["Mahnung", "Strom", "Wasser"]
    inbox = home.phone.get("/api/v1/inbox", params={"limit": widget_push.LINES, "sort": "new"}).json()
    assert shown["inbox"]["count"] == inbox["all"] == 8
    assert [row[0] for row in shown["inbox"]["newest"]] == [one["id"] for one in inbox["items"]]


def test_the_device_that_did_it_is_left_alone_and_the_others_hear(home: Home) -> None:
    ipad = home.with_widgets(home.jules, "w-jules-ipad")
    toms = home.with_widgets(home.toms, "w-tom")
    bill = home.add("Strom", dates=[("due", home.today)])
    assert home.relay.after() == ["w-jule", "w-jules-ipad", "w-tom"]
    ok(home.phone.post(f"/api/v1/documents/{bill}/dates/due/done"))
    assert home.relay.after() == ["w-jules-ipad", "w-tom"]
    # "Later" is hers alone.
    ok(ipad.delete(f"/api/v1/documents/{bill}/dates/due/done"))
    home.relay.after()
    ok(home.phone.put(f"/api/v1/documents/{bill}/dates/due/snooze", json={"days": 1}))
    assert home.relay.after() == ["w-jules-ipad"]
    for one in (ipad, toms):
        one.close()


def test_what_is_undone_or_refused_is_no_change(home: Home) -> None:
    told: list[Any] = []
    changes.LISTENERS.append(told.append)
    try:
        with SessionLocal() as db:
            changes.next_seq(db)
            db.rollback()
            db.commit()
        assert told == []
        with SessionLocal() as db:
            changes.next_seq(db)
            db.commit()
            db.commit()
        assert told == [None]
    finally:
        changes.LISTENERS.remove(told.append)


def test_who_listens_never_undoes_the_change(home: Home) -> None:
    def broken(_device: str | None) -> None:
        raise RuntimeError("no")

    changes.LISTENERS.insert(0, broken)
    try:
        bill = home.add("Strom", dates=[("due", home.today)])
    finally:
        changes.LISTENERS.remove(broken)
    assert home.jules.get(f"/api/v1/documents/{bill}").status_code == 200
    assert home.relay.after() == ["w-jule"]


def test_many_documents_at_once_cost_few_pushes_and_the_end_is_told(home: Home, monkeypatch: pytest.MonkeyPatch) -> None:
    """An import of a hundred: one push when it starts, none while it goes on within the hour, one with how it ended.
    A deadline is told meanwhile."""
    start = datetime(2026, 12, 23, 10, 0, tzinfo=clock.now().tzinfo)
    offset = [timedelta(0)]
    monkeypatch.setattr(clock, "now", lambda: start + offset[0])
    home.relay.after()
    told = []
    for number in range(100):
        home.add(f"Import {number}", status="inbox")
        offset[0] += timedelta(seconds=20)
        told += home.relay.after(20)
    # The first ones (not many yet) and that many come in: never one per document, nor one every five minutes.
    assert 1 <= len(told) <= 2, told
    home.add("Mahnung", dates=[("due", home.today - timedelta(days=1))])
    assert home.relay.after() == ["w-jule"]
    # They are through: nothing changes any more, yet the widgets hear the number they ended with.
    offset[0] += timedelta(minutes=6)
    assert home.relay.after() == []
    widget_push.look_again()
    assert home.relay.after() == ["w-jule"]
    assert home.picture()["inbox"]["count"] == 100
    widget_push.look_again()
    assert home.relay.after() == []


def test_a_long_import_is_told_once_an_hour(home: Home, monkeypatch: pytest.MonkeyPatch) -> None:
    start = datetime(2026, 12, 23, 10, 0, tzinfo=clock.now().tzinfo)
    offset = [timedelta(0)]
    monkeypatch.setattr(clock, "now", lambda: start + offset[0])
    for number in range(MANY + 1):
        home.add(f"Wird gelesen {number}", status="processing")
    assert home.relay.after() == ["w-jule"]
    widget_push.look_again()
    assert home.relay.after() == []
    offset[0] += timedelta(hours=1)
    widget_push.look_again()
    assert home.relay.after() == ["w-jule"]


def test_a_disconnected_device_takes_the_ticket_along(home: Home) -> None:
    [device] = home.jules.get("/api/v1/devices").json()
    assert home.jules.delete(f"/api/v1/devices/{device['id']}").is_success
    with SessionLocal() as db:
        assert geraete_store.GeraeteStore(db).widget_accounts() == []
