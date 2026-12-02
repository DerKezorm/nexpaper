"""The routes of sharing, the same for the page and the iPhone apps (mounted twice: under ``/api/sharing`` with the
browser's session, under ``/api/app/1/sharing`` with the device's token; ``hello.features`` names ``shares``).

``GET    <prefix>/people``                                   every account of the server: ``{people: [Person]}``
``GET    <prefix>/people?address=…``                         the one with exactly this address: ``{people: [Person]}``
                                                            (one or none; the answer names no address)
``GET    <prefix>/{kind}/{id}``                              the dialog: ``Sharing``
``PUT    <prefix>/{kind}/{id}/people/{account}``             ``{"level", "options"?}``: share, or change the level
                                                            or the share's switches (since 0.1.2); ``Sharing``
``DELETE <prefix>/{kind}/{id}/people/{account}``             take the share back; ``Sharing``. One's own id: leave,
                                                            204 (afterwards the dialog is no longer one's to see);
                                                            refused as ``Sharing.me.leave_refused`` says
``PUT    <prefix>/{kind}/{id}/guest-link``                   ``{"expires_on": "YYYY-MM-DD" | null}``: make it, or
                                                            change its last day; ``Sharing``
``POST   <prefix>/{kind}/{id}/guest-link/renew``             a new address; ``Sharing``
``DELETE <prefix>/{kind}/{id}/guest-link``                   revoke it; ``Sharing``

``viewer`` is the app's dependency giving the asking account as ``Viewer`` (401 without a session or device), ``store``
one giving its ``Store`` over the request's session. Refusals: ``{"code", "message", "field"}`` with the module's
codes (``errors.CODES``), or the app's own form through ``error``. ``schema_names`` (by ``SCHEMAS``: ``LevelIn``,
``LinkIn``) gives the bodies other names in the app's description, where the app has a schema of the same name (since
0.1.1, as in the module ``ki``): ``router(..., schema_names={"LinkIn": "ShareLinkIn"})``.

The only part of the module that needs FastAPI (and pydantic, which comes with it); ``nexteilen/__init__.py`` does not
load it."""

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field, StrictBool, create_model

from . import guest, rules
from .config import current
from .errors import ShareError

#: The name of the feature in the app's ``GET /api/app/1/hello`` (``features``).
FEATURE = "shares"


class LevelIn(BaseModel):
    level: str = Field(max_length=16)
    #: Switches of the share to set (since 0.1.2, ``Kind.options``); those not named stay as they are.
    options: dict[str, StrictBool] | None = Field(default=None, max_length=16)


class LinkIn(BaseModel):
    expires_on: str | None = Field(default=None, max_length=10)


#: The bodies an app may name otherwise in its description (``router(schema_names=…)``, since 0.1.1).
SCHEMAS = ("LevelIn", "LinkIn")
_models: dict[str, type[BaseModel]] = {}


def _named(model: type[BaseModel], target: str | None) -> type[BaseModel]:
    """``model`` under another name in the app's description (a name, or a dotted place and name), made once: both
    mounts of the routes (page and app) share it."""
    if not target or target == model.__name__:
        return model
    if target not in _models:
        place, _, name = target.rpartition(".")
        fields = {key: (info.annotation, info) for key, info in model.model_fields.items()}
        _models[target] = create_model(name, __module__=place or __name__, **fields)  # type: ignore[call-overload]
    return _models[target]


def _checked(given: dict[str, str] | None) -> dict[str, str]:
    found = dict(given or {})
    unknown = sorted(set(found) - set(SCHEMAS))
    if unknown:
        raise ValueError(f"unknown schema: {', '.join(unknown)} (known: {', '.join(SCHEMAS)})")
    return found


def _refuse(code: str, message: str, status: int, field: str = "") -> Exception:
    return HTTPException(status_code=status, detail={"code": code, "message": message, "field": field or None})


