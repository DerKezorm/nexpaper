"""Schema 21 to schema 22 (``db._step_share_mail``): the mail of a share, per person (module teilen 0.1.3, decision
8). One column with a default at the reminder settings; every row there is keeps its choices and gets the mail on."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app import db as database

from .test_schema import (  # noqa: F401 - the fixture is used by name
    RECORDS,
    schema_of,
    scratch,
    version_of,
    without_konten,
)

ADDED = {"reminder_settings": [("share_mail", "BOOLEAN", 1, "1", 0)]}


def _v21(scratch: Path) -> dict[str, list[tuple[str, str, int, object, int]]]:  # noqa: F811
    with closing(sqlite3.connect(scratch)) as connection:
        connection.executescript((RECORDS / "v21.sql").read_text(encoding="utf-8"))
        connection.execute("PRAGMA user_version = 21")
        connection.commit()
        return schema_of(connection)


def test_one_column_comes_and_nothing_else_changes(scratch: Path, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr(database, "SCHEMA_VERSION", 22)
    before = without_konten(_v21(scratch))
    database.init_db()
    assert version_of(scratch) == 22
    with closing(sqlite3.connect(scratch)) as connection:
        after = without_konten(schema_of(connection))
    assert set(after) == set(before)
    for table, columns in before.items():
        assert after[table] == columns + ADDED.get(table, []), table
    # A second start takes no step again.
    database.init_db()
    assert version_of(scratch) == 22


def test_the_choices_there_are_stay_and_the_mail_of_a_share_is_on(scratch: Path,  # noqa: F811
                                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(database, "SCHEMA_VERSION", 22)
    _v21(scratch)
    with closing(sqlite3.connect(scratch)) as connection:
        # The account is left out: the raw connection holds no foreign keys, and the step reads no accounts.
        connection.execute("INSERT INTO reminder_settings (user_id, rhythm, push, mail, lead_due, lead_cancel, "
                           "lead_warranty, same_day, muted_shared, updated_at) VALUES (1, 'weekly', 0, 1, 7, 30, 60, "
                           "0, 1, '2026-11-12 08:00:00')")
        connection.commit()
    database.init_db()
    with closing(sqlite3.connect(scratch)) as connection:
        assert connection.execute(
            "SELECT rhythm, push, mail, lead_due, lead_cancel, lead_warranty, same_day, muted_shared, share_mail "
            "FROM reminder_settings").fetchall() == [("weekly", 0, 1, 7, 30, 60, 0, 1, 1)]
