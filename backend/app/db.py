"""SQLite connection, and the schema with its version number.

There is no Alembic. The database carries the version of its schema in SQLite's ``user_version``:

* A new database is made from the models (``create_all``) and gets ``SCHEMA_VERSION``.
* An older one is brought up step by step: ``MIGRATIONS[n]`` takes a database from version ``n - 1`` to ``n``. Before
  the first step a backup is made (the way back if the new version goes wrong); each step runs in a transaction of its
  own and sets the version only when it went through.
* A database from a newer nexpaper than the running one is not touched: the start stops with a message.

Whoever changes a table in ``models.py`` raises ``SCHEMA_VERSION``, writes the step, and records the new schema in
``tests/schema/`` (``test_schema.py`` says how).

One exception, ``ADDITIONS``: new tables and new columns with a default that the released version before opens without
knowing them. They are made at every start when missing and do not raise the version, so that version can still start
on this database (it refuses one of a higher version): the way back for one version (1.1.0, the sign-in providers, back
to 1.0.1). Then the schema of the current version is recorded anew, and ``tests/schema/released/`` keeps what the
released version made. On a database of that released schema (``ADDITIONS_ON``) they run before every step as well, so
a later step finds their tables; like a step, each is written out as its tables stood, not taken from the models.
"""

from __future__ import annotations

import logging
import sqlite3
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

from fastapi import Request
from sqlalchemy import Connection, Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from .config import get_settings
from .models import Base
from .names import search_key

logger = logging.getLogger("nexpaper.db")

_settings = get_settings()
_settings.data_dir.mkdir(parents=True, exist_ok=True)

#: How long a write waits for another one to finish. Every writer keeps its transactions short; this is the margin
#: for a slow disk, not a wait anybody should see.
BUSY_SECONDS = 15

#: The version of the schema the models describe.
SCHEMA_VERSION = 22


def _step_v2(connection: Connection) -> None:
    """Vaults and documents. Every account that exists gets the vault of its own, as one made now would."""
    from datetime import UTC, datetime

    from .names import clean_segment, folded
    from .step_v2_schema import V2_STATEMENTS

    for statement in V2_STATEMENTS:
        connection.exec_driver_sql(statement)
    now = datetime.now(UTC).replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S.%f")
    taken: set[str] = set()
    accounts = connection.execute(text("SELECT id, name, display_name FROM users ORDER BY id")).all()
    for account_id, name, display_name in accounts:
        label = display_name or name
        base = clean_segment(label, "vault")
        folder, counter = base, 1
        while folded(folder) in taken:
            counter += 1
            suffix = f" {counter}"
            folder = base[: 48 - len(suffix)].rstrip(" .") + suffix
        taken.add(folded(folder))
        created = connection.execute(
            text("INSERT INTO vaults (name, folder, icon, personal_of, created_at, created_by) "
                 "VALUES (:name, :folder, 'user', :uid, :now, :uid)"),
            {"name": label, "folder": folder, "uid": account_id, "now": now},
        )
        connection.execute(
            text("INSERT INTO vault_members (vault_id, user_id, \"right\") VALUES (:vault, :uid, 'manage')"),
            {"vault": created.lastrowid, "uid": account_id},
        )


