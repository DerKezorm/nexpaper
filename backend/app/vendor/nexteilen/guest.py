"""The guest link (decision 7): read without an account, only where the app switches it on for a kind of thing
(``Kind.guest``), and only while the operator allows guest links.

The token is 192 random bits (``secrets.token_urlsafe(24)``). The app keeps its hash (SHA-256, hex) to find it and the
token sealed with its key, so the owner can copy the same address again (a new one would end every guest's
subscription). It holds until revoked or until the chosen last day, counted on the clock of the one who chose it;
revoked and made again, the address is new. "New address" replaces a token that can no longer be read (a backup
restored with another key); until then the old address keeps working. What a guest sees is the app's (its page at
``AppConfig.guest_path``); ``find`` tells it whether a token holds.
"""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any

from .config import AppConfig, Kind, current
from .errors import ShareError
from .model import GuestLink, Store, Thing, ThingId, Viewer
from .rules import _managed, guest_offered


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _now() -> datetime:
    return datetime.now(UTC)


def holds(link: GuestLink, now: datetime | None = None) -> bool:
    return link.expires_at is None or (now or _now()) < link.expires_at


def view(store: Store, config: AppConfig, thing: Thing, kind: Kind) -> dict[str, Any]:
    """The part "Link for guests" of the dialog: whether the thing may have one (``offered``), whether the operator
    allows them (``allowed``), and the link (``url``, ``feed`` for programs or None, ``since``, ``expires_on``,
    ``readable``) or None."""
    offered = guest_offered(thing, kind)
    allowed = offered and store.guest_links_allowed()
    link = store.guest_link(kind.name, thing.id) if offered else None
    shown = None
    if link is not None:
        token = store.unseal(link.sealed)
        base = store.base_url().rstrip("/")
        feed = config.guest_feed(kind.name, token) if token else None
        shown = {
            "url": f"{base}{config.guest_path(kind.name, token)}" if token else None,
            "feed": f"{base}{feed}" if feed else None,
            "since": _iso(link.since),
            "expires_on": link.expires_on or None,
            "readable": bool(token),
            "holds": allowed and holds(link),
        }
    return {"offered": offered, "allowed": allowed, "link": shown}


def _guestable(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, config: AppConfig) -> tuple[Thing, Kind]:
    thing, found_kind = _managed(store, config, kind, thing_id, viewer)
    if not guest_offered(thing, found_kind):
        raise ShareError("share_guest_not_offered", "This has no link for guests.")
    return thing, found_kind


def _expiry(store: Store, viewer: Viewer, expires_on: str | None) -> tuple[datetime | None, str]:
    """The chosen last day as the first instant it no longer holds; a day before today is refused."""
    if not expires_on:
        return None, ""
    try:
        day = date.fromisoformat(expires_on)
    except ValueError:
        raise ShareError("share_date_invalid", "This date does not exist.", field="expires_on") from None
    zone = store.time_zone(viewer.id)
    if day < _now().astimezone(zone).date():
        raise ShareError("share_date_past", "Choose a day from today on.", field="expires_on")
    end = datetime.combine(day + timedelta(days=1), datetime.min.time(), tzinfo=zone)
    return end, day.isoformat()


def set_link(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, expires_on: str | None,
             config: AppConfig | None = None) -> None:
    """Makes the guest link, or changes its last day; the same request twice keeps one link and its address."""
    config = config or current()
    thing, found_kind = _guestable(store, viewer, kind, thing_id, config)
    if not store.guest_links_allowed():
        raise ShareError("share_guest_off", "The operator switched links for guests off.")
    expires_at, shown = _expiry(store, viewer, expires_on)
    link = store.guest_link(found_kind.name, thing.id)
    if link is None:
        token = secrets.token_urlsafe(24)
        link = GuestLink(token_hash=token_hash(token), sealed=store.seal(token), since=_now(), by=viewer.id)
    store.save_guest_link(found_kind.name, thing.id, replace(link, expires_at=expires_at, expires_on=shown))


def revoke(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, config: AppConfig | None = None) -> None:
    """The address stops at once, for the page and every subscription; revoked while the operator switched links off
    too (nothing to keep)."""
    config = config or current()
    thing, found_kind = _guestable(store, viewer, kind, thing_id, config)
    store.remove_guest_link(found_kind.name, thing.id)


def renew(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, config: AppConfig | None = None) -> None:
    """A new address for a link whose token can no longer be read; the last day stays."""
    config = config or current()
    thing, found_kind = _guestable(store, viewer, kind, thing_id, config)
    link = store.guest_link(found_kind.name, thing.id)
    if link is None:
        raise ShareError("share_not_found", "Not found.")
    token = secrets.token_urlsafe(24)
    renewed = replace(link, token_hash=token_hash(token), sealed=store.seal(token))
    store.save_guest_link(found_kind.name, thing.id, renewed)


def find(store: Store, token: str, config: AppConfig | None = None) -> tuple[Thing, GuestLink] | None:
    """The thing behind a guest's token while the link holds: the operator allows links, its kind and the thing may
    have one, not revoked, not run out, the thing there (not in the trash). Unknown, revoked, run out and switched
    off all answer None alike, so a guest learns nothing about the thing."""
    config = config or current()
    if not token or len(token) > 100 or not store.guest_links_allowed():
        return None
    found = store.guest_link_by_hash(token_hash(token))
    if found is None:
        return None
    kind_name, thing_id, link = found
    kind = config.kind(kind_name)
    if kind is None or not holds(link):
        return None
    thing = store.thing(kind_name, thing_id)
    if thing is None or not guest_offered(thing, kind):
        return None
    if thing.owner is not None and store.person(thing.owner) is None:
        return None
    return thing, link
