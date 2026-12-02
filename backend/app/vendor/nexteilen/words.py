"""The words of sharing outside the dialog (decision 10, since 0.1.3), and the check every app runs on its own words and
pages so that the old ones do not come back.

The words themselves live with the page (``frontend/teilen.*.json``, groups ``terms`` and ``mail``; the iPhone apps
take the same keys in NexTeilen): the settings area and its lists are called "Teilen" (not "Freigaben", not
"Mitglieder"), the list of things others share "Mit mir geteilt", the links for people without an account "Links für
Gäste" (not "Lese-Links", not "Links zum Lesen"), going away "Verlassen", the menu item "Teilen …".

``old_words(root)`` finds the old words in an app: in its words (JSON), the strings and text of its pages (TypeScript,
comments left out) and its texts (Markdown, HTML; their file names too). Careful by design, no false alarms:

- A phrase that only ever means sharing ("Lese-Link", "Links zum Lesen", "Freigaben verwalten", "Freigabe verlassen",
  "read link", "liens de lecture") counts anywhere.
- A word that also means something else ("Freigaben" are also the requests of AI programs in nexlore, "Mitglieder" the
  members of a server, a group or a team) counts only as the whole text of a JSON word whose key names sharing
  (``shares.title``, ``sharing.menu``, ``teilen.leave``), that is as the title, menu item or list name of sharing.
- Released "What's new" texts are frozen (``whatsnew``, ``wasneu``), vendored modules and tests are not the app's words:
  all left out.

The app may keep an old word on purpose: ``kept`` names it with its file and why (the adapter's ``old_words_kept``)."""

from __future__ import annotations

import fnmatch
import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

#: The phrases that only ever mean sharing, and what to write instead (German, English, French).
PHRASES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bLese-Links?\b"), "Link für Gäste / Links für Gäste"),
    (re.compile(r"\bLinks? zum Lesen\b"), "Link für Gäste / Links für Gäste"),
    (re.compile(r"\bFreigaben verwalten\b"), "Teilen"),
    (re.compile(r"\bFreigabe verlassen\b"), "Verlassen"),
    (re.compile(r"\bGeteilt mit mir\b"), "Mit mir geteilt"),
    # A space, not a hyphen: "read-links" is a route or a test id, never a word people read.
    (re.compile(r"\bread links?\b", re.IGNORECASE), "link for guests / links for guests"),
    (re.compile(r"\bread-only links?\b", re.IGNORECASE), "link for guests / links for guests"),
    (re.compile(r"\bliens? de lecture\b", re.IGNORECASE), "lien pour les invités / liens pour les invités"),
)

#: Whole words of a title, menu item or list of sharing that are old (the key of the JSON word names sharing).
TITLES: dict[str, str] = {
    "Freigaben": "Teilen",
    "Freigabe": "Teilen",
    "Freigeben": "Teilen …",
    "Mitglieder": "Teilen",
    "Mitglieder verwalten": "Teilen",
    "Austreten": "Verlassen",
    "Mit dir geteilt": "Mit mir geteilt",
    "Was andere mit dir teilen": "Mit mir geteilt",
    "Shares": "Sharing",
    "Members": "Sharing",
    "Manage members": "Sharing",
    "Shared with you": "Shared with me",
    "Partages": "Partage",
    "Membres": "Partage",
    "Partagé avec vous": "Partagé avec moi",
}

#: A key segment that names sharing (``shares``, ``sharedWithMe``, ``teilen``, ``freigaben``).
SHARE_KEY = re.compile(r"shar|teilen|freigabe", re.IGNORECASE)

