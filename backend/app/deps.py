"""Who is asking.

Every route under ``/api/v1`` except setup, sign-in, invitations, languages and health needs the session cookie or a
device token (``Authorization: Bearer``, ``services/devices.py``). A browser's changing requests need
``X-Nexpaper-Client`` on top (``GuardMiddleware``): a page on another site can make a browser send a form with the
cookie, but not a request with a header of its own, and the ``Authorization`` header it cannot set either. A request
that carries the header is judged by its token alone; the cookie is not looked at, so a wrong token never falls back
to a cookie.
"""

from __future__ import annotations

import ipaddress
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import clock
from .config import get_settings
from .db import SessionLocal, get_db
from .errors import detail, error
from .models import OPERATOR, SIGN_IN_PASSWORD, STAGE_CODES, STAGE_FULL, STAGE_SETUP, OidcLink, OidcProvider
from .models import Account as AccountRow
from .security import SESSION_COOKIE, brake, current_session
from .services import accounts, apikeys, devices, logs, totp
from .vendor import nexwasneu
from .vendor.nexkonten.brake import BRAKE, DOOR_CONFIRM, door_key
from .vendor.nexkonten.common import FRESH_SIGN_IN_MINUTES

DbSession = Annotated[Session, Depends(get_db)]

#: Only for the description of the interface (``/api/v1/openapi.json``): it names the way a device or a program
#: signs in.
#: The header itself is read in ``bearer_token``; this scheme never refuses anything.
bearer_scheme = HTTPBearer(auto_error=False, scheme_name="HTTPBearer",
                           description="A device token (npd_...) or, on the routes for programs, an API key (npk_...).")

logger = logging.getLogger("nexpaper.auth")


@lru_cache(maxsize=4)
def _trusted_networks(spec: str) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    networks = []
    for entry in spec.split(","):
        entry = entry.strip()
        if not entry:
            continue
        try:
            networks.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            continue
    return tuple(networks)


