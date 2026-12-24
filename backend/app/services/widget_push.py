"""The widgets of the iPhone and iPad app follow without the app being opened: WidgetKit's own push (iOS 26), through
the shared module geraete (``nexgeraete.WidgetPushes``: when, how often and to whom one goes; the ticket of a device at
``PUT /api/app/1/widgets/push``). nexpaper's own part is here: what its widgets draw of an account (``picture``) and
that every change is heard of (``changes.LISTENERS``: whatever takes a change number, whichever way it came). The rows
are ``GeraeteStore``'s (``models.WidgetPush``); the widgets ask ``GET /api/v1/deadlines`` and ``GET /api/v1/inbox``.

**Everybody with a widget is noted at every change.** Who sees the document that changed is not worked out here;
``picture`` asks with the person's rights and decides in the end, so nobody hears of what their widgets do not show.

**Many documents at once** (a folder dropped in, the import from Paperless) would move the number of the inbox with
every file, for hours. Apple gives widgets a budget of pushes, so while more than ``MANY`` documents of an inbox are
being read or have just come in, the picture says only that much (``_inbox``): one push when it starts, at most one an
hour while it goes on, and one with how it ended (``look_again``). The deadlines are told all the while.

**The day turning is no change here**: the widgets turn their pages at midnight by themselves and ask again soon after.
A deadline that came into the widget's days overnight is told with the next change.

The scan widget shows nothing of the server and needs nothing.
"""

from __future__ import annotations

import asyncio
import logging
import threading
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Any

from sqlalchemy import func, or_, select

from .. import clock
from ..db import SessionLocal
from ..models import PROCESSING, Account, Document
from ..vendor import nexgeraete
from . import changes, deadlines, documents, geraete_store, inbox

logger = logging.getLogger("nexpaper.widgets")

#: The days ahead the widget "Fristen" shows, and the lines the largest widget "Eingang" has
#: (nexpaper-ios ``DeadlineWidget.days``, ``InboxFace``).
DAYS = 7
LINES = 6
#: More documents than this being read, or come in within ``FRESH``: they are told together.
MANY = 10
FRESH = timedelta(minutes=5)
#: How often to look whether many documents at once are through.
LOOK_SECONDS = 60.0

#: The accounts whose last picture said only that many documents are coming in.
_again: set[int] = set()
_lock = threading.Lock()


def picture(store: geraete_store.GeraeteStore, account_id: Any) -> dict[str, Any]:
    """What the widgets of this account draw, and nothing else: no tag, no note, no text, no page of a document."""
    account = store.db.get(Account, int(account_id))
    if account is None:
        return {}
    return {"deadlines": _deadlines(store, account), "inbox": _inbox(store, account.id)}


def _deadlines(store: geraete_store.GeraeteStore, account: Account) -> list[list[Any]]:
    """The open ones up to ``DAYS`` days ahead, the overdue ones too, without those the person put off
    (``DeadlineWidget.pick``)."""
    today: date = deadlines.today_of(account)
    found = deadlines.open_for(store.db, account.id, today, until=today + timedelta(days=DAYS))
    return [
        [d.document.id, d.document.title, d.worked.what, d.worked.date.isoformat(), d.document.amount,
         d.document.currency, d.row.kind]
        for d in found if d.snoozed_until is None
    ]


def _inbox(store: geraete_store.GeraeteStore, uid: int) -> dict[str, Any]:
    """How many wait, and the newest with their title, sender and when they came, as ``GET /inbox`` gives them."""
    now = clock.now()
    coming = int(store.db.scalar(select(func.count()).select_from(Document).where(
        inbox.waiting(uid), or_(Document.status == PROCESSING, Document.added_at >= now - FRESH))) or 0)
    with _lock:
        if coming > MANY:
            _again.add(uid)
            return {"many": now.strftime("%Y-%m-%dT%H")}
        _again.discard(uid)
    page = inbox.listing(store.db, uid, inbox.Filters(), limit=LINES)
    return {
        "count": page.total,
        "newest": [[row.document.id, row.document.title, row.sender.name if row.sender else None,
                    row.document.added_at.isoformat()] for row in documents.rows(store.db, uid, page.documents)],
    }


#: The one of this server: ``main`` gives it to the module's routes and starts its beat.
#: No ``kind``: nexpaper has no notification of its own whose switch could stand for the widgets.
WIDGETS = nexgeraete.WidgetPushes(geraete_store.CONFIG, contextmanager(geraete_store.store), picture,
                                  send=lambda url, body: geraete_store.send(url, body))


def changed(device_id: str | None) -> None:
    """Something changed on this server (``changes.LISTENERS``), made on this paired device."""
    if not WIDGETS.config.relay():
        return
    with SessionLocal() as db:
        accounts = geraete_store.GeraeteStore(db).widget_accounts()
    WIDGETS.note(accounts, device_id)


if changed not in changes.LISTENERS:
    changes.LISTENERS.append(changed)


def look_again() -> None:
    """Many documents came in at once: nothing else may change once they are through, so the widgets are looked at
    until they are."""
    with _lock:
        waiting = set(_again)
    WIDGETS.note(waiting)


async def look_again_forever(stop: asyncio.Event) -> None:
    """The task beside the module's own."""
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), LOOK_SECONDS)
        except TimeoutError:
            look_again()


def forget() -> None:
    """As after a restart (for the tests)."""
    WIDGETS.forget()
    with _lock:
        _again.clear()


__all__ = ["WIDGETS", "changed", "forget", "look_again", "look_again_forever", "picture"]
