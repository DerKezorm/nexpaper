"""The shared module teilen (``vendor/nexteilen``, teilen 0.1.3) over nexpaper's own tables: a vault is the thing,
``vault_members`` holds who is in it at which level, the accounts are the people.

Two forms of one kind ``vault`` (plan "Teilen – Modul", T3 and T16):

- **A personal vault** (``personal_of``) has an owner: its person, who always manages it, is never changed, removed
  or leaves. The owner's own row in ``vault_members`` (``manage``) stays where it is; the module does not list it.
- **A shared vault** (a household, an office; made by the operator) has no owner: the people with ``manage`` share
  it, the last of them stays while others are in it (``share_last_manager``), and the only person in it stays too
  (``share_alone``, no ``alone_may_leave``): a shared vault goes only by "Delete vault", never by being left.

The levels are ``read``, ``edit`` and ``manage``, the names nexpaper has always stored (T2: nexpaper keeps its values),
so no row is turned over. No guest link (decision 7: never for vaults): the links to one document (recipient, counter,
download) and the upload requests stay nexpaper's own tools (T9).

Sharing a vault and taking it back go through ``services/vaults.py`` as the routes of before did (the markers for the
feed: ``vault_refresh``, ``vault_lost``). What a share in a vault means for its documents stays nexpaper's rule
(T15): a member sees every document of the vault; a document is shared one by one in its own dialog, beside its links
(``services/sharing.py``), because the vault's managers share a document they have no share of.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from datetime import datetime, tzinfo
from typing import Any

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..models import EDIT, MANAGE, OPERATOR, READ, Account, Vault, VaultMember
from ..vendor import nexpost, nexteilen
from . import settings_service, timezones, vaults

logger = logging.getLogger("nexpaper.sharing")

KIND = "vault"
LEVELS = (READ, EDIT, MANAGE)
#: Where a vault opens in the page (the button of the mail).
LINK = "/tresore"


def configure() -> None:
    nexteilen.configure(nexteilen.AppConfig(
        app_name="nexpaper",
        kinds=(nexteilen.Kind(
            KIND,
            levels=LEVELS,
            guest=False,
            phrase={"de": "den Tresor „{name}“", "en": "the vault “{name}”", "fr": "le coffre « {name} »"},
            alone_may_leave=False,
        ),),
    ))


class TeilenStore:
    """``nexteilen.Store`` inside one session. ``base`` the server's address for the button of the mail."""

    def __init__(self, db: Session, *, base: str = "") -> None:
        self.db = db
        self.base = base.rstrip("/")
        self._post: Any = None

    # --- Things and shares --------------------------------------------------------------------------------------

    def _vault(self, kind: str, thing_id: Any) -> Vault | None:
        if kind != KIND or not str(thing_id).isdigit():
            return None
        return self.db.get(Vault, int(thing_id))

    def thing(self, kind: str, thing_id: Any) -> nexteilen.Thing | None:
        vault = self._vault(kind, thing_id)
        if vault is None:
            return None
        name = vault.name
        if vault.personal_of is not None:
            # A personal vault is named after its person as they are called now (``vaults.listing``).
            owner = self.db.get(Account, vault.personal_of)
            name = (owner.display_name or owner.name) if owner is not None else vault.name
        return nexteilen.Thing(kind=KIND, id=vault.id, name=name, owner=vault.personal_of, guest=False, link=LINK)

    def shares(self, kind: str, thing_id: Any) -> list[nexteilen.Share]:
        vault = self._vault(kind, thing_id)
        if vault is None:
            return []
        # Blocked people stay in the list (they still hold the vault, ``vaults._hidden``); deleted ones do not count
        # (``vaults._managers``). The owner of a personal vault is the owner, not a share. In the order they came in.
        rows = self.db.execute(
            select(VaultMember.user_id, VaultMember.right).join(Account, Account.id == VaultMember.user_id)
            .where(VaultMember.vault_id == vault.id, Account.deleted_at.is_(None))
            .order_by(text("vault_members.rowid"))).all()
        return [nexteilen.Share(account=user_id, level=right) for user_id, right in rows
                if user_id != vault.personal_of]

    def set_share(self, kind: str, thing_id: Any, account: Any, level: str, change: nexteilen.Change) -> None:
        vault = self._vault(kind, thing_id)
        if vault is None:
            return
        vaults.set_member(self.db, int(change.by), vault.id, int(account), level)
        logger.info("Vault %s vault_id=%s account_id=%s level=%s by=%s",
                    "shared" if change.before is None else "level changed", vault.id, account, level, change.by)

    def remove_share(self, kind: str, thing_id: Any, account: Any, change: nexteilen.Change) -> None:
        vault = self._vault(kind, thing_id)
        if vault is None:
            return
        if change.left:
            vaults.leave(self.db, int(account), vault.id)
        else:
            vaults.remove_member(self.db, int(change.by), vault.id, int(account))
        logger.info("%s vault_id=%s account_id=%s by=%s", "Vault left" if change.left else "Share taken back",
                    vault.id, account, change.by)

    # --- People -------------------------------------------------------------------------------------------------

    @staticmethod
    def _person(row: Account) -> nexteilen.Person:
        gone = row.blocked_at is not None or row.deleted_at is not None
        picture = ""
        if row.avatar_at is not None and not gone:
            # The same address for the page and the iPhone app: ``/api/v1/avatars`` takes a session and a device's key.
            picture = f"/api/v1/avatars/{row.id}?v={int(row.avatar_at.timestamp())}"
        return nexteilen.Person(id=row.id, name=row.display_name or row.name, picture=picture, blocked=gone)

    def people(self) -> list[nexteilen.Person]:
        return [self._person(row) for row in self.db.scalars(select(Account).where(Account.deleted_at.is_(None)))]

    def person(self, account: Any) -> nexteilen.Person | None:
        row = self.db.get(Account, int(account)) if str(account).isdigit() else None
        return self._person(row) if row is not None else None

    def person_by_address(self, address: str) -> nexteilen.Person | None:
        from .konten_store import KontenStore

        found = [self.db.get(Account, int(row.id)) for row in KontenStore(self.db).find_by_email(address)]
        rows = [row for row in found if row is not None and row.deleted_at is None]
        return self._person(rows[0]) if len(rows) == 1 else None

    # --- Guest links (none for vaults, decision 7) --------------------------------------------------------------

    def guest_link(self, kind: str, thing_id: Any) -> nexteilen.GuestLink | None:
        return None

    def save_guest_link(self, kind: str, thing_id: Any, link: nexteilen.GuestLink) -> None:
        raise RuntimeError("a vault has no guest link")

    def remove_guest_link(self, kind: str, thing_id: Any) -> None:
        return None

    def guest_link_by_hash(self, token_hash: str) -> tuple[str, Any, nexteilen.GuestLink] | None:
        return None

    def guest_links_allowed(self) -> bool:
        return False

    def seal(self, text: str) -> str:
        raise RuntimeError("a vault has no guest link")

    def unseal(self, sealed: str) -> str:
        return ""

    def time_zone(self, account: Any) -> tzinfo:
        row = self.db.get(Account, int(account)) if str(account).isdigit() else None
        if row is None:
            zone = datetime.now().astimezone().tzinfo
            assert zone is not None
            return zone
        return timezones.zone_of(row)

    def base_url(self) -> str:
        return self.base

    # --- Mail ---------------------------------------------------------------------------------------------------

    def _post_store(self) -> Any:
        if self._post is None:
            from .post_store import PostStore

            self._post = PostStore(self.db)
        return self._post

    def share_mail(self, account: Any) -> bool:
        """The person's choice on My account › Notifications (``reminder_settings.share_mail``): on without a row."""
        from . import reminders

        return reminders.preferences_of(self.db, int(account)).share_mail

    def notify(self, account: Any) -> Any:
        from . import post_store

        # Without a mail server nothing waits in the outbox (as ``kontenpost.queue``).
        if not post_store.configured(self.db):
            return None
        return self._post_store().recipient(account)

    def send(self, letter: Any) -> None:
        nexpost.outbox.queue(self._post_store(), letter)

    def commit(self) -> None:
        self.db.commit()


