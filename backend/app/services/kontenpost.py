"""The mails of the shared account module, through the shared post module: the account module says what to send
(``nexkonten.Mail``), this builds the link from the public address and the token, writes the letter
(``nexpost.letters``) in the language of the account and sends it. The language is the chain of the account module
(konten 1.2.0, ``language_for``): the account's own, else its browser's at the last sign-in, else the operator's own,
else the operator's browser's, else English.

Two ways out, as in 1.12.0 for what somebody waits for:

- ``send_now``: at once, through ``nexpost.outbox.deliver_now`` (the link for a new address, a link for a new password,
  the invitation). A server that does not take it leaves the letter in the outbox for another try
  (``services/post_store.py``), unless the caller wants to hear it failed (``keep=False``).
- ``queue``: into the outbox (a new sign-in, a new username, a changed address, a reset second factor), sent within a
  minute by the worker.
"""

from __future__ import annotations

import logging
from datetime import tzinfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Account
from ..vendor import nexkonten, nexpost
from . import post_store, settings_service
from .konten_store import KontenStore
from .post_store import PostStore

logger = logging.getLogger("nexpaper.mail")

#: Where each link leads in the interface, as in 1.12.0 (``/reset/<token>``, ``/mail/<token>``).
PAGES = {
    nexkonten.MAIL_RESET: "/reset/",
    nexkonten.MAIL_CONFIRM_EMAIL: "/mail/",
}


def link_for(db: Session, mail: nexkonten.Mail, base: str = "") -> str:
    page = PAGES.get(mail.kind)
    if not page or not mail.token:
        return ""
    return f"{base or settings_service.public_url(db)}{page}{mail.token}"


def can_mail(db: Session) -> bool:
    """A mail server and the public address (a link in a mail never points anywhere a request made up)."""
    return post_store.configured(db) and bool(settings_service.public_url(db))


def account_named(db: Session, name: str) -> Account | None:
    return db.scalar(select(Account).where(func.lower(Account.name) == (name or "").strip().lower()))


def language_for(db: Session, account: Account | None, page: str = "") -> str:
    """The language of a mail to ``account``, the same in every app (konten 1.2.0, post 1.2.0): its own, its browser's
    at the last sign-in, the operator's own, the operator's browser's (the oldest operator still active), the first
    the post module has texts for (German, English, French); else English. None: only the operator's.

    An invitation goes to somebody without an account: it passes the inviting person as ``account`` and ``page``, the
    language of the page it was sent from, which comes right after the inviter's own language (``invite_letter``)."""
    store = KontenStore(db)
    konto = store.get_account(account.id) if account is not None else None
    own = konto.language if konto is not None else ""
    return nexpost.letters.language_for(own, page, *nexkonten.profiles.mail_languages(store, konto))


def letter_of(db: Session, mail: nexkonten.Mail, *, by: str = "", where: str = "", days: int = 0,
              base: str = "", link: str = "", time_zone: tzinfo | None = None) -> nexpost.Letter:
    """The letter of a mail of the account module; ``ValueError``/``MailError`` for an address it refuses. ``link``:
    a page of nexpaper the letter points to where the mail has no link of its own (the notice of a new sign-in);
    ``time_zone`` the person's, for the moment of a new sign-in."""
    account = db.get(Account, int(mail.account_id)) if str(mail.account_id).isdigit() else None
    return nexpost.letters.from_account_mail(mail, language=language_for(db, account),
                                             link=link_for(db, mail, base) or link, by=by, where=where, days=days,
                                             time_zone=time_zone)


def queue(db: Session, mail: nexkonten.Mail | None, *, by: str = "", where: str = "", days: int = 0) -> bool:
    """Into the outbox (committed here); False when nothing went in (no mail, no server, an address the post module
    refuses)."""
    if mail is None:
        return False
    if not post_store.configured(db):
        # Said in the log, not in silence (without the address).
        logger.info("Mail not queued kind=%s reason=no mail server", mail.kind)
        return False
    try:
        letter = letter_of(db, mail, by=by, where=where, days=days)
    except (nexpost.MailError, ValueError) as exc:
        logger.warning("Mail not queued kind=%s reason=%s", mail.kind, type(exc).__name__)
        return False
    nexpost.outbox.queue(PostStore(db), letter)
    db.commit()
    return True


def send_now(db: Session, mail: nexkonten.Mail | None, *, days: int = 0, keep: bool = True, base: str = "") -> bool:
    """At once through the mail server. ``keep``: a mail the server did not take waits in the outbox for another
    try (True: it counts as on its way). ``keep=False``: ``nexpost.MailError`` for the caller. False when there is
    nothing to send or no server. ``base``: the address the link points to when there is no public one (the
    operator's own page)."""
    if mail is None or not post_store.configured(db):
        return False
    try:
        letter = letter_of(db, mail, days=days, base=base)
    except (nexpost.MailError, ValueError) as exc:
        logger.warning("Mail not sent kind=%s reason=%s", mail.kind, type(exc).__name__)
        if keep:
            return False
        raise nexpost.MailError("mail_address_invalid", "This is not a mail address.") from exc
    try:
        post_store.send_now(db, letter)
    except nexpost.MailError:
        if not keep:
            raise
        nexpost.outbox.queue(PostStore(db), letter)
        db.commit()
        logger.info("Mail waits in the outbox kind=%s", mail.kind)
    return True


def invite_letter(db: Session, to: str, link: str, *, by: str, until: str = "", days: int = 0,
                  language: str = "", inviter: Account | None = None, page: str = "") -> nexpost.Letter:
    """The invitation as the shared post module writes it. The person invited has no account yet: the language of
    whoever invites (``inviter``), their own, the page they invite from (``page``), their browser's, then the
    operator's who stands for the server (``language_for``). ``nexpost.MailError`` ``mail_address_invalid`` for an
    address it refuses."""
    lang = language or language_for(db, inviter, page)
    valid = nexpost.letters.validity(lang, days=days) if days else (until or "")
    return nexpost.letters.compose("invite", to, language=lang, values={"by": by, "valid": valid}, link=link)


def send_reset(db: Session, to: str, link: str, *, name: str, hours: int) -> None:
    """The link for a new password, at once (``resets.forgot_in_background`` hears a failure and drops the link), as
    the shared post module writes it, in the language of the account ``name``."""
    mail = nexkonten.Mail(kind=nexkonten.MAIL_RESET, to=to, account_id=0, username=name, display_name="",
                          token="", hours=hours)
    try:
        letter = nexpost.letters.from_account_mail(mail, language=language_for(db, account_named(db, name)),
                                                   link=link)
    except ValueError as exc:
        raise nexpost.MailError("mail_address_invalid", "This is not a mail address.") from exc
    post_store.send_now(db, letter)