def router(
    *,
    viewer: Callable[..., Any],
    store: Callable[..., Any],
    prefix: str = "/api/sharing",
    error: Callable[..., Exception] | None = None,
    tags: list[str] | None = None,
    on_change: Callable[[Any, Any, str, Any], None] | None = None,
    schema_names: dict[str, str] | None = None,
) -> APIRouter:
    """The routes. ``viewer``: the app's dependency for the asking account (``Viewer``). ``store``: a dependency giving
    the app's ``Store``. ``error(code, message, status, field)``: the app's form of a refusal. ``on_change(store,
    viewer, kind, thing_id)``: called after a change is committed (nextime tells the open pages). ``schema_names``: the
    bodies' names in the app's description (by ``SCHEMAS``; ``ValueError`` for another key)."""
    names = _checked(schema_names)
    level_in = _named(LevelIn, names.get("LevelIn"))
    link_in = _named(LinkIn, names.get("LinkIn"))
    refuse = error or _refuse
    routes = APIRouter(prefix=prefix, tags=tags or ["sharing"])

    def refused(problem: ShareError) -> Exception:
        return refuse(problem.public_code(dict(current().error_codes)), problem.message, problem.status, problem.field)

    def answer(own: Any, who: Any, kind: str, thing: Any) -> dict[str, Any]:
        return rules.sharing(own, who, kind, thing)

    def changed(own: Any, who: Any, kind: str, thing: Any) -> None:
        own.commit()
        if on_change is not None:
            on_change(own, who, kind, thing)

    Who = Annotated[Any, Depends(viewer)]
    Own = Annotated[Any, Depends(store)]

    @routes.get("/people", summary="The people of the server to share with")
    def read_people(who: Who, own: Own,
                    address: Annotated[str, Query(max_length=254)] = "") -> dict[str, list[dict[str, Any]]]:
        try:
            if address:
                found = rules.find(own, who, address)
                return {"people": [found] if found else []}
            return {"people": rules.people(own, who)}
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.get("/{kind}/{thing_id}", summary="Who has access, and the link for guests")
    def read_sharing(kind: str, thing_id: str, who: Who, own: Own) -> dict[str, Any]:
        try:
            return answer(own, who, kind, rules.thing_id(kind, thing_id))
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.put("/{kind}/{thing_id}/people/{account}", summary="Share with a person, or change the level")
    def put_person(kind: str, thing_id: str, account: str, body: level_in, who: Who, own: Own) -> dict[str, Any]:
        try:
            thing = rules.thing_id(kind, thing_id)
            if rules.share(own, who, kind, thing, rules.account_id(account), body.level, options=body.options):
                changed(own, who, kind, thing)
            return answer(own, who, kind, thing)
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.delete("/{kind}/{thing_id}/people/{account}", summary="Take a share back, or leave", response_model=None)
    def delete_person(kind: str, thing_id: str, account: str, who: Who, own: Own) -> dict[str, Any] | Response:
        try:
            thing = rules.thing_id(kind, thing_id)
            person = rules.account_id(account)
            if str(person) == str(who.id):
                rules.leave(own, who, kind, thing)
                changed(own, who, kind, thing)
                return Response(status_code=204)
            if rules.unshare(own, who, kind, thing, person):
                changed(own, who, kind, thing)
            return answer(own, who, kind, thing)
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.put("/{kind}/{thing_id}/guest-link", summary="Make the link for guests, or change its last day")
    def put_link(kind: str, thing_id: str, body: link_in, who: Who, own: Own) -> dict[str, Any]:
        try:
            thing = rules.thing_id(kind, thing_id)
            guest.set_link(own, who, kind, thing, body.expires_on)
            changed(own, who, kind, thing)
            return answer(own, who, kind, thing)
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.post("/{kind}/{thing_id}/guest-link/renew", summary="A new address for the link for guests")
    def renew_link(kind: str, thing_id: str, who: Who, own: Own) -> dict[str, Any]:
        try:
            thing = rules.thing_id(kind, thing_id)
            guest.renew(own, who, kind, thing)
            changed(own, who, kind, thing)
            return answer(own, who, kind, thing)
        except ShareError as problem:
            raise refused(problem) from problem

    @routes.delete("/{kind}/{thing_id}/guest-link", summary="Revoke the link for guests")
    def delete_link(kind: str, thing_id: str, who: Who, own: Own) -> dict[str, Any]:
        try:
            thing = rules.thing_id(kind, thing_id)
            guest.revoke(own, who, kind, thing)
            changed(own, who, kind, thing)
            return answer(own, who, kind, thing)
        except ShareError as problem:
            raise refused(problem) from problem

    return routes
