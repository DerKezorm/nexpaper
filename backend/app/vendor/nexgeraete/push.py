"""Notifications through the push relay (G15–G17, G25).

A device signs up with ``PUT /api/app/1/push {ticket, key, understands}``: the relay's ticket, its public X25519 key
and the kinds it understands. A ticket belongs to one device of the account (a device paired again brings its ticket,
and the old pairing must not get everything twice). Each message is sealed for exactly that device (``seal.py``) and
posted to ``<relay>/v1/send`` as ``{ticket, enc, collapse?, quiet?}``; only a 410 drops the ticket (the app brings a new
one), any other failure leaves it.

Nothing goes out while the account is blocked or deleted, the operator has the app switched off, or the device is
disconnected (it has no row). A device gets a kind only if it understands it (an app that sends no ``understands``
gets exactly ``legacy_kinds``, G16) and has not switched it off (G25); ``operator_only`` kinds only reach operators."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from . import seal
from .config import SWITCH_APP, AppConfig, PushKind
from .devices import Caller
from .errors import DeviceRefused
from .model import AccountId, Device, DeviceId, Holder, PushState, Store

logger = logging.getLogger("nexgeraete.push")

#: The longest ticket taken (the relay's are far shorter); the relay takes ``collapse`` up to 64 characters.
TICKET_MAX = 2000
COLLAPSE_MAX = 64
#: The common form of a message (since 0.1.7, I30, V5): what NexPush shows at most (title and subtitle in one line, the
#: text in a few). An app cuts its own fields shorter where it wants.
TITLE_MAX = 120
SUBTITLE_MAX = 120
TEXT_MAX = 400
#: How long a post to the relay may take.
RELAY_SECONDS = 5.0

#: ``send(url, body) -> HTTP status``: what posts to the relay. Tests and the reference put a recorder in its place.
Send = Callable[[str, dict[str, Any]], int]


def post(url: str, body: dict[str, Any]) -> int:
    """The default ``send``: JSON over ``urllib``, without the environment's proxy, at most five seconds."""
    data = json.dumps(body, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(url, data=data, method="POST", headers={"Content-Type": "application/json"})  # noqa: S310
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=RELAY_SECONDS) as answer:
            return int(answer.status)
    except urllib.error.HTTPError as error:
        return int(error.code)


@dataclass
class Told:
    """What became of one message: devices that took it, tickets gone (410), failures that may pass."""

    sent: int = 0
    gone: int = 0
    failed: int = 0


def register(
    store: Store,
    config: AppConfig,
    caller: Caller,
    ticket: str,
    key: str,
    understands: list[str] | tuple[str, ...] | None = None,
    *,
    chosen: bool = True,
) -> None:
    """Sign a device up for notifications. ``chosen`` False (G61): ``understands`` is the app's translation of an older
    form of its own (nextime: ``alerts`` of the TestFlight app), not the device's word; the store keeps it so that
    ``chooses_kinds`` stays false."""
    if not ticket or len(ticket) > TICKET_MAX or not key or len(key) > 100 or not seal.key_valid(key):
        raise DeviceRefused("push_ticket_invalid")
    kinds = None if understands is None else tuple(dict.fromkeys(str(kind)[:32] for kind in understands[:100]))
    for other in store.devices_of(caller.holder.id):
        if str(other.id) != str(caller.device.id) and other.push is not None and other.push.ticket == ticket:
            store.set_push(other.id, None)
    store.set_push(
        caller.device.id,
        PushState(ticket=ticket, key=key, understands=kinds, chosen=None if kinds is None else bool(chosen)),
    )
    store.commit()


def unregister(store: Store, config: AppConfig, caller: Caller) -> None:
    """No more notifications for this device; it stays paired."""
    store.set_push(caller.device.id, None)
    store.commit()


def offered(config: AppConfig, holder: Holder) -> list[PushKind]:
    """The kinds the account may switch on its devices: ``operator_only`` ones only for operators."""
    return [kind for kind in config.all_kinds if holder.operator or not kind.operator_only]


def kinds(config: AppConfig, device: Device, holder: Holder, language: str) -> list[dict[str, Any]]:
    """The list of the app's settings and of the browser's card: id, words, on or off on this device."""
    found = []
    for kind in offered(config, holder):
        title, hint = kind.words(language, config.app)
        found.append(
            {
                "id": kind.id,
                "title": title,
                "hint": hint,
                "on": bool(device.kinds.get(kind.id, kind.default_on)),
                "operator_only": kind.operator_only,
            }
        )
    return found


def set_kinds(store: Store, config: AppConfig, device: Device, holder: Holder, changes: Mapping[str, bool]) -> Device:
    """Switch kinds on or off on one device; a kind the account is not offered is refused before anything changes."""
    allowed = {kind.id for kind in offered(config, holder)}
    for kind_id in changes:
        if kind_id not in allowed:
            raise DeviceRefused("kind_unknown")
    merged = {**device.kinds, **{kind_id: bool(on) for kind_id, on in changes.items()}}
    store.set_kinds(device.id, merged)
    store.commit()
    device.kinds = merged
    return device


def understood(config: AppConfig, device: Device, kind: str) -> bool:
    if device.push is None:
        return False
    known = device.push.understands if device.push.understands is not None else config.legacy_kinds
    return kind in known


