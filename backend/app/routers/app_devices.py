"""The shared module geraete in nexpaper (``services/geraete_store.py``): the parts that are nexpaper's own.

``GET /api/app/1/me``: the route of the app's own on ``/api/app/1``, where the iPhone apps built on NexKonto speak
(``me`` with the key, through the module's ``api.device``); ``hello`` is the module's route since geraete 0.1.6, with
nexpaper's words from ``hello()`` here. The rest of ``/api/app/1`` and
the browser's routes under ``/api/v1`` (``app-pairing``, ``app-connect``, ``app-devices``,
``server/accounts/{id}/devices``) are the module's (``main.py``). The pairing window's QR code is the module's too:
with ``link_form="pair"`` (G58) its link is ``nexpaper://pair?server=…&code=…``, which nexpaper-ios up to 1.3 scans and
trades at ``POST /api/v1/devices/pair``, then ``address``, ``pairing`` and ``secret`` for an app built on NexKonto.

The old routes of before (``/api/v1/devices``, ``/api/v1/devices/pairing``, ``/pair``, ``/sibling``, OAuth) stay in
``routers/devices.py`` and ``routers/pairing.py`` with their shapes.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from .. import __version__
from ..db import SessionLocal
from ..services import geraete_store, settings_service, widget_push
from ..services.oidc_store import SqlStore
from ..vendor import nexgeraete
from ..vendor.nexgeraete import api
from ..vendor.nexoidc import providers

router = APIRouter(include_in_schema=False)

CONFIG = geraete_store.CONFIG
Found = Annotated[nexgeraete.Caller, Depends(api.device(config=CONFIG, store=geraete_store.store,
                                                       clock=geraete_store.now))]


#: The interface nexpaper speaks at ``/api/app/1`` and the oldest an app may speak with this server.
API = 1
MIN_API = 1
#: The parts of nexpaper's own interface beyond the module an app may ask for: ``shares``, sharing a vault on the routes
#: of the shared module teilen under ``/api/app/1/sharing`` (since 1.15.0). Its documents, uploads and deadlines are
#: ``/api/v1`` with the same key. ``hello`` adds ``widget_push`` while there is a relay (geraete 0.2.0): a device brings
#: the ticket of its widgets (``PUT /api/app/1/widgets/push``, ``services/widget_push.py``).
FEATURES: tuple[str, ...] = ("shares",)


def hello() -> api.NexgeraeteHello:
    """What nexpaper answers at ``GET /api/app/1/hello``, before any key (geraete 0.1.6, I30): the route is the
    module's (``main.py``, ``hello=``), with the ways to sign in the sign-in page offers."""
    with SessionLocal() as db:
        ways = []
        if settings_service.get(db, "password_login"):
            ways.append("password")
        if providers.public_list(SqlStore(db)):
            ways.append("oidc")
    return api.NexgeraeteHello(api=API, min_api=MIN_API, version=__version__, sign_in=ways,
                              features=[*FEATURES, *widget_push.WIDGETS.features()])


@router.get("/api/app/1/me")
def me(found: Found) -> dict[str, Any]:
    """The account, this device, whether notifications can go out."""
    return api.me_fields(CONFIG, found)
