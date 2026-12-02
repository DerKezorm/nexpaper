"""Since 1.2.0: the language of an account's mails. An account keeps the language it chose ("" for "like the
browser") and, apart from it, the language of the browser it was last seen with: at the setup, the invitation and
every sign-in. A mail of the module (a new sign-in, a link for a new password …) goes out in the account's own
language, else its browser's, else the operator's own, else the operator's browser's, else English: the same in
every app (found 29.11.2026: nexmail wrote "New sign-in" in English to an account whose page showed German)."""

from __future__ import annotations

from typing import Any

from konten_contract import password

GERMAN = "de-DE,de;q=0.9,en;q=0.8"
FRENCH = "fr-CH,fr;q=0.9"


def _account(app: Any, account_id: Any) -> Any:
    with app.store() as store:
        return store.get_account(account_id)


def _set(app: Any, account_id: Any, *, language: str | None = None, browser: str | None = None) -> None:
    with app.store() as store:
        if language is not None:
            store.set_language(account_id, language)
        if browser is not None:
            store.set_browser_language(account_id, browser)
        store.commit()


def test_a_sign_in_keeps_the_browsers_language_at_the_account(app: Any, operator: Any) -> None:
    secret = password()
    kim = app.seed("kim", email="kim@example.com", password=secret)
    assert _account(app, kim).browser_language == ""
    assert app.sign_in_speaking("kim", secret, GERMAN) == kim
    account = _account(app, kim)
    assert account.browser_language == "de"
    # The account chose nothing: it stays "like the browser".
    assert account.language == ""


def test_a_later_sign_in_from_another_browser_takes_its_language(app: Any, operator: Any) -> None:
    secret = password()
    kim = app.seed("kim", email="kim@example.com", password=secret)
    app.sign_in_speaking("kim", secret, GERMAN)
    app.sign_in_speaking("kim@example.com", secret, FRENCH)
    assert _account(app, kim).browser_language == "fr"


def test_a_browser_that_names_no_language_keeps_what_was_known(app: Any, operator: Any) -> None:
    secret = password()
    kim = app.seed("kim", password=secret)
    app.sign_in_speaking("kim", secret, GERMAN)
    app.sign_in_speaking("kim", secret, "")
    app.sign_in_speaking("kim", secret, "*")
    assert _account(app, kim).browser_language == "de"


def test_a_refused_sign_in_keeps_nothing(app: Any, operator: Any) -> None:
    kim = app.seed("kim", password=password())
    assert app.sign_in_speaking("kim", "not-the-password-at-all", GERMAN) is None
    assert _account(app, kim).browser_language == ""


def test_a_sign_in_leaves_the_language_the_account_chose(app: Any, operator: Any) -> None:
    secret = password()
    kim = app.seed("kim", email="kim@example.com", password=secret)
    _set(app, kim, language="fr")
    app.sign_in_speaking("kim", secret, GERMAN)
    account = _account(app, kim)
    assert (account.language, account.browser_language) == ("fr", "de")
    assert app.mail_language(kim) == "fr"


def test_an_invitation_keeps_the_browsers_language_and_chooses_none(app: Any, operator: Any) -> None:
    token = app.make_invite()
    new = app.accept_invite_speaking(token, "newbie", password(), GERMAN)
    account = _account(app, new)
    assert account.browser_language == "de"
    assert account.language == ""
    assert app.mail_language(new) == "de"


def test_the_mail_of_an_account_without_a_language_speaks_its_browsers(app: Any, operator: Any) -> None:
    secret = password()
    kim = app.seed("kim", email="kim@example.com", password=secret)
    _set(app, operator[0], language="en")
    app.sign_in_speaking("kim", secret, GERMAN)
    assert app.mail_language(kim) == "de"


def test_without_a_language_of_its_own_the_operators_counts(app: Any, operator: Any) -> None:
    kim = app.seed("kim", email="kim@example.com", password=password())
    _set(app, operator[0], language="fr", browser="de")
    assert app.mail_language(kim) == "fr"
    _set(app, operator[0], language="", browser="de")
    assert app.mail_language(kim) == "de"


def test_a_language_without_mail_texts_falls_through_to_the_next(app: Any, operator: Any) -> None:
    kim = app.seed("kim", email="kim@example.com", password=password())
    # Polish: the account's browser speaks it, the module has no mail texts in it; the operator's German counts.
    _set(app, kim, browser="pl")
    _set(app, operator[0], language="de")
    assert app.mail_language(kim) == "de"


def test_nothing_known_anywhere_is_english(app: Any, operator: Any) -> None:
    kim = app.seed("kim", email="kim@example.com", password=password())
    _set(app, operator[0], language="", browser="")
    assert app.mail_language(kim) == "en"


def test_the_operator_who_stands_for_the_server_is_the_oldest_one_still_active(app: Any, konten: Any) -> None:
    first = app.seed("first", operator=True, password=password())
    second = app.seed("second", operator=True, password=password())
    app.seed("member", password=password())
    with app.store() as store:
        assert store.first_operator().id == first
    if app.blocking:
        _set(app, first, language="fr")
        _set(app, second, language="de")
        with app.store() as store:
            konten.manage.block(store, first, actor_id=second, actor_confirmed=True)
        with app.store() as store:
            assert store.first_operator().id == second
