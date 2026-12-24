"""The shared module geraete 0.1.1 in nexpaper, beside its contract (``tests/nexgeraete``): the pairing window's QR code
(the module's ``POST /api/v1/app-pairing`` with ``link_form="pair"``, G58) is one the published iPhone app reads too
(``nexpaper://pair?server=…&code=…``, traded at ``POST /api/v1/devices/pair``), and an app built on NexKonto takes the
same code at ``/api/app/1``; the old answers keep their names for the ways in."""

from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.models import Account
from app.services import notices, post_store, settings_service

from .conftest import make_account, new_client


def program() -> TestClient:
    from app.main import app

    return TestClient(app, base_url="http://testserver")


def test_the_window_s_qr_code_pairs_the_published_app(client: TestClient, operator: Account) -> None:
    shown = client.post("/api/v1/app-pairing", json={"address": "http://testserver"})
    assert shown.status_code == 201, shown.text
    body = shown.json()
    assert shown.headers["cache-control"] == "no-store"
    link = urlsplit(body["link"])
    assert (link.scheme, link.netloc) == ("nexpaper", "pair")
    query = parse_qs(link.query)
    assert query["server"] == ["http://testserver"] and query["code"] == [body["code"]]
    assert query["pairing"] == [body["id"]] and query["secret"] == [body["secret"]]
    assert body["qr_svg"].startswith("<svg") and len(body["code"]) == 9  # V17: eight, in groups of four
    # nexpaper-ios 1.3 sends the code with a name of its own, as before.
    with program() as phone:
        paired = phone.post("/api/v1/devices/pair", json={"code": body["code"], "name": "iPhone von Jule"})
    assert paired.status_code == 201, paired.text
    assert paired.json()["device"]["via"] == "qr" and paired.json()["account_id"] == operator.id
    # The window learns of it through the module's route.
    state = client.get(f"/api/v1/app-pairing/{body['id']}").json()
    assert state["state"] == "used" and state["device"]["name"] == "iPhone von Jule"


def test_two_windows_wait_side_by_side_and_the_old_way_ends_them(client: TestClient, operator: Account) -> None:
    """G57: on the module's route several codes wait (two windows); nexpaper's old way ends them with a new one."""
    first = client.post("/api/v1/app-pairing", json={}).json()
    second = client.post("/api/v1/app-pairing", json={}).json()
    with program() as phone:
        assert phone.post("/api/v1/devices/pair", json={"code": first["code"], "name": "Old"}).status_code == 201
        assert phone.post("/api/app/1/pairing/code", json={"code": second["code"], "device_name": "iPad"},
                          headers={"X-Nex-App": "nexpaper-ios/2.0.0 (iPad Air; iPadOS 26.1)"}).status_code == 200
    listed = client.get("/api/v1/devices").json()
    # The module's way "code" is "qr" in the old list, as nexpaper named it.
    assert sorted((row["name"], row["via"]) for row in listed) == [("Old", "qr"), ("iPad", "qr")]
    third = client.post("/api/v1/app-pairing", json={}).json()
    assert client.post("/api/v1/devices/pairing").status_code in (200, 201)
    with program() as phone:
        assert phone.post("/api/v1/devices/pair", json={"code": third["code"], "name": "Late"}).status_code == 400


def test_only_a_signed_in_browser_shows_the_code(client: TestClient, operator: Account) -> None:
    with program() as stranger:
        assert stranger.post("/api/v1/app-pairing", json={},
                             headers={"X-Nexpaper-Client": "tab-stranger0"}).status_code == 401
    token = client.post("/api/v1/devices", json={"name": "Phone"}).json()["token"]
    with program() as device:
        refused = device.post("/api/v1/app-pairing", json={}, headers={"Authorization": f"Bearer {token}"})
        assert (refused.status_code, refused.json()["detail"]["code"]) == (403, "browser_only")


def test_the_operator_switches_new_devices_off_and_the_window_says_so(client: TestClient, operator: Account) -> None:
    assert client.put("/api/v1/connections/interfaces", json={"pairing": False}).status_code == 200
    with new_client(make_account("noor")) as noor:
        refused = noor.post("/api/v1/app-pairing", json={})
        assert (refused.status_code, refused.json()["detail"]["code"]) == (403, "app_pairing_disabled")
        old = noor.post("/api/v1/devices/pairing")
        assert (old.status_code, old.json()["detail"]["code"]) == (403, "app_pairing_disabled")


