"""Linking a provider to the own account, for every account (since 1.4.0).

Whoever links an identity gives it the account, so somebody at an unattended browser must not be able to. An account
with a password proves itself with it, as before. An account without one (it came through a provider) has none to
type: it signs in once more at a provider it is linked to already, then goes on to the new one. Two steps, one click:

1. ``CONFIRM``: off to a provider the account is linked to, with ``max_age`` (the provider asks again when the sign-in
   there is older); the return must bring the identity that is linked to this account;
2. ``LINK``: on to the provider to link, as after the password.

Both returns need the session of the account that started; the attempt cookie carries account and target, signed.

The app's two routes::

    # POST <api>/oidc/<slug>/link: the app decides whether the account has a password it can type (not the store's
    # ``has_password``: that one also says yes for another way in, such as a media server)
    if has_usable_password:
        check_password(...)            # the app's own, with its brake and its refusal
    redirect = await linking.start(store, slug, request_base=..., account_id=..., password_checked=has_usable_password)

    # GET <api>/oidc/<slug>/callback, after flow.finish
    if arrival.started.linking:
        redirect = await linking.finish(store, arrival, signed_in_account_id, request_base=...)

``finish`` answers with the redirect to the second provider (its cookie is the new attempt) or to the account page;
the app sets the cookie of either the way it does everywhere. An ``OidcError`` goes to ``flow.refused`` as always.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from . import accounts, config, flow, protocol
from .attempt import CONFIRM
from .errors import OidcError
from .flow import Arrival, Redirect
from .model import Provider, Store

#: How old the sign-in at the confirming provider may be when the browser leaves for it, in seconds. Never 0: some
#: providers ask without end then.
CONFIRM_MAX_AGE = 300
#: What the clocks of two servers may differ by.
CLOCK_SKEW = 60

#: ``confirm`` in ``overview``: how the account proves itself before it links.
BY_PASSWORD = "password"
BY_PROVIDER = "provider"
BY_NOTHING = "none"


def _log() -> logging.Logger:
    return logging.getLogger(config.current().log_name)


def _confirming(store: Store, account_id: int, target_id: int | None = None) -> list[Provider]:
    """The active providers the account is linked to, in the order of the list; the one to link comes last (it is
    linked already and gets another identity)."""
    linked = {entry.provider_id for entry in store.links_of_account(account_id)}
    found = [entry for entry in store.list_providers() if entry.enabled and entry.id in linked]
    return sorted(found, key=lambda entry: entry.id == target_id)


async def start(
    store: Store, slug: str, *, request_base: str, account_id: int, password_checked: bool
) -> Redirect:
    """Start linking the signed-in account to the provider ``slug``. ``password_checked`` True: the app has just
    checked the account's password; False: the account has none to type, and confirms itself at a provider it is
    linked to. Never False for an account that has a password: refuse a wrong or missing one before this call.
    Raises ``OidcError`` (``oidc_confirm_unavailable``: no active provider of the account is left to confirm)."""
    if password_checked:
        return await flow.begin(store, slug, request_base=request_base, link_account_id=account_id)
    state = store.account_state(account_id)
    if state is None or state.blocked:
        raise OidcError("account_blocked", "the account that links is gone or blocked")
    target = flow.usable(store.provider_by_slug(slug))
    # Nobody signs in at one provider only to hear that the other cannot be reached.
    await protocol.discovery(target.issuer)
    problem = OidcError("oidc_confirm_unavailable", f"no active provider can confirm the account name={state.name}")
    for provider in _confirming(store, account_id, target.id):
        try:
            return await flow.begin_confirmation(
                provider,
                request_base=request_base,
                link_account_id=account_id,
                then_provider_id=target.id,
                max_age=CONFIRM_MAX_AGE,
            )
        except OidcError as error:
            # This one is out of order; the next may do.
            _log().warning("OIDC provider %s cannot confirm: %s (%s)", provider.slug, error.code, error.message)
            problem = error
    raise problem


async def finish(
    store: Store, arrival: Arrival, signed_in_account_id: int | None, *, request_base: str
) -> Redirect:
    """The return of either step (``arrival.started.linking``). After the confirmation: on to the provider to link.
    After the linking: the identity is stored, back to the account page. ``signed_in_account_id`` comes from the
    session of this request, never from the attempt."""
    if arrival.started.purpose != CONFIRM:
        accounts.link(store, arrival, signed_in_account_id)
        return flow.arrived(arrival, flow.linked_page(arrival.provider.slug))
    return await _confirmed(store, arrival, signed_in_account_id, request_base)


async def _confirmed(
    store: Store, arrival: Arrival, signed_in_account_id: int | None, request_base: str
) -> Redirect:
    provider, identity, started = arrival.provider, arrival.identity, arrival.started
    if signed_in_account_id is None or signed_in_account_id != started.link_account_id:
        raise OidcError("oidc_link_mismatch", "the confirmation does not belong to the signed-in account")
    state = store.account_state(signed_in_account_id)
    if state is None or state.blocked:
        raise OidcError("account_blocked", "the account that links is gone or blocked")
    known = store.find_link(provider.id, identity.subject)
    if known is None or known.account_id != signed_in_account_id:
        raise OidcError("oidc_confirm_mismatch", f"another identity than the linked one signed in at {provider.slug}")
    # ``max_age`` travels through the browser, where it can be cut out of the address; the token cannot be changed.
    if identity.auth_time is None:
        _log().info("OIDC provider %s does not say when the person signed in there", provider.slug)
    elif identity.auth_time < started.started_at - CONFIRM_MAX_AGE - CLOCK_SKEW:
        age = int(time.time()) - identity.auth_time
        raise OidcError("oidc_confirm_stale", f"the sign-in at {provider.slug} is {age} seconds old")
    target = store.get_provider(started.then_provider_id) if started.then_provider_id is not None else None
    target = flow.usable(target)
    _log().info("OIDC linking confirmed at provider %s name=%s", provider.slug, state.name)
    # The new attempt cookie takes the place of the old one. One on a path of its own (an entry with a
    # ``redirect_path``) stays there until it runs out; its ``state`` is used, so it is worth nothing.
    return await flow.begin(store, target.slug, request_base=request_base, link_account_id=state.id)


def overview(store: Store, account_id: int, *, with_password: bool) -> list[dict[str, Any]]:
    """``GET <api>/oidc/me``: every active entry in the order of the list, for the account page. ``with_password``:
    the account has a password it can type (as in ``start``).

    - ``slug``, ``label``, ``managed``: the entry; ``linked``: the account is linked to it;
    - ``only``: this link is the account's last way in and stays (``accounts.last_way_in``);
    - ``confirm``: how the account proves itself before it links this one: ``password``, ``provider`` (it signs in at
      ``confirm_label`` first) or ``none`` (nothing left to prove it with: no "Link" button).

    An app may add keys of its own to each row."""
    state = store.account_state(account_id)
    if state is None:
        return []
    linked = {entry.provider_id for entry in store.links_of_account(account_id)}
    rows = []
    for entry in store.list_providers():
        if not entry.enabled:
            continue
        first = None if with_password else next(iter(_confirming(store, account_id, entry.id)), None)
        rows.append(
            {
                "slug": entry.slug,
                "label": entry.label,
                "managed": entry.managed,
                "linked": entry.id in linked,
                "only": entry.id in linked and accounts.last_way_in(store, state, entry.id),
                "confirm": BY_PASSWORD if with_password else BY_PROVIDER if first else BY_NOTHING,
                "confirm_label": first.label if first else "",
            }
        )
    return rows
