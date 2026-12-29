"""Contract, linking without a password (since 1.4.0): an account that came through a provider links a second one by
signing in once more at the first, and can then leave the first. What the app has to do for it: its link route calls
``linking.start`` and says whether the account has a password it can type, its return hands both steps to
``linking.finish`` with the account of the session, and ``GET <api>/oidc/me`` answers ``linking.overview``.

In an app with one account that account always has a password: the tests check there that nothing goes round it."""

from __future__ import annotations

import time
from typing import Any

import oidc_contract
import oidc_fakes as fakes
import pytest
from oidc_contract import (
    add_in_store,
    entry,
    error_in,
    form_of,
    link_person,
    location,
    round_trip,
    sent_callback,
)


def subjects_of(adapter: Any, name: str) -> dict[str, str]:
    """The identities linked to the account ``name``, by the slug of their provider."""
    with adapter.store() as store:
        return {
            provider.slug: link.subject
            for provider in store.list_providers()
            for link in store.links_of_provider(provider.id)
            if store.account_state(link.account_id).name == name
        }


def mine(adapter: Any, browser: Any) -> dict[str, dict[str, Any]]:
    """What the account page shows (``linking.overview``), by slug."""
    response = browser.get(adapter.path("me"))
    assert response.status_code == 200, response.text
    return {row["slug"]: row for row in response.json()}


def come_back(adapter: Any, browser: Any, slug: str, fake: fakes.FakeProvider, url: str) -> Any:
    return oidc_contract.come_back(adapter, browser, slug, fake.authorize(url), path=sent_callback(url))


@pytest.fixture
def other(adapter: Any, net: fakes.Network, with_sso: dict) -> fakes.FakeProvider:
    """A second provider, the entry ``other``, where the same person has another identity."""
    fake = net.add(fakes.FakeProvider("https://other.example.com"))
    fake.person = {"sub": "other-1", "preferred_username": "alex"}
    add_in_store(adapter, fake, "other", label="Other")
    return fake


@pytest.fixture
def alex(adapter: Any, sso: fakes.FakeProvider, with_sso: dict) -> Any:
    """A browser signed in as ``alex``, an account without a password that came through ``sso``; None in
    an app with one account."""
    if adapter.single_account:
        return None
    if adapter.has_invitations:
        browser, _ = round_trip(adapter, sso, "sso", invite=adapter.make_invite("member"))
    else:
        saved = adapter.save_provider(entry(adapter, "sso")["id"], form_of(entry(adapter, "sso"), auto_create=True))
        assert saved.status_code == 200, saved.text
        browser, _ = round_trip(adapter, sso, "sso")
        adapter.save_provider(entry(adapter, "sso")["id"], form_of(entry(adapter, "sso"), auto_create=False))
    assert adapter.who(browser) == "alex"
    return browser


def only_by_password(adapter: Any, sso: fakes.FakeProvider) -> None:
    """An account with a password, linked to a provider that could confirm it: an empty password is a wrong one."""
    adapter.make_account("alex")
    link_person(adapter, "alex", "sso", sso)
    browser = adapter.browser()
    adapter.sign_in_with_password(browser, "alex")
    rows = mine(adapter, browser)
    assert rows["other"]["confirm"] == "password" and rows["sso"]["only"] is False
    refused = adapter.link_start(browser, "other", "")
    assert refused.status_code in (400, 401, 403, 422) and "url" not in refused.json()


def confirm_url(adapter: Any, browser: Any, sso: fakes.FakeProvider) -> str:
    """"Link" at ``other`` without a password: the address to go to, and that it is the first provider's."""
    answer = adapter.link_start(browser, "other", "")
    assert answer.status_code == 200, answer.text
    url = answer.json()["url"]
    assert url.startswith(f"{sso.base}/authorize?") and fakes.query_of(url)["max_age"] == "300"
    return url


def test_an_account_without_password_links_a_second_provider_and_leaves_the_first(
    adapter: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider
) -> None:
    if alex is None:
        return only_by_password(adapter, sso)
    rows = mine(adapter, alex)
    assert rows["sso"]["linked"] is True and rows["sso"]["only"] is True
    assert rows["other"]["linked"] is False and rows["other"]["confirm"] == "provider"
    assert rows["other"]["confirm_label"] == rows["sso"]["label"]
    url = confirm_url(adapter, alex, sso)
    sso.token_claims = {"auth_time": int(time.time())}
    onward = location(come_back(adapter, alex, "sso", sso, url))
    assert onward.startswith(f"{other.base}/authorize?"), onward
    assert subjects_of(adapter, "alex") == {"sso": "person-1"}, "confirming alone links nothing"
    back = come_back(adapter, alex, "other", other, onward)
    assert error_in(back) is None and location(back).startswith(adapter.account_page)
    assert "linked=other" in location(back)
    assert subjects_of(adapter, "alex") == {"sso": "person-1", "other": "other-1"}
    assert adapter.who(alex) == "alex"
    rows = mine(adapter, alex)
    assert not rows["sso"]["only"] and not rows["other"]["only"]
    # Now the first one can go, and the second brings the same account in.
    assert adapter.unlink(alex, "sso").status_code in (200, 204)
    sso.token_claims = {}
    assert adapter.who(round_trip(adapter, other, "other")[0]) == "alex"
    assert error_in(round_trip(adapter, sso, "sso")[1]) == "oidc_no_account"
    refused = adapter.unlink(alex, "other")
    assert refused.status_code == 409 and adapter.error_code(refused) == "oidc_only_account"