def test_hello_and_me_on_the_place_of_the_new_apps(client: TestClient, operator: Account) -> None:
    with program() as anyone:
        hello = anyone.get("/api/app/1/hello").json()
        assert hello["app"] == "nexpaper" and hello["api"] == 1 and "code" in hello["pairing"]
        assert anyone.get("/api/app/1/me").status_code == 401
    token = client.post("/api/v1/devices", json={"name": "Phone"}).json()["token"]
    with program() as device:
        me = device.get("/api/app/1/me", headers={"Authorization": f"Bearer {token}"}).json()
        assert me["account"]["id"] == operator.id and me["device"]["name"] == "Phone" and me["device"]["this"] is True


def test_the_mail_after_a_new_device_names_the_device(client: TestClient, operator: Account,
                                                       monkeypatch: pytest.MonkeyPatch) -> None:
    """G50: the mail "New sign-in" after a pairing names the device and its model (``nexgeraete.notices.letter``), not a
    browser read from a User-Agent; its button leads to Security under the public address."""
    sent: list[Any] = []
    monkeypatch.setattr(post_store, "send_now", lambda _db, letter: sent.append(letter))
    with SessionLocal() as db:
        settings_service.save(db, {"smtp_host": "mail.example.com", "smtp_from": "paper@example.com",
                                   "public_url": "https://paper.example.com"})
        found = db.get(Account, operator.id)
        assert found is not None
        found.email = "olli@example.com"
        db.commit()
    started = client.post("/api/v1/app-pairing", json={}).json()
    with program() as phone:
        paired = phone.post("/api/app/1/pairing/code", json={"code": started["code"], "device_name": "Ollis iPhone"},
                            headers={"X-Nex-App": "nexpaper-ios/2.0.0 (iPhone 16 Pro; iOS 26.1)"})
    assert paired.status_code == 200, paired.text
    notices.settle()
    assert len(sent) == 1 and sent[0].to == "olli@example.com"
    assert "Ollis iPhone" in sent[0].text and "iPhone 16 Pro" in sent[0].text
    assert "https://paper.example.com/settings/security" in sent[0].text


# --- V6: the iPad's key the way of every app (geraete ``POST /api/app/1/devices``), the old way beside it -------------

def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


NEW_APP = {"X-Nex-App": "nexpaper-ios/1.4.0 (iPad Pro; iOS 26.1)"}


def test_hello_names_the_ways_to_sign_in_and_has_no_own_route(client: TestClient, operator: Account) -> None:
    """geraete 0.1.6 (V3): the module's route with nexpaper's words; before, nexpaper's own lacked ``sign_in``."""
    from app.main import app

    with program() as anyone:
        hello = anyone.get("/api/app/1/hello")
    assert hello.headers["Cache-Control"] == "no-store"
    # Since 1.15.0 nexpaper offers sharing on the routes of the module teilen (``/api/app/1/sharing``).
    # ``widget_push`` (geraete 0.2.0) stands there while there is a relay, as here from the start.
    assert hello.json()["sign_in"] == ["password"] and hello.json()["features"] == ["shares", "widget_push"]
    owners = [route.endpoint.__module__ for route in app.routes
              if getattr(route, "path", "") == "/api/app/1/hello"]
    assert all(owner.endswith("nexgeraete.api") for owner in owners), owners


def test_the_ipad_takes_its_key_from_the_module_and_speaks_v1_with_it(client: TestClient, operator: Account) -> None:
    """V6: an app built on NexKonto hands its connection on through iCloud with ``POST /api/app/1/devices`` (``Handoff``,
    as in every app); the iPad's key is an ``npd_`` key like any and opens nexpaper's own ``/api/v1``."""
    phone = client.post("/api/v1/devices", json={"name": "iPhone"}).json()["token"]
    with program() as device:
        answer = device.post("/api/app/1/devices", headers={**bearer(phone), **NEW_APP},
                             json={"device_name": "Kim's iPad", "device_kind": "ipados"})
        assert answer.status_code == 201, answer.text
        body = answer.json()
        ipad = str(body["token"])
        assert ipad.startswith("npd_") and ipad != phone and body["device"]["via"] == "icloud"
        assert device.get("/api/v1/auth/me", headers=bearer(ipad)).json()["name"] == "tester"
        assert device.get("/api/app/1/me", headers=bearer(ipad)).json()["device"]["name"] == "Kim's iPad"
    names = {row["name"] for row in client.get("/api/v1/devices").json()}
    assert names == {"iPhone", "Kim's iPad"}


