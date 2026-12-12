"""Verify and import a Qvorika SQLite snapshot or D1 SQL export into PostgreSQL."""
import argparse
import json
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import psycopg

from .core import DATABASE_URL, text_vector

TABLES = {
    "users": (
        "id name email password created registration_consent email_verified email_required",
        {"email_required": False},
    ),
    "sessions": ("digest owner expires", {}),
    "account_tokens": ("digest owner purpose expires", {}),
    "forms": (
        "id owner slug state content revision created updated published visibility show_results "
        "invitation_code moderated_at moderation_reason",
        {"visibility": "private", "show_results": True},
    ),
    "form_codes": ("form code label", {}),
    "attempts": (
        "id form guest revision started deadline view answers result submitted draft_version auto_submit "
        "invitation_code first_name last_name was_anonymous entry_code",
        {"draft_version": 0, "auto_submit": False, "was_anonymous": True},
    ),
    "feedback_messages": (
        "id message contact created reported_form category reviewed_at",
        {},
    ),
    "staff_actions": ("id actor ticket action reason created", {}),
    "ai_request_counts": ("hour route model outcome hits last_seen", {}),
}
FLAGS = {"email_required", "show_results", "auto_submit", "was_anonymous"}
TARGET_NAMES = {"ai_request_counts": "ai_events"}


def export_authorizer(action, name, argument, database, trigger):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and argument in {"load_extension", "readfile", "writefile", "eval", "fts3_tokenizer"}:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_PRAGMA and name.lower() not in {"foreign_keys", "defer_foreign_keys", "user_version"}:
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


@contextmanager
def open_snapshot(path):
    path = path.resolve(strict=True)
    if path.suffix.lower() == ".sql":
        with TemporaryDirectory(prefix="qvorika-import-") as directory:
            restored = Path(directory) / "snapshot.sqlite"
            with closing(sqlite3.connect(restored)) as db:
                db.execute("PRAGMA trusted_schema=OFF")
                db.set_authorizer(export_authorizer)
                db.executescript(path.read_text(encoding="utf-8-sig"))
                db.commit()
            with open_snapshot(restored) as source:
                yield source
        return
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as source:
        source.execute("PRAGMA trusted_schema=OFF")
        source.row_factory = sqlite3.Row
        source.execute("BEGIN")
        yield source


def insert_rows(source, destination, table, columns, defaults):
    target = TARGET_NAMES.get(table, table)
    names = ", ".join(columns)
    placeholders = ", ".join(["%s"] * len(columns))
    insert_names = names
    if table == "forms":
        insert_names += ", search_vector"
        placeholders += ", %s::vector"
    statement = f"INSERT INTO {target} ({insert_names}) VALUES ({placeholders}) RETURNING {names}"
    for entry in source.execute(f"SELECT * FROM {table}"):
        row = dict(entry)
        values = []
        for column in columns:
            value = row.get(column, defaults.get(column))
            if column in FLAGS:
                if value not in (0, 1):
                    raise ValueError(f"Invalid flag {column} in {table} snapshot.")
                value = bool(value)
            values.append(value)
        params = values
        if table == "forms":
            params = [*values, text_vector(json.loads(row["content"])["title"])]
        if destination.execute(statement, params).fetchone() != tuple(values):
            raise ValueError(f"Stored values differ from the snapshot in {table}.")


def import_snapshot(source_path, destination, *, dry_run=False):
    schema = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
    counts = {}
    with open_snapshot(source_path) as source:
        tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {"users", "forms", "attempts"}.issubset(tables):
            raise ValueError("The input database does not contain the Qvorika tables.")
        with destination.transaction(force_rollback=dry_run):
            destination.execute("SELECT pg_advisory_xact_lock(54782013)")
            destination.execute(schema)
            targets = ", ".join(TARGET_NAMES.get(table, table) for table in TABLES)
            destination.execute(f"LOCK TABLE {targets} IN SHARE ROW EXCLUSIVE MODE")
            for table in TABLES:
                target = TARGET_NAMES.get(table, table)
                filter_sql = " WHERE slug<>'demo' OR owner IS NOT NULL" if target == "forms" else ""
                if destination.execute(f"SELECT EXISTS(SELECT 1 FROM {target}{filter_sql})").fetchone()[0]:
                    raise ValueError("The destination database already contains project data.")
            # Startup may have inserted an unused built-in demo in the empty destination.
            destination.execute("DELETE FROM forms WHERE slug='demo' AND owner IS NULL")
            for table, (names, defaults) in TABLES.items():
                expected = source.execute(f"SELECT count(*) FROM {table}").fetchone()[0] if table in tables else 0
                if table in tables:
                    insert_rows(source, destination, table, names.split(), defaults)
                target = TARGET_NAMES.get(table, table)
                if destination.execute(f"SELECT count(*) FROM {target}").fetchone()[0] != expected:
                    raise ValueError(f"Row count differs from the snapshot in {table}.")
                counts[table] = expected
            completed = "SELECT count(*) FROM attempts WHERE submitted IS NOT NULL"
            counts["submitted_attempts"] = source.execute(completed).fetchone()[0]
            if destination.execute(completed).fetchone()[0] != counts["submitted_attempts"]:
                raise ValueError("Submitted attempt count differs from the snapshot.")
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="Local SQLite snapshot or D1 .sql export")
    parser.add_argument("--dry-run", action="store_true", help="Verify the full import and roll it back")
    args = parser.parse_args()
    try:
        with psycopg.connect(DATABASE_URL) as destination:
            counts = import_snapshot(args.snapshot, destination, dry_run=args.dry_run)
    except (OSError, sqlite3.Error, psycopg.Error, ValueError, TypeError, KeyError) as issue:
        parser.exit(1, f"Import rolled back ({type(issue).__name__}). Check the snapshot and destination.\n")
    for table, count in counts.items():
        print(f"{table}: {count}")
    if args.dry_run:
        print("Verified. No changes were committed.")


if __name__ == "__main__":
    main()
