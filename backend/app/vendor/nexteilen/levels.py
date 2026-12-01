"""The levels of a share, the same names in every app (decision 5 of the plan "Teilen – Modul"): an app picks from them
per kind of thing, and per thing where its things differ (nextime: an own calendar ``read``/``edit``, one from iCloud
``busy``/``read``).

| Level | What the person may | Example |
|---|---|---|
| ``busy`` | see only when something is taken, nothing of its content | a calendar "free/busy only" |
| ``read`` | see everything, change nothing | a calendar, a space to read |
| ``edit`` | see and change the content | add events, write notes |
| ``manage`` | all of ``edit``, and share it (add, change, remove people; the guest link) | a space's admin |

The owner is not a level: there is one per thing, it has every right and nobody takes them away. What a person may
asks for a need: ``see`` (any level), ``read``, ``edit``, ``manage``.
"""

from __future__ import annotations

BUSY = "busy"
READ = "read"
EDIT = "edit"
MANAGE = "manage"
#: Every level, weakest first. The names never change: apps store them, the iPhone apps read them.
LEVELS = (BUSY, READ, EDIT, MANAGE)
#: The owner of a thing, as ``Sharing.me`` and the people list name it; never a level of a share.
OWNER = "owner"

#: What a check may ask for, weakest first: ``see`` is any level (``busy`` too), the others the level of that name.
SEE = "see"
NEEDS = (SEE, READ, EDIT, MANAGE)

_RANK = {BUSY: 1, READ: 2, EDIT: 3, MANAGE: 4, OWNER: 5}
_NEED = {SEE: 1, READ: 2, EDIT: 3, MANAGE: 4}


def is_level(level: object) -> bool:
    return isinstance(level, str) and level in LEVELS


def allows(level: str | None, need: str) -> bool:
    """Whether a person with ``level`` (a level, ``owner``, or None for none) may do what ``need`` asks."""
    if need not in _NEED:
        raise ValueError(f"unknown need {need!r} (one of {', '.join(NEEDS)})")
    return _RANK.get(level or "", 0) >= _NEED[need]


def ordered(levels: tuple[str, ...] | list[str]) -> tuple[str, ...]:
    """The given levels without repeats, weakest first; ``ValueError`` for a name that is no level."""
    for level in levels:
        if not is_level(level):
            raise ValueError(f"unknown level {level!r} (one of {', '.join(LEVELS)})")
    return tuple(sorted(set(levels), key=_RANK.__getitem__))


def default_for(levels: tuple[str, ...]) -> str:
    """The level a person gets when picked without choosing one: ``read`` where it is offered, else the weakest."""
    return READ if READ in levels else levels[0]
