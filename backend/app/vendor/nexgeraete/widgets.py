"""The app's widgets follow without the app being woken (since 0.2.0): WidgetKit's own push (iOS 26,
``WidgetPushHandler``). The relay takes ``{ticket, widget: true, collapse}`` and tells iOS only that something changed;
the widget then asks the server itself. It works without permission for notifications, and the ticket is one of its
own: WidgetKit gives the widgets of a device another push token than the app has.

A device brings the ticket with ``PUT /api/app/1/widgets/push {ticket}`` and takes it back with ``DELETE``
(``api.app_router(widgets=...)``) where the server names ``widget_push`` among its ``features``.

What an app writes: a table for the tickets (``WidgetStore``), ``picture(store, account_id)``, what its widgets show of
an account, and one call of ``note`` where it knows that something an account sees changed. When and to whom a push
goes is decided here, because Apple gives widgets a budget of these pushes and none may be wasted:

- **Only when what a widget shows changes** (``picture``), not at every change the app tells its windows.
- **Not to the device that made the change** when nobody else changed anything meanwhile: its app and its widgets draw
  their own steps at once.
- **After ``quiet`` seconds without another change**, at the latest ``latest`` after the first one, and at most every
  ``gap`` seconds per account. The last change always goes out in the end: what the widgets of a device were last told
  is kept with its ticket (``shown``), so a restart looks once at every device and tells those that are behind.

Only a 410 drops the ticket. What may pass (no connection, 429, 5xx) is tried again after ``gap``."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import threading
import time
from collections.abc import Callable, Iterable
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from typing import Any

from . import push
from .config import SWITCH_APP, AppConfig
from .devices import Caller
from .errors import DeviceRefused
from .model import AccountId, DeviceId, WidgetTicket

logger = logging.getLogger("nexgeraete.widgets")

#: What ``hello`` and ``me`` name: the app brings the ticket of its widgets.
FEATURE = "widget_push"
#: Seconds without another change before the widgets hear of it, and the longest they wait while changes keep coming.
QUIET = 20.0
LATEST = 120.0
#: The least time between two pushes to the widgets of an account.
GAP = 300.0
#: A push says nothing but "draw anew", whichever server or account it comes from: a newer one takes the place of one
#: Apple still holds for a device that is off.
COLLAPSE = "widgets"


def register(store: Any, caller: Caller, ticket: str) -> None:
    """The widgets of this device hear from now on. One ticket belongs to one device of the account: a device paired
    again brings it along, and the old pairing must not get everything twice. The same ticket again changes nothing."""
    if not ticket or len(ticket) > push.TICKET_MAX:
        raise DeviceRefused("push_ticket_invalid")
    known = False
    for row in store.widget_tickets(caller.holder.id):
        if str(row.device_id) == str(caller.device.id):
            known = row.ticket == ticket
        elif row.ticket == ticket:
            store.drop_widget_ticket(row.device_id)
    if not known:
        store.put_widget_ticket(WidgetTicket(caller.device.id, caller.holder.id, ticket))
    store.commit()


def unregister(store: Any, caller: Caller) -> None:
    """No widget on this device any more; it stays paired."""
    store.drop_widget_ticket(caller.device.id)
    store.commit()


def mark(shown: Any) -> str:
    """The mark of what ``picture`` gave (anything JSON can hold): 64 characters, kept as ``shown``."""
    return hashlib.sha256(json.dumps(shown, ensure_ascii=False).encode("utf-8")).hexdigest()


@dataclass
class _Waiting:
    first: float
    last: float
    #: Who changed something: a device's id as text, ``None`` for a browser or somebody else's device.
    by: set[str | None] = field(default_factory=set)


class WidgetPushes:
    """One per app, made once when it starts (``api.app_router(widgets=...)`` gets the same one).

    ``stores()``: a context manager giving the app's ``Store`` (with the methods of ``WidgetStore``) outside a request.
    ``picture(store, account_id)``: what the widgets of this account show, in anything JSON can hold; everything a
    widget draws and nothing else, in a fixed order. ``send``: what posts to the relay (default ``push.post``).
    ``kind``: the app's kind of notification whose switch on the device also counts for its widgets (nexbasket
    ``changed``, "Background sync"); empty: no switch, the widgets always hear."""

    def __init__(
        self,
        config: AppConfig,
        stores: Callable[[], AbstractContextManager[Any]],
        picture: Callable[[Any, AccountId], Any],
        *,
        send: push.Send | None = None,
        kind: str = "",
        quiet: float = QUIET,
        latest: float = LATEST,
        gap: float = GAP,
    ) -> None:
        if kind and config.kind(kind) is None:
            raise ValueError(f"kind {kind!r} is no kind of the app")
        if not 0 <= quiet <= latest or gap < 60:
            raise ValueError("quiet, latest or gap out of range")
        self.config = config
        self.stores = stores
        self.picture = picture
        self.send = send
        self.kind = kind
        self.quiet = quiet
        self.latest = latest
        self.gap = gap
        #: What the time is; the tests set their own.
        self.clock: Callable[[], float] = time.monotonic
        self._lock = threading.Lock()
        self._waiting: dict[AccountId, _Waiting] = {}
        self._told: dict[AccountId, float] = {}

    def features(self) -> list[str]:
        """What the app adds to its ``features`` (``hello`` and ``me``): ``widget_push`` while there is a relay."""
        return [FEATURE] if self.config.relay() else []

    def note(self, account_ids: Iterable[AccountId], device: DeviceId | None = None) -> None:
        """Something these accounts see changed, made on ``device`` where a paired one did it (``None``: a browser).
        From any thread, cheap: whether a widget shows it is looked at later."""
        accounts = set(account_ids)
        if not accounts or not self.config.relay():
            return
        now = self.clock()
        by = None if device is None else str(device)
        with self._lock:
            for account_id in accounts:
                waiting = self._waiting.setdefault(account_id, _Waiting(first=now, last=now))
                waiting.last = now
                waiting.by.add(by)

    def _due(self, account_id: AccountId, waiting: _Waiting) -> float:
        calm = min(waiting.last + self.quiet, waiting.first + self.latest)
        return max(calm, self._told.get(account_id, float("-inf")) + self.gap)

    def _tell(self, account_id: AccountId, by: set[str | None]) -> tuple[int, bool]:
        """Tells the widgets that are behind; how many devices took it, and whether one has to be tried again."""
        sent, again = 0, False
        with self.stores() as store:
            rows = store.widget_tickets(account_id)
            if not rows:
                return 0, False
            holder = store.holder(account_id)
            relay = self.config.relay()
            if holder is None or holder.out or not relay or not store.switch(SWITCH_APP):
                return 0, False
            now = mark(self.picture(store, account_id))
            devices = {str(device.id): device for device in store.devices_of(account_id)}
            # The relay may take its time: nothing is kept open over it.
            store.commit()
            for row in rows:
                device = devices.get(str(row.device_id))
                if row.shown == now or device is None:
                    continue
                if self.kind and not push.wanted(self.config, device, holder, self.kind):
                    continue
                if by == {str(row.device_id)} and row.shown:
                    store.keep_widget_shown(row.device_id, row.ticket, now)
                    store.commit()
                    continue
                try:
                    status = (self.send or push.post)(
                        f"{relay}/v1/send", {"ticket": row.ticket, "widget": True, "collapse": COLLAPSE}
                    )
                except (OSError, ValueError) as error:
                    logger.info("Push to the widgets of one device failed: %s", type(error).__name__)
                    again = True
                    continue
                if status == 410:
                    logger.info("A widget ticket is gone; removing it")
                    store.drop_widget_ticket(row.device_id, row.ticket)
                    store.commit()
                elif status == 429 or status >= 500:
                    logger.info("Push to the widgets of one device failed: HTTP %s", status)
                    again = True
                else:
                    # Refused for good (an older relay): the same push again would hear the same.
                    if status == 200:
                        sent += 1
                    else:
                        logger.warning("The relay refused a push to widgets: HTTP %s", status)
                    store.keep_widget_shown(row.device_id, row.ticket, now)
                    store.commit()
        if sent:
            logger.info("Push to widgets devices=%s", sent)
        return sent, again

    def flush(self) -> int:
        """Tells what is due; to how many devices. One call at a time (``run_forever``, or the app's own beat about
        once a second)."""
        now = self.clock()
        with self._lock:
            ready = [one for one, waiting in self._waiting.items() if self._due(one, waiting) <= now]
            due = {account_id: self._waiting.pop(account_id) for account_id in sorted(ready, key=str)}
        total = 0
        for account_id, waiting in due.items():
            try:
                sent, again = self._tell(account_id, waiting.by)
            except Exception:  # one account never keeps the others waiting
                logger.exception("Telling the widgets of an account failed")
                sent, again = 0, True
            total += sent
            with self._lock:
                if sent or again:
                    self._told[account_id] = now
                if again:
                    kept = self._waiting.setdefault(account_id, _Waiting(first=now, last=now))
                    kept.by |= waiting.by
        return total

    def catch_up(self) -> None:
        """After a start: whatever changed before the server went down and was not told yet is told now."""
        with self.stores() as store:
            accounts = set(store.widget_accounts())
        self.note(accounts)

    async def run_forever(self, stop: asyncio.Event) -> None:
        """The task the app starts beside its others."""
        try:
            await asyncio.to_thread(self.catch_up)
        except Exception:  # a push never stops the server
            logger.exception("Looking for widgets that are behind failed")
        while not stop.is_set():
            if self._waiting:
                try:
                    await asyncio.to_thread(self.flush)
                except Exception:
                    logger.exception("Telling the widgets failed")
            try:
                await asyncio.wait_for(stop.wait(), 1.0)
            except TimeoutError:
                continue

    def forget(self) -> None:
        """Nothing waits any more, as after a restart (for the tests)."""
        with self._lock:
            self._waiting.clear()
            self._told.clear()


__all__ = ["COLLAPSE", "FEATURE", "GAP", "LATEST", "QUIET", "WidgetPushes", "mark", "register", "unregister"]
