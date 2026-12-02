"""What sharing is made of, and the ``Store`` the app implements over its own tables.

A share is a thing, a person and a level (decision 4). The thing and its shares stay in the app's tables (nextime
``calendar_shares``, nextasks its members, nexfolk its address book shares): every app answers "who sees what" in
its own queries, joins and sync tokens, and the module never asks it to move them. The store says what a thing is
(``Thing``), who it is shared with (``Share``), who the people of the server are (``Person``) and keeps the guest link
(``GuestLink``); the module decides who may do what, what the dialog shows, and writes the mail.

Ids: an account's id and a thing's id are what the app uses (an ``int`` in most apps). In a route they arrive as
text; ``AppConfig.account_id`` and ``Kind.thing_id`` turn them back (default ``int``).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, tzinfo
from typing import Any, Protocol

AccountId = Any
ThingId = Any


@dataclass(frozen=True)
class Person:
    """An account of the server as everybody may see it: no address, no username, no role (decision 2: the people of
    the server with picture and name, never their addresses to others).

    ``name`` the shown name (the display name, else the username: ``nexkonten``'s ``shown_name``). ``picture`` the
    address of the account's own picture with its version (``/api/accounts/3/avatar?v=1764567890``), "" without one;
    the page and the iPhone apps then draw the letter and hue of ``nexkonten.avatars.placeholder``. ``color`` the
    app's colour of this person (nextime, nexfolk), "" for none. ``blocked`` a blocked or deleted account: never
    offered, never named in a list."""

    id: AccountId
    name: str
    picture: str = ""
    color: str = ""
    blocked: bool = False


@dataclass(frozen=True)
class Thing:
    """What can be shared. ``kind`` one of the app's kinds (``AppConfig.kinds``), ``id`` the app's id, ``name`` as the
    owner named it, ``owner`` the account that owns it (one per thing), or None for a thing that belongs to its
    members (a space in nexlore, nextasks, nexcanvas; a shared vault in nexpaper): then the people with ``manage``
    share it, the last of them stays while others are in it (``share_last_manager``), and the only person in it
    leaves only where the kind allows it (``Kind.alone_may_leave``, else ``share_alone``).

    ``levels``: the levels this thing offers, from its kind's (None: all of the kind's; ``()``, or none of the kind's:
    it cannot be shared, ``share_not_shareable``). nextime offers ``read``/``edit`` for an own calendar and
    ``busy``/``read`` for one from iCloud. ``guest``: whether this thing may have a guest link (None: as its kind
    says; nextime: only own calendars). ``link``: where the thing opens in the app, a path (``/calendar/12``) or an
    address; the mail to a person it was shared with carries it as its button ("" for none)."""

    kind: str
    id: ThingId
    name: str
    owner: AccountId | None
    levels: tuple[str, ...] | None = None
    guest: bool | None = None
    link: str = ""


@dataclass(frozen=True)
class Share:
    """The thing is shared with ``account`` at ``level``, since ``since`` (None where the app does not know).
    ``options`` (since 0.1.2): the share's switches by key (``Kind.options``); a switch it does not name counts as its
    ``Option.default``. Empty for a kind without switches."""

    account: AccountId
    level: str
    since: datetime | None = None
    options: Mapping[str, bool] = field(default_factory=dict)


@dataclass(frozen=True)
class GuestLink:
    """The read link of a thing for guests without an account (decision 7). ``token_hash`` finds it (SHA-256 of the
    token, hex); ``sealed`` is the token sealed with the app's key (``Store.seal``), so that the owner can copy the
    same address again later (a new address would end every guest's subscription). ``expires_at`` the first instant it
    no longer holds (the day after the chosen last day, at midnight on the clock of the one who chose it), None until
    revoked; ``expires_on`` that last day as chosen (``2027-03-31``), "" for none. ``since`` when it was made."""

    token_hash: str
    sealed: str
    since: datetime | None = None
    expires_at: datetime | None = None
    expires_on: str = ""
    by: AccountId = None


@dataclass(frozen=True)
class Viewer:
    """The account asking, as the app's dependency gives it: ``id``, whether it is an operator (the hint "New people
    are invited by the operator" then links to the accounts), and the language of its page for the answers that
    carry words (none today; the mail takes the recipient's)."""

    id: AccountId
    operator: bool = False
    language: str = ""


@dataclass(frozen=True)
class Change:
    """What the module asks the store to do, handed to ``Store.set_share``/``Store.remove_share``: ``by`` the account
    that made the change (the owner, one with ``manage``, or the person itself when it leaves), ``before`` the level
    before (None: a new share), ``left`` true when the person removed itself ("Leave"). ``options`` (since 0.1.2): for
    ``set_share``, every switch of the kind as the share has it after the change (``{"with_values": True, …}``), to
    keep with the share; empty for a kind without switches and for ``remove_share``."""

    by: AccountId
    before: str | None = None
    left: bool = False
    options: Mapping[str, bool] = field(default_factory=dict)


class Store(Protocol):
    """What the app implements over its own tables, bound to the request's session. The module never commits; the
    route calls ``commit`` once at the end, so a change and its mail in the outbox go together."""

    def thing(self, kind: str, thing_id: ThingId) -> Thing | None:
        """The thing, whoever asks (the module checks the access); None when there is none or it is in the trash."""

    def shares(self, kind: str, thing_id: ThingId) -> list[Share]:
        """Everybody it is shared with, in the order they got it (the owner is not among them). Shares with deleted
        accounts may be left out; the module leaves out every account ``person`` does not find or finds blocked.
        Asked for a thing in the trash too (``thing`` None) when somebody leaves it: whom the app lists then may end
        their share (since 0.1.1); an app that lists nobody there keeps such shares until the thing is back or gone."""

    def set_share(self, kind: str, thing_id: ThingId, account: AccountId, level: str, change: Change) -> None:
        """Share the thing with the account at ``level``, or change the level of its share, or its switches
        (``change.options``, since 0.1.2; the level may then stay as it is). The app does here what goes with it
        (nextime: every event counts as changed, the account's collections)."""

    def remove_share(self, kind: str, thing_id: ThingId, account: AccountId, change: Change) -> None:
        """End the share (``change.left``: the person left; else the owner or a manager took it back)."""

    def people(self) -> list[Person]:
        """Every account of the server, blocked and deleted ones as ``blocked`` or left out."""

    def person(self, account: AccountId) -> Person | None:
        """One account, also a blocked one (as ``blocked``); None for none."""

    def person_by_address(self, address: str) -> Person | None:
        """The account whose address in effect is exactly this one, upper and lower case alike (``nexkonten``'s
        ``find_by_email``); None for none or more than one. The address is never handed back."""

    def guest_link(self, kind: str, thing_id: ThingId) -> GuestLink | None: ...

    def save_guest_link(self, kind: str, thing_id: ThingId, link: GuestLink) -> None:
        """Keep the link of the thing (one per thing: a new one replaces the old)."""

    def remove_guest_link(self, kind: str, thing_id: ThingId) -> None: ...

    def guest_link_by_hash(self, token_hash: str) -> tuple[str, ThingId, GuestLink] | None:
        """Kind, thing id and link of the token with this hash, or None."""

    def guest_links_allowed(self) -> bool:
        """Whether the operator allows guest links (a switch of the app, Server › General)."""

    def seal(self, text: str) -> str:
        """The token sealed with the app's key and a context of its own (nextime ``encrypt_secret``)."""

    def unseal(self, sealed: str) -> str:
        """The token again, "" when it cannot be read (a backup restored with another key)."""

    def time_zone(self, account: AccountId) -> tzinfo:
        """The account's time zone (the last day of a guest link counts on its clock)."""

    def base_url(self) -> str:
        """The server's address as the request reached it, without a slash at the end (``https://time.example.com``):
        guest addresses and the button of the mail start with it."""

    def share_mail(self, account: AccountId) -> bool:
        """Whether the account wants the mail "X shared Y with you" (decision 8, since 0.1.3): True until the person
        switched it off. The app keeps this one choice of the person where it keeps the account's other notification
        choices (My account › Notifications: nexlore ``Account.notify``, nextasks ``notify_routes``, nexfolk
        ``preferences``), a missing choice is True. The module asks it before ``notify`` for every new share; a store
        without this method counts as True."""

    def notify(self, account: AccountId) -> Any:
        """Where a mail to this account goes: ``nexpost.app_letters.recipient(<the app's post store>, <account>)``,
        a ``nexpost`` ``Recipient`` or None (no address, no mail server). Since 0.1.3 the person's choice is
        ``share_mail``'s, not this method's: an app that asked its notification choices here asks them there."""

    def send(self, letter: Any) -> None:
        """Put the mail into the outbox: ``nexpost.outbox.queue(<the app's post store>, letter)``."""

    def commit(self) -> None: ...
