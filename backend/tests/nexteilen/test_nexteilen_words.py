"""Sharing is named with the module's words in the whole app, not only in the dialog (plan "Teilen – Modul", decision
10, since 0.1.3): the settings area and its lists "Teilen" (not "Freigaben", "Mitglieder"), "Mit mir geteilt", "Links
für Gäste" (not "Lese-Links", "Links zum Lesen"), "Verlassen", "Teilen …". Red names every old word with its file and
what to write instead; the app takes the words from the module (``useShareTexts().terms``). Which words count and why
there are no false alarms: ``words.py`` of the module. Copied unchanged into every app."""

from __future__ import annotations

import importlib
import sys
from typing import Any

from teilen_contract import app_root

ADAPTER: Any = sys.modules["nexteilen_adapter"].Adapter


def test_every_place_of_words_is_there() -> None:
    root = app_root(ADAPTER)
    missing = [place for place in ADAPTER.words_places if not (root / place).exists()]
    assert ADAPTER.words_places and missing == [], f"the adapter names places the app does not have: {missing}"


def test_the_app_names_sharing_with_the_words_of_the_module() -> None:
    words = importlib.import_module(ADAPTER.package + ".words")
    found = words.old_words(app_root(ADAPTER), ADAPTER.words_places, ADAPTER.old_words_kept)
    assert found == [], "old words of sharing (decision 10):\n" + "\n".join(old.describe() for old in found)
