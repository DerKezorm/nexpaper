"""Who may do what, and what the dialog "Share" shows (decisions 2, 4, 5).

- **Access:** the owner has every right; a person with a share has its level; nobody else has any. ``level_of`` and
  ``may`` answer "may X see / read / edit / manage Y" for the app's own code too.
- **Sharing** (adding people, changing their level, taking a share back, the guest link) is for the owner and for
  people with ``manage``. Nobody changes the owner, nor its own level; anybody with a share may leave. A thing
  without an owner (a space) keeps at least one person with ``manage`` while others are in it: the last one is
  neither lowered, removed nor leaves (``share_last_manager``). Alone in it, that person leaves only where the app
  lets such a thing go (``Kind.alone_may_leave``), else ``share_alone`` (since 0.1.1). ``leave_refusal`` says which,
  the dialog's ``me.may_leave`` and ``me.leave_refused`` carry it to the page and the iPhone apps.
- **The dialog** is for those who may share. People with a share but without ``manage`` get ``share_not_allowed``:
  they never see who else has the thing (nextime TIME-19 AC-16).
- **People:** every account of the server except oneself and blocked or deleted ones, with picture and name, never an
  address. An address typed into the search finds the one account with exactly that address, without handing it back.
- **Mail:** a new share sends the person "Alex shared … with you" through ``post`` (``notice.py``); a changed level, a
  share taken back or a person leaving sends nothing.
- **Switches** (since 0.1.2): where the app gives a kind its own switches (``Kind.options``), every share carries them,
  a new one with their defaults; whoever shares sets them per person, a changed switch mails nothing.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from . import notice
from .config import AppConfig, Kind, current
from .errors import ShareError
from .levels import MANAGE, OWNER, allows, default_for
from .model import AccountId, Change, Person, Share, Store, Thing, ThingId, Viewer
from .shared import placeholder

#: Most accounts the people list names (a family or a small office has far fewer; a bigger server finds the rest by
#: their address).
PEOPLE_MAX = 500
_ADDRESS = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,252}$")


def _same(first: AccountId, second: AccountId) -> bool:
    return str(first) == str(second)


def _kind(config: AppConfig, name: str) -> Kind:
    found = config.kind(name)
    if found is None:
        raise ShareError("share_not_found", "Not found.")
    return found


def thing_id(kind: str, text: str, config: AppConfig | None = None) -> ThingId:
    """The app's id of a thing from the text of a route; ``share_not_found`` for one that cannot be an id."""
    found = _kind(config or current(), kind)
    try:
        return found.thing_id(text)
    except (TypeError, ValueError):
        raise ShareError("share_not_found", "Not found.") from None


def account_id(text: str, config: AppConfig | None = None) -> AccountId:
    try:
        return (config or current()).account_id(text)
    except (TypeError, ValueError):
        raise ShareError("share_person_not_found", "This person does not exist.") from None


def levels_of(thing: Thing, kind: Kind) -> tuple[str, ...]:
    """The levels this thing offers: its own within its kind's, weakest first."""
    if thing.levels is None:
        return kind.levels
    return tuple(level for level in kind.levels if level in thing.levels)


def guest_offered(thing: Thing, kind: Kind) -> bool:
    return kind.guest and thing.guest is not False


def level_of(store: Store, kind: str, thing_id: ThingId, account: AccountId) -> str | None:
    """``owner``, the level of the account's share, or None: no access (also for a thing that is not there)."""
    thing = store.thing(kind, thing_id)
    if thing is None:
        return None
    if thing.owner is not None and _same(thing.owner, account):
        return OWNER
    for share in store.shares(kind, thing_id):
        if _same(share.account, account):
            return share.level
    return None


def may(store: Store, kind: str, thing_id: ThingId, account: AccountId, need: str) -> bool:
    """Whether the account may do what ``need`` asks (``see``, ``read``, ``edit``, ``manage``) with the thing."""
    return allows(level_of(store, kind, thing_id, account), need)


def _person_view(person: Person) -> dict[str, Any]:
    letter, hue = placeholder(person.name)
    return {"id": person.id, "name": person.name, "picture": person.picture or None, "letter": letter, "hue": hue,
            "color": person.color or None}


def options_of(kind: Kind, share: Share | None) -> dict[str, bool]:
    """Every switch of the kind as the share has it (a new share, ``None``: their defaults); empty for a kind without
    switches (since 0.1.2)."""
    held = share.options if share is not None else {}
    return {option.key: bool(held.get(option.key, option.default)) for option in kind.options}


def _options_view(kind: Kind) -> list[dict[str, Any]]:
    return [{"key": option.key, "words": dict(option.words), "default": option.default} for option in kind.options]


