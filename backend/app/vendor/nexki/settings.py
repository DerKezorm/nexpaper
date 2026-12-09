"""The settings: the operator's service, the main switch, the way the AI is set up, the hosts of the own network, the
brakes; an account's own service and its own switch; and ``adopt``, which an app runs at every start so that an
installation updated from an older version keeps working as before (K2, K3, K4).

* **The key belongs to the address it was given for.** A new address or another interface without a new key forgets
  the stored one, or a changed address would carry the key to whatever host it names (nexpaper's rule, now in every
  app). A model list asked for with a typed address gets the stored key only when the address is the stored one.
* **A new address is checked when it is saved**, so that the operator hears at once that it lies in the wrong network;
  every request checks again.
* **Switched off is not deleted:** keys, models and own accesses stay while the main switch is off.
* **Since 0.2.0:** a model per purpose (K26: ``choice``, ``purposes_view``, ``save_purposes``); a way fixed by the app
  (K28: ``mode`` gives it without asking the store, no hosts, no own accesses). The names an app of 0.1 never used
  (``models``, ``models_gone``) are asked only of an app with ``AppConfig.purposes``.
* **The model of the card "KI-Dienst" is filled in (K41, since 0.2.0):** at a host the app's purposes name defaults
  for, the operator's service never stays without a model: ``suggestions`` names the one most purposes take there, the
  view gives it to the card, saving and ``adopt`` fill it in where the model is empty. It is the model of the probe and
  of every task without a default of its own (a service in the own network); without it the service is not complete
  and no task goes out.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from . import net
from .brake import today
from .config import APIS, MODES, AppConfig, Purpose, Task
from .errors import AiRefused
from .model import AccountId, OwnAccess, Service, Store

logger = logging.getLogger("nexki")

#: The longest list of hosts in the own network.
MAX_HOSTS = 50
_HOST = re.compile(r"^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$")


def parse_hosts(value: Any) -> list[str]:
    """The operator's hosts in the own network: a list or a text with one per line (or comma), ``host`` or
    ``host:port``, lower case, each once, at most ``MAX_HOSTS``."""
    parts = value if isinstance(value, list) else str(value or "").replace(",", "\n").splitlines()
    hosts: list[str] = []
    for part in parts:
        part = str(part).strip().lower()
        if not part:
            continue
        if not _HOST.match(part):
            raise AiRefused("ai_hosts_invalid")
        hosts.append(part)
    return list(dict.fromkeys(hosts))[:MAX_HOSTS]


def clean_url(url: str) -> str:
    """The base address with its slash at the end (``urljoin(".../v1", "models")`` drops the ``v1``)."""
    url = (url or "").strip()
    if not url:
        raise AiRefused("ai_address_missing")
    net.check_url(url)
    return url if url.endswith("/") else url + "/"


def host_of(url: str) -> str:
    return (urlsplit(url).hostname or "").lower()


def _api(value: Any) -> str:
    return "openai" if value == "local" else str(value or "")  # nexpaper's and nexdiary's "local" is the OpenAI form


def mode(store: Store, config: AppConfig) -> str:
    if config.fixed_mode:  # K28: the app's way; the store is not asked
        return config.fixed_mode
    found = store.setting("mode")
    return found if found in config.modes else "shared"


def enabled(store: Store) -> bool:
    return bool(store.setting("enabled"))


def hosts(store: Store, config: AppConfig | None = None) -> list[str]:
    """The operator's hosts in the own network for own accesses; none (and the store not asked) with a fixed way."""
    if config is not None and config.fixed_mode:
        return []
    try:
        return parse_hosts(store.setting("hosts") or [])
    except AiRefused:
        return []


def limits(store: Store, config: AppConfig) -> dict[str, int]:
    def pick(name: str, default: int) -> int:
        value = store.setting(name)
        return int(value) if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else default

    return {
        "per_minute": max(1, pick("per_minute", config.per_minute)),
        "per_day": pick("per_day", config.per_day),
        "server_day": pick("server_day", config.server_day),
    }


def used_today(store: Store) -> int:
    stored = store.setting("day")
    if isinstance(stored, dict) and stored.get("day") == today():
        return int(stored.get("count") or 0)
    return 0


def operator_service(store: Store, config: AppConfig) -> Service:
    key = store.unseal(str(store.setting("key") or ""), config.operator_key_context) if store.setting("key") else ""
    return Service(_api(store.setting("api")), str(store.setting("url") or ""), str(store.setting("model") or ""),
                   key, operator=True)


