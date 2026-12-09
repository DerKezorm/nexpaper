"""Using a connection: what it opens (only its purposes, only the areas given), tokens that refresh on their own and
end when copied, the state the card shows when the other side cannot be reached, refuses or rests. Copied unchanged
into every app."""

from __future__ import annotations

from typing import Any

import pytest


def _grants(world: Any) -> tuple[str, ...]:
    """What the partner may do in the app."""
    return world.pkg.CATALOG.uses(world.partner.name, world.app.config().app_name)


def _hosted(world: Any) -> list[str]:
    return list(world.pkg.PURPOSES[world.app.config().app_name])


def test_a_connection_opens_only_what_the_catalog_names(world: Any) -> None:
    assert world.connect("partner").status_code == 200
    hosted = _hosted(world)
    if not hosted:
        # An app that grants nothing: its routes are not the module's matter; the partner reaches only hello.
        assert world.app.probe("anything") is None
        return
    for purpose in hosted:
        path = world.app.probe(purpose)
        assert path, purpose
        answer = world.partner_calls_app(path)
        status = getattr(answer, "status", None)
        if purpose in _grants(world):
            # Opened: whatever the route answers, never a refusal of the connection (a write may say 404 or 422).
            assert status is not None and status not in (401, 403), (purpose, answer)
        else:
            assert status == 403, (purpose, answer)


def test_the_partner_reaches_only_the_areas_given(world: Any) -> None:
    granted = [
        purpose for purpose in _grants(world) if world.pkg.CATALOG.purpose(world.app.config().app_name, purpose).areas
    ]
    params = world.consent_params(world.start("partner").json()["go"])
    owner = world.app.client("owner")
    info = owner.get(f"{world.pkg.PREFIX}/consent", params=params).json()
    if not granted:
        assert info["areas"] == []
        return
    assert len(info["areas"]) >= 1
    first = info["areas"][0]["id"]
    agreed = owner.post(f"{world.pkg.PREFIX}/consent", json={**params, "allow": True, "areas": [first]})
    back = world.consent_params(agreed.json()["redirect"])
    assert world.partner.client("owner").post(f"{world.pkg.PREFIX}/return", json=back).status_code == 200
    card = world.card("app")
    assert [area["id"] for area in card["areas_granted"]] == [first]
    assert [area["id"] for area in world.card("partner")["areas_used"]] == [first]


def test_the_app_calls_the_partner_with_the_connection(world: Any) -> None:
    assert world.connect("app").status_code == 200
    for purpose in world.pkg.CATALOG.uses(world.app.config().app_name, world.partner.name):
        # The partner's own check: what the app may there.
        answer = world.partner.client(None).get(
            f"/api/v1/purpose/{purpose}", headers={"Authorization": f"Bearer {_app_access(world)}"}
        )
        assert answer.status_code == 200, (purpose, answer.text)
    not_given = set(world.pkg.PURPOSES[world.partner.name]) - set(
        world.pkg.CATALOG.uses(world.app.config().app_name, world.partner.name)
    )
    for purpose in not_given:
        answer = world.partner.client(None).get(
            f"/api/v1/purpose/{purpose}", headers={"Authorization": f"Bearer {_app_access(world)}"}
        )
        assert answer.status_code == 403, purpose


def _app_access(world: Any) -> str:
    """The access token the app holds of the partner, taken from what went between them."""
    found = [token for token in world.tokens if token.startswith(world.partner.config.access_prefix)]
    assert found, "the app holds no token of the partner"
    return found[-1]


