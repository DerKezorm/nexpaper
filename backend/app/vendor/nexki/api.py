"""The module's routes (FastAPI). New routes only (plan: "Neue Wege unter /api/server/ai und /api/me/ai kommen dazu");
the app's older routes stay in the app and call the same functions, with their old shapes and codes.

| Route | Who | |
|---|---|---|
| ``GET /api/server/ai`` | operator | the settings without the key (``key_set``) |
| ``PUT /api/server/ai`` | operator | change what is sent |
| ``POST /api/server/ai/models`` | operator | the models of the typed or stored service |
| ``POST /api/server/ai/probe`` | operator | one tiny question, nothing of anybody's data |
| ``GET /api/me/ai`` | account | whether the AI works for me and where my text goes |
| ``PUT /api/me/ai`` | account | my own switch; in mode "own" my own service |
| ``POST /api/me/ai/models`` | account | models of my own service (mode "own") |
| ``GET /api/me/ai/events`` / ``DELETE`` | account | what went out, 14 days / clear it now |
| ``GET``/``PUT /api/server/ai/purposes`` | operator | since 0.2.0, with ``AppConfig.purposes``: model per purpose |
| ``GET``/``PUT /api/server/ai/prices`` | operator | since 0.2.0, only with ``AppConfig.prices``: prices per model |

An app of 0.1 (no purposes, no prices) gets exactly the routes and the description it had.

Refusals: ``{"detail": {"code", "message", …}}`` with the status of ``errors.CODES``.
"""

# No ``from __future__ import annotations`` here: FastAPI reads the dependencies from the annotations, and the
# aliases ``Data``, ``Account``, ``Operator`` live inside ``router``.
from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, create_model

from . import chain, client, costs, settings
from .config import AppConfig
from .errors import AiRefused


class OperatorIn(BaseModel):
    enabled: bool | None = None
    mode: str | None = Field(default=None, max_length=10)
    api: str | None = Field(default=None, max_length=20)
    url: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=200)
    key: str | None = Field(default=None, max_length=500)
    hosts: list[str] | None = Field(default=None, max_length=50)
    per_minute: int | None = Field(default=None, ge=1, le=1_000_000)
    per_day: int | None = Field(default=None, ge=0, le=1_000_000)
    server_day: int | None = Field(default=None, ge=0, le=1_000_000)


class ModelsIn(BaseModel):
    api: str | None = Field(default=None, max_length=20)
    url: str | None = Field(default=None, max_length=255)
    key: str | None = Field(default=None, max_length=500)


class PurposesIn(BaseModel):
    """Since 0.2.0 (K26): ``{purpose: model}``; ``null`` or ``""`` goes back to the default."""

    models: dict[str, str | None] = Field(max_length=50)


class PriceIn(BaseModel):
    """US dollars per million tokens; a number or a text with a point or a comma (``"1,25"``)."""

    input: float | str
    output: float | str


class PricesIn(BaseModel):
    """Since 0.2.0 (K27): ``{model: {input, output}}``; ``null`` takes the operator's price away."""

    prices: dict[str, PriceIn | None] = Field(max_length=200)


class MineIn(BaseModel):
    mine: bool | None = None
    api: str | None = Field(default=None, max_length=20)
    url: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=200)
    key: str | None = Field(default=None, max_length=500)


#: The summaries of the routes by the route's name; ``router(summaries=…, operation_ids=…)`` keeps an app's older
#: ones in its description, ``schema_names`` the names of its older schemas (E53, since 0.1.1).
SUMMARIES: dict[str, str] = {
    "operator_view": "The AI settings of the server, without the key",
    "operator_save": "Change the AI settings of the server; only the fields sent change",
    "operator_models": "The models of the typed or the stored service",
    "operator_probe": "One tiny question to the stored service, nothing of anybody's data",
    "mine_view": "Whether the AI works for me, why not, and where my text goes",
    "mine_save": "My own switch; in the way \"own\" my own service",
    "mine_models": "The models of my own service (way \"own\")",
    "mine_events": "What went out to the AI, newest first (14 days)",
    "mine_clear": "Clear what went out, now",
    # since 0.2.0, only where the app uses them
    "operator_purposes": "The model per purpose of the app (only with purposes)",
    "operator_purposes_save": "Choose the model of a purpose; null goes back to the default",
    "operator_prices": "The prices of the models the tasks take, per million tokens in US dollars",
    "operator_prices_save": "Change the prices of models; null takes the operator's price away",
}
ROUTES = tuple(SUMMARIES)
SCHEMAS = ("OperatorIn", "ModelsIn", "MineIn", "PurposesIn", "PricesIn")
_models: dict[str, type[BaseModel]] = {}