def _wanted(kind: Kind, given: Mapping[str, object] | None) -> dict[str, bool]:
    """The switches a request names, checked: only the kind's, each on or off; ``share_option_invalid`` else."""
    if not given:
        return {}
    known = {option.key for option in kind.options}
    for key, value in given.items():
        if key not in known or not isinstance(value, bool):
            raise ShareError("share_option_invalid", "This switch is not offered here.", field="options")
    return {key: bool(value) for key, value in given.items()}


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _found(store: Store, config: AppConfig, kind: str, thing_id: ThingId, viewer: Viewer) -> tuple[Thing, Kind, str]:
    """The thing and the viewer's level, when the viewer sees it; else ``share_not_found`` (never telling whether it
    exists)."""
    found_kind = _kind(config, kind)
    thing = store.thing(kind, thing_id)
    if thing is None:
        raise ShareError("share_not_found", "Not found.")
    level = level_of(store, kind, thing_id, viewer.id)
    if level is None:
        raise ShareError("share_not_found", "Not found.")
    return thing, found_kind, level


def _managed(store: Store, config: AppConfig, kind: str, thing_id: ThingId, viewer: Viewer) -> tuple[Thing, Kind]:
    thing, found_kind, level = _found(store, config, kind, thing_id, viewer)
    if not allows(level, MANAGE):
        raise ShareError("share_not_allowed", "Only the owner and who manages it share this.")
    if not levels_of(thing, found_kind):
        raise ShareError("share_not_shareable", "This cannot be shared.")
    return thing, found_kind


def _living(store: Store, account: AccountId) -> Person | None:
    person = store.person(account)
    return person if person is not None and not person.blocked else None


def people(store: Store, viewer: Viewer) -> list[dict[str, Any]]:
    """Every account of the server for the row of pictures: not oneself, not blocked or deleted ones, by name."""
    found = [person for person in store.people() if not person.blocked and not _same(person.id, viewer.id)]
    found.sort(key=lambda person: (person.name.casefold(), str(person.id)))
    return [_person_view(person) for person in found[:PEOPLE_MAX]]


def find(store: Store, viewer: Viewer, address: str) -> dict[str, Any] | None:
    """The one account with exactly this address (typed into the search), or None; never oneself, never a blocked
    one. The answer names no address."""
    text = (address or "").strip()
    if len(text) > 254 or not _ADDRESS.match(text):
        raise ShareError("share_address_invalid", "This is no address.", field="address")
    person = store.person_by_address(text)
    if person is None or person.blocked or _same(person.id, viewer.id):
        return None
    return _person_view(person)


def sharing(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, config: AppConfig | None = None) -> dict:
    """What the dialog "Share" shows: the thing, its levels, the owner, who has access with which level and since when,
    the viewer's own level, and the guest link where the thing may have one."""
    from . import guest

    config = config or current()
    thing, found_kind = _managed(store, config, kind, thing_id, viewer)
    owner = store.person(thing.owner) if thing.owner is not None else None
    refused = leave_refusal(store, thing, found_kind, viewer.id)
    rows = []
    for share in store.shares(kind, thing_id):
        person = _living(store, share.account)
        if person is None or (thing.owner is not None and _same(person.id, thing.owner)):
            continue
        rows.append({"person": _person_view(person), "level": share.level, "since": _iso(share.since),
                     "options": options_of(found_kind, share)})
    return {
        "thing": {"kind": kind, "id": thing.id, "name": thing.name},
        "levels": list(levels_of(thing, found_kind)),
        "default_level": default_for(levels_of(thing, found_kind)),
        "options": _options_view(found_kind),
        "owner": _person_view(owner) if owner is not None else None,
        "people": rows,
        "me": {"id": viewer.id, "level": level_of(store, kind, thing_id, viewer.id), "operator": viewer.operator,
               "may_leave": refused is None, "leave_refused": refused},
        "guest": guest.view(store, config, thing, found_kind),
    }


def share(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, account: AccountId, level: str,
          config: AppConfig | None = None, options: Mapping[str, object] | None = None) -> bool:
    """Shares the thing with the account at ``level``, or changes the level; the same request twice changes nothing.
    ``options`` (since 0.1.2): switches of the kind to set for this person (those it does not name stay as they are, a
    new share takes their defaults). A new share puts the mail to the person into the outbox. True when something
    changed."""
    config = config or current()
    thing, found_kind = _managed(store, config, kind, thing_id, viewer)
    if level not in levels_of(thing, found_kind):
        raise ShareError("share_level_invalid", "This level is not offered here.", field="level")
    given = _wanted(found_kind, options)
    if thing.owner is not None and _same(account, thing.owner):
        raise ShareError("share_owner", "The owner keeps every right.")
    if _same(account, viewer.id):
        raise ShareError("share_self", "You cannot change your own access.")
    person = _living(store, account)
    if person is None:
        raise ShareError("share_person_not_found", "This person does not exist.")
    before = level_of(store, kind, thing_id, person.id)
    held = next((found for found in store.shares(kind, thing_id) if _same(found.account, person.id)), None)
    current_options = options_of(found_kind, held if before is not None else None)
    wanted = {**current_options, **given}
    if before == level and wanted == current_options:
        return False
    store.set_share(kind, thing.id, person.id, level, Change(by=viewer.id, before=before, options=wanted))
    if before is None and config.mail and wants_mail(store, person.id):
        _mail(store, config, found_kind, thing, level, viewer, person)
    return True