# --- The dependencies of the routes ---------------------------------------------------------------------------------


def store(request: Request) -> Iterator[TeilenStore]:
    from ..db import SessionLocal

    with SessionLocal() as db:
        base = settings_service.public_url(db) or str(request.base_url).rstrip("/")
        yield TeilenStore(db, base=base)


def viewer_of(account: Account) -> nexteilen.Viewer:
    return nexteilen.Viewer(id=account.id, operator=account.role == OPERATOR, language=account.language or "")


def browser_viewer(request: Request) -> nexteilen.Viewer:
    """The page: a signed-in browser only (a device's key speaks under ``/api/app/1``)."""
    from ..deps import require_browser_account

    return viewer_of(require_browser_account(request))


def _app_viewer() -> Any:
    """The iPhone and iPad app: the device's key, as every route of ``/api/app/1`` (geraete's ``api.device``)."""
    from ..db import SessionLocal
    from ..routers.app_devices import CONFIG
    from ..vendor.nexgeraete import api
    from . import geraete_store

    device = api.device(config=CONFIG, store=geraete_store.store, clock=geraete_store.now)

    def dependency(caller: Any = Depends(device)) -> nexteilen.Viewer:
        with SessionLocal() as db:
            row = db.get(Account, int(caller.holder.id))
            if row is None:
                raise HTTPException(status_code=401, detail={"code": "token_invalid", "message": "No valid key."})
            return viewer_of(row)

    return dependency


def _refusal(code: str, message: str, status: int, field: str = "") -> HTTPException:
    """The module's refusals in nexpaper's form (``{"detail": {"code", "message"}}``, ``field`` when there is one)."""
    from ..errors import error

    return error(code, message, status, **({"field": field} if field else {}))


#: The module's bodies beside nexpaper's own ``LinkIn`` (the links to a document) in the description (T20).
SCHEMA_NAMES = {"LevelIn": "SharingLevelIn", "LinkIn": "SharingGuestLinkIn"}


def routers() -> list[tuple[Any, bool]]:
    """The module's routes and whether they stand in the description: for the page (``/api/sharing``, the session)
    and for the apps (``/api/app/1/sharing``, the device's key; out of the description like all of ``/api/app/1``)."""
    from ..vendor.nexteilen import api

    return [
        (api.router(viewer=browser_viewer, store=store, prefix="/api/sharing", error=_refusal,
                    schema_names=SCHEMA_NAMES), True),
        (api.router(viewer=_app_viewer(), store=store, prefix="/api/app/1/sharing", error=_refusal,
                    schema_names=SCHEMA_NAMES), False),
    ]
