"""What the module takes from the modules next to it: the letter and hue of a picture without a photo from ``konten``
(the same on the server, in the page and in the iPhone apps) and the letters of the app from ``post``. In an app all
packages lie under ``app.vendor`` (``app.vendor.nexkonten``), in the modules' own tests at the top (``nexkonten``);
the sibling is found either way. ``tools/sync.py`` refuses to copy into an app without ``nexkonten`` 1.0.0 and
``nexpost`` 1.1.0 or later."""

from __future__ import annotations

import importlib
from types import ModuleType

#: The versions of the siblings this module needs (``post`` 1.1.0 brings ``app_letters``).
NEEDS = {"nexkonten": (1, 0, 0), "nexpost": (1, 1, 0)}


def _version(module: ModuleType) -> tuple[int, ...]:
    return tuple(int(part) for part in str(getattr(module, "__version__", "0")).split("."))


def sibling(name: str) -> ModuleType:
    """``nexkonten``, ``nexpost`` or one of their modules (``nexpost.app_letters``), next to this package."""
    parent = (__package__ or "").rpartition(".")[0]
    top = name.split(".")[0]
    package = importlib.import_module(f"{parent}.{top}" if parent else top)
    if top in NEEDS and _version(package) < NEEDS[top]:
        needed = ".".join(str(part) for part in NEEDS[top])
        raise ImportError(f"the module teilen needs {top} {needed} or later next to it")
    return importlib.import_module(f"{parent}.{name}" if parent else name)


def placeholder(name: str) -> tuple[str, int]:
    """Letter and hue of a picture without a photo (``nexkonten.avatars.placeholder``)."""
    found: tuple[str, int] = sibling("nexkonten.avatars").placeholder(name)
    return found
