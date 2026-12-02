"""The fixed error codes of sharing. The page shows ``share.error.<code>`` (the module's words), the iPhone apps their
own words for the same code; ``ShareError.message`` is English, for an answer or the log. An app whose clients know
older codes maps them (``AppConfig.error_codes``)."""

from __future__ import annotations

#: code -> HTTP status.
CODES = {
    # The thing is not there, or the asking account does not see it (never told apart: no guessing of ids).
    "share_not_found": 404,
    # The account sees the thing but may not share it (no owner, no ``manage``).
    "share_not_allowed": 403,
    # This thing cannot be shared at all (nextime: a subscription, holidays).
    "share_not_shareable": 409,
    # A level this thing does not offer, or no level at all.
    "share_level_invalid": 422,
    # A switch of a share the kind does not have (since 0.1.2).
    "share_option_invalid": 422,
    # Sharing with oneself, or changing one's own level.
    "share_self": 422,
    # The owner keeps every right: nobody shares with it, changes or removes it.
    "share_owner": 422,
    # A thing without an owner (a space) keeps at least one person with ``manage``.
    "share_last_manager": 409,
    # The only person in a thing without an owner leaves it, where the app keeps such things (``Kind.alone_may_leave``
    # off; since 0.1.1).
    "share_alone": 409,
    # No account by this id or address (or a blocked or deleted one).
    "share_person_not_found": 404,
    # An address that is no address.
    "share_address_invalid": 422,
    # This kind of thing has no guest link, or this thing has none.
    "share_guest_not_offered": 409,
    # The operator switched guest links off.
    "share_guest_off": 403,
    # A last day that is no day, or one before today.
    "share_date_invalid": 422,
    "share_date_past": 422,
}


class ShareError(Exception):
    """A refusal of the module: ``code`` one of ``CODES``, ``status`` its HTTP status, ``field`` the field it is
    about ("level", "options", "expires_on", "address") or ""."""

    def __init__(self, code: str, message: str, *, field: str = "") -> None:
        if code not in CODES:
            raise ValueError(f"unknown share error code {code!r}")
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = CODES[code]
        self.field = field

    def public_code(self, mapping: dict[str, str] | None = None) -> str:
        """The code the app's clients know (``AppConfig.error_codes``), else the module's."""
        return (mapping or {}).get(self.code, self.code)