def wanted(config: AppConfig, device: Device, holder: Holder, kind: str) -> bool:
    found = config.kind(kind)
    if found is None or (found.operator_only and not holder.operator):
        return False
    return bool(device.kinds.get(kind, found.default_on))


def message(kind: str, title: str, text: str = "", *, subtitle: str = "", **more: Any) -> dict[str, Any]:
    """A message in the common form of every app (since 0.1.7): ``{type, title, text}``, ``subtitle`` where the app
    names one (nexmail: the subject under the sender, the start of the mail as ``text``), then the app's own fields
    (``note_id``, ``reminder_id``, ``id``). ``tell`` adds ``account`` and ``server``. What a device shows of it is
    NexPush ``PushDisplay``; an app on it needs no adapter of its own."""
    found: dict[str, Any] = {"type": kind, "title": str(title)[:TITLE_MAX], "text": str(text)[:TEXT_MAX]}
    if subtitle:
        found["subtitle"] = str(subtitle)[:SUBTITLE_MAX]
    for name, value in more.items():
        found.setdefault(name, value)
    return found


def common(
    config: AppConfig, account_id: AccountId, kind: str, given: Mapping[str, Any] | bytes
) -> Mapping[str, Any] | bytes:
    """The common fields every message carries (since 0.1.7): ``type`` (the kind), ``account`` (whose device it is
    for), ``server`` (where the app has a mark of the server). The app's own values win; bytes that are a JSON object
    get them too (nextasks hands its plaintext over as bytes), other bytes stay as they are."""
    if isinstance(given, bytes):
        try:
            loaded = json.loads(given.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return given
        if not isinstance(loaded, dict):
            return given
        return common(config, account_id, kind, loaded)
    filled = dict(given)
    filled.setdefault("type", kind)
    filled.setdefault("account", account_id)
    if config.server_id is not None:
        filled.setdefault("server", config.server_id())
    return filled


def plaintext(message: Mapping[str, Any] | bytes) -> bytes:
    """What the device decrypts: compact JSON in the order the app gave the fields (or the app's own bytes)."""
    if isinstance(message, bytes):
        return message
    return json.dumps(dict(message), ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def tell(
    store: Store,
    config: AppConfig,
    account_id: AccountId,
    kind: str,
    message: Mapping[str, Any] | bytes,
    *,
    collapse: str = "",
    quiet: bool = False,
    badge: int | None = None,
    skip: DeviceId | None = None,
    send: Send | None = None,
    legacy: Mapping[str, Any] | bytes | None = None,
) -> Told:
    """One message of ``kind`` to every device of the account that may get it (``skip``: one device left out, the new
    one of a ``security`` notice). ``quiet``: a silent push that wakes the app (nextime); ``badge``: the number on the
    app's icon (nexmail). The app's own events call this; the module calls it for ``update`` and ``security``.

    Since 0.1.7 every message carries the common fields (``common``). ``legacy``: the message in the older form of the
    app's own, for a device that named nothing it understands, the published app before the module (nexmail-ios 1.1
    reads ``{titel, text, vorschau}``, where ``text`` is the subject and not the start of the mail, so both forms cannot
    stand in one message). It goes exactly as given; without it every device gets ``message``."""
    told = Told()
    relay = config.relay()
    holder = store.holder(account_id)
    if not relay or holder is None or holder.out or not store.switch(SWITCH_APP):
        return told
    body_text = plaintext(common(config, account_id, kind, message))
    old_text = None if legacy is None else plaintext(legacy)
    poster = send or post
    for device in store.devices_of(account_id):
        if device.push is None or (skip is not None and str(device.id) == str(skip)):
            continue
        if not understood(config, device, kind) or not wanted(config, device, holder, kind):
            continue
        sealed = old_text if old_text is not None and device.push.understands is None else body_text
        try:
            enc = seal.seal(sealed, device.push.key, config.push_info)
        except ValueError:
            logger.info("Push to one device failed: its key is not usable")
            told.failed += 1
            continue
        body: dict[str, Any] = {"ticket": device.push.ticket, "enc": enc}
        if collapse:
            body["collapse"] = collapse[:COLLAPSE_MAX]
        if quiet:
            body["quiet"] = True
        if badge is not None:
            body["badge"] = badge
        try:
            status = poster(f"{relay}/v1/send", body)
        except (OSError, ValueError) as error:
            logger.info("Push to one device failed: %s", type(error).__name__)
            told.failed += 1
            continue
        if status == 410:
            logger.info("A push ticket is gone; removing it")
            store.set_push(device.id, None)
            store.commit()
            told.gone += 1
        elif status == 200:
            told.sent += 1
        else:
            logger.info("Push to one device failed: HTTP %s", status)
            told.failed += 1
    return told


def tell_operators(
    store: Store,
    config: AppConfig,
    kind: str,
    message: Callable[[Holder], Mapping[str, Any] | bytes],
    *,
    collapse: str = "",
    send: Send | None = None,
) -> Told:
    """One message to every operator, in the words of each (``message(holder)``)."""
    total = Told()
    for account_id in store.operators():
        holder = store.holder(account_id)
        if holder is None or not holder.operator:
            continue
        told = tell(store, config, account_id, kind, message(holder), collapse=collapse, send=send)
        total.sent += told.sent
        total.gone += told.gone
        total.failed += told.failed
    return total
