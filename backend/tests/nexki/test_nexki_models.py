"""Since 0.2.0: a model per purpose (K26), prices per model and the tokens of every task (K27), the fixed way and no
switch of the person's own (K28). Each case runs where the app declares the part in its ``AppConfig`` and is deselected
elsewhere; an app of 0.1 gets exactly the routes and answers it had (the last case). Through the app's own routes and
the module's; copied unchanged into every app."""

from __future__ import annotations

from typing import Any

import pytest
from ki_contract import (
    PUBLIC,
    code,
    internet,
    last_body,
    operator_puts,
    operator_puts_prices,
    operator_puts_purposes,
    package,
    shared,
    task,
)
from nexki_service import MODELS, USAGE, ReferenceService

TEXT = "Please tidy this text up"


def _events(app: Any) -> list[dict[str, Any]]:
    return app.client("owner").get(f"{app.me_prefix}/events").json()


def _purpose_of_the_task(app: Any) -> tuple[str, str]:
    """The task the contract runs (a button task, else an automatic one) and its purpose, read from what went out."""
    done = task(app, "owner", TEXT)
    assert done.status_code == 200, done.text
    task_id = _events(app)[0]["task"]
    config = app.config()
    purpose = config.purpose_of(config.task(task_id))
    assert purpose is not None, f"the app's task {task_id!r} has no purpose; the contract runs it for K26"
    return task_id, purpose.id


def _models_seen(service: ReferenceService) -> list[str]:
    return [seen.body["model"] for seen in service.seen if seen.method == "POST" and isinstance(seen.body, dict)]


# --- K26: a model per purpose ---------------------------------------------------------------------------------------


@pytest.mark.purposes
def test_every_purpose_stands_in_the_card_with_its_words_and_default(app: Any, service: Any) -> None:
    shared(app, service.base, model="plain")
    view = app.client("operator").get(f"{app.server_prefix}/purposes").json()
    config = app.config()
    assert [row["id"] for row in view["purposes"]] == [purpose.id for purpose in config.purposes]
    for row in view["purposes"]:
        assert row["words"]["de"] and row["words"]["en"]
        # 127.0.0.1 is no host an app names a default for: the model of the card "KI-Dienst" counts.
        assert row["default"] == "plain" and row["model"] == "plain" and row["chosen"] == "" and row["gone"] == ""
    assert view["model"] == "plain" and view["complete"] is True


@pytest.mark.purposes
def test_a_task_goes_out_with_the_model_of_its_purpose_and_back(app: Any, service: Any) -> None:
    shared(app, service.base, model="plain")
    _, purpose = _purpose_of_the_task(app)
    chosen = operator_puts_purposes(app, {purpose: "fenced"})
    assert chosen.status_code == 200, chosen.text
    row = next(row for row in chosen.json()["purposes"] if row["id"] == purpose)
    assert row["chosen"] == "fenced" and row["model"] == "fenced"
    assert task(app, "owner", TEXT).status_code == 200
    assert last_body(service)["model"] == "fenced" and _events(app)[0]["model"] == "fenced"
    # Back to the default: from the next task on (what is done stays, EC-2 of nexnews).
    assert operator_puts_purposes(app, {purpose: None}).status_code == 200
    assert task(app, "owner", TEXT).status_code == 200
    assert last_body(service)["model"] == "plain"


@pytest.mark.purposes
def test_a_chosen_model_the_service_no_longer_offers_gives_way_to_the_default(app: Any, service: Any) -> None:
    shared(app, service.base, model="plain")
    _, purpose = _purpose_of_the_task(app)
    assert operator_puts_purposes(app, {purpose: "gone-old"}).status_code == 200
    done = task(app, "owner", TEXT)
    assert done.status_code == 200, done.text
    assert _models_seen(service)[-2:] == ["gone-old", "plain"]
    assert any(seen.method == "GET" and seen.path.endswith("/models") for seen in service.seen)
    row = next(row for row in app.client("operator").get(f"{app.server_prefix}/purposes").json()["purposes"]
               if row["id"] == purpose)
    assert row["gone"] == "gone-old" and row["chosen"] == "gone-old" and row["model"] == "plain"
    # Known to be gone: the next task goes with the default at once.
    assert task(app, "owner", TEXT).status_code == 200
    assert _models_seen(service).count("gone-old") == 1
    # A new choice forgets it.
    again = operator_puts_purposes(app, {purpose: "plain"}).json()
    assert next(row for row in again["purposes"] if row["id"] == purpose)["gone"] == ""