def test_tokens_refresh_on_their_own_and_a_copied_one_ends_the_connection(world: Any) -> None:
    assert world.connect("partner").status_code == 200
    spent = [token for token in world.tokens if token.startswith(world.app.config().refresh_prefix)]
    assert len(spent) == 1
    world.expire_partner_access()
    assert world.partner_calls_app(f"{world.pkg.PREFIX}/hello").status == 200
    world.expire_partner_access()
    assert world.partner_calls_app(f"{world.pkg.PREFIX}/hello").status == 200
    # A refresh token spent before, brought again: somebody holds a copy, the app ends the connection.
    for token in spent:
        found = world.program().post(
            f"{world.pkg.PREFIX}/token",
            data={"grant_type": "refresh_token", "refresh_token": token, "client_id": world.partner.base},
        )
        assert found.status_code == 400 and found.json()["error"] == "invalid_grant"
    assert world.card("app")["state"] == "none"
    refused = world.partner_calls_app(f"{world.pkg.PREFIX}/hello")
    assert getattr(refused, "code", None) == "refused" and world.card("partner")["state"] == "refused"


def _held_refresh(world: Any) -> str:
    """The refresh token the partner holds of the app."""
    import json

    connection = world.partner_connection()
    return json.loads(world.partner.store.unseal(connection.held))["refresh"]


def test_a_refresh_whose_answer_got_lost_keeps_the_connection(world: Any) -> None:
    """Since 0.2.1 (BS2): the app answered a refresh, the answer got lost on the way; the partner brings the same
    refresh token again within the grace and gets the same tokens, the connection stays. After the grace it is a copy
    as before and ends the connection."""
    assert world.connect("partner").status_code == 200
    spent = _held_refresh(world)
    lost = world.program().post(
        f"{world.pkg.PREFIX}/token",
        data={"grant_type": "refresh_token", "refresh_token": spent, "client_id": world.partner.base},
    )
    assert lost.status_code == 200, lost.text
    world.expire_partner_access()
    assert world.partner_calls_app(f"{world.pkg.PREFIX}/hello").status == 200
    assert _held_refresh(world) == lost.json()["refresh_token"]
    assert world.card("app")["state"] == "connected" and world.card("partner")["state"] == "connected"
    world.pkg.connect.RENEWALS.forget()
    again = world.program().post(
        f"{world.pkg.PREFIX}/token",
        data={"grant_type": "refresh_token", "refresh_token": spent, "client_id": world.partner.base},
    )
    assert again.status_code == 400 and again.json()["error"] == "invalid_grant"
    assert world.card("app")["state"] == "none"


@pytest.mark.parametrize("hook", ["lock", "require_second_factor"])
def test_an_account_locked_or_owing_its_second_factor_lets_the_connection_rest(world: Any, hook: str) -> None:
    """Since 0.2.1 (E41 as it stands now): where the app's ``account_may`` knows a lock after failed sign-ins or a
    second factor still to set up, the connection rests meanwhile (401 ``account_resting``) and comes back after."""
    rest = getattr(world.app, hook, None)
    if rest is None:
        pytest.skip(f"the app's adapter has no {hook} (its accounts rest only when blocked or deleted)")
    assert world.connect("partner").status_code == 200
    rest("owner")
    rested = world.partner_calls_app(f"{world.pkg.PREFIX}/hello")
    assert getattr(rested, "code", None) == "resting" and world.card("partner")["state"] == "resting"
    rest("owner", False)
    assert world.partner_calls_app(f"{world.pkg.PREFIX}/hello").status == 200


def test_a_partner_out_of_reach_keeps_the_last_state_and_says_since_when(world: Any) -> None:
    assert world.connect("app").status_code == 200
    owner = world.app.client("owner")
    assert owner.post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()["state"] == "connected"
    ok_at = world.card("app")["ok_at"]
    world.down.add(world.host(world.partner.base))
    first = owner.post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()
    assert first["state"] == "unreachable" and first["stale_since"] and first["ok_at"] == ok_at
    world.pkg.connect.BRAKE.forget()
    second = owner.post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()
    assert second["stale_since"] == first["stale_since"]
    world.down.clear()
    world.pkg.connect.BRAKE.forget()
    back = owner.post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()
    assert back["state"] == "connected" and back["stale_since"] is None