def parse_address(text: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """The address in a peer or a forwarded hop, without port, brackets or zone; IPv4 in IPv6 dress unwrapped."""
    text = text.strip()
    candidates = [text]
    if text.startswith("[") and "]" in text:
        candidates.insert(0, text[1 : text.index("]")])
    elif text.count(":") == 1:
        candidates.insert(0, text.split(":")[0])
    for candidate in candidates:
        try:
            address = ipaddress.ip_address(candidate.split("%")[0])
        except ValueError:
            continue
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
            return address.ipv4_mapped
        return address
    return None


def normal_address(text: str) -> str:
    """One sender, one spelling, for the brake: IPv6 as its /64 (one connection usually holds a whole /64). Before,
    every port and every way of writing an address counted as a new sender."""
    address = parse_address(text)
    if address is None:
        return text.strip()[:64]
    if isinstance(address, ipaddress.IPv6Address) and not address.is_loopback:
        return str(ipaddress.ip_network(f"{address}/64", strict=False))
    return str(address)


def _is_trusted_proxy(text: str) -> bool:
    networks = _trusted_networks(get_settings().trusted_proxies)
    address = parse_address(text) if networks else None
    return address is not None and any(address in network for network in networks)


def is_trusted_proxy(text: str) -> bool:
    """Whether a peer is one of the proxies in ``NEXPAPER_TRUSTED_PROXIES`` (none from the start)."""
    return _is_trusted_proxy(text)


_warned_unknown_proxy = False


def behind_unknown_proxy(request: Request) -> bool:
    """A request that came through a proxy nexpaper was not told to believe: all senders look alike then."""
    global _warned_unknown_proxy
    if not request.headers.get("x-forwarded-for") or _trusted_networks(get_settings().trusted_proxies):
        return False
    if not _warned_unknown_proxy:
        _warned_unknown_proxy = True
        logger.warning("Requests arrive with X-Forwarded-For, but NEXPAPER_TRUSTED_PROXIES is not set: every sender "
                       "looks like the proxy. Set it to the proxy's address so the sign-in brake can tell them apart.")
    return True


def client_ip(request: Request) -> str:
    """The sender's address, for the brake. ``X-Forwarded-For`` counts only from a configured trusted proxy, and
    then its rightmost hop that is not itself a trusted proxy: everything left of it the sender wrote itself."""
    peer = request.client.host if request.client else "-"
    forwarded = request.headers.get("x-forwarded-for", "")
    if not forwarded or not _is_trusted_proxy(peer):
        return normal_address(peer)
    hops = [hop.strip() for hop in forwarded.split(",") if hop.strip()]
    for hop in reversed(hops):
        if not _is_trusted_proxy(hop):
            return normal_address(hop)
    return normal_address(hops[0] if hops else peer)


#: What a session that must still set up the second factor may reach: itself, the way out, and the setup (a code
#: from an app or a passkey). Nothing else, checked here for every route there is and every route still to come.
SETUP_ONLY_PATHS = frozenset({
    "/api/v1/auth/me", "/api/v1/auth/logout", "/api/v1/auth/totp/begin", "/api/v1/auth/totp/confirm",
    "/api/v1/auth/passkeys", "/api/v1/auth/passkeys/begin",
})
#: And, for a full session of an account that owes a second factor since the operator asks for it, its API keys (module
#: schluessel, Bauplan E33): it may list and make them, they rest until the factor is there (``keys_wait``, refused
#: with ``second_factor_required`` when a program shows one).
KEYS_WHILE_OWED = "/api/v1/connections/keys"
#: What a session may reach between setting up the second factor and confirming the recovery codes are kept.
CODES_ONLY_PATHS = frozenset({
    "/api/v1/auth/me", "/api/v1/auth/logout", "/api/v1/auth/setup/done", "/api/v1/auth/setup/codes",
})
#: How long after a sign-in through the provider an account without a password may confirm a change of its own (and an
#: operator without one an act on others): the shared account module's window, five minutes.
FRESH_MINUTES = FRESH_SIGN_IN_MINUTES


def _keys_path(path: str) -> bool:
    return path == KEYS_WHILE_OWED or path.startswith(KEYS_WHILE_OWED + "/")


@dataclass(frozen=True)
class SessionInfo:
    """What a route may want to know about the session that asks (``request.state.session``)."""

    uid: str
    stage: str
    remember: bool
    created_at: datetime


def bearer_token(request: Request) -> str | None:
    """The token of an ``Authorization: Bearer`` header; None when the request carries none."""
    header = request.headers.get("authorization", "")
    return header[7:].strip() if header[:7].lower() == "bearer " else None


def _device_account(request: Request, token: str) -> AccountRow:
    """The account a device token speaks for. A wrong token counts like a wrong password (the brake per sender), the
    same one again only once; a right one needs the account to be neither blocked nor locked, and, when the operator
    requires a second factor, to have set it up: a device cannot do that, so it waits until a browser has."""
    if token.startswith(apikeys.KEY_PREFIX):
        # An API key where a device token belongs: a mistake of a program, not a guess at a secret. It does not feed
        # the brake (else one script with the wrong header would shut its own address out).
        raise error("token_wrong_kind", "This is an API key; this route wants a device token.", 401)
    address_guard(request)
    from .vendor import nexgeraete

    with SessionLocal() as db:
        try:
            caller, account = devices.check(db, token, nexgeraete.client_of(request.headers.get(
                nexgeraete.CLIENT_HEADER)))
        except nexgeraete.DeviceRefused as refusal:
            db.rollback()
            if refusal.code == "second_factor_required":
                raise error("second_factor_setup_required", "Set up your second factor first.", 403) from None
            if refusal.code == "app_disabled":
                raise error("app_disabled", refusal.message, 403) from None
            if refusal.code == "account_blocked":
                # V18 (1.14.3): a right token of an account that is out (blocked, or deleted with the way back) rests,
                # as under /api/app/1 (G26); it is no guess at a secret, so it does not feed the brake.
                raise error("account_blocked", refusal.message, 401) from None
            # Unknown, revoked, unused for a year, or resting while its account is out (geraete 0.1.0, G26): the
            # answer of before. It counts against the sender once: an app whose device was revoked asks for several
            # things at once with its old token, and that shut the whole household out for a quarter of an hour.
            if brake.first_time(address_keys(request)[0][0], token):
                address_failed(request)
            raise error("token_invalid", "No valid device token.", 401) from None
        device = caller.device
        request.state.session = SessionInfo(f"device:{device.id}", STAGE_FULL, True, device.created_at)
        request.state.device = str(device.id)
    logs.set_actor(account.name)
    return account


def require_account(
    request: Request, _scheme: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None
) -> AccountRow:
    """The signed-in account, detached from the database session (routes open their own).

    A device token (``Authorization: Bearer``) is judged alone, see the top of this file. A session right after the
    password of an account without a second factor (stage ``setup``), one that has just set it up and not yet
    confirmed its recovery codes (``codes``), and a full one of an account that must set one up since the operator
    asks for it, reach only their few paths. A ``setup`` session whose account got a second factor elsewhere
    meanwhile is over: whoever holds it knows the password at most."""
    token = bearer_token(request)
    if token is not None:
        return _device_account(request, token)
    with SessionLocal() as db:
        found = current_session(db, request.cookies.get(SESSION_COOKIE), client_ip(request))
        if found is None:
            raise error("sign_in_required", "Sign in first.", 401)
        session, account = found
        # A session through a provider that checks the second factor is not sent to set one up (``totp``).
        account.second_factor_by_provider = bool(session.second_factor_by_provider)
        path = request.url.path
        if session.stage == STAGE_SETUP:
            if totp.has_second_factor(db, account):
                raise error("sign_in_required", "Sign in first.", 401)
            if path not in SETUP_ONLY_PATHS:
                raise error("second_factor_setup_required", "Set up your second factor first.", 403)
        elif session.stage == STAGE_CODES:
            if path not in CODES_ONLY_PATHS:
                raise error("second_factor_setup_required", "Set up your second factor first.", 403)
        elif session.stage != STAGE_FULL:
            raise error("sign_in_required", "Sign in first.", 401)
        elif path not in SETUP_ONLY_PATHS and not _keys_path(path) and totp.setup_required(db, account):
            raise error("second_factor_setup_required", "Set up your second factor first.", 403)
        request.state.session = SessionInfo(session.uid, session.stage, session.remember, session.created_at)
        db.expunge(account)
    logs.set_actor(account.name)
    return account


def _key_account(request: Request, token: str, scope: str = "read") -> AccountRow:
    """The account an API key speaks for, on a route that reads (``require_reader``) or uploads (``require_uploader``).
    The same walls as ``/api/v1/me`` (``routers/v1.py``): no ``Origin`` (a program, not a web page), the operator has to
    have switched keys on, a wrong key counts against the sender, and a key has a rate. A key does what its scope says
    and nothing else: a key for reading never uploads, a key for uploading never reads."""
    if request.headers.get("origin"):
        raise error("origin_refused", "The API is for programs, not web pages.", 403)
    with SessionLocal() as db:
        if not apikeys.allowed(db):
            raise error("api_off", "The operator has not switched API keys on.", 401)
        address_guard(request)
        found = apikeys.authenticate(db, token)
    if found is None:
        address_failed(request)
        raise error("key_invalid", "No valid API key.", 401)
    if not apikeys.brake(found.key_id):
        exc = error("slow_down", "Too many requests with this key. Wait a minute.", 429)
        exc.headers = {"Retry-After": "60"}
        raise exc
    if found.scope != scope:
        raise error("key_scope", "This key is not for this.", 403)
    request.state.session = SessionInfo(f"key:{found.key_id}", STAGE_FULL, True, found.account.created_at)
    request.state.api_key = True
    request.state.api_key_id = found.key_id
    logs.set_actor(found.account.name)
    return found.account


def signed_in_viewer(request: Request) -> int | None:
    """The account of a full browser session on this request, or None. Never refuses: for the open page of a link,
    which must not count the views of people who see the document anyway (the person who made the link, looking at
    it)."""
    cookie = request.cookies.get(SESSION_COOKIE)
    if not cookie:
        return None
    with SessionLocal() as db:
        found = current_session(db, cookie, client_ip(request))
        if found is None or found[0].stage != STAGE_FULL:
            return None
        return found[1].id


#: What a connection with another nex app (verbinden 0.1.1) opens: the route that reads and its purpose. Every other
#: route that reads answers a connection's token with 403 ``purpose_missing``.
CONNECTION_READS = {
    "/api/v1/deadlines": "deadlines.read",
    # Who adds documents learns the vaults it may put them into.
    "/api/v1/vaults": "documents.add",
}
#: Where a connection with ``documents.add`` brings files in: the upload of whole files (``POST /api/v1/documents``),
#: which keeps to the vaults given at the consent. The upload in pieces (``/api/v1/uploads``) is for devices and keys:
#: it can make a new version of any document the account may change and lists every open upload of the account, so a
#: connection's token gets 403 ``purpose_missing`` there.
CONNECTION_UPLOADS = frozenset({"/api/v1/documents"})
#: The prefix of a connection's token (``services/verbinden_store.CONFIG``).
CONNECTION_PREFIX = "npv_"


def _connection_account(request: Request, token: str, purpose: str | None) -> AccountRow:
    """The account a connection's token acts for, on a route of its purpose (the module's ``authenticate`` and
    ``require``); the vaults it was given in ``request.state.connection_areas`` (``None``: all)."""
    from datetime import UTC, datetime

    from .services import verbinden_store
    from .vendor import nexverbinden

    if request.headers.get("origin"):
        raise error("origin_refused", "The API is for programs, not web pages.", 403)
    with SessionLocal() as db:
        try:
            caller = nexverbinden.authenticate(verbinden_store.VerbindenStore(db), verbinden_store.CONFIG, token,
                                               datetime.now(UTC))
            if purpose is None:
                raise nexverbinden.Refused("purpose_missing")
            nexverbinden.require(caller, purpose)
        except nexverbinden.Refused as refusal:
            db.rollback()
            raise HTTPException(status_code=refusal.status, detail=refusal.as_dict()) from None
        db.commit()
        account = db.get(AccountRow, caller.account_id)
        if account is None:
            raise error("token_invalid", "No valid token.", 401)
        db.expunge(account)
    request.state.session = SessionInfo(f"connection:{caller.connection_id}", STAGE_FULL, True, account.created_at)
    request.state.api_key = True
    request.state.connection_areas = None if caller.areas is None else {int(str(area)) for area in caller.areas}
    logs.set_actor(account.name)
    return account


def connection_areas(request: Request) -> set[int] | None:
    """The vaults a connection's token may reach on this request; ``None`` for everyone else (all they reach)."""
    return getattr(request.state, "connection_areas", None)


def require_reader(
    request: Request, _scheme: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None
) -> AccountRow:
    """For routes that only read: the signed-in browser or a device (``require_account``), or a program with an API key
    (``npk_``, scope ``read``), or another nex app with a connection on the route of its purpose (``npv_``). A route
    that changes something takes ``require_account``, which turns a key away."""
    token = bearer_token(request)
    if token is not None and token.startswith(apikeys.KEY_PREFIX):
        return _key_account(request, token)
    if token is not None and token.startswith(CONNECTION_PREFIX):
        return _connection_account(request, token, CONNECTION_READS.get(request.url.path))
    return require_account(request)


def require_uploader(
    request: Request, _scheme: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None
) -> AccountRow:
    """For the routes that bring files in: the signed-in browser or a device (``require_account``), or a program with an
    API key whose scope is ``upload``. A key for reading is turned away here, as a key for uploading is turned away
    where something is read. A connection of another nex app (``npv_``, ``documents.add``) only on
    ``CONNECTION_UPLOADS``."""
    token = bearer_token(request)
    if token is not None and token.startswith(apikeys.KEY_PREFIX):
        return _key_account(request, token, "upload")
    if token is not None and token.startswith(CONNECTION_PREFIX):
        purpose = "documents.add" if request.url.path in CONNECTION_UPLOADS else None
        return _connection_account(request, token, purpose)
    return require_account(request)


def require_browser_account(
    request: Request, _scheme: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None
) -> AccountRow:
    """Like ``require_account``, but for what only a browser the person sits at may do: changing the way in
    (password, second factor, passkeys), pairing devices, making keys. A device token is refused here, so that a lost
    phone cannot pair itself again or take the account over."""
    if bearer_token(request) is not None:
        raise error("browser_only", "This needs a signed-in browser, not a device token.", 403)
    return require_account(request)


def session_of(request: Request) -> SessionInfo:
    """The session of a route behind ``Account`` (``require_account`` put it there)."""
    return request.state.session  # type: ignore[no-any-return]


def require_operator(request: Request, account: Annotated[AccountRow, Depends(require_browser_account)]) -> AccountRow:
    """The operator, in a signed-in browser: the settings, the accounts, the backups and the log are never reached with
    a device token (``403 browser_only``), so that a lost phone of the operator is no way into the server."""
    if account.role != OPERATOR:
        raise error("operator_only", "Only the operator may do this.", 403)
    networks = _trusted_networks(get_settings().operator_networks)
    if networks:
        try:
            sender = ipaddress.ip_address(client_ip(request).split("/")[0])
        except ValueError:
            sender = None
        # An IPv6 sender stands as its /64 here: its network's first address is inside the operator's networks
        # exactly when the /64 is (they are not smaller than /64 in a home network).
        if sender is None or not any(sender in network for network in networks):
            raise error("operator_network", "The operator's settings are open only from the home network.", 403)
    return account


Account = Annotated[AccountRow, Depends(require_account)]
Reader = Annotated[AccountRow, Depends(require_reader)]
Uploader = Annotated[AccountRow, Depends(require_uploader)]
BrowserAccount = Annotated[AccountRow, Depends(require_browser_account)]
OperatorAccount = Annotated[AccountRow, Depends(require_operator)]


def whats_new_viewer(account: Account, db: DbSession) -> nexwasneu.Viewer:
    """The signed-in account as the shared module "What's new" needs it (``vendor/nexwasneu``): the version it read,
    whether it is an operator (sections for operators), how to store a version it read, and its own language. A device
    reaches it too: the iPhone app may show the texts (W17)."""

    def mark(version: str) -> None:
        row = db.get(AccountRow, account.id)
        if row is not None:
            row.whats_new_seen = version
            db.commit()

    return nexwasneu.Viewer(seen=account.whats_new_seen or "", operator=account.role == OPERATOR, mark=mark,
                            language=account.language or None)


# --- The password once more, while signed in ------------------------------------------------------------------------
#
# Changing the password or the address, or linking the account to a provider asks for the password again, and a wrong
# answer counts the way it does at sign-in: otherwise a stolen cookie would be a place to guess without limit. The
# count is the shared account module's (``confirm:<account>``, five free), the same its own doors use: a route of
# nexpaper's own and one of the module never count apart.


def _reauth_keys(account: AccountRow) -> tuple[str, ...]:
    return (door_key(DOOR_CONFIRM, account.id),)


def reauth_guard(request: Request, account: AccountRow) -> None:
    """One password typed to confirm: refused while the account is locked or its count waits; counted as a failure
    until ``reauth_succeeded`` takes it back."""
    if accounts.is_locked(account):
        raise error("account_locked", "Too many failed attempts. Try again later.", 429)
    wait = BRAKE.claim(_reauth_keys(account))
    if wait > 0:
        raise too_many(max(1, int(wait + 0.999)))


def reauth_failed(request: Request, db: Session, account: AccountRow) -> None:
    accounts.note_failure(db, account)


def reauth_succeeded(request: Request, db: Session, account: AccountRow) -> None:
    BRAKE.succeeded(_reauth_keys(account))
    accounts.note_success(db, account)


def has_password(row: AccountRow) -> bool:
    return row.sign_in == SIGN_IN_PASSWORD and bool(row.password_hash)


def fresh_session(request: Request) -> bool:
    """The session of this request began within ``FRESH_MINUTES`` (a sign-in at a provider confirms for that long),
    or it is the one right after signing in that still sets up the second factor."""
    session = session_of(request)
    return session.stage != STAGE_FULL or clock.now() - session.created_at <= timedelta(minutes=FRESH_MINUTES)


def linked_providers(account_id: int) -> list[dict[str, str]]:
    """The providers in use this account is linked to, in the operator's order: where it can sign in again."""
    with SessionLocal() as db:
        found = db.scalars(
            select(OidcProvider)
            .join(OidcLink, OidcLink.provider_id == OidcProvider.id)
            .where(OidcLink.account_id == account_id, OidcProvider.enabled.is_(True))
            .order_by(OidcProvider.position, OidcProvider.id)
        )
        return [{"slug": provider.slug, "label": provider.label} for provider in found]


def confirmed_without_password(request: Request, row: AccountRow) -> bool:
    """For the module's ``actor_confirmed``: an account with a password confirms with it (False here, the module
    checks); one without proves it is still them by a fresh sign-in at its provider (True, or ``sign_in_again``). The
    refusal names its providers: the page offers the way there (``/oidc/<slug>/start?fresh=1``) and back."""
    if has_password(row):
        return False
    if not fresh_session(request):
        raise error("sign_in_again", "Sign in again through the provider, then try once more.", 403,
                    minutes=FRESH_MINUTES, providers=linked_providers(row.id))
    return True


def confirm_self(request: Request, db: Session, row: AccountRow, password: str) -> None:
    """The person once more, before a change to their own way in: the password, counted like a sign-in. An account
    without a password (it comes through the provider) shows itself by a sign-in of the last few minutes instead; a
    session right after the sign-in, still setting up its second factor, is that."""
    if has_password(row):
        reauth_guard(request, row)
        if not accounts.check_password(row, password):
            reauth_failed(request, db, row)
            raise error("wrong_password", "The current password is wrong.", 401)
        reauth_succeeded(request, db, row)
        return
    confirmed_without_password(request, row)


# --- The brake per address --------------------------------------------------------------------------------------------
#
# Five failures from one address, of any kind that lets somebody in (a password, a code, a recovery code, a passkey, a
# setup code, an invitation), and the address rests a quarter of an hour. A sign-in that works does not reset it:
# whoever has an account would otherwise reset it between guesses at others.
#
# Behind a proxy nexpaper was not told about, every sender looks like the proxy: five failures of a stranger would keep
# the whole household out. There the count goes by the proxy and the last address it names (most likely the sender),
# and the proxy as a whole gets more room (``UNKNOWN_PROXY_FREE``): made-up headers from a sender without a proxy
# buy no more than that. "Ready for the internet?" warns while it is so.

#: Failures the whole of a proxy nexpaper does not know may cause before it rests.
UNKNOWN_PROXY_FREE = 30


def address_keys(request: Request) -> list[tuple[str, int]]:
    """The counts a failure of this request goes to, with the failures each lets pass."""
    if not behind_unknown_proxy(request):
        return [("addr:" + client_ip(request), brake.FREE)]
    peer = normal_address(request.client.host if request.client else "-")
    hops = [hop.strip() for hop in request.headers.get("x-forwarded-for", "").split(",") if hop.strip()]
    last = normal_address(hops[-1])[:64] if hops else "-"
    return [("addr:" + peer + "|" + last, brake.FREE), ("proxy:" + peer, UNKNOWN_PROXY_FREE)]


def too_many(wait: int) -> HTTPException:
    return HTTPException(
        status_code=429,
        detail=detail("too_many_attempts", "Too many attempts. Try again later.", retry_after=wait),
        headers={"Retry-After": str(wait)},
    )


def address_guard(request: Request, *extra: str) -> None:
    """429 while the address (or one of ``extra`` keys) rests."""
    keys = [*address_keys(request), *((key, brake.FREE) for key in extra if key)]
    wait = max((brake.wait_seconds(key, free) for key, free in keys), default=0)
    if wait:
        raise too_many(wait)


def address_failed(request: Request, *extra: str) -> None:
    for key, free in [*address_keys(request), *((key, brake.FREE) for key in extra if key)]:
        brake.failed(key, free)


#: Wrong link tokens count on a brake of their own, with more room than the sign-in: a mail program that opens an old
#: link a few times ahead must neither keep the person out of a link that works nor out of signing in.
LINK_ROOM = 4


def _link_keys(request: Request) -> list[tuple[str, int]]:
    return [("link|" + key, free * LINK_ROOM) for key, free in address_keys(request)]


#: Wrong pairing codes and wrong codes of OAuth count on a brake of their own: the routes are open to programs, and a
#: mistake there must never shut the sign-in of the address (the household) out.
def _pairing_keys(request: Request) -> list[tuple[str, int]]:
    return [("pair|" + key, free) for key, free in address_keys(request)]


def pairing_guard(request: Request) -> None:
    """429 while the sender rests after too many wrong pairing or OAuth codes."""
    wait = max((brake.wait_seconds(key, free) for key, free in _pairing_keys(request)), default=0)
    if wait:
        raise too_many(wait)


def pairing_failed(request: Request) -> None:
    for key, free in _pairing_keys(request):
        brake.failed(key, free)


def from_a_web_page(request: Request) -> bool:
    """A request a web page made: browsers name its origin, programs and native apps do not. ``Sec-Fetch-Site`` covers
    a browser that leaves ``Origin`` out."""
    return bool(request.headers.get("origin")) or request.headers.get("sec-fetch-site", "").lower() in (
        "cross-site", "same-site", "same-origin")


def link_guard(request: Request) -> None:
    """429 while the sender rests after too many wrong link tokens."""
    wait = max((brake.wait_seconds(key, free) for key, free in _link_keys(request)), default=0)
    if wait:
        raise too_many(wait)


def link_failed(request: Request) -> None:
    for key, free in _link_keys(request):
        brake.failed(key, free)


#: Wrong tokens of upload requests (and requests that ended, which answer alike) count on a brake of their own, with
#: the room of the links: a stranger guessing there must neither shut the household's sign-in nor its links out.
def _request_keys(request: Request) -> list[tuple[str, int]]:
    return [("upreq|" + key, free * LINK_ROOM) for key, free in address_keys(request)]


def request_guard(request: Request) -> None:
    """429 while the sender rests after too many wrong upload request tokens."""
    wait = max((brake.wait_seconds(key, free) for key, free in _request_keys(request)), default=0)
    if wait:
        raise too_many(wait)


def request_failed(request: Request) -> None:
    for key, free in _request_keys(request):
        brake.failed(key, free)


def confirm_operator(
    request: Request, db: Session, operator: AccountRow, password: str, *, settle: bool = True
) -> None:
    """The operator's password once more, before an act a stolen session must not be enough for: carrying a backup
    away, giving another account a password, taking its second factor, changing a role, deleting an account. An
    operator who signs in through the provider has no password here: for them the sign-in must be fresh (as in
    ``confirm_self``), else ``sign_in_again``.

    A right password counts as a success (the failures so far are forgotten) only when ``settle`` is set. An act that
    asks for a second factor on top passes ``settle=False`` and calls ``reauth_succeeded`` itself once the factor
    passed too: else a right password would wipe the count before each guess at the code."""
    row = db.get(AccountRow, operator.id)
    assert row is not None
    if not has_password(row):
        confirmed_without_password(request, row)
        return
    reauth_guard(request, row)
    if not accounts.check_password(row, password):
        reauth_failed(request, db, row)
        raise error("wrong_password", "The current password is wrong.", 401)
    if settle:
        reauth_succeeded(request, db, row)
