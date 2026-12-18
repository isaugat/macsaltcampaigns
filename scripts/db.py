#!/usr/bin/env python3
"""Manage the local SQLite copy of the Cloudflare D1 schema."""

import argparse
import hashlib
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"
DEFAULT_DB = ROOT / "data" / "dev.sqlite"


def migrations():
    return sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))


def connect(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA busy_timeout = 5000")
    db.execute(
        "CREATE TABLE IF NOT EXISTS local_schema_migrations ("
        "name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL DEFAULT (unixepoch()))"
    )
    return db


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("migrate", "status", "check"))
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = parser.parse_args()
    db = connect(args.db)
    applied = dict(db.execute("SELECT name, sha256 FROM local_schema_migrations"))
    files = migrations()
    if not files:
        parser.error("No migrations found")

    for file in files:
        sql = file.read_text()
        checksum = hashlib.sha256(sql.encode()).hexdigest()
        if file.name in applied:
            if applied[file.name] != checksum:
                parser.error(f"{file.name} changed after being applied; create a new migration")
            if args.command == "status":
                print(f"applied  {file.name}")
        elif args.command == "migrate":
            # The SQL migration and its local tracking row succeed or fail together.
            db.executescript(
                "BEGIN IMMEDIATE;\n"
                + sql
                + "\nINSERT INTO local_schema_migrations(name, sha256) VALUES ('"
                + file.name
                + "', '"
                + checksum
                + "');\nCOMMIT;"
            )
            print(f"applied  {file.name}")
        elif args.command == "status":
            print(f"pending  {file.name}")

    unknown = set(applied) - {file.name for file in files}
    if unknown:
        parser.error("Applied migrations missing from disk: " + ", ".join(sorted(unknown)))
    if args.command == "check":
        pending = [file.name for file in files if file.name not in applied]
        if pending:
            parser.error("Pending migrations: " + ", ".join(pending))
        errors = list(db.execute("PRAGMA foreign_key_check"))
        integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
        if errors or integrity != "ok":
            parser.error(f"Database invalid: foreign keys={errors}, integrity={integrity}")
        print(f"OK: integrity and foreign keys ({args.db})")
    db.close()


if __name__ == "__main__":
    main()