def suggestions(config: AppConfig) -> dict[str, str]:
    """Since 0.2.0 (K41): per host the app's purposes name defaults for, the model most of them take there (the
    earlier purpose's on a tie). The card "KI-Dienst" fills it in for the model; ``{}`` in an app without purposes."""
    counts: dict[str, dict[str, int]] = {}
    for purpose in config.purposes:
        for host, model in purpose.defaults.items():
            found = counts.setdefault(host, {})
            found[model] = found.get(model, 0) + 1
    return {host: max(models, key=lambda model: models[model]) for host, models in counts.items()}


def _fill_model(store: Store, config: AppConfig) -> str:
    """K41: the suggestion for the stored address where the operator's model is empty; answers what it filled in."""
    if not config.purposes or str(store.setting("model") or "").strip():
        return ""
    url = str(store.setting("url") or "")
    found = suggestions(config).get(host_of(url), "") if url else ""
    if found:
        store.set_setting("model", found)
    return found


def own_service(store: Store, config: AppConfig, account_id: AccountId) -> Service | None:
    access = store.own_access(account_id)
    if access is None:
        return None
    key = store.unseal(access.key, config.account_key_context(account_id)) if access.key else ""
    return Service(_api(access.api), access.url, access.model, key, operator=False)


# --- The operator ---------------------------------------------------------------------------------------------------


def operator_view(store: Store, config: AppConfig) -> dict[str, Any]:
    found = operator_service(store, config)
    view = {
        "enabled": enabled(store),
        "mode": mode(store, config),
        "modes": list(config.modes),
        "api": found.api,
        "url": found.url,
        "model": found.model,
        "key_set": bool(store.setting("key")),
        "complete": found.complete,
        "hosts": hosts(store, config),
        **limits(store, config),
        "used_today": used_today(store),
        "messages_url": config.messages_url,
    }
    # Since 0.2.0, only where the app uses them: an app of 0.1 gets the same answer as before.
    if config.fixed_mode:
        view["fixed_mode"] = config.fixed_mode
    if config.purposes:
        view["purposes"] = True
        view["suggested"] = suggestions(config)  # K41
    if config.prices is not None:
        view["prices"] = True
    return view


def save_operator(
    store: Store,
    config: AppConfig,
    *,
    resolver: Callable[[str, int], list[str]],
    enabled_now: bool | None = None,
    mode_now: str | None = None,
    api: str | None = None,
    url: str | None = None,
    model: str | None = None,
    key: str | None = None,
    hosts_now: Any = None,
    per_minute: int | None = None,
    per_day: int | None = None,
    server_day: int | None = None,
) -> dict[str, Any]:
    """Changes what was sent; what is left out stays. An empty address takes the service away, an empty model too
    unless the app names one for the host (K41). A new address at another host takes the old host's suggestion with
    it (K44): the model then is the new host's suggestion, or empty."""
    before = operator_service(store, config)
    if mode_now is not None:
        if mode_now not in MODES or mode_now not in config.modes:
            raise AiRefused("ai_mode_unknown")
        if not config.fixed_mode:  # K28: the fixed way is not stored
            store.set_setting("mode", mode_now)
    if hosts_now is not None and config.fixed_mode:
        raise AiRefused("ai_own_off")
    if api is not None and api not in APIS:
        raise AiRefused("ai_api_unknown")
    next_api = api if api is not None else before.api
    next_url = before.url
    if url is not None:
        next_url = clean_url(url) if url.strip() else ""
        if next_url:
            # Checked now as well as at every request: the operator hears at once that it lies in the wrong place.
            net.place(next_url, operator=True, listed=(), resolver=resolver)
        store.set_setting("url", next_url)
    if api is not None:
        store.set_setting("api", api)
    if model is not None:
        store.set_setting("model", " ".join(model.split())[:200])
    elif url is not None and before.url and host_of(next_url) != host_of(before.url):
        hint = suggestions(config).get(host_of(before.url), "")
        if hint and str(store.setting("model") or "") == hint:
            store.set_setting("model", "")
    _fill_model(store, config)  # K41: never without a model where the app names one for the host
    moved = (next_api != before.api) or (next_url != before.url)
    if key is not None:
        store.set_setting("key", store.seal(key.strip(), config.operator_key_context) if key.strip() else "")
    elif moved and store.setting("key"):
        store.set_setting("key", "")
    if hosts_now is not None:
        store.set_setting("hosts", parse_hosts(hosts_now))
    for name, value in (("per_minute", per_minute), ("per_day", per_day), ("server_day", server_day)):
        if value is not None:
            store.set_setting(name, max(1 if name == "per_minute" else 0, min(int(value), 1_000_000)))
    if enabled_now is not None:
        store.set_setting("enabled", bool(enabled_now))
    store.commit()
    logger.info("The operator changed the AI settings")
    return operator_view(store, config)