def test_an_account_blocked_on_one_side_lets_the_connection_rest(world: Any) -> None:
    assert world.connect("partner").status_code == 200
    world.app.block("owner")
    rested = world.partner_calls_app(f"{world.pkg.PREFIX}/hello")
    assert getattr(rested, "code", None) == "resting" and world.card("partner")["state"] == "resting"
    world.app.block("owner", False)
    assert world.partner_calls_app(f"{world.pkg.PREFIX}/hello").status == 200
    assert world.card("partner")["state"] == "connected"
    # The partner's side blocked: the app's card says it rests there.
    world.partner.block("owner")
    world.expire_partner_issued()
    world.pkg.connect.BRAKE.forget()
    assert (
        world.app.client("owner").post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()["state"]
        == "resting"
    )


def test_a_connection_unused_for_half_a_year_rests(world: Any) -> None:
    assert world.connect("app").status_code == 200
    world.expire_partner_issued(idle_days=world.app.config().idle_days + 1)
    found = world.app.client("owner").post(f"{world.pkg.PREFIX}/partners/{world.partner.name}/check").json()
    assert found["state"] == "resting" and found["problem"] == "connection_resting"


def test_starting_in_the_app_with_the_data_gives_only_the_areas_chosen_in_the_card(world: Any) -> None:
    """Decision V16 (F1 = a), V41 (since 0.1.7): where a purpose the partner uses here has areas, reading or writing,
    the card asks for them before the click; the partner reaches only the areas chosen, a write into another is
    refused."""
    app_name = world.app.config().app_name
    with_areas = [
        purpose
        for purpose in world.pkg.CATALOG.uses(world.partner.name, app_name)
        if world.pkg.CATALOG.purpose(app_name, purpose).areas
    ]
    reading = [purpose for purpose in with_areas if world.pkg.CATALOG.purpose(app_name, purpose).level == "read"]
    writing = [purpose for purpose in with_areas if purpose not in reading]
    card = world.card("app")
    if not with_areas:
        assert card["areas_choice"] == []
        return
    choice = card["areas_choice"]
    assert len(choice) >= 2, "APP: owner needs two areas for this test"
    first, second = str(choice[0]["id"]), str(choice[1]["id"])
    wrong = world.start("app", areas=["999999"])
    assert wrong.status_code == 422 and wrong.json()["detail"]["code"] == "areas_invalid"
    world.pkg.connect.BRAKE.forget()
    started = world.start("app", areas=[choice[0]["id"]])
    assert started.status_code == 200, started.text
    params = world.consent_params(started.json()["go"])
    agreed = world.partner.client("owner").post(f"{world.pkg.PREFIX}/consent", json={**params, "allow": True})
    back = world.consent_params(agreed.json()["redirect"])
    assert world.app.client("owner").post(f"{world.pkg.PREFIX}/return", json=back).status_code == 200
    # In the app (it keeps what it gave) and at the partner (it knows what it reaches): only the area chosen.
    assert [str(area["id"]) for area in world.card("app")["areas_granted"]] == [first]
    assert [str(area["id"]) for area in world.card("partner")["areas_used"]] == [first]
    for purpose in reading:
        answer = world.partner_calls_app(world.app.probe(purpose))
        assert getattr(answer, "status", None) == 200, (purpose, answer)
        seen = world.app.areas_seen(purpose, answer.data)
        assert first in seen and second not in seen, (purpose, seen)
    # V41: "nie mehr als nötig" holds for writing too: into the area chosen it goes, into the other one it does not.
    for purpose in writing:
        given = world.partner_calls_app(world.app.write_into(purpose, choice[0]["id"]))
        assert 200 <= getattr(given, "status", 0) < 300, (purpose, given)
        refused = world.partner_calls_app(world.app.write_into(purpose, choice[1]["id"]))
        assert getattr(refused, "status", None) in (403, 404), (purpose, refused)