def test_the_old_way_stays_for_the_published_app_and_both_count_for_the_hour(client: TestClient,
                                                                              operator: Account) -> None:
    """nexpaper-ios up to 1.3.x keeps ``POST /api/v1/devices/sibling`` with its answer of before; both ways are the
    module's ``pairing.sibling``, so the limit of an hour is one for both, not one each."""
    from app.services import devices as device_service

    phone = client.post("/api/v1/devices", json={"name": "iPhone"}).json()["token"]
    with program() as device:
        old = device.post("/api/v1/devices/sibling", headers=bearer(phone), json={"name": "iPad"})
        assert old.status_code == 201 and set(old.json()) == {"device", "token", "account", "account_id"}
        for n in range(device_service.SIBLINGS_PER_HOUR - 1):
            made = device.post("/api/app/1/devices", headers={**bearer(phone), **NEW_APP},
                               json={"device_name": f"iPad {n}"})
            assert made.status_code == 201, made.text
        stopped_new = device.post("/api/app/1/devices", headers={**bearer(phone), **NEW_APP},
                                  json={"device_name": "one more"})
        stopped_old = device.post("/api/v1/devices/sibling", headers=bearer(phone), json={"name": "one more"})
    assert (stopped_new.status_code, stopped_new.json()["detail"]["code"]) == (429, "too_many_attempts")
    assert stopped_old.status_code == 429


def test_the_code_to_type_has_the_module_s_length_on_both_ways(client: TestClient, operator: Account) -> None:
    """V17 (1.14.2): nexpaper gives codes of the module's length, the same as every nex app; the QR link keeps the form
    ``pair`` that nexpaper-ios up to 1.3 reads, and that app trades the shorter code as before."""
    from dataclasses import fields

    from app.services import geraete_store
    from app.vendor.nexgeraete import AppConfig

    default = next(field.default for field in fields(AppConfig) if field.name == "code_length")
    assert geraete_store.CONFIG.code_length == default and geraete_store.CONFIG.link_form == "pair"
    window = client.post("/api/v1/app-pairing", json={"address": "http://testserver"}).json()
    assert len(window["code"].replace("-", "")) == default
    assert parse_qs(urlsplit(window["link"]).query)["code"] == [window["code"]]
    old = client.post("/api/v1/devices/pairing").json()
    assert len(old["code"].replace("-", "")) == default
    with program() as published:
        paired = published.post("/api/v1/devices/pair", json={"code": old["code"], "name": "iPhone"})
    assert paired.status_code == 201, paired.text


def test_notifications_go_through_the_operator_s_relay_sealed_for_the_app(client: TestClient, operator: Account,
                                                                            monkeypatch: pytest.MonkeyPatch) -> None:
    """V19 (1.14.3): the relay is the operator's setting (``NEXPAPER_PUSH_RELAY``, empty: nothing goes out) and a
    message opens with ``nexpaper-push-v1``, the info of nexpaper-ios; before, an empty info no app could open."""
    import json

    from cryptography.exceptions import InvalidTag

    from app.config import get_settings
    from app.services import geraete_store
    from app.vendor.nexgeraete import seal

    sent: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(geraete_store, "SEND", lambda url, body: sent.append((url, body)) or 200)
    assert geraete_store.CONFIG.push_info == "nexpaper-push-v1"
    phone = client.post("/api/v1/devices", json={"name": "iPhone"}).json()["token"]
    private, public = seal.key_pair()
    with program() as device:
        on = device.put("/api/app/1/push", headers={**bearer(phone), **NEW_APP},
                        json={"ticket": "ticket-phone", "key": public, "understands": ["security"]})
        assert on.status_code == 204, on.text
        monkeypatch.setattr(get_settings(), "push_relay", "https://relay.example.com/")
        assert device.post("/api/app/1/devices", headers={**bearer(phone), **NEW_APP},
                           json={"device_name": "iPad"}).status_code == 201
        assert [url for url, _body in sent] == ["https://relay.example.com/v1/send"]
        opened = json.loads(seal.unseal(sent[0][1]["enc"], private, "nexpaper-push-v1"))
        assert opened["type"] == "security" and opened["account"] == operator.id
        with pytest.raises(InvalidTag):
            seal.unseal(sent[0][1]["enc"], private, "")
        sent.clear()
        monkeypatch.setattr(get_settings(), "push_relay", "")
        assert device.post("/api/app/1/devices", headers={**bearer(phone), **NEW_APP},
                           json={"device_name": "Mac"}).status_code == 201
        assert sent == [], "an empty relay sends nothing"