# --- An account -----------------------------------------------------------------------------------------------------


def own_view(store: Store, config: AppConfig, account_id: AccountId) -> dict[str, Any] | None:
    access = store.own_access(account_id)
    if access is None:
        return None
    return {"api": _api(access.api), "url": access.url, "model": access.model, "key_set": bool(access.key)}


def save_own(
    store: Store,
    config: AppConfig,
    account_id: AccountId,
    *,
    resolver: Callable[[str, int], list[str]],
    api: str | None = None,
    url: str | None = None,
    model: str | None = None,
    key: str | None = None,
) -> None:
    """The account's own service (mode "own" only). Empty address and model take it away; the same rule for the key
    as the operator's."""
    if mode(store, config) != "own":
        raise AiRefused("ai_own_off")
    before = store.own_access(account_id) or OwnAccess("openai", "", "", "")
    if api is not None and api not in APIS:
        raise AiRefused("ai_api_unknown")
    next_api = api if api is not None else _api(before.api)
    next_url = before.url
    if url is not None:
        next_url = clean_url(url) if url.strip() else ""
        if next_url:
            net.place(next_url, operator=False, listed=hosts(store, config), resolver=resolver)
    next_model = " ".join(model.split())[:200] if model is not None else before.model
    context = config.account_key_context(account_id)
    if key is not None:
        sealed = store.seal(key.strip(), context) if key.strip() else ""
    elif next_api != _api(before.api) or next_url != before.url:
        sealed = ""
    else:
        sealed = before.key
    if not next_url and not next_model:
        store.set_own_access(account_id, None)
    else:
        store.set_own_access(account_id, OwnAccess(next_api, next_url, next_model, sealed))
    store.commit()
    logger.info("An account changed its own AI service")


# --- After an update ------------------------------------------------------------------------------------------------


def adopt(
    store: Store,
    config: AppConfig,
    *,
    resolver: Callable[[str, int], list[str]] = net.resolve,
    older_mode: str | None = None,
) -> list[str]:
    """Run at every start; changes only what was never stored, so a second run does nothing. Returns what it did.

    * The way (K2): an installation whose accounts set up their own services keeps "own" (nexmail, nexlore); since
      0.1.2 (K-9) so does one whose older version had that way though nobody set one up yet: the app names it as
      ``older_mode`` (nexmail: ``"own"`` on a database of an older version, ``None`` on a new installation). Every
      other one starts with the operator's service for all.
    * The main switch (K3): never stored, it is on where the operator's service is complete (nexpaper, nexdiary had no
      switch), else off (a new installation: closed). Apps that had a switch (nexmail ``ki_erlaubt``, nexlore
      ``ai_allowed``) map it to "enabled" with their old default, so it is never "never stored" there.
    * The hosts (K4): once, the host of every own access whose address lies in the own network goes onto the list, so
      that an account's Ollama at home keeps working; a name that does not resolve now is passed over (logged).
    * The model (K41, since 0.2.0, only in an app with purposes): an operator's service at a host the app names
      defaults for, saved without a model, gets the suggestion (``suggestions``), so that it is complete."""
    done: list[str] = []
    if config.fixed_mode:
        # K28: no way to choose and no own accesses; only the main switch can be new.
        if store.setting("enabled") is None:
            on = operator_service(store, config).complete
            store.set_setting("enabled", on)
            done.append(f"enabled={on}")
        if _fill_model(store, config):  # K41: a service saved without a model before
            done.append("model")
        if done:
            store.commit()
            logger.info("AI settings adopted after an update: %s", ", ".join(item.split("=")[0] for item in done))
        return done
    urls = [url for url in store.own_access_urls() if url]
    if store.setting("mode") is None:
        if older_mode in config.modes:
            chosen = str(older_mode)
        else:
            chosen = "own" if urls and "own" in config.modes else "shared"
        store.set_setting("mode", chosen)
        done.append(f"mode={chosen}")
    if store.setting("enabled") is None:
        # Only the operator's service opens it: own accesses never worked without an operator's yes (nexmail's and
        # nexlore's switch, which the app maps to "enabled", stays as it was).
        on = operator_service(store, config).complete
        store.set_setting("enabled", on)
        done.append(f"enabled={on}")
    if not store.setting("hosts_adopted"):
        listed = hosts(store)
        for url in urls:
            try:
                parts = urlsplit(url)
                host = (parts.hostname or "").lower()
                port = net.port_of(url)
                addresses = resolver(host, port)
            except (ValueError, net.Unreachable):
                logger.info("An own AI access was not resolved while adopting its host")
                continue
            if addresses and not any(net.public(address) for address in addresses):
                shown = f"[{host}]" if ":" in host else host
                entry = f"{shown}:{port}"
                if entry not in listed:
                    listed.append(entry)
                    done.append(f"host={entry}")
        store.set_setting("hosts", listed[:MAX_HOSTS])
        store.set_setting("hosts_adopted", True)
    if _fill_model(store, config):  # K41
        done.append("model")
    if done:
        store.commit()
        logger.info("AI settings adopted after an update: %s", ", ".join(item.split("=")[0] for item in done))
    return done