def test_only_the_linked_identity_confirms(
    adapter: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider
) -> None:
    if alex is None:
        return only_by_password(adapter, sso)
    url = confirm_url(adapter, alex, sso)
    sso.person = {"sub": "person-2", "preferred_username": "stranger"}
    back = come_back(adapter, alex, "sso", sso, url)
    assert error_in(back) == "oidc_confirm_mismatch" and location(back).startswith(adapter.account_page)
    assert subjects_of(adapter, "alex") == {"sso": "person-1"} and adapter.who(alex) == "alex"


def test_an_old_sign_in_at_the_provider_does_not_confirm(
    adapter: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider
) -> None:
    if alex is None:
        return only_by_password(adapter, sso)
    url = confirm_url(adapter, alex, sso)
    sso.token_claims = {"auth_time": int(time.time()) - 3600}
    back = come_back(adapter, alex, "sso", sso, url)
    assert error_in(back) == "oidc_confirm_stale" and location(back).startswith(adapter.account_page)
    assert subjects_of(adapter, "alex") == {"sso": "person-1"}


@pytest.mark.parametrize("who", ["nobody", "bob"])
@pytest.mark.parametrize("step", ["confirm", "link"])
def test_both_steps_need_the_session_of_the_account_that_started(
    adapter: Any, oidc: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider, step: str, who: str
) -> None:
    """The attempt cookie carried into another browser: neither the confirmation nor the link counts there."""
    if alex is None:
        return only_by_password(adapter, sso)
    url = confirm_url(adapter, alex, sso)
    slug, fake = "sso", sso
    if step == "link":
        url = location(come_back(adapter, alex, "sso", sso, url))
        slug, fake = "other", other
    stranger = adapter.browser()
    if who == "bob":
        adapter.make_account("bob")
        adapter.sign_in_with_password(stranger, "bob")
    name = oidc.current().cookie_name
    stranger.cookies.set(name, alex.cookies.get(name))
    back = come_back(adapter, stranger, slug, fake, url)
    assert error_in(back) == "oidc_link_mismatch" and location(back).startswith(adapter.account_page)
    assert subjects_of(adapter, "alex") == {"sso": "person-1"} and subjects_of(adapter, "bob") == {}


def test_an_account_with_a_password_cannot_go_round_it(
    adapter: Any, sso: fakes.FakeProvider, other: fakes.FakeProvider
) -> None:
    only_by_password(adapter, sso)


def test_without_an_active_provider_nothing_confirms_and_the_page_says_so(
    adapter: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider
) -> None:
    if alex is None:
        return only_by_password(adapter, sso)
    saved = adapter.save_provider(entry(adapter, "sso")["id"], form_of(entry(adapter, "sso"), enabled=False))
    assert saved.status_code == 200, saved.text
    rows = mine(adapter, alex)
    assert "sso" not in rows and rows["other"]["confirm"] == "none"
    refused = adapter.link_start(alex, "other", "")
    assert refused.status_code == 409 and adapter.error_code(refused) == "oidc_confirm_unavailable"


def test_a_link_to_a_provider_that_is_off_does_not_stand_in_for_the_last_active_one(
    adapter: Any, sso: fakes.FakeProvider, alex: Any, other: fakes.FakeProvider
) -> None:
    if alex is None:
        return only_by_password(adapter, sso)
    onward = location(come_back(adapter, alex, "sso", sso, confirm_url(adapter, alex, sso)))
    come_back(adapter, alex, "other", other, onward)
    assert set(subjects_of(adapter, "alex")) == {"sso", "other"}
    saved = adapter.save_provider(entry(adapter, "other")["id"], form_of(entry(adapter, "other"), enabled=False))
    assert saved.status_code == 200, saved.text
    assert mine(adapter, alex)["sso"]["only"] is True
    refused = adapter.unlink(alex, "sso")
    assert refused.status_code == 409 and adapter.error_code(refused) == "oidc_only_account"