def test_the_app_uses_a_connection_with_its_own_requests(world: Any) -> None:
    """Decision V18: an app asks its partner with its own ``request()`` and the connection's address and token
    (``access``); a token run out is refreshed, an old one no longer opens anything, and the card follows."""
    from datetime import UTC, datetime, timedelta

    assert world.connect("app").status_code == 200
    store, config, owner = world.app.store, world.app.config(), world.app.account_id("owner")
    first = world.pkg.access(store, config, owner, world.partner.name, datetime.now(UTC))
    assert first.base == world.partner.base and first.expires_at > datetime.now(UTC)
    asked = world.partner.client(None).get(
        f"{world.pkg.PREFIX}/hello", headers={"Authorization": f"Bearer {first.token}"}
    )
    assert asked.status_code == 200 and asked.json()["app"] == world.partner.name
    # An hour later: the module refreshes on its own, the old token is done.
    later = datetime.now(UTC) + timedelta(hours=2)
    second = world.pkg.access(store, config, owner, world.partner.name, later)
    assert second.token != first.token
    for token, status in ((first.token, 401), (second.token, 200)):
        found = world.partner.client(None).get(
            f"{world.pkg.PREFIX}/hello", headers={"Authorization": f"Bearer {token}"}
        )
        assert found.status_code == status
    # What the app's own request met goes onto the card.
    world.pkg.reached(store, owner, world.partner.name, datetime.now(UTC), problem="unreachable")
    assert world.card("app")["state"] == "unreachable" and world.card("app")["stale_since"]
    world.pkg.reached(store, owner, world.partner.name, datetime.now(UTC))
    assert world.card("app")["state"] == "connected"
    world.pkg.reached(store, owner, world.partner.name, datetime.now(UTC), problem="account_resting")
    assert world.card("app")["state"] == "resting"
    # Ended at the partner: a forced refresh is turned down and the card says so.
    world.partner.client("owner").delete(f"{world.pkg.PREFIX}/partners/{config.app_name}")
    try:
        world.pkg.access(store, config, owner, world.partner.name, later, force=True)
    except world.pkg.Refused as refusal:
        assert refusal.code in ("not_connected", "refused")
    else:
        raise AssertionError("a connection ended at the partner gave a token")


def test_only_partners_in_use_get_a_card_and_a_start(world: Any) -> None:
    """Decision V20: a partner the app has no use for yet (``AppConfig.in_use``) shows no card and cannot be started."""
    config = world.app.config()
    cards = [card["partner"] for card in world.app.client("owner").get(f"{world.pkg.PREFIX}/partners").json()]
    assert cards == config.usable
    assert world.partner.name in config.usable, "APP: the partner of the test must be one the app uses"
    for other in set(config.partners) - set(config.usable):
        found = world.app.client("owner").post(
            f"{world.pkg.PREFIX}/partners/{other}/start", json={"address": world.partner.base}
        )
        assert found.status_code == 404, other


def test_people_for_an_entry_or_an_event_show_only_id_name_and_mail_addresses(world: Any) -> None:
    """V29 (since 0.1.3): the narrow purpose ``people.read`` (nexfolk for nextime and nexdiary) gives a person's id,
    name and mail addresses, never telephone, address or notes; ``contacts.read`` stays for nexmail."""
    app_name = world.app.config().app_name
    catalog = world.pkg.CATALOG
    for reader in ("nextime", "nexdiary"):
        uses = catalog.uses(reader, "nexfolk")
        assert "people.read" in uses and "contacts.read" not in uses, reader
    if "people.read" not in world.pkg.PURPOSES[app_name]:
        return
    if "people.read" not in catalog.uses(world.partner.name, app_name):
        # Since 0.3.0: nexfolk may play its part with nexnotes (since 0.4.0 also nexcanvas), which reads business
        # cards there, not people (the module's fourth reference); nexfolk's own partner of the test (nextime) reads
        # people.
        return
    assert world.connect("partner").status_code == 200
    answer = world.partner_calls_app(world.app.probe("people.read"))
    assert getattr(answer, "status", None) == 200, answer
    persons = world.app.people(answer.data)
    assert persons, "APP: the owner has at least one person"
    for person in persons:
        assert set(person) <= {"id", "name", "emails"} and {"id", "name"} <= set(person), person


#: V64 (since 0.3.0): what a business card may name; never an address, a birthday, notes, relations or labels.
CARD_FIELDS = {"id", "name", "company", "phones", "emails", "photo", "open"}


