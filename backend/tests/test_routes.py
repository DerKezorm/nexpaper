"""The interface is one: every route of the app is under ``/api/v1``, every route that is not open says 401 without a
sign-in, the description of the interface (``/api/v1/openapi.json``) is kept as a snapshot, and its page works under
the strict policy of the app.

When a route is added or changed on purpose, the snapshot is renewed by hand:

    NEXPAPER_RECORD_OPENAPI=1 python -m pytest tests/test_routes.py

and the open routes below are named here if the new route is open to everybody (it almost never should be).
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app import deps
from app.main import app
from app.models import Account

SNAPSHOT = Path(__file__).parent / "schema" / "openapi.json"

#: Routes that answer without a sign-in, on purpose: the state before and while signing in, the things the sign-in page
#: shows, the way back in (a link, a code), the provider's return, and the description of the interface itself.
OPEN = {
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/about"),
    ("GET", "/api/v1/docs"),
    ("GET", "/api/v1/locales"),
    ("GET", "/api/v1/locales/{code}"),
    # The template to translate (module sprachen 1.0.0): 404, nexpaper's page makes it.
    ("GET", "/api/v1/locales/template"),
    ("GET", "/api/v1/setup"),
    ("POST", "/api/v1/setup"),
    ("GET", "/api/v1/auth/methods"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/login/totp"),
    ("POST", "/api/v1/auth/login/totp/cancel"),
    ("POST", "/api/v1/auth/passkey/begin"),
    ("POST", "/api/v1/auth/passkey"),
    ("POST", "/api/v1/auth/logout"),
    ("POST", "/api/v1/auth/forgot"),
    # Sign-in through a provider: the buttons, off to the provider, and back (the second return belongs to the entry
    # ``oidc``, the address of 1.0.1).
    ("GET", "/api/v1/oidc/providers"),
    ("GET", "/api/v1/oidc/{slug}/start"),
    ("GET", "/api/v1/oidc/{slug}/callback"),
    ("GET", "/api/v1/oidc/callback"),
    ("GET", "/api/v1/invite/{token}"),
    ("POST", "/api/v1/invite/{token}"),
    ("GET", "/api/v1/email/confirm/{token}"),
    ("POST", "/api/v1/email/confirm/{token}"),
    ("GET", "/api/v1/reset/{token}"),
    ("POST", "/api/v1/reset/{token}"),
    # A link to one document: the token is the key (tests/test_links.py).
    ("GET", "/api/v1/l/{token}"),
    ("GET", "/api/v1/l/{token}/file"),
    ("GET", "/api/v1/l/{token}/preview"),
    ("GET", "/api/v1/l/{token}/pages/{page}"),
    # Pairing: a device trades the code it was shown, an app the code of OAuth with its verifier (tests/test_pairing.py).
    ("POST", "/api/v1/devices/pair"),
    ("POST", "/api/v1/oauth/token"),
    # The link that confirms an address a person forwards documents from (tests/test_mail_senders.py).
    ("GET", "/api/v1/mail-senders/confirm/{token}"),
    ("POST", "/api/v1/mail-senders/confirm/{token}"),
    ("GET", "/api/v1/l/{token}/text"),
    # A link to an export for the tax adviser: the token is the key (tests/test_exports.py).
    ("GET", "/api/v1/x/{token}"),
    ("GET", "/api/v1/x/{token}/file"),
    # N2: the further documents of a link, each checked against the token and the link (tests/test_link_also.py).
    ("GET", "/api/v1/l/{token}/also/{item}/file"),
    ("GET", "/api/v1/l/{token}/also/{item}/preview"),
    ("GET", "/api/v1/l/{token}/also/{item}/pages/{page}"),
    ("GET", "/api/v1/l/{token}/also/{item}/text"),
    # U1: an upload request, what it shows and the one file a stranger sends through it (tests/test_upload_requests.py).
    ("GET", "/api/v1/u/{token}"),
    ("POST", "/api/v1/u/{token}/files"),
    # AI tools (the shared MCP module): a program speaks with its key or connects itself; the walls are the module's
    # (tests/nexmcp). Closed (404) while the operator has MCP off.
    ("POST", "/api/mcp"),
    ("GET", "/api/mcp"),
    ("GET", "/.well-known/oauth-protected-resource"),
    ("GET", "/.well-known/oauth-protected-resource/api/mcp"),
    ("GET", "/.well-known/oauth-authorization-server"),
    ("POST", "/api/oauth/register"),
    ("POST", "/api/oauth/token"),
    ("POST", "/api/oauth/revoke"),
    # Another nex app (the shared module verbinden): what nexpaper is, and trading, revoking, retiring with its token;
    # the module's walls (tests/nexverbinden).
    ("GET", "/.well-known/nex-app"),
    ("POST", "/api/connect/token"),
    ("POST", "/api/connect/revoke"),
    ("POST", "/api/connect/retire"),
    ("GET", "/api/connect/hello"),
    # verbinden 0.1.13: nexfolk asks about a person with its token; an unknown purpose is 404 ``about_unknown`` before
    # the token is read (tests/nexverbinden/test_nexverbinden_about.py).
    ("GET", "/api/connect/about/{purpose}"),
    # iPhone, iPad and Mac (the shared module geraete 0.1.0): who answers, and an app built on NexKonto picks its key
    # up with the code it was shown (410 for every code that does not fit; tests/nexgeraete).
    ("GET", "/api/app/1/hello"),
    ("POST", "/api/app/1/pairing/code"),
    ("POST", "/api/app/1/pairing/{pairing_id}/key"),
}

#: The fixed places of the shared MCP, verbinden, geraete and teilen modules, the same in every nex app (Entwurf
#: MCP-Modul: one address for all; ``/api/app/1`` for the iPhone apps built on NexKonto; ``/api/sharing`` the page's
#: dialog "Share", since 1.15.0): the only routes outside ``/api/v1``.
MODULE_PLACES = ("/api/mcp", "/api/oauth/", "/.well-known/oauth-", "/api/connect/", "/.well-known/nex-app",
                 "/api/app/", "/api/sharing/")


def concrete(path: str) -> str:
    """A path with its parameters filled in, so that the router finds the route."""
    return re.sub(r"\{([^}:]+)(?::[^}]*)?\}", lambda m: "1" if m.group(1).endswith("id") else "a" * 32, path)


def every_route() -> list[Any]:
    """The routes of the app, the included routers opened (this FastAPI keeps them as a router inside a router, and a
    router of nexpaper may hold routers itself: ``routers/backups.py`` holds the two of the shared backup module)."""
    found: list[Any] = []
    pending = list(app.routes)
    while pending:
        route = pending.pop(0)
        inner = getattr(route, "original_router", None)
        if inner is not None:
            pending[:0] = inner.routes
        else:
            found.append(route)
    return found


def api_routes() -> list[tuple[str, str]]:
    found = []
    for route in every_route():
        if isinstance(route, APIRoute):
            for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                found.append((method, route.path))
    return sorted(found)


def test_every_route_is_under_the_one_interface() -> None:
    outside = [route.path for route in every_route() if not str(getattr(route, "path", "")).startswith("/api/v1")
               and not str(getattr(route, "path", "")).startswith(MODULE_PLACES)]
    # The frontend is served from files and mounted only where it was built (not in the tests).
    assert outside == [], f"Routes outside /api/v1: {outside}"
    assert len(api_routes()) > 80


def test_nothing_is_called_under_the_old_prefix() -> None:
    with TestClient(app, base_url="http://testserver") as client:
        for path in ("/api/auth/me", "/api/health", "/api/setup", "/api/about"):
            assert client.get(path).status_code == 404, path


def test_every_route_that_is_not_open_says_401_without_a_sign_in() -> None:
    wrong: list[str] = []
    open_found: set[tuple[str, str]] = set()
    with TestClient(app, base_url="http://testserver", headers={"X-Nexpaper-Client": "tab-routes000"}) as client:
        for method, path in api_routes():
            if (method, path) in OPEN:
                open_found.add((method, path))
                continue
            answer = client.request(method, concrete(path), json={} if method in ("POST", "PUT", "PATCH") else None)
            if answer.status_code != 401:
                wrong.append(f"{method} {path} -> {answer.status_code}")
    assert wrong == [], "Routes that do not ask for a sign-in (name them in OPEN if that is meant): " + "; ".join(wrong)
    stale = sorted(OPEN - open_found)
    assert stale == [], f"Named open here, but not routes any more: {stale}"


def test_a_device_token_that_is_wrong_is_401_on_every_route_that_asks_for_one() -> None:
    """The same list with a token that does not exist: still 401 (or 403 where only a browser may come)."""
    odd: list[str] = []
    with TestClient(app, base_url="http://testserver") as client:
        for method, path in api_routes():
            if (method, path) in OPEN or path == "/api/v1/me":
                continue
            answer = client.request(method, concrete(path), headers={"Authorization": "Bearer npd_" + "w" * 43},
                                    json={} if method in ("POST", "PUT", "PATCH") else None)
            if answer.status_code not in (401, 403, 429):
                odd.append(f"{method} {path} -> {answer.status_code}")
    assert odd == [], odd


def _called(dependant: Any) -> set[Any]:
    """Every function a route asks for before it runs, the ones asked for by the ones asked for included."""
    found: set[Any] = set()
    for sub in dependant.dependencies:
        found.add(sub.call)
        found |= _called(sub)
    return found


def routes_asking_for(*guards: Any) -> list[tuple[str, str]]:
    found = []
    for route in every_route():
        if isinstance(route, APIRoute) and _called(route.dependant) & set(guards):
            for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                found.append((method, route.path))
    return sorted(found)


#: The routes a device token reaches (the sign-in state and the own profile, the push registration of the device, the
#: model list of the AI): everything else needs the browser. A new route lands here only on purpose.
TOKEN_ROUTES = {
    ("GET", "/api/v1/about/updates"),
    ("POST", "/api/v1/auth/setup/done"),
    ("POST", "/api/v1/auth/setup/codes"),
    ("GET", "/api/v1/auth/me"),
    ("GET", "/api/v1/auth/sessions"),
    ("PUT", "/api/v1/me/profile"),
    ("POST", "/api/v1/me/whats-new/seen"),
    # "What's new" of the shared module wasneu 0.1.0: the texts, the earlier versions and putting them away; an iPhone
    # app may show them too (W17).
    ("GET", "/api/v1/whats-new"),
    ("GET", "/api/v1/whats-new/history"),
    ("POST", "/api/v1/whats-new/seen"),
    ("PUT", "/api/v1/me/language"),
    ("PUT", "/api/v1/me/preferences"),
    # konten 1.1.0: light or dark for the account on every device, as ``mode`` in the preferences above.
    ("PUT", "/api/v1/me/theme"),
    ("POST", "/api/v1/me/theme/adopt"),
    ("PUT", "/api/v1/auth/avatar"),
    ("DELETE", "/api/v1/auth/avatar"),
    ("GET", "/api/v1/avatars/{account_id}"),
    ("GET", "/api/v1/ai"),
    ("GET", "/api/v1/push"),
    ("POST", "/api/v1/push/devices"),
    ("POST", "/api/v1/push/devices/lookup"),
    ("PUT", "/api/v1/push/devices/{device_id}"),
    ("DELETE", "/api/v1/push/devices/{device_id}"),
    ("POST", "/api/v1/push/test"),
    # Documents: changing them (a program with an API key only reads).
    ("PATCH", "/api/v1/documents/{document_id}"),
    ("DELETE", "/api/v1/documents/{document_id}"),
    ("POST", "/api/v1/documents/{document_id}/move"),
    ("POST", "/api/v1/documents/{document_id}/restore"),
    ("POST", "/api/v1/documents/{document_id}/notes"),
    ("PUT", "/api/v1/documents/{document_id}/notes/{note_id}"),
    ("DELETE", "/api/v1/documents/{document_id}/notes/{note_id}"),
    ("PUT", "/api/v1/documents/{document_id}/shares/{user_id}"),
    ("DELETE", "/api/v1/documents/{document_id}/shares/{user_id}"),
    ("POST", "/api/v1/documents/{document_id}/links"),
    ("DELETE", "/api/v1/documents/{document_id}/links/{link_id}"),
    ("POST", "/api/v1/documents/{document_id}/links/{link_id}/address"),
    ("PATCH", "/api/v1/senders/{sender_id}"),
    ("DELETE", "/api/v1/senders/{sender_id}"),
    ("PATCH", "/api/v1/tags/{tag_id}"),
    ("DELETE", "/api/v1/tags/{tag_id}"),
    ("POST", "/api/v1/senders/{sender_id}/merge"),
    ("POST", "/api/v1/tags/{tag_id}/merge"),
    # Bringing files in (a program with an API key of the scope ``upload`` reaches these and nothing else) and trying
    # again to read a document.
    ("POST", "/api/v1/documents"),
    ("POST", "/api/v1/documents/{document_id}/retry"),
    ("POST", "/api/v1/uploads"),
    ("GET", "/api/v1/uploads"),
    ("GET", "/api/v1/uploads/{upload_id}"),
    ("PUT", "/api/v1/uploads/{upload_id}"),
    ("POST", "/api/v1/uploads/{upload_id}/finish"),
    ("DELETE", "/api/v1/uploads/{upload_id}"),
    # The phone: where the iPhone shortcut sends its files.
    ("GET", "/api/v1/shortcut"),
    # Where the own documents can be sent (the mailbox, the own subfolder): an app may show it.
    ("GET", "/api/v1/me/intake"),
    # Exports for the tax adviser: a device may look, delete and revoke; making one, its ZIP and its links need
    # the browser, and a key reaches none of it.
    ("GET", "/api/v1/exports/preview"),
    ("GET", "/api/v1/exports"),
    ("GET", "/api/v1/exports/{export_id}"),
    ("DELETE", "/api/v1/exports/{export_id}"),
    ("GET", "/api/v1/exports/{export_id}/links"),
    ("DELETE", "/api/v1/exports/{export_id}/links/{link_id}"),
    # The kinds of a vault: made, changed and deleted by whoever may edit the vault; the ones of the whole server
    # stay the operator's, in a browser (``test_vault_kinds.py``).
    ("POST", "/api/v1/kinds"),
    ("PATCH", "/api/v1/kinds/{kind_id}"),
    ("DELETE", "/api/v1/kinds/{kind_id}"),
    ("POST", "/api/v1/kinds/{kind_id}/merge"),
    ("POST", "/api/v1/inbox/file"),
    # Sorting the inbox again after a rule changed: the look and the change, like filing (``test_sort_again.py``).
    ("POST", "/api/v1/inbox/sort-again/preview"),
    ("POST", "/api/v1/inbox/sort-again"),
    # Sorting documents in: the rules of the vaults a person manages, and a rule from a document in the inbox. The
    # operator's rules for the whole server need the browser (``/settings/rules``).
    ("GET", "/api/v1/rules"),
    ("POST", "/api/v1/rules"),
    ("PATCH", "/api/v1/rules/{rule_id}"),
    ("DELETE", "/api/v1/rules/{rule_id}"),
    ("POST", "/api/v1/documents/{document_id}/rule"),
    # The page tools: changing pages, joining, splitting, versions.
    ("POST", "/api/v1/documents/{document_id}/pages"),
    ("POST", "/api/v1/documents/{document_id}/merge"),
    ("POST", "/api/v1/documents/{document_id}/split"),
    ("DELETE", "/api/v1/documents/{document_id}/separators"),
    ("POST", "/api/v1/documents/{document_id}/versions/{number}/restore"),
    ("POST", "/api/v1/documents/{document_id}/versions"),
    ("DELETE", "/api/v1/documents/{document_id}/versions/{number}"),
    # Keeping (F3): the keeping time of a kind and many documents into the trash.
    ("POST", "/api/v1/kinds/{kind_id}/keeping/preview"),
    ("PUT", "/api/v1/kinds/{kind_id}/keeping"),
    # D4: expired documents of a kind into the trash by themselves.
    ("PUT", "/api/v1/kinds/{kind_id}/auto-trash"),
    ("POST", "/api/v1/kinds/{kind_id}/auto-trash/preview"),
    ("POST", "/api/v1/kinds/{kind_id}/merge/preview"),
    ("POST", "/api/v1/documents/trash"),
    # Deadlines (F1): done and open again for everybody, later for oneself.
    ("POST", "/api/v1/documents/{document_id}/dates/{kind}/done"),
    ("DELETE", "/api/v1/documents/{document_id}/dates/{kind}/done"),
    ("PUT", "/api/v1/documents/{document_id}/dates/{kind}/snooze"),
    ("DELETE", "/api/v1/documents/{document_id}/dates/{kind}/snooze"),
    # Reminders (F2): how the own account is reminded, for a native app as for the browser.
    ("GET", "/api/v1/me/reminders"),
    ("PUT", "/api/v1/me/reminders"),
    ("POST", "/api/v1/me/reminders/test"),
    # The owner's iPad takes the iPhone's connection from iCloud and comes in under a token of its own.
    ("POST", "/api/v1/devices/sibling"),
    # Goes with (N1): setting, removing, turning a proposal down (edit on both documents).
    ("PUT", "/api/v1/documents/{document_id}/related/{other_id}"),
    ("DELETE", "/api/v1/documents/{document_id}/related/{other_id}"),
    ("POST", "/api/v1/documents/{document_id}/related/{other_id}/dismiss"),
    # A1: many documents changed at once, and the own saved searches.
    ("POST", "/api/v1/documents/bulk"),
    ("POST", "/api/v1/saved-searches"),
    ("PATCH", "/api/v1/saved-searches/{saved_id}"),
    ("POST", "/api/v1/saved-searches/{saved_id}/up"),
    ("POST", "/api/v1/saved-searches/{saved_id}/down"),
    ("DELETE", "/api/v1/saved-searches/{saved_id}"),
    # K1: the note on a sender (edit in its vault), the transfer code (with a body: the IBAN and the purpose never in an
    # address), pinning for oneself.
    ("PUT", "/api/v1/senders/{sender_id}/memo"),
    ("POST", "/api/v1/documents/{document_id}/transfer/code"),
    ("PUT", "/api/v1/documents/{document_id}/pin"),
    ("DELETE", "/api/v1/documents/{document_id}/pin"),
    # N2: taking a document out of a link of another document (who may share it).
    ("DELETE", "/api/v1/documents/{document_id}/shown-through/{item_id}"),
    # P1: opening a protected PDF with its password (edit on the document), and the own kept PDF passwords (never
    # through a key: they are the person's alone).
    ("POST", "/api/v1/documents/{document_id}/unlock"),
    ("GET", "/api/v1/pdf-passwords"),
    ("PATCH", "/api/v1/pdf-passwords/{entry_id}"),
    ("DELETE", "/api/v1/pdf-passwords/{entry_id}"),
    # U1: the own upload requests, from a browser or a device (never a key).
    ("GET", "/api/v1/upload-requests/rules"),
    ("GET", "/api/v1/upload-requests"),
    ("POST", "/api/v1/upload-requests"),
    ("POST", "/api/v1/upload-requests/{request_id}/address"),
    ("DELETE", "/api/v1/upload-requests/{request_id}"),
}

#: The routes that only read and that a program with an API key reaches too (as the browser and a device do). A route
#: that changes something is never in this list.
READ_ROUTES = {
    ("GET", "/api/v1/vaults"),
    ("GET", "/api/v1/vaults/{vault_id}"),
    ("GET", "/api/v1/people"),
    ("GET", "/api/v1/documents"),
    ("GET", "/api/v1/documents/{document_id}"),
    ("GET", "/api/v1/documents/{document_id}/notes"),
    ("GET", "/api/v1/documents/{document_id}/events"),
    ("GET", "/api/v1/documents/{document_id}/versions"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/file"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/archive"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/preview"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/pages/{page}"),
    ("GET", "/api/v1/documents/{document_id}/shares"),
    ("GET", "/api/v1/documents/{document_id}/links"),
    ("GET", "/api/v1/links"),
    ("GET", "/api/v1/sharing"),
    ("GET", "/api/v1/senders"),
    ("GET", "/api/v1/tags"),
    ("GET", "/api/v1/kinds"),
    # The inbox as a list and the numbers of the menu.
    ("GET", "/api/v1/inbox"),
    ("GET", "/api/v1/counts"),
    # Order: the lists with how many documents use each entry.
    ("GET", "/api/v1/order/senders"),
    ("GET", "/api/v1/order/tags"),
    ("GET", "/api/v1/order/kinds"),
    ("GET", "/api/v1/changes"),
    # The phone: what the quick upload shows.
    ("GET", "/api/v1/quick"),
    ("GET", "/api/v1/documents/{document_id}/origin"),
    # The search and the text of a document.
    ("GET", "/api/v1/search"),
    ("GET", "/api/v1/search/overview"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/text"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/dates"),
    # The e-invoice of a document: its data and its XML, read like the file.
    ("GET", "/api/v1/documents/{document_id}/einvoice"),
    ("GET", "/api/v1/documents/{document_id}/versions/{number}/einvoice"),
    # The blank separator pages of a document.
    ("GET", "/api/v1/documents/{document_id}/separators"),
    # The documents whose keeping time is over (F3).
    ("GET", "/api/v1/keeping"),
    # The deadlines (F1).
    ("GET", "/api/v1/deadlines"),
    # Goes with (N1): what goes with a document and the proposals.
    ("GET", "/api/v1/documents/{document_id}/related"),
    ("GET", "/api/v1/documents/{document_id}/related/suggestions"),
    # The own saved searches with their numbers of hits, and the sums of a search (A1).
    ("GET", "/api/v1/saved-searches"),
    ("GET", "/api/v1/search/sum"),
    # K1: what a transfer for a document can take, and the own pinned documents.
    ("GET", "/api/v1/documents/{document_id}/transfer"),
    ("GET", "/api/v1/pins"),
    # N2: the links of other documents that show this one too, like the links of the document.
    ("GET", "/api/v1/documents/{document_id}/shown-through"),
}


def test_the_routes_a_device_token_reaches_are_the_ones_named_here() -> None:
    reached = set(routes_asking_for(deps.require_account, deps.require_reader, deps.require_uploader))
    assert reached == TOKEN_ROUTES | READ_ROUTES, (
        f"new: {sorted(reached - TOKEN_ROUTES - READ_ROUTES)}; gone: {sorted(TOKEN_ROUTES | READ_ROUTES - reached)}")


def test_the_routes_a_key_reaches_only_read() -> None:
    reading = set(routes_asking_for(deps.require_reader))
    assert reading == READ_ROUTES, f"new: {sorted(reading - READ_ROUTES)}; gone: {sorted(READ_ROUTES - reading)}"
    assert {method for method, _path in reading} == {"GET"}


def test_no_operator_route_is_reached_with_a_device_token(client: TestClient, operator: Account) -> None:
    """The operator's routes are found in the route list, not named by hand, so a route added tomorrow is covered."""
    operator_routes = routes_asking_for(deps.require_operator)
    assert ("GET", "/api/v1/settings") in operator_routes and ("POST", "/api/v1/invites") in operator_routes
    assert len(operator_routes) > 25, "the guard is found on the routes (a floor: this list may grow, not shrink)"
    token = client.post("/api/v1/devices", json={"name": "phone"}).json()["token"]
    odd: list[str] = []
    with TestClient(app, base_url="http://testserver") as device:
        for method, path in operator_routes:
            answer = device.request(method, concrete(path), headers={"Authorization": f"Bearer {token}"},
                                    json={} if method in ("POST", "PUT", "PATCH") else None)
            code = answer.json().get("detail", {}).get("code") if answer.headers.get("content-type", "").startswith(
                "application/json") else None
            if (answer.status_code, code) != (403, "browser_only"):
                odd.append(f"{method} {path} -> {answer.status_code} {code}")
    assert odd == [], odd
    # The same account in its browser still gets in.
    assert client.get("/api/v1/settings").status_code == 200


