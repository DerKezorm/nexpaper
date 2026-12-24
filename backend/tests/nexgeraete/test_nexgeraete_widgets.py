"""The push to the app's widgets (since 0.2.0): the way is offered exactly where the app has widgets, a change the app
makes reaches the relay, a device or an account that goes takes its ticket along. Red here means the widgets stand
still until somebody opens the app, or iOS uses up its budget of pushes for nothing."""

from __future__ import annotations

from typing import Any

from geraete_contract import auth, new_device

TICKET = "ticket-of-the-widgets"


class Beat:
    """The app's ``WidgetPushes`` with a clock the test moves on."""

    def __init__(self, pushes: Any) -> None:
        self.pushes = pushes
        self.now = 1000.0
        pushes.forget()
        pushes.clock = lambda: self.now

    def after(self, seconds: float) -> int:
        self.now += seconds
        return int(self.pushes.flush())

    def after_all(self) -> int:
        return self.after(self.pushes.quiet + self.pushes.gap)


def bring(app: Any, token: str, ticket: str = TICKET) -> None:
    answer = app.device_client().put(f"{app.app_prefix}/widgets/push", json={"ticket": ticket}, headers=auth(token))
    assert answer.status_code == 204, answer.text


def kept(app: Any, account_id: Any = None) -> list[str]:
    with app.widgets().stores() as store:
        return [row.ticket for row in store.widget_tickets(account_id or app.account_id("owner"))]


def test_the_way_is_offered_exactly_where_the_app_has_widgets(app: Any) -> None:
    features = app.device_client().get(f"{app.app_prefix}/hello").json()["features"]
    answer = app.device_client().put(f"{app.app_prefix}/widgets/push", json={"ticket": TICKET})
    if app.widgets() is None:
        assert "widget_push" not in features and answer.status_code in (404, 405)
        return
    assert features.count("widget_push") == 1
    assert answer.status_code == 401, "only a paired device"
    token = new_device(app)
    for bad in ("", "x" * 2001):
        refused = app.device_client().put(f"{app.app_prefix}/widgets/push", json={"ticket": bad}, headers=auth(token))
        assert refused.status_code == 422
    assert kept(app) == []


def test_what_the_app_changes_draws_the_widgets_anew_once(app: Any) -> None:
    if app.widgets() is None:
        return
    beat = Beat(app.widgets())
    bring(app, new_device(app))
    app.change_widgets()
    assert beat.after(beat.pushes.quiet - 1) == 0, "somebody is still at it"
    assert beat.after(1) == 1
    [(url, body)] = [one for one in app.relay.sent if one[1].get("ticket") == TICKET]
    assert url.endswith("/v1/send")
    assert set(body) == {"ticket", "widget", "collapse"} and body["widget"] is True and len(body["collapse"]) <= 64
    # The app's word again without anything a widget shows: no push is spent on it.
    beat.pushes.note({app.account_id("owner")})
    assert beat.after_all() == 0
    app.change_widgets()
    assert beat.after_all() == 1
    assert len(app.relay.to(TICKET)) == 2


def test_a_change_made_while_the_server_was_down_is_told_after_the_start(app: Any) -> None:
    if app.widgets() is None:
        return
    beat = Beat(app.widgets())
    bring(app, new_device(app))
    app.change_widgets()
    assert beat.after_all() == 1
    app.change_widgets()
    app.restart()
    beat = Beat(app.widgets())
    beat.pushes.catch_up()
    assert beat.after_all() == 1
    beat = Beat(app.widgets())
    beat.pushes.catch_up()
    assert beat.after_all() == 0, "a start alone is no change"


def test_a_ticket_goes_with_its_device_and_when_the_relay_no_longer_knows_it(app: Any) -> None:
    if app.widgets() is None:
        return
    beat = Beat(app.widgets())
    token = new_device(app)
    bring(app, token)
    assert app.device_client().delete(f"{app.app_prefix}/widgets/push", headers=auth(token)).status_code == 204
    assert kept(app) == []
    bring(app, token)
    app.relay.answers[TICKET] = 410
    app.change_widgets()
    beat.after_all()
    assert kept(app) == []
    bring(app, token, "another-ticket")
    assert app.device_client().delete(f"{app.app_prefix}/device", headers=auth(token)).status_code == 204
    assert kept(app) == []


def test_an_account_that_is_out_hears_nothing_and_takes_its_tickets_along(app: Any) -> None:
    if app.widgets() is None:
        return
    beat = Beat(app.widgets())
    bring(app, new_device(app))
    app.block()
    beat.pushes.note({app.account_id("owner")})
    beat.after_all()
    assert app.relay.to(TICKET) == [] and kept(app) == [TICKET]
    app.unblock()
    gone = app.account_id("owner")
    app.purge()
    assert kept(app, gone) == []


def test_the_apps_rows_keep_to_what_the_module_asks(app: Any) -> None:
    """While the relay is asked, the device may bring a new ticket: what is said of the old one never hits the new."""
    if app.widgets() is None:
        return
    bring(app, new_device(app))
    owner = app.account_id("owner")
    with app.widgets().stores() as store:
        [row] = store.widget_tickets(owner)
        assert (row.ticket, row.shown) == (TICKET, "") and str(row.account_id) == str(owner)
        assert [str(one) for one in store.widget_accounts()] == [str(owner)]
        store.drop_widget_ticket(row.device_id, "an-older-ticket")
        store.keep_widget_shown(row.device_id, "an-older-ticket", "x" * 64)
        store.commit()
        assert store.widget_tickets(owner) == [row]
        store.keep_widget_shown(row.device_id, TICKET, "y" * 64)
        store.commit()
        assert [one.shown for one in store.widget_tickets(owner)] == ["y" * 64]
        store.drop_widget_ticket(row.device_id, TICKET)
        store.commit()
        assert store.widget_tickets(owner) == [] and list(store.widget_accounts()) == []