def test_business_cards_for_a_note_show_only_what_a_card_holds(world: Any) -> None:
    """V64 (since 0.3.0): the narrow purpose ``cards.read`` (nexfolk for nexnotes, "Einfügen › Kontakt") gives a
    contact's id, name, company, telephone numbers, mail addresses, a tag of its photo and the path that opens it,
    never address, birthday or notes; nexnotes gets neither ``contacts.read`` nor anything else at nexfolk. V65 (since
    0.4.0): nexcanvas reads the same for "a contact as a card on the board", nothing more."""
    app_name = world.app.config().app_name
    catalog = world.pkg.CATALOG
    assert catalog.uses("nexnotes", "nexfolk") == ("cards.read",)
    assert catalog.uses("nexfolk", "nexnotes") == ()
    assert catalog.uses("nexcanvas", "nexfolk") == ("cards.read",)
    assert catalog.uses("nexfolk", "nexcanvas") == ()
    assert not world.pkg.PURPOSES["nexfolk"]["cards.read"].person
    granted = world.pkg.PURPOSES[app_name]
    if "cards.read" not in granted or "cards.read" not in catalog.uses(world.partner.name, app_name):
        # Only nexfolk grants it, and only its partners nexnotes and nexcanvas read it; elsewhere the catalog lines
        # above suffice.
        return
    assert world.connect("partner").status_code == 200
    answer = world.partner_calls_app(world.app.probe("cards.read"))
    assert getattr(answer, "status", None) == 200, answer
    cards = world.app.cards(answer.data)
    assert cards, "APP: the owner has at least one contact"
    for card in cards:
        assert set(card) <= CARD_FIELDS and {"id", "name"} <= set(card), card


#: V66 (since 0.4.0): what a note for a board may name; never attachments, shares or members.
NOTE_FIELDS = {"id", "title", "text", "checklist", "folder", "updated", "open"}
#: V66 (since 0.4.0): what a board for a note may name.
BOARD_FIELDS = {"id", "title", "space", "updated", "picture", "open"}
#: V66: a folder of nexnotes or a space of nexcanvas, as the card shows it.
PLACE_FIELDS = {"name", "symbol", "color"}
#: V66: one entry of a note's checklist.
CHECK_FIELDS = {"text", "checked"}


def _only_a_place(place: Any) -> None:
    assert place is None or (isinstance(place, dict) and set(place) <= PLACE_FIELDS), place


def test_notes_for_a_board_show_only_title_text_checklist_and_folder(world: Any) -> None:
    """V66 (since 0.4.0): the narrow purpose ``notes.read`` (nexnotes for nexcanvas, a note as a card on the board)
    gives a note's id, title, text as plain text, its checklist, its folder (name, symbol, colour), when it changed and
    the path that opens it, never attachments, shares or members; only nexcanvas reads it, nothing writes back (N1)."""
    app_name = world.app.config().app_name
    catalog = world.pkg.CATALOG
    assert catalog.uses("nexcanvas", "nexnotes") == ("notes.read",)
    notes = world.pkg.PURPOSES["nexnotes"]["notes.read"]
    assert notes.level == "read" and notes.areas and not notes.person
    readers = sorted(app for pair in catalog.pairs for app, uses in pair.uses.items() if "notes.read" in uses)
    assert readers == ["nexcanvas"], readers
    granted = world.pkg.PURPOSES[app_name]
    if "notes.read" not in granted or "notes.read" not in catalog.uses(world.partner.name, app_name):
        # Only nexnotes grants it, and only its partner nexcanvas reads it; elsewhere the catalog lines above suffice.
        return
    assert world.connect("partner").status_code == 200
    answer = world.partner_calls_app(world.app.probe("notes.read"))
    assert getattr(answer, "status", None) == 200, answer
    found = world.app.notes(answer.data)
    assert found, "APP: the owner has at least one note"
    for note in found:
        assert set(note) <= NOTE_FIELDS and {"id", "title"} <= set(note), note
        assert isinstance(note.get("text", ""), str), note
        _only_a_place(note.get("folder"))
        for entry in note.get("checklist") or []:
            assert isinstance(entry, dict) and set(entry) <= CHECK_FIELDS, entry


