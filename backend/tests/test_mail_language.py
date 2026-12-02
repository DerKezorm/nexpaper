"""The language of the account mails (konten 1.2.0, post 1.2.0), nexpaper's ways beyond the contract tests
(``tests/nexkonten/test_nexkonten_language.py``): every way in keeps the browser's language at the account (setup,
second factor, passkey, provider), and the invitation to somebody without an account speaks the language of whoever
invites: their own, the page they invite from, their browser's, then the operator who stands for the server; never
only the first operator's."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import OPERATOR, Account
from app.security import brake
from app.services import kontenpost, notices, settings_service, totp
from app.vendor.nexpost import testing

from .conftest import PASSWORD, SETUP_CODE, make_account, sign_in
from .oidc_helpers import configure, provider, sign_in_via_oidc  # noqa: F401 (the fixture provider)
from .test_emails import mail_on
from .test_passkeys import SoftKey, add_key, passkey_sign_in

TAB = {"X-Nexpaper-Client": "tab-language0"}
GERMAN = "de-DE,de;q=0.9,en;q=0.8"
FRENCH = "fr-CH,fr;q=0.9"


def browser(**headers: str) -> TestClient:
    return TestClient(app, base_url="http://testserver", headers={**TAB, **headers}, follow_redirects=False)


def kept(name: str) -> tuple[str, str]:
    """The account's own language and its browser's."""
    with SessionLocal() as db:
        row = db.query(Account).filter_by(name=name).one()
        return row.language, row.browser_language


def keep(name: str, *, language: str | None = None, browser_language: str | None = None) -> None:
    with SessionLocal() as db:
        row = db.query(Account).filter_by(name=name).one()
        if language is not None:
            row.language = language
        if browser_language is not None:
            row.browser_language = browser_language
        db.commit()


# --- Every way in keeps the browser's language ------------------------------------------------------------------------


def test_the_setup_keeps_the_browsers_language_beside_the_language_it_chose() -> None:
    made = browser(**{"Accept-Language": FRENCH}).post(
        "/api/v1/setup", json={"name": "boss", "password": PASSWORD, "code": SETUP_CODE})
    assert made.status_code == 200, made.text
    # The page's language (here the browser's, as before) is the account's; the browser's is kept beside it.
    assert kept("boss") == ("fr", "fr")


def test_the_second_factor_keeps_it_once_the_code_went_through_not_after_the_password_alone() -> None:
    make_account("anna")
    own = TestClient(app, base_url="http://testserver", headers=TAB)
    with SessionLocal() as db:
        row = db.query(Account).filter_by(name="anna").one()
        db.expunge(row)
    sign_in(own, row)
    begun = own.post("/api/v1/auth/totp/begin")
    assert begun.status_code == 200, begun.text
    seed = begun.json()["secret"]
    confirmed = own.post("/api/v1/auth/totp/confirm", json={"code": totp.code_at(seed, time.time()), "password": PASSWORD})
    assert confirmed.status_code == 200, confirmed.text
    totp.forget()
    brake.forget()
    elsewhere = browser(**{"Accept-Language": GERMAN})
    first = elsewhere.post("/api/v1/auth/login", json={"name": "anna", "password": PASSWORD})
    assert first.status_code == 200 and first.json().get("second_factor") is True, first.text
    assert kept("anna") == ("", "")
    # A code of the next step: the one of the setup counted once.
    code = totp.code_at(seed, time.time() + totp.STEP_SECONDS)
    second = elsewhere.post("/api/v1/auth/login/totp", json={"code": code})
    assert second.status_code == 200, second.text
    assert kept("anna") == ("", "de")


def test_a_passkey_keeps_it(client: TestClient, operator: Account) -> None:
    with SessionLocal() as db:
        settings_service.save(db, {"public_url": "https://paper.example.com"})
    key = SoftKey()
    assert add_key(client, key).status_code == 201
    answer, _ = passkey_sign_in(browser(**{"Accept-Language": FRENCH}), key)
    assert answer.status_code == 200, answer.text
    assert kept("tester") == ("", "fr")


def test_the_provider_keeps_it(client: TestClient, operator: Account, provider) -> None:  # noqa: F811
    configure(client, provider)
    back = sign_in_via_oidc(browser(**{"Accept-Language": GERMAN}), provider, sub="kim-1",
                            preferred_username="kim", email="kim@example.com", email_verified=True)
    assert back.status_code in (302, 303, 307), back.text
    assert kept("kim") == ("", "de")


# --- The invitation speaks the language of whoever invites ------------------------------------------------------------


def invitation_language(client: TestClient, **headers: str) -> str:
    """The operator ``client`` sends an invitation by mail; the language it went out in."""
    brake.forget()
    with testing.catch_mail() as caught:
        made = client.post("/api/v1/invites", json={"email": "dora@example.com", "send": True}, headers=headers)
    assert made.status_code == 201 and made.json()["sent"] is True, made.text
    (letter,) = caught.sent
    assert letter.to == "dora@example.com" and letter.kind == "invite"
    return dict(letter.headers)["Content-Language"]


def test_the_invitation_speaks_the_inviters_own_language_before_the_page(client: TestClient, operator: Account) -> None:
    mail_on()
    keep("tester", language="fr", browser_language="de")
    assert invitation_language(client, **{"X-Nexpaper-Language": "de"}) == "fr"


def test_without_an_own_language_the_page_counts_then_the_inviters_browser(client: TestClient, operator: Account) -> None:
    mail_on()
    keep("tester", language="", browser_language="de")
    assert invitation_language(client, **{"X-Nexpaper-Language": "fr"}) == "fr"
    # A page that names no language (a script): the browser the operator last signed in with.
    assert invitation_language(client) == "de"


def test_the_invitation_of_a_second_operator_is_theirs_not_the_first_operators(
    client: TestClient, operator: Account
) -> None:
    mail_on()
    keep("tester", language="de")
    second = make_account("zweite", OPERATOR)
    keep("zweite", language="", browser_language="en")
    with TestClient(app, base_url="http://testserver", headers=TAB) as theirs:
        sign_in(theirs, second)
        assert invitation_language(theirs) == "en"
        # Knowing nothing of the inviter, the operator who stands for the server.
        keep("zweite", browser_language="")
        assert invitation_language(theirs) == "de"


@pytest.mark.parametrize(("own", "browser_language", "first", "expected"), [
    ("fr", "de", "en", "fr"),
    ("", "de", "en", "de"),
    ("", "", "fr", "fr"),
    ("", "pl", "de", "de"),
    ("", "", "", "en"),
])
def test_every_mail_to_an_account_takes_the_chain(
    operator: Account, own: str, browser_language: str, first: str, expected: str
) -> None:
    """``kontenpost.language_for``: what every mail of the account module, the device mail, ``Store.recipient`` and the
    notices, exports and links of nexpaper take."""
    make_account("kim")
    keep("kim", language=own, browser_language=browser_language)
    keep("tester", language=first, browser_language="")
    with SessionLocal() as db:
        assert kontenpost.language_for(db, db.query(Account).filter_by(name="kim").one()) == expected


def test_the_mail_of_a_new_sign_in_speaks_the_browser_the_account_came_from(operator: Account) -> None:
    """End to end: kim chose no language, the operator speaks German; kim signs in from a French browser, then from
    another one: "New sign-in" goes out in French."""
    mail_on()
    keep("tester", language="de")
    make_account("kim")
    with SessionLocal() as db:
        row = db.query(Account).filter_by(name="kim").one()
        row.email, row.email_counts = "kim@example.com", True
        db.commit()
    brake.forget()
    assert browser(**{"Accept-Language": FRENCH}).post(
        "/api/v1/auth/login", json={"name": "kim", "password": PASSWORD}).status_code == 200
    notices.settle()
    with testing.catch_mail() as caught:
        brake.forget()
        assert browser(**{"Accept-Language": FRENCH}).post(
            "/api/v1/auth/login", json={"name": "kim", "password": PASSWORD}).status_code == 200
        notices.settle()
    letters = [*caught.sent, *caught.queued]
    assert [dict(letter.headers)["Content-Language"] for letter in letters if letter.to == "kim@example.com"] == ["fr"]