@pytest.mark.purposes
def test_the_default_of_the_app_follows_the_host_of_the_service(app: Any) -> None:
    config = app.config()
    named = [(purpose, host) for purpose in config.purposes for host in purpose.defaults]
    host = named[0][1] if named else "ai.example.com"
    remote = ReferenceService()
    with internet(app, remote, {host: [PUBLIC]}):
        shared(app, f"https://{host}/v1/", model="plain")
        view = app.client("operator").get(f"{app.server_prefix}/purposes").json()
        for purpose, row in zip(config.purposes, view["purposes"], strict=True):
            assert row["default"] == purpose.defaults.get(host, "plain"), row
        done = task(app, "owner", TEXT)
        assert done.status_code == 200, done.text
        task_id = _events(app)[0]["task"]
        purpose = config.purpose_of(config.task(task_id))
        wanted = purpose.defaults.get(host, "plain") if purpose else "plain"
        assert remote.seen[-1].body["model"] == wanted


@pytest.mark.purposes
def test_a_service_at_a_host_the_app_knows_never_stays_without_a_model(app: Any) -> None:
    """Since 0.2.0 (K41): the operator view names per host the model the card fills in (the one most purposes take
    there); a service saved there without a model gets it and is complete."""
    config = app.config()
    wanted = package(app).settings.suggestions(config)
    assert app.client("operator").get(app.server_prefix).json()["suggested"] == wanted
    for host, model in wanted.items():
        with internet(app, ReferenceService(), {host: [PUBLIC]}):
            done = operator_puts(app, api="openai", url=f"https://{host}/v1/", model="", enabled=True)
            assert done.status_code == 200, done.text
            assert (done.json()["model"], done.json()["complete"]) == (model, True)


@pytest.mark.purposes
def test_purposes_are_the_operators_and_known(app: Any) -> None:
    assert operator_puts_purposes(app, {}).status_code == 200
    for role in ("owner", "other"):
        assert app.client(role).get(f"{app.server_prefix}/purposes").status_code in (401, 403)
        put = app.client(role).put(f"{app.server_prefix}/purposes", json={"models": {}})
        assert put.status_code in (401, 403)
    unknown = operator_puts_purposes(app, {"no_such_purpose": "plain"})
    assert unknown.status_code == 422 and code(unknown) == "ai_purpose_unknown"


# --- K27: prices per model and the tokens of every task -------------------------------------------------------------


@pytest.mark.prices
def test_every_task_counts_its_tokens(app: Any, service: Any) -> None:
    nexki = package(app)
    shared(app, service.base, model="plain")
    assert task(app, "owner", TEXT).status_code == 200
    line = _events(app)[0]
    assert (line["tokens_in"], line["tokens_out"], line["estimated"]) == (*USAGE, False)
    config = app.config()
    answer = nexki.ask(app.store(), config, app.account_id("owner"), config.tasks[0].id, system="Rules", user=TEXT)
    assert answer.usage == nexki.Usage(*USAGE)
    # A service that counts nothing: estimated from the texts, so that a budget still holds (EC-4 of nexnews).
    operator_puts(app, model="nousage")
    answer = nexki.ask(app.store(), config, app.account_id("owner"), config.tasks[0].id, system="Rules", user=TEXT)
    assert answer.usage.estimated is True and answer.usage.input >= len(TEXT) // 4


@pytest.mark.prices
def test_prices_per_model_typed_with_point_or_comma_and_a_missing_one_is_told(app: Any) -> None:
    nexki = package(app)
    config = app.config()
    remote = ReferenceService()
    with internet(app, remote):
        shared(app, "https://pricing.example.com/v1/", model="unpriced")
        operator = app.client("operator")
        view = operator.get(f"{app.server_prefix}/prices").json()
        assert view["local"] is False
        row = next(row for row in view["models"] if row["model"] == "unpriced")
        assert row["missing"] is True and row["input"] is None and row["own"] is False
        quoted = nexki.client.quote(app.store(), config, config.tasks[0].id)
        if quoted.model == "unpriced":
            assert quoted.missing is True and quoted.price is None
        for wrong in ("abc", "-1", "", "1,2,3"):
            refused = operator_puts_prices(app, {"unpriced": {"input": wrong, "output": "1"}})
            assert refused.status_code == 422 and code(refused) == "ai_price_invalid", wrong
        assert next(row for row in operator.get(f"{app.server_prefix}/prices").json()["models"]
                    if row["model"] == "unpriced")["missing"] is True
        done = operator_puts_prices(app, {"unpriced": {"input": "1,5", "output": "2.25"}})
        assert done.status_code == 200, done.text
        row = next(row for row in done.json()["models"] if row["model"] == "unpriced")
        assert (row["input"], row["output"], row["own"], row["missing"]) == (1.5, 2.25, True, False)
        cost = nexki.client.cost_of(app.store(), config, "unpriced", False, nexki.Usage(*USAGE))
        assert cost == pytest.approx((USAGE[0] * 1.5 + USAGE[1] * 2.25) / 1_000_000)
        gone = operator_puts_prices(app, {"unpriced": None}).json()
        assert next(row for row in gone["models"] if row["model"] == "unpriced")["missing"] is True


