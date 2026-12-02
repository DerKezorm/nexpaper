"""What every app's adapter offers the contract tests of sharing.

Copied unchanged into every app (``backend/tests/nexteilen/``). The app's adapter
(``backend/tests/nexteilen_adapter.py``) derives from ``StandardAdapter`` and fills in what is marked there.

Roles: ``owner`` owns the things the tests share (an operator or a member, as the app likes), ``friend`` and ``other``
are two more accounts of the server, ``anonymous`` is nobody signed in. Where the thing has no owner (``has_owner``
false: a space), ``owner`` is the account that made it and its only person with ``manage``."""

from __future__ import annotations

import importlib
import json
from contextlib import AbstractContextManager
from pathlib import Path
from types import ModuleType
from typing import Any


class StandardAdapter:
    #: Where the vendored packages live.
    package = "app.vendor.nexteilen"
    post_package = "app.vendor.nexpost"
    #: Where the app mounted ``nexteilen.api.router`` for the page, and for the iPhone apps (None: no app ways yet).
    prefix = "/api/sharing"
    app_prefix: str | None = "/api/app/1/sharing"
    #: The app's start question of the iPhone apps (``hello.features`` names ``shares``); None without app ways.
    hello: str | None = "/api/app/1/hello"
    #: Whether the thing of ``thing()`` has an owner (since 0.1.1). False for a thing that belongs to its members (a
    #: space in nexlore, nextasks, nexcanvas; a shared vault in nexpaper): ``owner`` made it and manages it, the
    #: contract then proves the form of such a thing (no owner in the answer, the own row, the last manager).
    has_owner: bool = True
    #: Where the app keeps the words and pages people read (since 0.1.3, decision 10), relative to the app's root:
    #: the page's sources by default; add the guide or the server's texts where they speak to people
    #: (``backend/app/guide``). Released "What's new" texts, vendored modules and tests are left out on their own.
    words_places: tuple[str, ...] = ("frontend/src",)
    #: Old words of sharing the app keeps on purpose (since 0.1.3): ``(path, old word, why)``, the path relative to the
    #: app's root and may be a pattern; the old word as the check names it. Empty is the rule.
    old_words_kept: tuple[tuple[str, str, str], ...] = ()

    def start(self) -> None:
        raise NotImplementedError

    def stop(self) -> None:
        pass

    def client(self, role: str) -> Any:
        """A test client signed in as ``owner``, ``friend`` or ``other`` in the browser, or ``anonymous``."""
        raise NotImplementedError

    def device(self, role: str) -> Any:
        """A test client with a paired device of the role (its token in the headers), for ``app_prefix``."""
        raise NotImplementedError

    def account_id(self, role: str) -> Any:
        raise NotImplementedError

    def address(self, role: str) -> str:
        """The role's mail address in effect."""
        raise NotImplementedError

    def thing(self) -> tuple[str, Any]:
        """``(kind, id)`` of a new thing of the owner that can be shared with the most levels the app offers (one is
        enough where the app has one, since 0.1.2); without an owner (``has_owner`` false) one that ``owner`` made,
        with ``owner`` as its only person, at ``manage``."""
        raise NotImplementedError

    def guest_thing(self) -> tuple[str, Any] | None:
        """``(kind, id)`` of a new thing of the owner that may have a guest link; None where the app has none."""
        return None

    def unshareable(self) -> tuple[str, Any] | None:
        """``(kind, id)`` of a thing of the owner that cannot be shared (nextime: a subscription); None for none."""
        return None

    def sees(self, role: str, kind: str, thing_id: Any) -> bool:
        """Whether the role finds the thing in the app's own lists (its sidebar, its route of things)."""
        raise NotImplementedError

    def guest_opens(self, url: str) -> bool:
        """Whether a guest without an account reads the thing at this address (the app's guest page answers 200)."""
        raise NotImplementedError

    def allow_guest_links(self, allowed: bool) -> None:
        """The operator's switch for guest links."""
        raise NotImplementedError

    def option_shows(self, role: str, kind: str, thing_id: Any, key: str) -> bool:
        """Whether the role, the thing shared with it, gets what the share's switch ``key`` lets through, in the app's
        own view (nexdiary: the ratings of the day for ``with_values``). Asked only where the kind has switches
        (``Kind.options``, since 0.1.2)."""
        raise NotImplementedError

    def switch_share_mail(self, role: str, on: bool) -> None:
        """The role switches the mail "X shared Y with you" on or off for itself (since 0.1.3, decision 8), the way
        the person does it on My account › Notifications (best through the app's own route), so that the contract
        proves the app's ``Store.share_mail`` reads that very choice."""
        raise NotImplementedError

    def block(self, role: str) -> None:
        """The operator blocks the role's account."""
        raise NotImplementedError

    def store(self) -> AbstractContextManager[Any]:
        """The app's ``nexteilen.Store`` over a session of its own, closed at the end (``with app.store() as own``)."""
        raise NotImplementedError


def package(app: StandardAdapter) -> ModuleType:
    return importlib.import_module(app.package)


def app_root(app: Any) -> Path:
    """The app's root folder (its repository), from where the vendored package lies (``MANIFEST.json`` names its
    path in the app)."""
    folder = Path(importlib.import_module(app.package).__file__ or "").resolve().parent
    manifest = json.loads((folder / "MANIFEST.json").read_text(encoding="utf-8"))
    return folder.parents[len(Path(manifest["vendor_path"]).parts) - 1]


def catch_mail(app: StandardAdapter) -> AbstractContextManager[Any]:
    return importlib.import_module(app.post_package + ".testing").catch_mail()


def code(response: Any) -> str:
    """The module's code of a refusal, in the module's form (``detail.code``) or an app's own (``code`` at the top or
    in ``detail``)."""
    try:
        body = response.json()
    except ValueError:
        return ""
    detail = body.get("detail") if isinstance(body, dict) else None
    if isinstance(detail, dict) and isinstance(detail.get("code"), str):
        return detail["code"]
    if isinstance(body, dict) and isinstance(body.get("code"), str):
        return body["code"]
    return ""


def path(prefix: str, kind: str, thing_id: Any, rest: str = "") -> str:
    return f"{prefix}/{kind}/{thing_id}{rest}"