# --- A model per purpose (K26, since 0.2.0) ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Choice:
    """The model a task goes out with: ``model``; ``fallback`` the default to take when the service no longer offers
    the chosen one (``None`` when ``model`` is no choice of the operator); ``purpose`` the task's purpose."""

    model: str
    fallback: str | None = None
    purpose: Purpose | None = None


def _purpose_map(store: Store, config: AppConfig, name: str) -> dict[str, str]:
    if not config.purposes:
        return {}
    found = store.setting(name)
    known = {purpose.id for purpose in config.purposes}
    if not isinstance(found, dict):
        return {}
    return {str(key): str(value) for key, value in found.items() if key in known and value}


def chosen_models(store: Store, config: AppConfig) -> dict[str, str]:
    """The operator's model per purpose (K26)."""
    return _purpose_map(store, config, "models")


def gone_models(store: Store, config: AppConfig) -> dict[str, str]:
    """Chosen models the service no longer offered when a task asked for them (EC-8 of nexnews)."""
    return _purpose_map(store, config, "models_gone")


def default_model(purpose: Purpose, service: Service) -> str:
    """The app's default for this service (by its host), else the model of the card "KI-Dienst" (K26)."""
    return str(purpose.defaults.get(host_of(service.url)) or service.model)


def choice(store: Store, config: AppConfig, task: Task, service: Service) -> Choice:
    """The model ``task`` goes out with on ``service`` (K26): the operator's choice for its purpose, unless the
    service no longer offers it; else the app's default for the service; else the service's model. Only the
    operator's service knows purposes; an own access goes with its own model."""
    purpose = config.purpose_of(task) if service.operator else None
    if purpose is None:
        return Choice(service.model)
    default = default_model(purpose, service)
    chosen = chosen_models(store, config).get(purpose.id, "")
    if chosen and chosen != gone_models(store, config).get(purpose.id) and chosen != default:
        return Choice(chosen, fallback=default, purpose=purpose)
    return Choice(default, purpose=purpose)


def mark_gone(store: Store, config: AppConfig, purpose: Purpose, model: str) -> None:
    gone = gone_models(store, config)
    gone[purpose.id] = model
    store.set_setting("models_gone", gone)
    store.commit()
    logger.info("A chosen AI model is no longer offered; its purpose takes the default now")


def purposes_view(store: Store, config: AppConfig) -> dict[str, Any]:
    """The card "Modell je Aufgabe": per purpose its words, the default for the stored service, the operator's choice,
    the model it goes out with now and a chosen model the service no longer offers (``gone``)."""
    service = operator_service(store, config)
    chosen, gone = chosen_models(store, config), gone_models(store, config)
    out = []
    for purpose in config.purposes:
        default = default_model(purpose, service)
        mine = chosen.get(purpose.id, "")
        lost = gone.get(purpose.id, "") if gone.get(purpose.id) == mine else ""
        out.append({
            "id": purpose.id,
            "words": dict(purpose.words),
            "default": default,
            "chosen": mine,
            "model": mine if mine and not lost else default,
            "gone": lost,
        })
    return {"complete": service.complete, "model": service.model, "purposes": out}


def save_purposes(store: Store, config: AppConfig, models: dict[str, Any]) -> dict[str, Any]:
    """``{purpose: model}`` chooses, ``{purpose: None}`` or ``""`` goes back to the default; a new choice forgets that
    its purpose's model was gone. A change counts for tasks from now on; what is done stays (K26)."""
    known = {purpose.id for purpose in config.purposes}
    if not known or set(models) - known:
        raise AiRefused("ai_purpose_unknown")
    chosen, gone = chosen_models(store, config), gone_models(store, config)
    for purpose_id, model in models.items():
        name = " ".join(str(model or "").split())[:200]
        if name:
            chosen[purpose_id] = name
        else:
            chosen.pop(purpose_id, None)
        gone.pop(purpose_id, None)
    store.set_setting("models", chosen)
    store.set_setting("models_gone", gone)
    store.commit()
    logger.info("The operator changed the AI model of a purpose")
    return purposes_view(store, config)