@pytest.mark.prices
def test_a_price_from_the_works_counts_until_the_operator_types_one(app: Any) -> None:
    nexki = package(app)
    config = app.config()
    store = app.store()
    works = [model for model in config.prices if model not in MODELS]
    model = works[0] if works else "works-free-model"
    expected = config.prices.get(model)
    found = nexki.costs.price_of(store, config, model, local=False)
    if expected:
        assert (found.input, found.output, found.own) == (*expected, False)
    else:
        assert found is None
    assert operator_puts_prices(app, {model: {"input": 7, "output": 9}}).status_code == 200
    found = nexki.costs.price_of(app.store(), config, model, local=False)
    assert (found.input, found.output, found.own) == (7.0, 9.0, True)
    assert operator_puts_prices(app, {model: None}).status_code == 200
    found = nexki.costs.price_of(app.store(), config, model, local=False)
    if expected:
        assert (found.input, found.output, found.own) == (*expected, False)
    else:
        assert found is None


@pytest.mark.prices
def test_the_own_network_costs_nothing(app: Any, service: Any) -> None:
    nexki = package(app)
    shared(app, service.base, model="unpriced")
    view = app.client("operator").get(f"{app.server_prefix}/prices").json()
    assert view["local"] is True and view["models"]
    assert all(row["input"] == 0 and row["output"] == 0 and row["missing"] is False for row in view["models"])
    config = app.config()
    quoted = nexki.client.quote(app.store(), config, config.tasks[0].id)
    assert quoted.local is True and quoted.missing is False and quoted.price.input == 0


@pytest.mark.prices
def test_prices_are_the_operators(app: Any) -> None:
    for role in ("owner", "other"):
        assert app.client(role).get(f"{app.server_prefix}/prices").status_code in (401, 403)
        put = app.client(role).put(f"{app.server_prefix}/prices", json={"prices": {"x": {"input": 1, "output": 1}}})
        assert put.status_code in (401, 403)


# --- K28: the fixed way, no switch of the person's own ---------------------------------------------------------------


@pytest.mark.fixed_way
def test_the_fixed_way_offers_no_choice_and_no_own_access(app: Any, service: Any) -> None:
    view = app.client("operator").get(app.server_prefix).json()
    assert view["fixed_mode"] == "shared" and view["mode"] == "shared" and view["modes"] == ["shared"]
    assert view["hosts"] == []
    refused = operator_puts(app, mode="own")
    assert refused.status_code == 422 and code(refused) == "ai_mode_unknown"
    refused = operator_puts(app, hosts=["172.16.0.20:11434"])
    assert refused.status_code == 409 and code(refused) == "ai_own_off"
    shared(app, service.base)
    owner = app.client("owner")
    refused = owner.put(app.me_prefix, json={"url": service.base, "model": "plain"})
    assert refused.status_code == 409 and code(refused) == "ai_own_off"
    assert code(owner.post(f"{app.me_prefix}/models", json={})) == "ai_own_off"
    assert "own" not in owner.get(app.me_prefix).json()
    assert task(app, "owner", TEXT).status_code == 200


@pytest.mark.no_switch
def test_without_a_switch_of_the_persons_own(app: Any, service: Any) -> None:
    shared(app, service.base)
    owner = app.client("owner")
    state = owner.get(app.me_prefix).json()
    assert state["switch"] is False and state["mine"] is True and state["available"] is True
    refused = owner.put(app.me_prefix, json={"mine": False})
    assert refused.status_code == 409 and code(refused) == "ai_no_switch"
    assert task(app, "owner", TEXT).status_code == 200
    # The rest of the chain stays: the main switch and "KI erlaubt".
    app.take_ai("owner")
    assert owner.get(app.me_prefix).json()["reason"] == "ai_not_allowed"
    app.give_ai("owner")


# --- Every app ------------------------------------------------------------------------------------------------------


def test_the_parts_of_0_2_are_there_exactly_where_the_app_declares_them(app: Any, service: Any) -> None:
    config = app.config()
    operator = app.client("operator")
    view = operator.get(app.server_prefix).json()
    assert ("fixed_mode" in view) == bool(config.fixed_mode)
    assert view.get("purposes", False) is bool(config.purposes)
    assert view.get("prices", False) is (config.prices is not None)
    assert (operator.get(f"{app.server_prefix}/purposes").status_code == 200) is bool(config.purposes)
    assert (operator.get(f"{app.server_prefix}/prices").status_code == 200) is (config.prices is not None)
    shared(app, service.base)
    state = app.client("owner").get(app.me_prefix).json()
    assert ("switch" in state) is (not config.person_switch)