def test_the_description_of_the_interface_is_the_snapshot() -> None:
    current = json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if os.environ.get("NEXPAPER_RECORD_OPENAPI") == "1":
        SNAPSHOT.write_text(current, encoding="utf-8", newline="\n")
    assert SNAPSHOT.is_file(), "No snapshot of the description; record it (see the top of this file)."
    assert SNAPSHOT.read_text(encoding="utf-8") == current, (
        "The interface changed. If that is on purpose, renew the snapshot: "
        "NEXPAPER_RECORD_OPENAPI=1 python -m pytest tests/test_routes.py (and commit the file)."
    )


def test_the_description_is_served_and_names_the_ways_in() -> None:
    with TestClient(app, base_url="http://testserver") as client:
        answer = client.get("/api/v1/openapi.json")
        assert answer.status_code == 200 and answer.json()["info"]["title"] == "nexpaper"
        assert all(path.startswith("/api/v1/") or path.startswith(MODULE_PLACES) for path in answer.json()["paths"])
        assert sorted(path for path in answer.json()["paths"] if path.startswith(MODULE_PLACES)) == sorted([
            "/api/mcp", "/api/oauth/authorize", "/api/connect/partners", "/api/connect/partners/{partner}/start",
            "/api/connect/return", "/api/connect/partners/{partner}/check", "/api/connect/partners/{partner}",
            "/api/connect/consent", "/api/connect/admin",
            # verbinden 0.2.0 (B16, V58): the operator takes over or drops an address a partner suggested.
            "/api/connect/admin/suggestions/{partner}",
            # teilen 0.1.1 (1.15.0): the dialog "Share" of a vault, the same routes in every nex app.
            "/api/sharing/people", "/api/sharing/{kind}/{thing_id}", "/api/sharing/{kind}/{thing_id}/people/{account}",
            "/api/sharing/{kind}/{thing_id}/guest-link", "/api/sharing/{kind}/{thing_id}/guest-link/renew",
        ]), "only the shared modules' places for people and programs"
        assert "HTTPBearer" in str(answer.json()["components"]["securitySchemes"])


def test_the_page_of_the_interface_needs_no_script_and_loads_nothing_from_elsewhere() -> None:
    with TestClient(app, base_url="http://testserver") as client:
        page = client.get("/api/v1/docs")
        assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
        text = page.text
        assert "<script" not in text and "http://" not in text and "https://" not in text
        assert "/api/v1/auth/login" in text and "Authorization: Bearer" in text
        policy = page.headers["content-security-policy"]
        assert "default-src 'self'" in policy and "script-src" not in policy


@pytest.mark.parametrize("path", ["/api/v1/me", "/api/v1/auth/me", "/api/v1/devices"])
def test_what_the_interface_answers_is_never_kept(path: str) -> None:
    with TestClient(app, base_url="http://testserver") as client:
        assert client.get(path).headers["cache-control"] == "no-store"