def _named(model: type[BaseModel], target: str | None) -> type[BaseModel]:
    """``model`` under the name an app's description had (a name, or a dotted place and name), made once."""
    if not target or target == model.__name__:
        return model
    if target not in _models:
        place, _, name = target.rpartition(".")
        fields = {key: (info.annotation, info) for key, info in model.model_fields.items()}
        _models[target] = create_model(name, __module__=place or __name__, **fields)  # type: ignore[call-overload]
    return _models[target]


def _checked(given: dict[str, str] | None, known: tuple[str, ...], what: str) -> dict[str, str]:
    found = dict(given or {})
    unknown = sorted(set(found) - set(known))
    if unknown:
        raise ValueError(f"unknown {what}: {', '.join(unknown)} (known: {', '.join(known)})")
    return found


def refusal(refused: AiRefused) -> HTTPException:
    headers = {"Retry-After": "60"} if refused.code == "ai_too_often" else None
    return HTTPException(status_code=refused.status, detail=refused.as_dict(), headers=headers)


def local_of(store: Any, config: AppConfig, account_id: Any) -> bool | None:
    """Whether the service this account's text goes to lies in the own network (resolved now; ``None`` when it does
    not resolve or is not allowed: then the host is named, which is never wrong for a member to read)."""
    way = settings.mode(store, config)
    found = settings.operator_service(store, config) if way == "shared" else settings.own_service(
        store, config, account_id
    )
    return client.local_now(store, config, found)


