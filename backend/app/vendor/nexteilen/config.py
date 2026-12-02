"""What the app tells the module once at start: its name, its kinds of things with their levels and whether they may
have a guest link, where a guest's page is, and the codes its clients know.

    nexteilen.configure(nexteilen.AppConfig(
        app_name="nextime",
        kinds=(nexteilen.Kind("calendar", levels=("busy", "read", "edit"), guest=True,
                              phrase={"de": "den Kalender „{name}“", "en": "the calendar “{name}”"}),),
        guest_path=lambda kind, token: f"/abo/{token}",
        guest_feed=lambda kind, token: f"/abo/{token}.ics",
    ))
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .levels import ordered


def _as_int(text: str) -> Any:
    return int(text)


_OPTION_KEY = re.compile(r"^[a-z][a-z0-9_]{0,31}$")


@dataclass(frozen=True)
class Option:
    """A switch of one share beside its level (since 0.1.2), the app's own: what a person sees of the thing besides
    what the level gives. nexdiary: a shared day shows its ratings only ``with_values`` and its raw notes only
    ``with_notes``. The owner (or who manages it) sets it per person in the dialog; a new share starts with
    ``default``.

    ``key`` its name in routes, answers and ``Share.options`` (lower-case letters, digits and ``_``, a letter first, 32
    at most). ``words`` what the dialog calls it, per language (``{"de": "Werte", "en": "Values"}``); English is
    required, the page and the iPhone apps take their language, else the English. ``default`` on or off for a new
    share."""

    key: str
    words: Mapping[str, str]
    default: bool = False

    def __post_init__(self) -> None:
        if not _OPTION_KEY.match(self.key):
            raise ValueError(f"option {self.key!r}: lower-case letters, digits and _, a letter first, 32 at most")
        if not str(self.words.get("en", "")).strip():
            raise ValueError(f"option {self.key!r} needs its English words")
        object.__setattr__(self, "words", dict(self.words))
        object.__setattr__(self, "default", bool(self.default))


@dataclass(frozen=True)
class Kind:
    """A kind of thing the app shares. ``name`` its key in routes and answers (``calendar``, ``space``,
    ``address_book``; lower-case letters and ``_``). ``levels`` the levels things of this kind may offer (a thing
    narrows them, ``Thing.levels``). ``guest`` whether things of this kind may have a guest link (decision 7: only
    where it makes sense, never for contacts, vaults or a diary). ``phrase`` the thing in the mail "Alex shared … with
    you", per language with ``{name}`` (``{"de": "den Kalender „{name}“"}``); without one for a language the
    English, then „{name}“. ``thing_id`` turns the id of a route back into the app's (default ``int``).

    ``alone_may_leave`` (since 0.1.1), for things without an owner (a space): whether the last person in one may leave
    it, so that nobody has it any more. The app then lets the thing go in ``Store.remove_share`` (nextasks: a space
    without members goes after 30 days). Off: the last person stays, ``share_alone``. Either way the last person with
    ``manage`` stays while others are still in it (``share_last_manager``).

    ``options`` (since 0.1.2): the app's switches of every share of this kind beside its level (``Option``), each set
    per person; none by default. One level is enough for a kind (nexdiary: a day is shared to read, its switches say
    what goes with it)."""

    name: str
    levels: tuple[str, ...]
    guest: bool = False
    phrase: Mapping[str, str] = field(default_factory=dict)
    thing_id: Callable[[str], Any] = _as_int
    alone_may_leave: bool = False
    options: tuple[Option, ...] = ()

    def __post_init__(self) -> None:
        if not self.name or not all(char.islower() or char == "_" for char in self.name):
            raise ValueError(f"kind {self.name!r}: lower-case letters and _ only")
        if not self.levels:
            raise ValueError(f"kind {self.name!r} offers no level")
        object.__setattr__(self, "levels", ordered(self.levels))
        options = tuple(self.options)
        keys = [option.key for option in options]
        if len(keys) != len(set(keys)):
            raise ValueError(f"kind {self.name!r} names an option twice")
        object.__setattr__(self, "options", options)


def _no_feed(kind: str, token: str) -> str | None:
    return None


@dataclass(frozen=True)
class AppConfig:
    """``app_name`` as the app calls itself (in the mail: "… in nextime"). ``kinds`` its kinds of things.
    ``guest_path(kind, token)`` the path of a guest's page (nextime ``/abo/<token>``), ``guest_feed(kind, token)`` a
    second address for programs (nextime the subscription ``/abo/<token>.ics``), None for none. ``mail``: whether a
    person gets a mail when something is shared with it (decision 4, default on; decision 8: every app keeps it on, the
    person switches it off for itself, ``Store.share_mail``; off only for a test or a server that sends no mail).
    ``account_id`` turns the id of a route back into the app's (default ``int``). ``error_codes`` maps the module's
    codes to older ones of the app."""

    app_name: str
    kinds: tuple[Kind, ...]
    guest_path: Callable[[str, str], str] = lambda kind, token: f"/guest/{kind}/{token}"
    guest_feed: Callable[[str, str], str | None] = _no_feed
    mail: bool = True
    account_id: Callable[[str], Any] = _as_int
    error_codes: Mapping[str, str] = field(default_factory=dict)

    def kind(self, name: str) -> Kind | None:
        return next((kind for kind in self.kinds if kind.name == name), None)


_current: AppConfig | None = None


def configure(config: AppConfig) -> AppConfig:
    global _current
    names = [kind.name for kind in config.kinds]
    if not names or len(names) != len(set(names)):
        raise ValueError("an app names each kind once, and at least one")
    _current = config
    return config


def current() -> AppConfig:
    if _current is None:
        raise RuntimeError("nexteilen.configure(...) was not called at start")
    return _current