#: Folders that are not the app's words: vendored modules, built files, frozen release texts, tests.
SKIP_DIRS = frozenset({
    "vendor", "node_modules", "dist", "build", "coverage", "__pycache__", "whatsnew", "wasneu", "whats-new",
    "__tests__", "__snapshots__", "__mocks__", "fixtures", "test", "tests", "e2e",
})
_TEST_FILE = re.compile(r"(\.(test|spec)\.[cm]?[jt]sx?$)|(^test_.*\.py$)|(\.d\.ts$)")
_CODE = (".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs")
_TEXT = (".md", ".html", ".txt")
#: Comments and strings of TypeScript in one pass, so that a "//" inside a string is no comment.
_TOKENS = re.compile(
    r"(?P<comment>//[^\n]*|/\*.*?\*/)"
    r"|(?P<string>'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"|`(?:\\.|[^`\\])*`)",
    re.DOTALL,
)
#: Text between tags of JSX (``<h2>Freigaben</h2>``), looked at in what is left once comments and strings are gone.
_JSX_TEXT = re.compile(r">([^<>{}=;()]*[^\W\d_][^<>{}=;()]*)<")


@dataclass(frozen=True)
class Old:
    """An old word in the app: the file (relative to the app's root, with ``/``), where in it (``line 12`` or the JSON
    key ``shares.title``), the old word as found, and what to write instead."""

    path: str
    where: str
    old: str
    instead: str

    def describe(self) -> str:
        return f"{self.path} ({self.where}): “{self.old}” → “{self.instead}”"


def phrases(text: str) -> Iterator[tuple[str, str]]:
    """Every phrase of ``PHRASES`` in the text: (as found, instead)."""
    for pattern, instead in PHRASES:
        for found in pattern.finditer(text):
            yield found.group(0), instead


def _whole(text: str) -> str:
    """A title as the check compares it: without the dots of a menu item, a colon or the spaces around."""
    return re.sub(r"\s*(…|\.\.\.|:)\s*$", "", text.strip())


def title(text: str, keys: Iterable[str]) -> str | None:
    """What to write instead of the whole text of a JSON word under ``keys`` (its path), None when it is no old title
    of sharing or the key does not name sharing."""
    if not any(SHARE_KEY.search(key) for key in keys):
        return None
    return TITLES.get(_whole(text))


def _json(value: object, keys: tuple[str, ...]) -> Iterator[tuple[tuple[str, ...], str]]:
    if isinstance(value, dict):
        for key, inner in value.items():
            yield from _json(inner, (*keys, str(key)))
    elif isinstance(value, list):
        for number, inner in enumerate(value):
            yield from _json(inner, (*keys, str(number)))
    elif isinstance(value, str):
        yield keys, value


def in_json(text: str, path: str) -> list[Old]:
    """The old words of a JSON file of words (unreadable JSON: none)."""
    try:
        data = json.loads(text)
    except ValueError:
        return []
    found: list[Old] = []
    for keys, value in _json(data, ()):
        where = ".".join(keys) or "(top)"
        found += [Old(path, where, old, instead) for old, instead in phrases(value)]
        instead = title(value, keys)
        if instead is not None:
            found.append(Old(path, where, _whole(value), instead))
    return found


def _line(text: str, offset: int) -> str:
    return f"line {text.count(chr(10), 0, offset) + 1}"


def in_code(text: str, path: str) -> list[Old]:
    """The old phrases in the strings and the JSX text of a page; comments do not count (they are English notes for
    whoever reads the code)."""
    found: list[Old] = []
    rest: list[str] = []
    last = 0
    for token in _TOKENS.finditer(text):
        rest.append(text[last:token.start()])
        rest.append(" " * (token.end() - token.start()) if token["comment"] else "\x00" * (token.end() - token.start()))
        last = token.end()
        if token["string"]:
            found += [Old(path, _line(text, token.start()), old, instead) for old, instead in phrases(token["string"])]
    rest.append(text[last:])
    plain = "".join(rest)
    for piece in _JSX_TEXT.finditer(plain):
        found += [Old(path, _line(text, piece.start()), old, instead) for old, instead in phrases(piece.group(1))]
    return found


def in_text(text: str, path: str) -> list[Old]:
    """The old phrases of a text people read (a page of the guide), its file name included."""
    found = [Old(path, "file name", old, instead) for old, instead in phrases(Path(path).name)]
    for number, line in enumerate(text.splitlines(), 1):
        found += [Old(path, f"line {number}", old, instead) for old, instead in phrases(line)]
    return found


def files(root: Path, places: Iterable[str]) -> Iterator[Path]:
    """The files the check reads under ``places`` (relative to ``root``), without vendored modules, built files,
    frozen release texts and tests."""
    for place in places:
        start = root / place
        if start.is_file():
            yield start
            continue
        for path in sorted(start.rglob("*")):
            relative = path.relative_to(root).parts
            if not path.is_file() or any(part in SKIP_DIRS for part in relative[:-1]):
                continue
            if _TEST_FILE.search(path.name):
                continue
            if path.suffix in (".json", *_CODE, *_TEXT):
                yield path


def old_words(root: Path, places: Iterable[str] = ("frontend/src",),
              kept: Iterable[tuple[str, str, str]] = ()) -> list[Old]:
    """Every old word of sharing in the app at ``root``. ``places``: where its words and pages are (relative to the
    root; default the page's sources). ``kept``: ``(path, old word, why)`` the app keeps on purpose; ``path`` may be a
    pattern (``frontend/src/i18n/*.json``), the old word is compared without regard to case, a ``why`` is required."""
    allowed = []
    for path, old, why in kept:
        if not str(why).strip():
            raise ValueError(f"keeping “{old}” in {path} needs a reason")
        allowed.append((path, old.casefold()))
    found: list[Old] = []
    for path in files(root, places):
        relative = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8", errors="replace")
        if path.suffix == ".json":
            found += in_json(text, relative)
        elif path.suffix in _CODE:
            found += in_code(text, relative)
        else:
            found += in_text(text, relative)
    return [
        old for old in found
        if not any(fnmatch.fnmatchcase(old.path, pattern) and old.old.casefold() == word for pattern, word in allowed)
    ]
