import hashlib
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

import psycopg

from .core import DATABASE_URL, digest, domain, jsonify
from .migrate_sqlite import import_snapshot


def build_snapshot(path):
    with closing(sqlite3.connect(path)) as old, old:
        for migration in sorted((Path(__file__).resolve().parents[1] / "drizzle").glob("*.sql")):
            old.executescript(migration.read_text(encoding="utf-8"))
        salt = "a" * 64
        password = hashlib.pbkdf2_hmac("sha256", b"Existing fixture password 748!", salt.encode(), 100000).hex()
        old.execute("INSERT INTO users(id,name,email,password,created) VALUES (?,?,?,?,?)",
                    ("old-user", "Old account", "old@example.test", salt + ":" + password, 100))
        old.execute("INSERT INTO sessions VALUES (?,?,?)", (digest("a" * 64), "old-user", 4_000_000_000_000))
        old.execute("INSERT INTO account_tokens VALUES (?,?,?,?)", ("recovery-digest", "old-user", "reset", 4_000_000_000_000))
        form = domain("demoForm")
        for entry in (
            ("old-form", "old-user", "old-link", "closed", "private", "север"),
            ("old-demo", None, "demo", "published", "public", None),
        ):
            old.execute("""INSERT INTO forms(id,owner,slug,state,visibility,invitation_code,content,created,updated)
                           VALUES (?,?,?,?,?,?,?,?,?)""", (*entry, jsonify(form), 100, 100))
        old.execute("INSERT INTO form_codes VALUES (?,?,?)", ("old-form", "legacy", "Historical code"))
        questions = domain("publicQuestions", form)
        result = domain("grade", form, questions, {}, True)
        old.execute("""INSERT INTO attempts(id,form,guest,revision,started,view,result,submitted,entry_code)
                       VALUES (?,?,?,?,?,?,?,?,?)""",
                    ("old-answer", "old-form", "participant", 1, 100, jsonify(questions), jsonify(result), 101, "legacy"))
        old.execute("""INSERT INTO attempts(id,form,guest,revision,started,view,answers,draft_version)
                       VALUES (?,?,?,?,?,?,?,?)""",
                    ("demo-draft", "old-demo", digest("b" * 64), 1, 100, jsonify(questions), "{}", 17))
        old.execute("""INSERT INTO attempts(id,form,guest,revision,started,view,result,submitted)
                       VALUES (?,?,?,?,?,?,?,?)""",
                    ("demo-result", "old-demo", "demo-participant", 1, 100, jsonify(questions), jsonify(result), 102))
        old.executemany("""INSERT INTO feedback_messages(id,message,created,reported_form,category,reviewed_at)
                           VALUES (?,?,100,'deleted-form','appeal',101)""", [("ticket-a", "one"), ("ticket-b", "two")])
        old.execute("""INSERT INTO staff_actions(id,actor,ticket,action,created) VALUES (?,?,?,?,?)""",
                    ("action", "deleted-account", "ticket-a", "review", 101))
        old.execute("INSERT INTO ai_request_counts VALUES (?,?,?,?,?,?)", (0, "gemini", "fixture", "ok", 1, 101))


@unittest.skipUnless(os.environ.get("QVORIKA_TEST_DATABASE") == "1", "Requires an empty isolated PostgreSQL database")
class MigrationAcceptance(unittest.TestCase):
    def test_round_trip_and_protection(self):
        with tempfile.TemporaryDirectory() as directory:
            snapshot = Path(directory) / "fixture.sqlite"
            build_snapshot(snapshot)
            sql = snapshot.with_suffix(".sql")
            with closing(sqlite3.connect(snapshot)) as source:
                sql.write_text("PRAGMA defer_foreign_keys=TRUE;\n" + "\n".join(source.iterdump()), encoding="utf-8")
            with psycopg.connect(DATABASE_URL) as conn:
                counts = import_snapshot(snapshot, conn, dry_run=True)
                self.assertIsNone(conn.execute("SELECT to_regclass('users')").fetchone()[0])
                self.assertEqual(import_snapshot(sql, conn), counts)
                self.assertEqual([counts[key] for key in ("users", "forms", "attempts", "submitted_attempts")], [1, 2, 3, 2])
                self.assertEqual(conn.execute("SELECT slug,invitation_code FROM forms WHERE id='old-form'").fetchone(),
                                 ("old-link", "север"))
                self.assertEqual(conn.execute("SELECT draft_version FROM attempts WHERE id='demo-draft'").fetchone(), (17,))
                self.assertEqual(conn.execute("SELECT count(*) FROM feedback_messages WHERE contact IS NULL").fetchone(), (2,))
                self.assertEqual(conn.execute("SELECT hits FROM ai_events").fetchone(), (1,))
                with self.assertRaisesRegex(ValueError, "already contains"):
                    import_snapshot(snapshot, conn)
                self.assertEqual(conn.execute("SELECT count(*) FROM attempts").fetchone(), (3,))