def wants_mail(store: Store, account: AccountId) -> bool:
    """Whether the account gets the mail "X shared Y with you" (decision 8, since 0.1.3): yes until the person switches
    it off. The app keeps the choice where it keeps the account's other notification choices and says it in
    ``Store.share_mail``; a store without that method (0.1.2) counts as yes."""
    ask = getattr(store, "share_mail", None)
    return True if ask is None else bool(ask(account))


def _mail(store: Store, config: AppConfig, kind: Kind, thing: Thing, level: str, viewer: Viewer,
          person: Person) -> None:
    recipient = store.notify(person.id)
    if recipient is None:
        return
    by = store.person(viewer.id)
    store.send(notice.letter(config, kind, thing, level, by.name if by else "", recipient, store.base_url()))


def _keep_a_manager(store: Store, thing: Thing, account: AccountId) -> None:
    """A thing without an owner keeps one person with ``manage``: refuse to lower or remove the last one."""
    if thing.owner is not None:
        return
    managers = [share.account for share in store.shares(thing.kind, thing.id) if share.level == MANAGE
                and _living(store, share.account) is not None]
    if len(managers) == 1 and _same(managers[0], account):
        raise ShareError("share_last_manager", "Somebody has to keep managing this.")


def unshare(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, account: AccountId,
            config: AppConfig | None = None) -> bool:
    """Takes a share back; a person removing itself leaves (allowed for anybody with a share). True when something
    changed; a share that is not there changes nothing."""
    config = config or current()
    if _same(account, viewer.id):
        return leave(store, viewer, kind, thing_id, config)
    thing, _ = _managed(store, config, kind, thing_id, viewer)
    if thing.owner is not None and _same(account, thing.owner):
        raise ShareError("share_owner", "The owner keeps every right.")
    before = level_of(store, kind, thing_id, account)
    if before is None:
        return False
    _keep_a_manager(store, thing, account)
    store.remove_share(kind, thing.id, account, Change(by=viewer.id, before=before))
    return True


_STAYS = {
    "share_owner": "The owner keeps every right.",
    "share_last_manager": "Somebody has to keep managing this.",
    "share_alone": "You are the only one in it and cannot leave it.",
}


def leave_refusal(store: Store, thing: Thing, kind: Kind, account: AccountId) -> str | None:
    """Why the account may not leave the thing, as the code a refusal carries; None when it may (since 0.1.1).

    - ``share_owner``: the owner of a thing never leaves it.
    - ``share_last_manager``: in a thing without an owner, the last person with ``manage`` stays while anybody else is
      in it (blocked people too: they still hold it); somebody else gets ``manage`` first.
    - ``share_alone``: the only person in a thing without an owner stays, unless the app lets such a thing go
      (``Kind.alone_may_leave``) and it is one that can be shared at all (nextasks' "Private" cannot: nobody leaves it).
    """
    if thing.owner is not None:
        return "share_owner" if _same(thing.owner, account) else None
    shares = store.shares(thing.kind, thing.id)
    mine = next((share for share in shares if _same(share.account, account)), None)
    if mine is None or mine.level != MANAGE:
        return None
    managers = [share.account for share in shares if share.level == MANAGE and not _same(share.account, account)
                and _living(store, share.account) is not None]
    if managers:
        return None
    if any(not _same(share.account, account) for share in shares):
        return "share_last_manager"
    return None if kind.alone_may_leave and levels_of(thing, kind) else "share_alone"


def leave(store: Store, viewer: Viewer, kind: str, thing_id: ThingId, config: AppConfig | None = None) -> bool:
    """The person leaves a thing shared with it; refused as ``leave_refusal`` says (the owner, the last manager while
    others are in it, the only person where the app keeps the thing). A thing in the trash is left without these
    rules by whoever still holds a share on it (since 0.1.1)."""
    config = config or current()
    found_kind = _kind(config, kind)
    if store.thing(kind, thing_id) is None:
        # In the trash (``Store.thing`` gives None): whoever still holds a share on it may end it, so that it leaves
        # that person's lists (nexnotes: a note its owner put in the trash). Nothing else of it is told; who holds no
        # share learns nothing (``share_not_found``). An app whose ``shares`` lists none for such a thing keeps it so.
        held = next((share for share in store.shares(kind, thing_id) if _same(share.account, viewer.id)), None)
        if held is None:
            raise ShareError("share_not_found", "Not found.")
        store.remove_share(kind, thing_id, viewer.id, Change(by=viewer.id, before=held.level, left=True))
        return True
    thing, found_kind, level = _found(store, config, kind, thing_id, viewer)
    refused = leave_refusal(store, thing, found_kind, viewer.id)
    if refused is not None:
        raise ShareError(refused, _STAYS[refused])
    store.remove_share(kind, thing.id, viewer.id, Change(by=viewer.id, before=level, left=True))
    return True