def _step_v3(connection: Connection) -> None:
    """Receiving files: the pieces of an upload, what reading a file found (an error, a document it looks like) and
    the fingerprint of the first page."""
    for statement in (
        "ALTER TABLE documents ADD COLUMN duplicate_of INTEGER",
        "ALTER TABLE documents ADD COLUMN duplicate_kind VARCHAR(8) DEFAULT '' NOT NULL",
        "ALTER TABLE documents ADD COLUMN process_error VARCHAR(24) DEFAULT '' NOT NULL",
        "ALTER TABLE versions ADD COLUMN phash VARCHAR(256) DEFAULT '' NOT NULL",
        "CREATE INDEX ix_versions_sha256 ON versions (sha256)",
        (
            "CREATE TABLE uploads ( id VARCHAR(32) NOT NULL, user_id INTEGER NOT NULL, vault_id INTEGER NOT NULL, "
            "filename VARCHAR(200) NOT NULL, size INTEGER NOT NULL, sha256 VARCHAR(64) NOT NULL, "
            "received INTEGER NOT NULL, source VARCHAR(8) NOT NULL, state VARCHAR(10) NOT NULL, document_id INTEGER, "
            "created_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, "
            "FOREIGN KEY(vault_id) REFERENCES vaults (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_uploads_user ON uploads (user_id, state)",
    ):
        connection.exec_driver_sql(statement)


def _step_phone(connection: Connection) -> None:
    """The phone block: codes that pair a device once (a QR code, or OAuth 2 with PKCE), how each device was paired,
    and the API key an upload in pieces belongs to. Touches nothing but its own table and two added columns."""
    for statement in (
        "ALTER TABLE devices ADD COLUMN via VARCHAR(40) DEFAULT 'token' NOT NULL",
        "ALTER TABLE uploads ADD COLUMN api_key_id INTEGER",
        (
            "CREATE TABLE pairings ( id INTEGER NOT NULL, account_id INTEGER NOT NULL, kind VARCHAR(8) NOT NULL, "
            "code_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, "
            "used_at DATETIME, device_id INTEGER, client_id VARCHAR(64) DEFAULT '' NOT NULL, "
            "redirect_uri VARCHAR(300) DEFAULT '' NOT NULL, challenge VARCHAR(128) DEFAULT '' NOT NULL, "
            "device_name VARCHAR(80) DEFAULT '' NOT NULL, PRIMARY KEY (id), "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE, UNIQUE (code_hash), "
            "FOREIGN KEY(device_id) REFERENCES devices (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_pairings_account ON pairings (account_id, kind)",
    ):
        connection.exec_driver_sql(statement)


def _step_intake(connection: Connection) -> None:
    """Inputs: what came in through the intake folder or the mailbox, and the addresses people forward
    documents from. Only tables of its own; written out as they stood when the step was made."""
    for statement in (
        (
            "CREATE TABLE intake_items ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, document_id INTEGER, "
            "source VARCHAR(8) NOT NULL, \"key\" VARCHAR(600) NOT NULL, state VARCHAR(8) NOT NULL, "
            "sha256 VARCHAR(64) NOT NULL, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, "
            "message VARCHAR(64) NOT NULL, unknown BOOLEAN NOT NULL, detail JSON, at DATETIME NOT NULL, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_intake_items_document ON intake_items (document_id)",
        "CREATE UNIQUE INDEX uq_intake_items_mail ON intake_items (\"key\") WHERE source = 'mail'",
        "CREATE UNIQUE INDEX uq_intake_items_taken ON intake_items (source, \"key\") WHERE state = 'taken'",
        "CREATE INDEX ix_intake_items_message ON intake_items (message)",
        (
            "CREATE TABLE mail_senders ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, "
            "address VARCHAR(255) NOT NULL, address_key VARCHAR(255) NOT NULL, token_hash VARCHAR(64) NOT NULL, "
            "expires_at DATETIME, confirmed_at DATETIME, created_at DATETIME NOT NULL, "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_mail_senders_key ON mail_senders (address_key)",
        "CREATE UNIQUE INDEX uq_mail_senders_user_key ON mail_senders (user_id, address_key)",
    ):
        connection.exec_driver_sql(statement)


def _step_search(connection: Connection) -> None:
    """Text and search: the text of every version, the search index and what it holds per document. The index is
    filled by a job (``services/search_index.py``), queued here: the documents that are there are indexed right after
    the start, in short transactions, while the app already answers. Each document that was read gets a job ``text``
    that reads its text (``processing.read_text``)."""
    from datetime import UTC, datetime

    for statement in (
        (
            "CREATE TABLE version_texts ( version_id INTEGER NOT NULL, document_id INTEGER NOT NULL, "
            "text TEXT NOT NULL, pages INTEGER NOT NULL, ocr_pages INTEGER NOT NULL, languages VARCHAR(64) NOT NULL, "
            "digest VARCHAR(40) NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (version_id), "
            "FOREIGN KEY(version_id) REFERENCES versions (id) ON DELETE CASCADE, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_version_texts_document_id ON version_texts (document_id)",
        (
            "CREATE TABLE search_entries ( document_id INTEGER NOT NULL, seq INTEGER NOT NULL, "
            "digest VARCHAR(40) NOT NULL, PRIMARY KEY (document_id), "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(title, sender, text, notes, tags, scope, "
            "tokenize = 'unicode61 remove_diacritics 2', content = '', contentless_delete = 1)"
        ),
        (
            "CREATE VIRTUAL TABLE IF NOT EXISTS doc_tri USING fts5(title, sender, text, notes, tags, scope, "
            "tokenize = 'trigram remove_diacritics 1', content = '', contentless_delete = 1)"
        ),
        (
            "CREATE TRIGGER IF NOT EXISTS documents_search_gone AFTER DELETE ON documents BEGIN "
            "DELETE FROM doc_fts WHERE rowid = old.id; DELETE FROM doc_tri WHERE rowid = old.id; END"
        ),
    ):
        connection.exec_driver_sql(statement)
    now = datetime.now(UTC).replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S.%f")
    connection.execute(
        text("INSERT INTO jobs (kind, ref, payload, state, attempts, created_at, error) "
             "VALUES ('index', 0, NULL, 'queued', 0, :now, '')"),
        {"now": now},
    )
    # The documents read before there was text get it now, one job each (``processing.read_text``).
    connection.execute(
        text("INSERT INTO jobs (kind, ref, payload, state, attempts, created_at, error) "
             "SELECT 'text', d.id, NULL, 'queued', 0, :now, '' FROM documents d "
             "JOIN versions v ON v.document_id = d.id AND v.n = d.current_version "
             "WHERE d.status != 'processing' AND lower(v.original_path) NOT LIKE '%.xml' ORDER BY d.id"),
        {"now": now},
    )


def _step_paperless_export(connection: Connection) -> None:
    """The Paperless import and the export for the tax adviser: what was taken from a Paperless server, the ZIPs
    people asked for, and the links to them. Only tables of its own; written out as they stood when the step was
    made."""
    for statement in (
        (
            "CREATE TABLE paperless_items ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "
            "origin VARCHAR(64) NOT NULL, paperless_id INTEGER NOT NULL, document_id INTEGER, "
            "state VARCHAR(8) NOT NULL, reason VARCHAR(32) NOT NULL, inbox BOOLEAN NOT NULL, at DATETIME NOT NULL, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE SET NULL )"
        ),
        "CREATE UNIQUE INDEX uq_paperless_items_origin ON paperless_items (origin, paperless_id)",
        "CREATE INDEX ix_paperless_items_document ON paperless_items (document_id)",
        (
            "CREATE TABLE exports ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, "
            "state VARCHAR(10) NOT NULL, params JSON, vault_ids JSON, language VARCHAR(8) NOT NULL, "
            "documents INTEGER NOT NULL, size INTEGER NOT NULL, total INTEGER NOT NULL, file VARCHAR(80) NOT NULL, "
            "error VARCHAR(40) NOT NULL, created_at DATETIME NOT NULL, finished_at DATETIME, "
            "expires_at DATETIME NOT NULL, "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_exports_user ON exports (user_id, state)",
        (
            "CREATE TABLE export_links ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, export_id INTEGER NOT NULL, "
            "recipient VARCHAR(100) NOT NULL, token_hash VARCHAR(64) NOT NULL, token_enc VARCHAR(400) NOT NULL, "
            "until DATETIME NOT NULL, opened_count INTEGER NOT NULL, last_opened_at DATETIME, created_by INTEGER, "
            "created_at DATETIME NOT NULL, revoked_at DATETIME, "
            "FOREIGN KEY(export_id) REFERENCES exports (id) ON DELETE CASCADE, UNIQUE (token_hash), "
            "FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_export_links_export ON export_links (export_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_pagetools(connection: Connection) -> None:
    """Page tools: what a version is beyond its file (how it came about, whether it is read yet, its blank pages),
    and the document an upload in pieces becomes a new version of. Only a table and a column of its own."""
    for statement in (
        (
            "CREATE TABLE version_info ( version_id INTEGER NOT NULL, document_id INTEGER NOT NULL, "
            "origin VARCHAR(12) NOT NULL, from_n INTEGER, state VARCHAR(12) NOT NULL, error VARCHAR(24) NOT NULL, "
            "detail JSON, blanks JSON, split_dismissed BOOLEAN NOT NULL, PRIMARY KEY (version_id), "
            "FOREIGN KEY(version_id) REFERENCES versions (id) ON DELETE CASCADE, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_version_info_document ON version_info (document_id, state)",
        "ALTER TABLE uploads ADD COLUMN target_document_id INTEGER",
    ):
        connection.exec_driver_sql(statement)


def _step_sorting(connection: Connection) -> None:
    """Sorting documents in: the rules, the data of e-invoices, and the kinds of a vault. Tables of its own and the
    two columns of ``kinds``; written out as they stood when the step was made."""
    for statement in (
        (
            "CREATE TABLE rules ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, vault_id INTEGER, created_by INTEGER, "
            "position INTEGER NOT NULL, \"on\" BOOLEAN NOT NULL, hits INTEGER NOT NULL, last_hit_at DATETIME, "
            "\"when\" JSON NOT NULL, \"then\" JSON NOT NULL, created_at DATETIME NOT NULL, "
            "FOREIGN KEY(vault_id) REFERENCES vaults (id) ON DELETE CASCADE, "
            "FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_rules_vault ON rules (vault_id, position)",
        (
            "CREATE TABLE einvoices ( version_id INTEGER NOT NULL, document_id INTEGER NOT NULL, "
            "format VARCHAR(40) NOT NULL, number VARCHAR(100) NOT NULL, issued DATE, due DATE, "
            "seller VARCHAR(200) NOT NULL, seller_vat VARCHAR(40) NOT NULL, buyer VARCHAR(200) NOT NULL, "
            "buyer_ref VARCHAR(100) NOT NULL, iban VARCHAR(40) NOT NULL, currency VARCHAR(3) NOT NULL, net INTEGER, "
            "tax INTEGER, gross INTEGER, payable INTEGER, credit_note BOOLEAN NOT NULL, lines JSON, xml BLOB, "
            "created_at DATETIME NOT NULL, PRIMARY KEY (version_id), "
            "FOREIGN KEY(version_id) REFERENCES versions (id) ON DELETE CASCADE, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_einvoices_document_id ON einvoices (document_id)",
        # The kinds a vault makes for itself (the others, for the whole server, keep an empty vault).
        "ALTER TABLE kinds ADD COLUMN vault_id INTEGER REFERENCES vaults (id) ON DELETE CASCADE",
        "ALTER TABLE kinds ADD COLUMN created_by INTEGER REFERENCES users (id) ON DELETE SET NULL",
        "DROP INDEX uq_kinds_name_key",
        "CREATE UNIQUE INDEX uq_kinds_server ON kinds (name_key) WHERE vault_id IS NULL",
        "CREATE UNIQUE INDEX uq_kinds_vault ON kinds (vault_id, name_key) WHERE vault_id IS NOT NULL",
    ):
        connection.exec_driver_sql(statement)


def _step_files(connection: Connection) -> None:
    """Checking the files: the checksum of the searchable copy of a version, and what the last check of the files
    found for a document. Two added columns, nothing else. The search index is not touched (a backup leaves it out and
    builds it anew after a restore: ``models.SEARCH_STATEMENTS`` are run at every start)."""
    for statement in (
        "ALTER TABLE versions ADD COLUMN archive_sha256 VARCHAR(64) DEFAULT '' NOT NULL",
        "ALTER TABLE documents ADD COLUMN files_state VARCHAR(8) DEFAULT '' NOT NULL",
    ):
        connection.exec_driver_sql(statement)


def _step_deadlines(connection: Connection) -> None:
    """Deadlines (F1): a date of a document may be done (who, when), a contract knows its notice period, how long it
    renews by and the last day to cancel worked out from them, and the end it renewed from last (never twice from the
    same one), and the end its renewal counts from (``renew_anchor``). "Later" on a deadline, per person, in a table of
    its own. Columns added to ``document_dates`` and one table, nothing else; written out as they stood when the step
    was made."""
    for statement in (
        "ALTER TABLE document_dates ADD COLUMN notice_n INTEGER",
        "ALTER TABLE document_dates ADD COLUMN notice_unit VARCHAR(8)",
        "ALTER TABLE document_dates ADD COLUMN renew_months INTEGER",
        "ALTER TABLE document_dates ADD COLUMN notice_date DATE",
        "ALTER TABLE document_dates ADD COLUMN done_at DATETIME",
        "ALTER TABLE document_dates ADD COLUMN done_by INTEGER REFERENCES users (id) ON DELETE SET NULL",
        "ALTER TABLE document_dates ADD COLUMN renewed_from DATE",
        "ALTER TABLE document_dates ADD COLUMN renew_anchor DATE",
        # A contract that is there already counts its terms from the end it has now.
        "UPDATE document_dates SET renew_anchor = date WHERE kind = 'contract_end'",
        (
            "CREATE TABLE deadline_snoozes ( id INTEGER NOT NULL, date_id INTEGER NOT NULL, user_id INTEGER NOT NULL, "
            "until DATE NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "CONSTRAINT uq_deadline_snoozes UNIQUE (date_id, user_id), "
            "FOREIGN KEY(date_id) REFERENCES document_dates (id) ON DELETE CASCADE, "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_deadline_snoozes_user_id ON deadline_snoozes (user_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_keeping(connection: Connection) -> None:
    """Keeping documents (F3): how long the documents of a kind are kept, whether that was set for new documents only,
    and the mark on a dated term that a person set it (a ``keep_until`` worked out from the kind has none). Three added
    columns with a default, nothing else."""
    for statement in (
        "ALTER TABLE kinds ADD COLUMN keep_years INTEGER",
        "ALTER TABLE kinds ADD COLUMN keep_new_only BOOLEAN DEFAULT 0 NOT NULL",
        "ALTER TABLE document_dates ADD COLUMN manual BOOLEAN DEFAULT 0 NOT NULL",
        # Every keep_until there was came from a person: before this step nothing worked one out.
        "UPDATE document_dates SET manual = 1 WHERE kind = 'keep_until'",
    ):
        connection.exec_driver_sql(statement)


def _step_reminders(connection: Connection) -> None:
    """Reminders (F2): how each person wants to be reminded, the vaults a person muted, and every reminder that went
    (or is going) out, once per deadline, person, stage and day. Three tables, nothing else; written out as they stood
    when the step was made, so that the step moves to another number unchanged."""
    for statement in (
        (
            "CREATE TABLE reminder_settings ( user_id INTEGER NOT NULL, rhythm VARCHAR(8) NOT NULL, "
            "push BOOLEAN NOT NULL, mail BOOLEAN NOT NULL, lead_due INTEGER NOT NULL, lead_cancel INTEGER NOT NULL, "
            "lead_warranty INTEGER NOT NULL, same_day BOOLEAN NOT NULL, muted_shared BOOLEAN NOT NULL, "
            "updated_at DATETIME NOT NULL, PRIMARY KEY (user_id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE TABLE reminder_mutes ( id INTEGER NOT NULL, user_id INTEGER NOT NULL, vault_id INTEGER NOT NULL, "
            "created_at DATETIME NOT NULL, PRIMARY KEY (id), CONSTRAINT uq_reminder_mutes UNIQUE (user_id, vault_id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, "
            "FOREIGN KEY(vault_id) REFERENCES vaults (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_reminder_mutes_vault_id ON reminder_mutes (vault_id)",
        (
            "CREATE TABLE reminders_sent ( id INTEGER NOT NULL, user_id INTEGER NOT NULL, date_id INTEGER, "
            "stage VARCHAR(8) NOT NULL, day DATE NOT NULL, sent_day DATE NOT NULL, sent_at DATETIME NOT NULL, "
            "PRIMARY KEY (id), FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, "
            "FOREIGN KEY(date_id) REFERENCES document_dates (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE UNIQUE INDEX uq_reminders_sent_date ON reminders_sent (date_id, user_id, stage, day) "
            "WHERE date_id IS NOT NULL"
        ),
        "CREATE UNIQUE INDEX uq_reminders_sent_person ON reminders_sent (user_id, stage, day) WHERE date_id IS NULL",
        "CREATE INDEX ix_reminders_sent_user_day ON reminders_sent (user_id, sent_day)",
        # One mark per person that exists now: their first look after the update marks the leads already open as
        # reminded, so the update brings no flood for deadlines that were there before (``reminders._seed``).
        (
            "INSERT INTO reminders_sent (user_id, date_id, stage, day, sent_day, sent_at) "
            "SELECT id, NULL, 'seed', date('now'), date('now'), datetime('now') FROM users"
        ),
    ):
        connection.exec_driver_sql(statement)


def _step_auto_trash(connection: Connection) -> None:
    """Expired documents into the trash by themselves (D4): one switch per kind, off for every kind there is. One added
    column with a default, nothing else; written out as it stood when the step was made."""
    connection.exec_driver_sql("ALTER TABLE kinds ADD COLUMN auto_trash BOOLEAN DEFAULT 0 NOT NULL")


def _step_related(connection: Connection) -> None:
    """Goes with (N1): the numbers read from documents, what they were read from, the pairs of documents that go with
    each other and the proposals that were turned down. Four tables of its own, nothing else; written out as they stood
    when the step was made, so that the step moves to another number unchanged. The documents there are read once by a
    job ``numbers`` after the start (``services/numbers.py``), in small portions; nothing is proposed by itself."""
    from datetime import UTC, datetime

    for statement in (
        (
            "CREATE TABLE document_numbers ( id INTEGER NOT NULL, document_id INTEGER NOT NULL, "
            "kind VARCHAR(10) NOT NULL, value VARCHAR(64) NOT NULL, compare VARCHAR(64) NOT NULL, "
            "origin VARCHAR(8) NOT NULL, PRIMARY KEY (id), "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_document_numbers_compare ON document_numbers (kind, compare)",
        "CREATE INDEX ix_document_numbers_document ON document_numbers (document_id)",
        (
            "CREATE TABLE numbers_read ( document_id INTEGER NOT NULL, digest VARCHAR(40) NOT NULL, "
            "PRIMARY KEY (document_id), FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE TABLE related ( id INTEGER NOT NULL, low_id INTEGER NOT NULL, high_id INTEGER NOT NULL, "
            "created_by INTEGER, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "CONSTRAINT uq_related_pair UNIQUE (low_id, high_id), "
            "FOREIGN KEY(low_id) REFERENCES documents (id) ON DELETE CASCADE, "
            "FOREIGN KEY(high_id) REFERENCES documents (id) ON DELETE CASCADE, "
            "FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_related_high ON related (high_id)",
        (
            "CREATE TABLE related_dismissed ( id INTEGER NOT NULL, low_id INTEGER NOT NULL, high_id INTEGER NOT NULL, "
            "created_by INTEGER, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "CONSTRAINT uq_related_dismissed_pair UNIQUE (low_id, high_id), "
            "FOREIGN KEY(low_id) REFERENCES documents (id) ON DELETE CASCADE, "
            "FOREIGN KEY(high_id) REFERENCES documents (id) ON DELETE CASCADE, "
            "FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL )"
        ),
        "CREATE INDEX ix_related_dismissed_high ON related_dismissed (high_id)",
    ):
        connection.exec_driver_sql(statement)
    now = datetime.now(UTC).replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S.%f")
    # One job reads the numbers of every document there is, once, from the text it has (``numbers.run_job``).
    connection.execute(
        text("INSERT INTO jobs (kind, ref, payload, state, attempts, created_at, error) "
             "VALUES ('numbers', 0, '{\"after\": 0}', 'queued', 0, :now, '')"),
        {"now": now},
    )


def _step_saved_searches(connection: Connection) -> None:
    """Saved searches (A1): one table, a row per search a person keeps in the side bar. Nothing else; written out as it
    stood when the step was made, so that the step moves to another number unchanged."""
    for statement in (
        (
            "CREATE TABLE saved_searches ( id INTEGER NOT NULL, user_id INTEGER NOT NULL, name VARCHAR(60) NOT NULL, "
            "query VARCHAR(1200) NOT NULL, position INTEGER NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_saved_searches_user_id ON saved_searches (user_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_helpers(connection: Connection) -> None:
    """Small helpers (K1): the note of a vault on a sender, the sentence of a follow-up, and the documents each person
    pinned. Two added columns with a default and one table, nothing else; written out as they stood when the step was
    made, so that the step moves to another number unchanged."""
    for statement in (
        "ALTER TABLE senders ADD COLUMN memo VARCHAR(500) DEFAULT '' NOT NULL",
        "ALTER TABLE document_dates ADD COLUMN note VARCHAR(200) DEFAULT '' NOT NULL",
        (
            "CREATE TABLE pins ( id INTEGER NOT NULL, user_id INTEGER NOT NULL, document_id INTEGER NOT NULL, "
            "created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "CONSTRAINT uq_pins_user_document UNIQUE (user_id, document_id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_pins_document ON pins (document_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_link_documents(connection: Connection) -> None:
    """A link shows further documents (N2): one table, a row per document a link shows beside its own. Nothing else;
    written out as it stood when the step was made, so that the step moves to another number unchanged. No link there
    shows more than it did."""
    for statement in (
        (
            "CREATE TABLE link_documents ( id INTEGER NOT NULL, link_id INTEGER NOT NULL, "
            "document_id INTEGER NOT NULL, number INTEGER NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "CONSTRAINT uq_link_document UNIQUE (link_id, document_id), "
            "CONSTRAINT uq_link_document_number UNIQUE (link_id, number), "
            "FOREIGN KEY(link_id) REFERENCES links (id) ON DELETE CASCADE, "
            "FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_link_documents_document ON link_documents (document_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_pdf_passwords(connection: Connection) -> None:
    """Protected PDFs (P1): the passwords a person keeps, sealed (one table), and the mark on a version whose original
    is an encrypted PDF (one column with a default: every version there is was read from an original that was not).
    Nothing else; written out as it stood when the step was made, so that the step moves to another number unchanged."""
    for statement in (
        (
            "CREATE TABLE pdf_passwords ( id INTEGER NOT NULL, user_id INTEGER NOT NULL, name VARCHAR(60) NOT NULL, "
            "sealed TEXT NOT NULL, created_at DATETIME NOT NULL, last_matched_at DATETIME, PRIMARY KEY (id), "
            "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX ix_pdf_passwords_user_id ON pdf_passwords (user_id)",
        "ALTER TABLE versions ADD COLUMN original_protected VARCHAR(10) DEFAULT '' NOT NULL",
    ):
        connection.exec_driver_sql(statement)


def _step_upload_requests(connection: Connection) -> None:
    """Upload requests (U1): one table, a row per address a person gave out for files from somebody without an account.
    Nothing else; written out as it stood when the step was made, so that the step moves to another number unchanged.
    No request exists before it, so nothing comes to life."""
    for statement in (
        (
            "CREATE TABLE upload_requests ( id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, "
            "name VARCHAR(100) NOT NULL, token_hash VARCHAR(64) NOT NULL, token_enc VARCHAR(400) NOT NULL, "
            "address VARCHAR(255) NOT NULL, until DATETIME NOT NULL, max_files INTEGER NOT NULL, "
            "received INTEGER NOT NULL, last_used_at DATETIME, told_at DATETIME, revoked_at DATETIME, "
            "created_at DATETIME NOT NULL, FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, "
            "UNIQUE (token_hash) )"
        ),
        "CREATE INDEX ix_upload_requests_user ON upload_requests (user_id)",
    ):
        connection.exec_driver_sql(statement)


def _step_reference(connection: Connection) -> None:
    """The reference of a document (issue #13): one column at the documents, and at the vaults what each calls it and
    whether it is hidden. Columns with a default only: every document there is has none, every vault shows the field
    under the interface's word. Written out as it stood when the step was made, so that the step moves to another
    number unchanged."""
    for statement in (
        "ALTER TABLE documents ADD COLUMN reference VARCHAR(100) DEFAULT '' NOT NULL",
        "ALTER TABLE vaults ADD COLUMN reference_name VARCHAR(40) DEFAULT '' NOT NULL",
        "ALTER TABLE vaults ADD COLUMN reference_hidden BOOLEAN DEFAULT 0 NOT NULL",
    ):
        connection.exec_driver_sql(statement)


def _step_share_mail(connection: Connection) -> None:
    """The mail of a share, per person (module teilen 0.1.3, decision 8): one column at the reminder settings, on for
    every row there is (nobody chose it before, and the mail went to everybody). A person without a row has it on as
    well. Written out as it stood when the step was made."""
    connection.exec_driver_sql("ALTER TABLE reminder_settings ADD COLUMN share_mail BOOLEAN DEFAULT 1 NOT NULL")


#: ``MIGRATIONS[n]`` brings a database from version ``n - 1`` to ``n``. Version 1 is the first schema; it has no step.
#: Later steps are written out as the tables stood then, not taken from the models, which move on.
MIGRATIONS: dict[int, Callable[[Connection], None]] = {
    2: _step_v2, 3: _step_v3, 4: _step_phone, 5: _step_intake, 6: _step_search,
    7: _step_paperless_export, 8: _step_pagetools,
    # Sorting documents in.
    9: _step_sorting,
    # Checking the files.
    10: _step_files,
    # F1, deadlines.
    11: _step_deadlines,
    # F3, keeping documents.
    12: _step_keeping,
    # F2, reminders.
    13: _step_reminders,
    # D4, expired documents into the trash by themselves.
    14: _step_auto_trash,
    # N1, goes with: numbers read from documents, pairs, proposals turned down.
    15: _step_related,
    # A1, saved searches.
    16: _step_saved_searches,
    # K1, small helpers: the note on a sender, the follow-up's sentence, pinned documents.
    17: _step_helpers,
    # N2, a link shows further documents.
    18: _step_link_documents,
    # P1, protected PDFs: the kept passwords and the mark on a version.
    19: _step_pdf_passwords,
    # U1, upload requests: files from somebody without an account into a person's inbox.
    20: _step_upload_requests,
    # Issue #13, the reference of a document and what each vault calls it.
    21: _step_reference,
    # teilen 0.1.3, the mail of a share on from the start and switched off per person.
    22: _step_share_mail,
}

def _has_column(connection: Connection, table: str, column: str) -> bool:
    # Read to the end: a statement left open would hold the file after the commit.
    return column in [row[1] for row in connection.exec_driver_sql(f'PRAGMA table_info("{table}")').all()]


def _additions_signin(connection: Connection) -> None:
    """1.1.0, the sign-in providers of the shared module (``services/oidc_store.py``): the list and the links as tables
    of their own, and the mark on a session that came in through a provider that checks the second factor. 1.0.1 reads
    neither and keeps working on the old settings and ``users.oidc_subject``, which the way back writes.

    Written out as the tables stood in 1.1.0, like a step, not taken from the models: the additions also run before
    the steps of a later version, and a step that changes these tables must find them as they were."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS oidc_providers ( id INTEGER NOT NULL, slug VARCHAR(40) NOT NULL, "
            "label VARCHAR(64) NOT NULL, issuer VARCHAR(500) NOT NULL, client_id VARCHAR(255) NOT NULL, "
            "client_secret_enc TEXT NOT NULL, scopes VARCHAR(500) NOT NULL, enabled BOOLEAN NOT NULL, "
            "auto_create BOOLEAN NOT NULL, trusts_second_factor BOOLEAN NOT NULL, managed VARCHAR(20) NOT NULL, "
            "position INTEGER NOT NULL, redirect_path VARCHAR(300) NOT NULL, "
            "registered_redirect VARCHAR(500) DEFAULT '' NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), "
            "UNIQUE (slug) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS oidc_links ( id INTEGER NOT NULL, provider_id INTEGER NOT NULL, "
            "subject VARCHAR(255) NOT NULL, account_id INTEGER NOT NULL, issuer VARCHAR(500) NOT NULL, "
            "email VARCHAR(320), created_at DATETIME NOT NULL, last_used_at DATETIME, PRIMARY KEY (id), "
            "UNIQUE (provider_id, subject), UNIQUE (provider_id, account_id), "
            "FOREIGN KEY(provider_id) REFERENCES oidc_providers (id) ON DELETE CASCADE, "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_oidc_links_account_id ON oidc_links (account_id)",
        "CREATE INDEX IF NOT EXISTS ix_oidc_links_provider_id ON oidc_links (provider_id)",
    ):
        connection.exec_driver_sql(statement)
    if not _has_column(connection, "auth_sessions", "second_factor_by_provider"):
        # With a default: 1.0.1 inserts sessions without naming the column.
        connection.exec_driver_sql(
            "ALTER TABLE auth_sessions ADD COLUMN second_factor_by_provider BOOLEAN DEFAULT 0 NOT NULL"
        )


#: The columns the shared account module added to tables of 1.12.0, in the order the models hold them (last in each
#: table), each with the default that describes 1.12.0: every address of 1.12.0 counts, nothing else is set.
KONTEN_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("users", "email_counts", "BOOLEAN DEFAULT 1 NOT NULL"),
    ("users", "avatar_source", "VARCHAR(16) DEFAULT '' NOT NULL"),
    ("users", "offered_email", "VARCHAR(255) DEFAULT '' NOT NULL"),
    ("users", "offered_email_provider", "VARCHAR(80) DEFAULT '' NOT NULL"),
    ("users", "declined_email", "VARCHAR(255) DEFAULT '' NOT NULL"),
    ("users", "device_key", "VARCHAR(64) DEFAULT '' NOT NULL"),
    ("users", "totp_pending", "TEXT DEFAULT '' NOT NULL"),
    ("users", "totp_pending_until", "DATETIME"),
    ("users", "new_password_origin", "VARCHAR(16) DEFAULT '' NOT NULL"),
    ("users", "password_changed_at", "DATETIME"),
    ("invites", "display_name", "VARCHAR(80) DEFAULT '' NOT NULL"),
    ("invites", "mailed", "BOOLEAN DEFAULT 0 NOT NULL"),
    ("password_resets", "origin", "VARCHAR(16) DEFAULT 'self' NOT NULL"),
    # The shared post module 1.1.0: the app's name for one mail (``Letter.key``), taken into the outbox only once.
    ("mail_outbox", "letter_key", "VARCHAR(120)"),
    # konten 1.1.0 (the settings): deleting with 30 days to bring back, a storage limit per account, the handover of
    # the documents chosen at the deletion. Empty for every account of before: nobody deleted, no limit.
    ("users", "deleted_at", "DATETIME"),
    ("users", "storage_limit", "BIGINT"),
    ("users", "leaving", "JSON"),
    # konten 1.2.0: the language of the browser an account was last seen with, for its mails while it chose none.
    # Empty for every account of before: their mails speak the operator's language, as they did.
    ("users", "browser_language", "VARCHAR(16) DEFAULT '' NOT NULL"),
)


def _additions_konten(connection: Connection) -> None:
    """1.13.0, the shared account module (``services/konten_store.py``) and the shared post module: former names,
    the claim of the setup, the counter of failures without an account, the outbox of system mail, and columns with a
    default at the accounts, invitations and links. 1.12.0 reads none of it and keeps working on the database.

    Written out as the tables stood in 1.13.0, like a step. A database that does not have them yet got a backup first
    (``_init``, the update's way back). Then what only adds: the indexes without regard to case (usernames unique,
    addresses not: 1.12.0 let two accounts hold one address), the links of 1.12.0 marked ``operator`` where an
    operator made them, and the operator's "Require a second factor" kept as it worked before: 1.12.0 asked it of
    everybody without a row in the settings; from now on a missing row means off, so a database with accounts and
    without the row gets it."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS former_names ( id INTEGER NOT NULL, account_id INTEGER, name VARCHAR(64) NOT "
            "NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), FOREIGN KEY(account_id) REFERENCES users (id) ON "
            "DELETE SET NULL )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_former_names_account_id ON former_names (account_id)",
        ("CREATE TABLE IF NOT EXISTS setup_claims ( id INTEGER NOT NULL, created_at DATETIME NOT NULL, "
         "PRIMARY KEY (id) )"),
        "CREATE TABLE IF NOT EXISTS failed_unknown ( id INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (id) )",
        (
            "CREATE TABLE IF NOT EXISTS mail_outbox ( id INTEGER NOT NULL, letter TEXT NOT NULL, "
            "created_at DATETIME NOT NULL, next_at DATETIME, attempts INTEGER NOT NULL, sent_at DATETIME, "
            "error VARCHAR(500) NOT NULL, PRIMARY KEY (id) )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_mail_outbox_next_at ON mail_outbox (next_at)",
    ):
        connection.exec_driver_sql(statement)
    first = not _has_column(connection, "users", "email_counts")
    for table, column, kind in KONTEN_COLUMNS:
        if not _has_column(connection, table, column):
            connection.exec_driver_sql(f'ALTER TABLE "{table}" ADD COLUMN {column} {kind}')
            if (table, column) == ("password_resets", "origin"):
                connection.exec_driver_sql(
                    "UPDATE password_resets SET origin = 'operator' WHERE created_by IS NOT NULL")
    # Expression indexes here, not in the models: SQLAlchemy cannot read them back and would make them twice.
    doubles = connection.exec_driver_sql(
        "SELECT lower(name) FROM users GROUP BY lower(name) HAVING count(*) > 1").first()
    if doubles is None:
        connection.exec_driver_sql("CREATE UNIQUE INDEX IF NOT EXISTS uq_users_name_lower ON users (lower(name))")
    else:
        logger.warning("Two accounts have names that differ only in case; the unique index waits until one is renamed")
    connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_users_email_lower ON users (lower(email))")
    connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_former_names_lower ON former_names (lower(name))")
    # Unique where set: two mails with the same key cannot both wait (several without a key can).
    connection.exec_driver_sql(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_outbox_letter_key ON mail_outbox (letter_key)")
    if not first:
        return
    accounts = connection.exec_driver_sql("SELECT count(*) FROM users").scalar() or 0
    row = connection.exec_driver_sql("SELECT 1 FROM settings WHERE key = 'two_factor_required'").first()
    if accounts and row is None:
        connection.exec_driver_sql("INSERT INTO settings (key, value) VALUES ('two_factor_required', 'true')")
        logger.info("The second factor stays required as before: the setting is written down")


def _additions_mcp(connection: Connection) -> None:
    """1.13.0, the shared MCP module (``services/mcp_store.py``, ``models_mcp.py``): MCP keys and connected programs,
    their clients, codes, spent tokens, rights per tool and the requests that wait for a yes. All new and empty; 1.12.0
    reads none of it. Written out as the tables stood in 1.13.0, like a step."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS mcp_keys ( id INTEGER NOT NULL, account_id INTEGER NOT NULL, "
            "name VARCHAR(100) NOT NULL, level VARCHAR(8) NOT NULL, token_hash VARCHAR(64), "
            "prefix VARCHAR(16) NOT NULL, "
            "created_at DATETIME NOT NULL, last_used_at DATETIME, expires_at DATETIME, blocked_at DATETIME, "
            "vault_ids JSON, extras JSON, client_id VARCHAR(64), refresh_hash VARCHAR(64), signed_in_at DATETIME, "
            "refreshed_at DATETIME, PRIMARY KEY (id), FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE, "
            "UNIQUE (token_hash) )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_mcp_keys_account_id ON mcp_keys (account_id)",
        "CREATE INDEX IF NOT EXISTS ix_mcp_keys_client_id ON mcp_keys (client_id)",
        "CREATE INDEX IF NOT EXISTS ix_mcp_keys_refresh_hash ON mcp_keys (refresh_hash)",
        (
            "CREATE TABLE IF NOT EXISTS mcp_clients ( id VARCHAR(64) NOT NULL, name VARCHAR(200) NOT NULL, "
            "redirect_uris JSON NOT NULL, created_at DATETIME NOT NULL, last_used_at DATETIME, PRIMARY KEY (id) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS mcp_codes ( code_hash VARCHAR(64) NOT NULL, client_id VARCHAR(64) NOT NULL, "
            "account_id INTEGER NOT NULL, redirect_uri VARCHAR(2048) NOT NULL, challenge VARCHAR(200) NOT NULL, "
            "level VARCHAR(8) NOT NULL, vault_ids JSON, extras JSON, expires_at DATETIME NOT NULL, "
            "resource VARCHAR(2048) NOT NULL, PRIMARY KEY (code_hash), "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS mcp_spent ( token_hash VARCHAR(64) NOT NULL, key_id INTEGER NOT NULL, "
            "spent_at DATETIME NOT NULL, PRIMARY KEY (token_hash) )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_mcp_spent_key_id ON mcp_spent (key_id)",
        (
            "CREATE TABLE IF NOT EXISTS mcp_tool_rights ( key_id INTEGER NOT NULL, tool VARCHAR(64) NOT NULL, "
            "value VARCHAR(8) NOT NULL, PRIMARY KEY (key_id, tool) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS mcp_requests ( id INTEGER NOT NULL, account_id INTEGER NOT NULL, "
            "key_id INTEGER NOT NULL, key_name VARCHAR(200) NOT NULL, tool VARCHAR(64) NOT NULL, "
            "arguments TEXT NOT NULL, "
            "digest VARCHAR(64) NOT NULL, status VARCHAR(16) NOT NULL, created_at DATETIME NOT NULL, "
            "expires_at DATETIME NOT NULL, decided_at DATETIME, decided_by VARCHAR(200) NOT NULL, result TEXT, "
            "summary VARCHAR(500) NOT NULL, dangerous BOOLEAN NOT NULL, PRIMARY KEY (id), "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_mcp_requests_account_id ON mcp_requests (account_id)",
    ):
        connection.exec_driver_sql(statement)


def _additions_ki(connection: Connection) -> None:
    """1.13.0, the shared AI module (``services/ki_store.py``, ``models_ki.py``): an account's own AI service and the
    lines of "Was ging hinaus". New and empty; the operator's service stays in ``settings``. Written out as the tables
    stood in 1.13.0, like a step."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS ai_own_access ( account_id INTEGER NOT NULL, api VARCHAR(16) NOT NULL, "
            "url VARCHAR(255) NOT NULL, model VARCHAR(200) NOT NULL, key_enc TEXT NOT NULL, "
            "updated_at DATETIME NOT NULL, PRIMARY KEY (account_id), "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS ai_events ( id INTEGER NOT NULL, account_id INTEGER NOT NULL, "
            "at DATETIME NOT NULL, task VARCHAR(40) NOT NULL, target VARCHAR(255) NOT NULL, "
            "model VARCHAR(200) NOT NULL, "
            "manual BOOLEAN NOT NULL, chars INTEGER NOT NULL, outcome VARCHAR(40) NOT NULL, sent TEXT NOT NULL, "
            "PRIMARY KEY (id), FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_ai_events_account_id ON ai_events (account_id)",
        "CREATE INDEX IF NOT EXISTS ix_ai_events_at ON ai_events (at)",
    ):
        connection.exec_driver_sql(statement)


def _additions_verbinden(connection: Connection) -> None:
    """1.13.0, the shared module verbinden (``services/verbinden_store.py``, ``models_verbinden.py``): connections with
    other nex apps, in the module's form. New and empty; written out as the tables stood in 1.13.0, like a step."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS vb_connections ( id TEXT NOT NULL, account_id INTEGER NOT NULL, "
            "partner TEXT NOT NULL, partner_base TEXT NOT NULL, partner_account TEXT NOT NULL, uses TEXT NOT NULL, "
            "grants TEXT NOT NULL, areas_granted TEXT, areas_used TEXT, held TEXT NOT NULL, "
            "issued_access_hash TEXT NOT NULL, issued_refresh_hash TEXT NOT NULL, issued_access_expires TEXT NOT NULL, "
            "created_at TEXT NOT NULL, used_at TEXT, ok_at TEXT, state TEXT NOT NULL, stale_since TEXT, problem TEXT, "
            "partner_version TEXT DEFAULT '' NOT NULL, PRIMARY KEY (id), UNIQUE (account_id, partner), "
            "UNIQUE (issued_access_hash), UNIQUE (issued_refresh_hash) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS vb_pending ( state_hash TEXT NOT NULL, account_id INTEGER, partner TEXT, "
            "partner_base TEXT, verifier TEXT, areas_granted TEXT, created_at TEXT, PRIMARY KEY (state_hash) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS vb_codes ( code_hash TEXT NOT NULL, account_id INTEGER, partner TEXT, "
            "partner_base TEXT, redirect_uri TEXT, challenge TEXT, areas_granted TEXT, expires_at TEXT, "
            "PRIMARY KEY (code_hash) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS vb_spent ( token_hash TEXT NOT NULL, connection_id TEXT, at INTEGER, "
            "PRIMARY KEY (token_hash) )"
        ),
        (
            "CREATE TABLE IF NOT EXISTS vb_waiting ( id INTEGER NOT NULL, account_id INTEGER, partner_base TEXT, "
            "token TEXT, since TEXT, PRIMARY KEY (id) )"
        ),
        # nexpaper's own (a task in nextasks from a document): the list used last per account.
        (
            "CREATE TABLE IF NOT EXISTS nextasks_lists_used ( account_id INTEGER NOT NULL, list_id TEXT NOT NULL, "
            "PRIMARY KEY (account_id) )"
        ),
    ):
        connection.exec_driver_sql(statement)


#: The columns the shared module geraete 0.1.0 added to ``devices`` and ``pairings`` (last in each table), all empty in
#: the rows of before: a device paired before keeps working as it was, a code of before as it was.
GERAETE_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("devices", "kind", "VARCHAR(16)"),
    ("devices", "model", "VARCHAR(80)"),
    ("devices", "system", "VARCHAR(80)"),
    ("devices", "app_version", "VARCHAR(40)"),
    ("devices", "push_ticket", "VARCHAR(500)"),
    ("devices", "push_key", "TEXT"),
    ("devices", "push_understands", "JSON"),
    ("devices", "push_kinds", "JSON"),
    ("pairings", "uid", "VARCHAR(32)"),
    ("pairings", "secret_hash", "VARCHAR(64)"),
    ("pairings", "state", "VARCHAR(200)"),
)


def _additions_geraete(connection: Connection) -> None:
    """1.13.0, the shared module geraete (``services/geraete_store.py``): what a device tells of itself (kind, model,
    system, version of the app), where its notifications go and which it wants, and at a pairing code the module's id
    and the hash of its secret. Only columns without a value; 1.12.0 reads none of them and keeps working."""
    for table, column, kind in GERAETE_COLUMNS:
        if not _has_column(connection, table, column):
            connection.exec_driver_sql(f'ALTER TABLE "{table}" ADD COLUMN {column} {kind}')
    connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_pairings_uid ON pairings (uid)")


def _additions_widgets(connection: Connection) -> None:
    """The widgets of the iPhone app (geraete 0.2.0, ``services/widget_push.py``): the ticket of a device's widgets. New
    and empty; 1.17.2 reads none of it. Written out as the table stood when it came, like a step."""
    for statement in (
        (
            "CREATE TABLE IF NOT EXISTS widget_push ( device_id INTEGER NOT NULL, account_id INTEGER NOT NULL, "
            "ticket VARCHAR(2000) NOT NULL, shown VARCHAR(64) DEFAULT '' NOT NULL, PRIMARY KEY (device_id), "
            "FOREIGN KEY(device_id) REFERENCES devices (id) ON DELETE CASCADE, "
            "FOREIGN KEY(account_id) REFERENCES users (id) ON DELETE CASCADE )"
        ),
        "CREATE INDEX IF NOT EXISTS ix_widget_push_account_id ON widget_push (account_id)",
    ):
        connection.exec_driver_sql(statement)


#: Made at every start when missing, without a new version (see the top of this file). Each is idempotent.
ADDITIONS: list[Callable[[Connection], None]] = [_additions_signin, _additions_konten, _additions_mcp, _additions_ki,
                                                 _additions_verbinden, _additions_geraete, _additions_widgets]

#: The schema the additions are made on: the one of 1.0.1. From there on they run before every step too, so that a
#: step of a later version finds their tables on a database 1.0.1 made (it would stop with "no such table" else).
ADDITIONS_ON = 10


# No pool with an upper bound: with the default pool the sixteenth concurrent request would block the event
# loop waiting for a connection. Opening a SQLite connection costs a fraction of a millisecond.
engine = create_engine(
    f"sqlite:///{_settings.database_path}",
    connect_args={"check_same_thread": False, "timeout": BUSY_SECONDS},
    poolclass=NullPool,
    # A failed statement names its values in the exception, and exceptions reach the log: never texts or hashes.
    hide_parameters=True,
)


def _wal(cursor: Any) -> None:
    """WAL mode, tried again while another connection holds the database: SQLite does not always wait by itself for
    a change of the journal mode."""
    deadline = time.monotonic() + BUSY_SECONDS
    while True:
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            return
        except sqlite3.OperationalError as exc:
            if ("locked" not in str(exc) and "busy" not in str(exc)) or time.monotonic() > deadline:
                raise
            time.sleep(0.05)


@event.listens_for(engine, "connect")
def _pragmas(dbapi_connection: Any, _record: Any) -> None:
    cursor = dbapi_connection.cursor()
    # The wait first: switching to WAL needs the database to itself for a moment, and two first starts on an empty
    # folder asked at the same time (one of them broke off with "database is locked").
    cursor.execute(f"PRAGMA busy_timeout={BUSY_SECONDS * 1000}")
    _wal(cursor)
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA synchronous=NORMAL")
    # What is deleted is overwritten, not left in free pages: a deleted token hash or secret must be gone from the file.
    cursor.execute("PRAGMA secure_delete=ON")
    cursor.close()
    # Case and accents aside, for a query that looks in titles: SQLite's own ``lower()`` folds ASCII letters only.
    dbapi_connection.create_function("search_key", 1, _search_key, deterministic=True)


def _search_key(value: Any) -> str | None:
    return search_key(value) if isinstance(value, str) else None


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


#: In ``Session.info``: the state of the request a session serves. ``require_account`` notes the paired device there
#: (``deps._device_account``), before or after the session is opened; ``services/changes.py`` reads it at the commit.
REQUEST = "nexpaper_request"


def get_db(request: Request) -> Iterator[Session]:
    with SessionLocal() as session:
        session.info[REQUEST] = request.state
        yield session


class SchemaTooNew(RuntimeError):
    """The database was written by a newer nexpaper; this one does not know its tables."""


def schema_version(connection: Connection) -> int:
    return int(connection.execute(text("PRAGMA user_version")).scalar() or 0)


def _set_version(connection: Connection, version: int) -> None:
    # PRAGMA takes no bound parameters; the value is an int from this module, never from outside.
    connection.execute(text(f"PRAGMA user_version = {int(version)}"))


def _schema_engine(url: Any = None) -> Engine:
    """An engine for changing the schema, on the same file. Python's sqlite3 opens no transaction before ``CREATE`` or
    ``ALTER`` and so commits each one at once; here every transaction begins with an explicit ``BEGIN``, so a step that
    breaks off leaves nothing behind (SQLAlchemy's recipe for pysqlite). Only for the schema: the everyday engine
    keeps the driver's way, which holds no read lock while a request only reads."""
    schema = create_engine(url or engine.url, poolclass=NullPool, connect_args={"timeout": BUSY_SECONDS})

    @event.listens_for(schema, "connect")
    def _no_driver_transactions(dbapi_connection: Any, _record: Any) -> None:
        dbapi_connection.isolation_level = None
        dbapi_connection.execute("PRAGMA foreign_keys=ON")
        dbapi_connection.execute("PRAGMA secure_delete=ON")
        dbapi_connection.execute(f"PRAGMA busy_timeout={BUSY_SECONDS * 1000}")

    @event.listens_for(schema, "begin")
    def _begin(connection: Connection) -> None:
        connection.exec_driver_sql("BEGIN IMMEDIATE")

    return schema


def _has_tables(connection: Connection) -> bool:
    found = connection.execute(text("SELECT count(*) FROM sqlite_master WHERE type = 'table'")).scalar()
    return bool(found)


def init_db() -> None:
    """Makes a new database, or brings an older one up to ``SCHEMA_VERSION``."""
    schema = _schema_engine()
    try:
        _init(schema)
    finally:
        schema.dispose()


def _init(schema: Engine, *, backup: bool = True) -> None:
    # Read under the write lock: of two processes starting at once, the second waits here and sees what the first did.
    with schema.begin() as connection:
        fresh = not _has_tables(connection)
        current = schema_version(connection)
        if fresh:
            # One transaction: a start that breaks off in between leaves no tables without a version behind.
            Base.metadata.create_all(connection)
            _set_version(connection, SCHEMA_VERSION)
    if fresh:
        logger.info("Database created schema=%s", SCHEMA_VERSION)
        # The indexes the models cannot hold (``_additions_konten``), on a new database as on an updated one.
        _run_additions(schema)
        return
    check_version(current)
    if current >= 6:
        # A backup leaves the search index out; its tables are made again (they cost nothing empty) and the job that
        # fills them is queued by ``jobs.recover``, which finds documents without an entry.
        from .models import SEARCH_STATEMENTS

        with schema.begin() as connection:
            for statement in SEARCH_STATEMENTS:
                connection.exec_driver_sql(statement)
    if current < SCHEMA_VERSION:
        if backup:
            # A schema change is the moment a backup is worth most: the way back if the new version goes wrong.
            from .services import backups

            backups.create(kind=backups.UPDATE, note=f"before schema {SCHEMA_VERSION}")
        for target in range(current + 1, SCHEMA_VERSION + 1):
            step = MIGRATIONS.get(target)
            if step is None:
                raise RuntimeError(f"No migration to schema {target}.")
            if target - 1 >= ADDITIONS_ON:
                _run_additions(schema)
            with schema.begin() as connection:
                # Read again under the lock: another process may have taken this step since the first read. A step
                # that is not idempotent (an added column, moved rows) must never run twice.
                if schema_version(connection) >= target:
                    continue
                step(connection)
                _set_version(connection, target)
            logger.info("Database migrated schema=%s", target)
    elif backup and _konten_missing(schema):
        # The first start with the shared account module: its additions change a database of 1.12.0 (only adding);
        # the backup is the way back to how it stood.
        from .services import backups

        backups.create(kind=backups.UPDATE, note="before the shared account module")
    _run_additions(schema)


def _konten_missing(schema: Engine) -> bool:
    """A column of the shared modules is not there yet (1.12.0, or a database of an earlier build of 1.13.0)."""
    with schema.connect() as connection:
        return any(not _has_column(connection, table, column)
                   for table, column, _kind in (*KONTEN_COLUMNS, *GERAETE_COLUMNS))


def _run_additions(schema: Engine) -> None:
    for addition in ADDITIONS:
        # Under the write lock, like a step; idempotent, so another process that did it first changes nothing here.
        with schema.begin() as connection:
            addition(connection)


class NotOurs(RuntimeError):
    """A database that is not a nexpaper database, or holds things nexpaper never made."""


_REFERENCE: tuple[dict[str, frozenset[str]], dict[str, str]] | None = None


def _squeezed(sql: object) -> str:
    """A statement as SQLite kept it, without the differences that mean nothing (spaces, line breaks, case)."""
    return " ".join(str(sql or "").split()).lower()


def _reference() -> tuple[dict[str, frozenset[str]], dict[str, str]]:
    """What a database of today holds, made the way a new one is: ``(tables with their columns, the statements of
    its triggers, views and virtual tables by name)``. Made once."""
    global _REFERENCE
    if _REFERENCE is None:
        reference = create_engine("sqlite://", poolclass=NullPool)
        # A memory database is gone with its connection: made and read on one.
        with reference.connect() as connection:
            Base.metadata.create_all(connection)
            names = [row[0] for row in
                     connection.exec_driver_sql("SELECT name FROM sqlite_master WHERE type = 'table'")]
            tables = {
                name: frozenset(row[1] for row in connection.exec_driver_sql(f'PRAGMA table_info("{name}")'))
                for name in names if not name.startswith("sqlite_")
            }
            code = {
                row[0]: _squeezed(row[1]) for row in connection.exec_driver_sql(
                    "SELECT name, sql FROM sqlite_master WHERE type IN ('trigger', 'view') "
                    "OR (type = 'table' AND sql LIKE 'CREATE VIRTUAL%')")
            }
        reference.dispose()
        _REFERENCE = (tables, code)
    return _REFERENCE


def _foreign_objects(plain: sqlite3.Connection) -> list[str]:
    """What the database holds that code of nexpaper did not make and that is more than data: triggers and views (they
    would run at every write of the app, and name anything), and virtual tables (a module of SQLite stands behind
    each one). One of ours by name counts only when its statement is ours, too: a trigger named like the one that keeps
    the search index, with another body, is the first thing somebody would try. Plain tables of data nexpaper does not
    know are not in the list: nothing reads them."""
    _tables, own = _reference()
    query = "SELECT name, type, sql FROM sqlite_master WHERE type IN ('trigger', 'view', 'table')"
    found = []
    for name, kind, sql in plain.execute(query):
        if kind == "table" and not str(sql or "").lstrip().upper().startswith("CREATE VIRTUAL"):
            continue
        if own.get(name) != _squeezed(sql):
            found.append(name)
    return found


def rehearse(path: Path) -> None:
    """The start, run on a copy of a database that is about to be restored: the steps that would bring it up to
    ``SCHEMA_VERSION`` and then a look whether it holds every table and column nexpaper needs. Raises when anything of
    it fails (a database that is not nexpaper's, one with a step that cannot run on it); the file is changed, so only
    ever hand it a scratch copy.

    Triggers, views and virtual tables that nexpaper does not make are refused before anything is done: a trigger would
    run at every write of the app, and the restore would give it the keys to everything.
    """
    uri = f"file:{path.as_posix()}?mode=ro"
    plain = sqlite3.connect(uri, uri=True)
    try:
        if _foreign_objects(plain):
            raise NotOurs("triggers, views or virtual tables that nexpaper did not make")
        if plain.execute("SELECT count(*) FROM sqlite_master WHERE type = 'table'").fetchone()[0] == 0:
            raise NotOurs("no tables")
    finally:
        plain.close()
    schema = _schema_engine(f"sqlite:///{path.as_posix()}")
    try:
        _init(schema, backup=False)
    finally:
        schema.dispose()
    plain = sqlite3.connect(uri, uri=True)
    try:
        for name, columns in _reference()[0].items():
            found = {row[1] for row in plain.execute(f'PRAGMA table_info("{name}")')}
            if not columns <= found:
                raise NotOurs("a table or a column is missing")
    finally:
        plain.close()


def check_version(version: int) -> None:
    """A schema this nexpaper can open: made by nexpaper (at least 1), and not by a newer one. ``SchemaTooNew`` else."""
    if version > SCHEMA_VERSION:
        raise SchemaTooNew(
            f"The database has schema {version}, this nexpaper knows up to {SCHEMA_VERSION}. "
            "Start the newer version again, or restore a backup made with this one."
        )
    if version < 1:
        raise SchemaTooNew("The database has no schema version. It was not made by nexpaper.")
