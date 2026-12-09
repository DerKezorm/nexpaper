"""Prices per model and what a task cost (K27, since 0.2.0). The module keeps the prices and counts the tokens of every
task (``Answer.usage``, ``AiRefused.usage``, the tokens of a line of "what went out"); the app reckons its budget and
its display of costs from them (nexnews: the monthly budget is the app's, checked through its own step of the chain).

* **Per million tokens, in US dollars**, read (``input``) and written (``output``), as the providers bill.
* **From the works, changeable:** the app names its prices (``AppConfig.prices``); the operator's own value for a model
  is stored apart (setting ``prices``) and wins. A model the operator never touched follows the app's list of a newer
  version; taking the operator's value away (``None``) brings the app's back.
* **The own network costs nothing:** a service whose address lies there has the price 0 for every model.
* **A missing price is told, not guessed:** ``price_of`` gives ``None``, the views say ``missing``. Whether a task goes
  out without a price is the app's to decide (nexnews: not, EC-12; ``client.quote`` before the task).

Only the standard library (``tests/test_module.py``).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any

from .config import MAX_PRICE, AppConfig
from .errors import AiRefused
from .model import Store, Usage

#: The longest name of a model the module keeps a price for.
MAX_MODEL = 200
_NUMBER = re.compile(r"^\d+(?:[.,]\d+)?$")


@dataclass(frozen=True)
class Price:
    """US dollars per million tokens read (``input``) and written (``output``); ``own``: the operator typed it."""

    input: float
    output: float
    own: bool = False


def parse_price(value: Any) -> float:
    """A price as typed: a number, or a text with a point or a comma (``"1,25"``), 0 or more. ``ai_price_invalid``
    for letters, a sign, an empty field, too much."""
    if isinstance(value, bool):
        raise AiRefused("ai_price_invalid")
    if isinstance(value, int | float):
        number = float(value)
    else:
        text = str(value if value is not None else "").strip().replace(" ", "")
        if not _NUMBER.match(text):
            raise AiRefused("ai_price_invalid")
        number = float(text.replace(",", "."))
    if not math.isfinite(number) or not 0 <= number <= MAX_PRICE:
        raise AiRefused("ai_price_invalid")
    return round(number, 6)


def model_name(model: Any) -> str:
    return " ".join(str(model or "").split())[:MAX_MODEL]


def _stored(store: Store, config: AppConfig) -> dict[str, dict[str, float]]:
    if config.prices is None:
        return {}
    found = store.setting("prices")
    if not isinstance(found, dict):
        return {}
    kept: dict[str, dict[str, float]] = {}
    for model, price in found.items():
        try:
            kept[str(model)] = {"input": parse_price(price["input"]), "output": parse_price(price["output"])}
        except (AiRefused, KeyError, TypeError):
            continue
    return kept


def price_of(store: Store, config: AppConfig, model: str, *, local: bool) -> Price | None:
    """The price of ``model``: 0 in the own network, the operator's, else the app's from the works, else ``None``
    (missing; also for an app without prices)."""
    if config.prices is None:
        return None
    if local:
        return Price(0.0, 0.0)
    own = _stored(store, config).get(model)
    if own is not None:
        return Price(own["input"], own["output"], own=True)
    works = config.prices.get(model)
    if works is not None:
        return Price(float(works[0]), float(works[1]))
    return None


def save_prices(store: Store, config: AppConfig, changes: dict[str, Any]) -> None:
    """The operator's prices: ``{model: {"input": …, "output": …}}`` sets them (point or comma), ``{model: None}``
    takes the operator's value away (the app's from the works counts again). Nothing is stored when one is wrong."""
    if config.prices is None:
        raise AiRefused("ai_price_invalid")
    stored = _stored(store, config)
    for model, price in changes.items():
        name = model_name(model)
        if not name:
            raise AiRefused("ai_price_invalid")
        if price is None:
            stored.pop(name, None)
            continue
        if not isinstance(price, dict) or "input" not in price or "output" not in price:
            raise AiRefused("ai_price_invalid")
        stored[name] = {"input": parse_price(price["input"]), "output": parse_price(price["output"])}
    store.set_setting("prices", stored)
    store.commit()


def cost(price: Price, usage: Usage) -> float:
    """What a task cost in US dollars."""
    return (usage.input * price.input + usage.output * price.output) / 1_000_000


def estimate(*texts: str) -> int:
    """Tokens of texts by their length, four characters a token (rounded up): where a service names none."""
    return math.ceil(sum(len(text) for text in texts) / 4)
