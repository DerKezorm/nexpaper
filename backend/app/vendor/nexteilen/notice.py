"""The mail "Alex shared … with you" (decision 4), written with ``nexpost.app_letters`` in the language of the person
it goes to. Only a new share sends it: a changed level, a share taken back or a person leaving send nothing."""

from __future__ import annotations

from typing import Any

from .config import AppConfig, Kind
from .levels import BUSY, EDIT, MANAGE, READ
from .model import Thing
from .shared import sibling

#: The letter's kind in the outbox.
KIND = "share"

TEXTS: dict[str, dict[str, str]] = {
    "de": {
        "subject": "{by} hat „{name}“ mit dir geteilt",
        "line": "{by} hat {thing} in {app} mit dir geteilt.",
        "level": "Du kannst: {level}.",
        "action": "In {app} öffnen",
        BUSY: "nur sehen, wann etwas belegt ist",
        READ: "alles ansehen",
        EDIT: "ansehen und bearbeiten",
        MANAGE: "ansehen, bearbeiten und mit anderen teilen",
    },
    "en": {
        "subject": "{by} shared “{name}” with you",
        "line": "{by} shared {thing} in {app} with you.",
        "level": "You can {level}.",
        "action": "Open in {app}",
        BUSY: "see only when something is taken",
        READ: "see everything",
        EDIT: "see and edit",
        MANAGE: "see, edit and share with others",
    },
    "fr": {
        "subject": "{by} a partagé « {name} » avec vous",
        "line": "{by} a partagé {thing} dans {app} avec vous.",
        "level": "Vous pouvez : {level}.",
        "action": "Ouvrir dans {app}",
        BUSY: "voir seulement quand c’est occupé",
        READ: "tout voir",
        EDIT: "voir et modifier",
        MANAGE: "voir, modifier et partager avec d’autres",
    },
}


def _language(given: str) -> str:
    base = (given or "").lower().replace("_", "-").split("-")[0]
    return base if base in TEXTS else "en"


def phrase(kind: Kind, name: str, language: str) -> str:
    """The thing as the mail names it: the kind's phrase in the language, else the English one, else the quoted name."""
    base = _language(language)
    text = kind.phrase.get(base) or kind.phrase.get("en") or ("„{name}“" if base == "de" else "“{name}”")
    return text.replace("{name}", name)


def _fill(text: str, values: dict[str, str]) -> str:
    for key, value in values.items():
        text = text.replace("{" + key + "}", value)
    return text


def letter(config: AppConfig, kind: Kind, thing: Thing, level: str, by: str, recipient: Any, base_url: str) -> Any:
    """The letter to ``recipient`` (a ``nexpost`` ``Recipient``): who shared what, what the person can do now, and a
    button to the thing (``Thing.link``, a path joined with ``base_url``)."""
    app_letters = sibling("nexpost.app_letters")
    language = _language(getattr(recipient, "language", "") or "")
    words = TEXTS[language]
    one_line = " ".join(thing.name.split()) or "…"
    values = {"by": " ".join(by.split()) or config.app_name, "name": one_line, "app": config.app_name,
              "thing": phrase(kind, one_line, language), "level": words[level]}
    link = thing.link
    if link.startswith("/"):
        link = base_url.rstrip("/") + link
    return app_letters.write(
        recipient,
        kind=KIND,
        language=language,
        subject=_fill(words["subject"], values),
        paragraphs=(_fill(words["line"], values), _fill(words["level"], values)),
        link=link if link.startswith(("https://", "http://")) else "",
        action=_fill(words["action"], values) if link else "",
        greeting=True,
    )
