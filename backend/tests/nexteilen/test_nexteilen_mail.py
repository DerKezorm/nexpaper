"""The mail of a share is the same in every app (plan "Teilen – Modul", decision 8, since 0.1.3): on from the start,
each person switches it off for itself on My account › Notifications, and then gets none, while the share itself
still holds. Copied unchanged into every app."""

from __future__ import annotations

from typing import Any

from teilen_contract import catch_mail, package, path


def _share(app: Any, owner: Any, role: str) -> tuple[str, Any]:
    kind, thing_id = app.thing()
    level = owner.get(path(app.prefix, kind, thing_id)).json()["default_level"]
    response = owner.put(path(app.prefix, kind, thing_id, f"/people/{app.account_id(role)}"), json={"level": level})
    assert response.status_code == 200, response.text
    return kind, thing_id


def _mailed(caught: Any) -> list[str]:
    return [letter.to.lower() for letter in caught.letters if letter.kind == "share"]


def test_the_mail_of_a_share_is_on_from_the_start(app: Any, owner: Any) -> None:
    assert package(app).current().mail is True, "decision 8: the app keeps the mail of a share on (AppConfig.mail)"
    with app.store() as own:
        assert hasattr(own, "share_mail"), "the store says the person's choice (Store.share_mail, since 0.1.3)"
        assert own.share_mail(app.account_id("friend")) is True
    with catch_mail(app) as caught:
        _share(app, owner, "friend")
    assert _mailed(caught) == [app.address("friend").lower()]


def test_a_person_who_switched_the_mail_off_gets_none_and_the_share_still_holds(app: Any, owner: Any) -> None:
    app.switch_share_mail("friend", False)
    with app.store() as own:
        assert own.share_mail(app.account_id("friend")) is False
        assert own.share_mail(app.account_id("other")) is True
    with catch_mail(app) as caught:
        kind, thing_id = _share(app, owner, "friend")
        _share(app, owner, "other")
    assert app.sees("friend", kind, thing_id)
    assert _mailed(caught) == [app.address("other").lower()]

    app.switch_share_mail("friend", True)
    with catch_mail(app) as caught:
        _share(app, owner, "friend")
    assert _mailed(caught) == [app.address("friend").lower()]