def router(
    *,
    config: AppConfig,
    store: Callable[..., Any],
    account: Callable[..., Any],
    operator: Callable[..., Any],
    account_id: Callable[[Any], Any] = lambda row: row.id,
    server_prefix: str = "/api/server/ai",
    me_prefix: str = "/api/me/ai",
    summaries: dict[str, str] | None = None,
    operation_ids: dict[str, str] | None = None,
    schema_names: dict[str, str] | None = None,
) -> APIRouter:
    """The routes, with the app's dependencies: ``store`` gives the ``Store`` of this request, ``account`` the signed-in
    account (any role), ``operator`` an operator (403 otherwise). ``summaries``, ``operation_ids`` (by ``ROUTES``) and
    ``schema_names`` (by ``SCHEMAS``) keep an app's older names in its description (E53, since 0.1.1)."""
    said = SUMMARIES | _checked(summaries, ROUTES, "route")
    ids = _checked(operation_ids, ROUTES, "route")
    names = _checked(schema_names, SCHEMAS, "schema")
    operator_in = _named(OperatorIn, names.get("OperatorIn"))
    models_in = _named(ModelsIn, names.get("ModelsIn"))
    mine_in = _named(MineIn, names.get("MineIn"))
    purposes_in = _named(PurposesIn, names.get("PurposesIn"))
    prices_in = _named(PricesIn, names.get("PricesIn"))
    made = APIRouter(tags=["ai"])
    Data = Annotated[Any, Depends(store)]
    Account = Annotated[Any, Depends(account)]
    Operator = Annotated[Any, Depends(operator)]

    def me(found: Any, data: Any) -> dict[str, Any]:
        who = account_id(found)
        return chain.state(data, config, who, local=local_of(data, config, who))

    @made.get(server_prefix, summary=said["operator_view"], operation_id=ids.get("operator_view"))
    def operator_view(_operator: Operator, data: Data) -> dict[str, Any]:
        return settings.operator_view(data, config)

    @made.put(server_prefix, summary=said["operator_save"], operation_id=ids.get("operator_save"))
    def operator_save(body: operator_in, _operator: Operator,
                      data: Data) -> dict[str, Any]:
        try:
            return settings.save_operator(
                data, config, resolver=client.resolver, enabled_now=body.enabled, mode_now=body.mode, api=body.api,
                url=body.url, model=body.model, key=body.key, hosts_now=body.hosts, per_minute=body.per_minute,
                per_day=body.per_day, server_day=body.server_day,
            )
        except AiRefused as refused:
            raise refusal(refused) from None

    @made.post(f"{server_prefix}/models", summary=said["operator_models"], operation_id=ids.get("operator_models"))
    def operator_models(body: models_in, found: Operator,
                        data: Data) -> list[dict[str, str]]:
        try:
            return client.list_models(data, config, operator=True, account_id=account_id(found), api=body.api,
                                      url=body.url, key=body.key)
        except AiRefused as refused:
            raise refusal(refused) from None

    @made.post(f"{server_prefix}/probe", summary=said["operator_probe"], operation_id=ids.get("operator_probe"))
    def operator_probe(found: Operator, data: Data) -> dict[str, Any]:
        try:
            return client.probe(data, config, account_id(found))
        except AiRefused as refused:
            raise refusal(refused) from None

    @made.get(me_prefix, summary=said["mine_view"], operation_id=ids.get("mine_view"))
    def mine_view(found: Account, data: Data) -> dict[str, Any]:
        return me(found, data)

    @made.put(me_prefix, summary=said["mine_save"], operation_id=ids.get("mine_save"))
    def mine_save(body: mine_in, found: Account, data: Data) -> dict[str, Any]:
        who = account_id(found)
        try:
            if any(value is not None for value in (body.api, body.url, body.model, body.key)):
                settings.save_own(data, config, who, resolver=client.resolver, api=body.api, url=body.url,
                                  model=body.model, key=body.key)
            if body.mine is not None:
                if not config.person_switch:
                    raise AiRefused("ai_no_switch")  # K28: there is no switch "KI für mich"
                data.set_person_on(who, body.mine)
                data.commit()
        except AiRefused as refused:
            raise refusal(refused) from None
        return me(found, data)

    @made.post(f"{me_prefix}/models", summary=said["mine_models"], operation_id=ids.get("mine_models"))
    def mine_models(body: models_in, found: Account, data: Data) -> list[dict[str, str]]:
        who = account_id(found)
        try:
            if not chain.for_programs(data, who):
                raise AiRefused("ai_not_allowed")
            return client.list_models(data, config, operator=False, account_id=who, api=body.api, url=body.url,
                                      key=body.key)
        except AiRefused as refused:
            raise refusal(refused) from None

    @made.get(f"{me_prefix}/events", summary=said["mine_events"], operation_id=ids.get("mine_events"))
    def mine_events(found: Account, data: Data) -> list[dict[str, Any]]:
        return client.events(data, config, account_id(found))

    @made.delete(f"{me_prefix}/events", summary=said["mine_clear"], operation_id=ids.get("mine_clear"))
    def mine_clear(found: Account, data: Data) -> dict[str, int]:
        cleared = data.clear_events(account_id(found))
        data.commit()
        return {"cleared": cleared}

    # Since 0.2.0: only where the app uses them, so that the description of an app of 0.1 stays as it was.
    if config.purposes:

        @made.get(f"{server_prefix}/purposes", summary=said["operator_purposes"],
                  operation_id=ids.get("operator_purposes"))
        def operator_purposes(_operator: Operator, data: Data) -> dict[str, Any]:
            return settings.purposes_view(data, config)

        @made.put(f"{server_prefix}/purposes", summary=said["operator_purposes_save"],
                  operation_id=ids.get("operator_purposes_save"))
        def operator_purposes_save(body: purposes_in, _operator: Operator, data: Data) -> dict[str, Any]:
            try:
                return settings.save_purposes(data, config, dict(body.models))
            except AiRefused as refused:
                raise refusal(refused) from None

    if config.prices is not None:

        @made.get(f"{server_prefix}/prices", summary=said["operator_prices"], operation_id=ids.get("operator_prices"))
        def operator_prices(_operator: Operator, data: Data) -> dict[str, Any]:
            return client.prices_view(data, config)

        @made.put(f"{server_prefix}/prices", summary=said["operator_prices_save"],
                  operation_id=ids.get("operator_prices_save"))
        def operator_prices_save(body: prices_in, _operator: Operator, data: Data) -> dict[str, Any]:
            changes = {model: (price.model_dump() if price is not None else None)
                       for model, price in body.prices.items()}
            try:
                costs.save_prices(data, config, changes)
            except AiRefused as refused:
                raise refusal(refused) from None
            return client.prices_view(data, config)

    return made
