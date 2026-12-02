"""nexteilen: sharing, the same in every nex app (server, page, iPhone).

Vendored unchanged into ``backend/app/vendor/nexteilen/``; a test in the app compares the files with the checksums in
``MANIFEST.json``, so a change is made in the module's source, never in the copy. Needs ``nexkonten`` 1.0.0 and
``nexpost`` 1.1.0 or later next to it.

- ``levels``: the levels of a share, the same names in every app (``busy``, ``read``, ``edit``, ``manage``);
- ``model``: ``Person``, ``Thing``, ``Share``, ``GuestLink``, ``Viewer``, ``Change`` and the ``Store`` the app
  implements over its own tables;
- ``config``: the app's name and its kinds of things (``Kind``) with their levels, guest links and the switches of a
  share (``Option``, since 0.1.2);
- ``rules``: who may do what (``level_of``, ``may``, ``leave_refusal``), the people of the server, the dialog, sharing
  and leaving;
- ``guest``: the read link for guests without an account;
- ``notice``: the mail "Alex shared … with you" through ``post``, on until the person switches it off
  (``Store.share_mail``, ``wants_mail``, since 0.1.3);
- ``words``: the check that an app's words and pages name sharing with the module's words (decision 10, since 0.1.3);
- ``api``: the routes (needs FastAPI; ``from app.vendor.nexteilen import api``).
"""

from __future__ import annotations

from . import guest, levels, notice, rules, words
from .config import AppConfig, Kind, Option, configure, current
from .errors import CODES, ShareError
from .levels import BUSY, EDIT, LEVELS, MANAGE, NEEDS, OWNER, READ, SEE, allows
from .model import Change, GuestLink, Person, Share, Store, Thing, Viewer
from .rules import (
    leave,
    leave_refusal,
    level_of,
    may,
    people,
    share,
    sharing,
    unshare,
    wants_mail,
)

__version__ = "0.1.3"

__all__ = [
    "BUSY",
    "CODES",
    "EDIT",
    "LEVELS",
    "MANAGE",
    "NEEDS",
    "OWNER",
    "READ",
    "SEE",
    "AppConfig",
    "Change",
    "GuestLink",
    "Kind",
    "Option",
    "Person",
    "Share",
    "ShareError",
    "Store",
    "Thing",
    "Viewer",
    "__version__",
    "allows",
    "configure",
    "current",
    "guest",
    "leave",
    "leave_refusal",
    "level_of",
    "levels",
    "may",
    "notice",
    "people",
    "rules",
    "share",
    "sharing",
    "unshare",
    "wants_mail",
    "words",
]
