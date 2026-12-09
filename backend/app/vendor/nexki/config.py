"""What an app tells the module: its name, its tasks, the ways it offers, its limits. The defaults are the decisions of
the plan (``Entwurf KI-Anbieter``, K1 to K7, and what was decided while building, K8 onwards); an app sets its own
limits from what it had before (nexpaper 200 a day on the server, nexdiary 6 a minute and 60 a day per person)."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

#: The two interfaces a service may speak. "Local" is no interface but a place (the own network, K9).
APIS = ("openai", "messages")
#: How the AI is set up on a server (K2): one service of the operator for all, or each account its own.
MODES = ("shared", "own")
#: The Messages API's version header, its value, and the provider's address for the tile. The only product names of the
#: package stand here (the apps' guard against attributions lists this file for them).
MESSAGES_VERSION_HEADER = "anthropic-version"
MESSAGES_VERSION = "2023-06-01"
MESSAGES_URL = "https://api.anthropic.com/v1/"

_NAME = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_HOST = re.compile(r"^[a-z0-9.-]+$")
#: The languages a purpose names itself in (K26: "Wort DE/EN"); French takes the English word.
PURPOSE_LANGUAGES = ("de", "en")
#: The highest price per million tokens the module takes, in US dollars (K27; a typing error, not a model).
MAX_PRICE = 10_000.0


def _account_context(account_id: Any) -> str:
    return f"account:{account_id}:ai"


@dataclass(frozen=True)
class Task:
    """One thing the app asks of the AI.

    ``manual``: a person pressed a button for it (kept word for word in "what went out", K5); automatic tasks (a
    proposal for every new document, writing in the morning) are kept as a line without content. ``temperature`` None
    leaves it to the service. ``max_out`` is the room for the answer in the model's units; a thinking model gets
    ``AppConfig.thinking_out`` on top. ``seconds`` is the deadline of the whole request, the answer read included.
    ``effort`` (since 0.2.0, K37): how hard a thinking model thinks, ``low``, ``medium`` or ``high``; ``None`` leaves it
    to the model (on the Messages API) or ``low`` (a thinking OpenAI model)."""

    id: str
    manual: bool = True
    temperature: float | None = 0.3
    max_out: int = 1_200
    seconds: float = 180.0
    #: Since 0.2.0 (K26): the purpose whose model this task goes out with (``AppConfig.purposes``). ``None``: the
    #: purpose of the same id, if there is one, else the model of the card "KI-Dienst". Two tasks may share one purpose
    #: (a button and an automatic task of the same kind, nexnews "Das Wichtigste heute").
    purpose: str | None = None
    effort: str | None = None

    def __post_init__(self) -> None:
        if not _NAME.match(self.id):
            raise ValueError(f"a task's id is lower case letters, digits and _: {self.id!r}")
        if self.max_out < 1 or self.seconds <= 0:
            raise ValueError(f"task {self.id}: max_out and seconds must be positive")
        if self.temperature is not None and not 0 <= self.temperature <= 2:
            raise ValueError(f"task {self.id}: temperature between 0 and 2")
        if self.effort not in (None, "low", "medium", "high"):
            raise ValueError(f"task {self.id}: effort is low, medium or high")


@dataclass(frozen=True)
class Purpose:
    """Since 0.2.0 (K26): one thing the operator chooses a model for, in the card "Modell je Aufgabe" (nexnews
    "Einordnen", "Zusammenfassen" …).

    ``words`` names it for the card, at least in German and English (``{"de": "Einordnen", "en": "Sort"}``; French takes
    the English word). ``defaults`` is the app's default model by the host of the service
    (``{"ai.example.com": "small"}``); for a service whose host is not named (a model in the own network), the model of
    the card "KI-Dienst" counts."""

    id: str
    words: Mapping[str, str] = field(default_factory=dict, hash=False)
    defaults: Mapping[str, str] = field(default_factory=dict, hash=False)

    def __post_init__(self) -> None:
        if not _NAME.match(self.id):
            raise ValueError(f"a purpose's id is lower case letters, digits and _: {self.id!r}")
        for language in PURPOSE_LANGUAGES:
            if not str(self.words.get(language) or "").strip():
                raise ValueError(f"purpose {self.id}: a word in {language!r} is needed")
        for host, model in self.defaults.items():
            if not _HOST.match(host) or not str(model or "").strip():
                raise ValueError(f"purpose {self.id}: defaults are lower case host -> model: {host!r}")

    def word(self, language: str) -> str:
        return str(self.words.get(language) or self.words.get("en") or self.id)


@dataclass(frozen=True)
class AppConfig:
    app_name: str
    tasks: tuple[Task, ...]
    #: The ways the operator may choose between (K2); an app that never had own accesses may offer only "shared".
    modes: tuple[str, ...] = MODES
    #: The context the operator's key is sealed with (nexpaper, nexdiary, nexlore: ``operator:ai-key``).
    operator_key_context: str = "operator:ai-key"
    #: The context an account's own key is sealed with (nexmail ``benutzer:<id>:ki``; nexlore its own).
    account_key_context: Callable[[Any], str] = field(default=_account_context)
    # The brakes (K10): per person at once is always 1.
    per_minute: int = 20
    #: Per person and day; 0: none.
    per_day: int = 0
    #: Requests on the whole server at once.
    at_once: int = 4
    #: Requests on the whole server per day (a service paid by the request); 0: none.
    server_day: int = 0
    #: The operator's model lists and probes per minute.
    operator_per_minute: int = 10
    # The network.
    list_seconds: float = 10.0
    connect_seconds: float = 10.0
    max_answer: int = 2 * 1024 * 1024
    max_models: int = 500
    #: What a model that thinks before it answers gets on top of a task's ``max_out``.
    thinking_out: int = 4_000
    #: How much of a service's own words about an error the person sees (only from the internet).
    said_chars: int = 300
    # "What went out" (K5).
    events_days: int = 14
    events_max: int = 200
    #: The probe of the operator: nothing of anybody's data in it.
    probe_text: str = "Answer with the single word OK."
    #: The address the interface fills in for the Messages API (its tile).
    messages_url: str = MESSAGES_URL
    # Since 0.2.0 (K26 to K28); every one optional, an app of 0.1 sets none of them and notices nothing.
    #: K26: what the operator chooses a model for (card "Modell je Aufgabe", ``/api/server/ai/purposes``).
    purposes: tuple[Purpose, ...] = ()
    #: K27: the app keeps prices per model: its prices from the works, model -> (input, output) in US dollars per
    #: million tokens (``{}``: none from the works, the operator types them). ``None``: no prices (no route, no card).
    prices: Mapping[str, tuple[float, float]] | None = field(default=None, hash=False)
    #: K28: the way fixed to ``"shared"`` (one service of the operator for all): no choice of the way, no own accesses,
    #: the card "Wer KI nutzen darf" says so. ``modes`` becomes ``("shared",)``.
    fixed_mode: str | None = None
    #: K28: ``False``: no switch "KI für mich"; the chain asks main switch, "KI erlaubt" and the app's check only.
    person_switch: bool = True

    def __post_init__(self) -> None:
        if not self.app_name:
            raise ValueError("app_name is needed")
        ids = [task.id for task in self.tasks]
        if not ids or len(ids) != len(set(ids)):
            raise ValueError("tasks: at least one, each id once")
        if self.fixed_mode is not None:
            if self.fixed_mode != "shared":
                raise ValueError("fixed_mode is \"shared\" or None (K28)")
            if self.modes not in (MODES, ("shared",)):
                raise ValueError("a fixed way offers no other ways")
            object.__setattr__(self, "modes", ("shared",))
        purposes = [purpose.id for purpose in self.purposes]
        if len(purposes) != len(set(purposes)):
            raise ValueError("purposes: each id once")
        for task in self.tasks:
            if task.purpose is not None and task.purpose not in purposes:
                raise ValueError(f"task {task.id}: no purpose {task.purpose!r}")
        for model, price in (self.prices or {}).items():
            if not str(model).strip() or len(price) != 2:
                raise ValueError(f"prices: model -> (input, output): {model!r}")
            if any(not isinstance(value, int | float) or isinstance(value, bool) or not 0 <= value <= MAX_PRICE
                   for value in price):
                raise ValueError(f"prices of {model}: between 0 and {MAX_PRICE:g} dollars per million tokens")
        if not self.modes or set(self.modes) - set(MODES) or len(set(self.modes)) != len(self.modes):
            raise ValueError(f"modes is a choice of {MODES}")
        if "shared" not in self.modes:
            raise ValueError("every app offers the operator's service for all (K2)")
        for name in ("per_minute", "at_once", "operator_per_minute", "max_answer", "max_models", "events_max"):
            if getattr(self, name) < 1:
                raise ValueError(f"{name} must be at least 1")
        for name in ("per_day", "server_day", "thinking_out", "said_chars"):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} must not be negative")
        if self.list_seconds <= 0 or self.connect_seconds <= 0 or self.events_days < 1:
            raise ValueError("list_seconds, connect_seconds and events_days must be positive")
        if self.operator_key_context == self.account_key_context(1):
            raise ValueError("the operator's key and an account's key need contexts of their own")

    def purpose_of(self, task: Task) -> Purpose | None:
        """The purpose a task goes out for (K26): its ``purpose``, else the purpose of its own id, else none."""
        wanted = task.purpose or task.id
        return next((purpose for purpose in self.purposes if purpose.id == wanted), None)

    def task(self, task_id: str) -> Task:
        for task in self.tasks:
            if task.id == task_id:
                return task
        from .errors import AiRefused

        raise AiRefused("ai_task_unknown")