def test_boards_for_a_note_show_only_title_space_and_picture(world: Any) -> None:
    """V66 (since 0.4.0): the narrow purpose ``boards.read`` (nexcanvas for nexnotes, "Einfügen › Board") gives a
    board's id, title, space (name, symbol, colour), when it changed, the way to its preview picture and the path that
    opens it, never what lies on it; only nexnotes reads it, a board goes into a note as a link with a picture (N4)."""
    app_name = world.app.config().app_name
    catalog = world.pkg.CATALOG
    assert catalog.uses("nexnotes", "nexcanvas") == ("boards.read",)
    assert set(world.pkg.PURPOSES["nexcanvas"]) == {"boards.read"}
    boards = world.pkg.PURPOSES["nexcanvas"]["boards.read"]
    assert boards.level == "read" and boards.areas and not boards.person
    granted = world.pkg.PURPOSES[app_name]
    if "boards.read" not in granted or "boards.read" not in catalog.uses(world.partner.name, app_name):
        # Only nexcanvas grants it, and only its partner nexnotes reads it; elsewhere the catalog lines above suffice.
        return
    assert world.connect("partner").status_code == 200
    answer = world.partner_calls_app(world.app.probe("boards.read"))
    assert getattr(answer, "status", None) == 200, answer
    found = world.app.boards(answer.data)
    assert found, "APP: the owner has at least one board"
    for board in found:
        assert set(board) <= BOARD_FIELDS and {"id", "title"} <= set(board), board
        assert board.get("picture") is None or isinstance(board["picture"], str), board
        _only_a_place(board.get("space"))


#: V67 (since 0.5.0): what a design for a note or a page may name; never what lies on it, its folder or its shares.
DESIGN_FIELDS = {"id", "name", "updated", "picture", "open"}


def test_designs_for_a_note_show_only_name_and_the_picture_of_the_first_page(world: Any) -> None:
    """V67 (since 0.5.0): the narrow purpose ``designs.read`` (nexdesign for nexnotes and nexlore, "Einfügen ›
    Design") gives a design's id, name, when it changed, the way to the picture of its first page and the path that
    opens it, never its texts, folder or shares; nexnotes and nexlore read it, nexdesign uses nothing at them (a design
    goes into a note or a page as a picture with "Auffrischen", DESIGN-23)."""
    app_name = world.app.config().app_name
    catalog = world.pkg.CATALOG
    assert catalog.uses("nexnotes", "nexdesign") == ("designs.read",)
    assert catalog.uses("nexlore", "nexdesign") == ("designs.read",)
    assert catalog.uses("nexdesign", "nexnotes") == () and catalog.uses("nexdesign", "nexlore") == ()
    assert set(world.pkg.PURPOSES["nexdesign"]) == {"designs.read"}
    designs = world.pkg.PURPOSES["nexdesign"]["designs.read"]
    assert designs.level == "read" and designs.areas and not designs.person
    readers = sorted(app for pair in catalog.pairs for app, uses in pair.uses.items() if "designs.read" in uses)
    assert readers == ["nexlore", "nexnotes"], readers
    granted = world.pkg.PURPOSES[app_name]
    if "designs.read" not in granted or "designs.read" not in catalog.uses(world.partner.name, app_name):
        # Only nexdesign grants it, and only its partners nexnotes and nexlore read it; elsewhere the catalog suffices.
        return
    assert world.connect("partner").status_code == 200
    answer = world.partner_calls_app(world.app.probe("designs.read"))
    assert getattr(answer, "status", None) == 200, answer
    found = world.app.designs(answer.data)
    assert found, "APP: the owner has at least one design"
    for design in found:
        assert set(design) <= DESIGN_FIELDS and {"id", "name"} <= set(design), design
        assert design.get("picture") is None or isinstance(design["picture"], str), design
