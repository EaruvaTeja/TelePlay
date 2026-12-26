"""Explicit schema migration (U4.6). Dry run by default.

Usage (from backend/, with the production environment loaded):
  python scripts/migrate_schema.py            # dry run: print what would change, change nothing
  python scripts/migrate_schema.py --apply    # apply, once, before deploying the release

Boot never changes the schema. It only logs what is still missing.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import database  # noqa: E402
from app.schema_migrations import plan_schema_steps  # noqa: E402


async def dry_run() -> int:
    async with database.engine.connect() as conn:
        steps = await plan_schema_steps(conn)
    if not steps:
        print("No schema changes needed.")
        return 0
    for step in steps:
        if step.sql is None:
            print(f"SKIP  {step.name}: {step.reason}")
        else:
            print(f"PLAN  {step.name}: {step.sql}")
    print("Dry run only. Re-run with --apply to change the database.")
    return 0


async def apply() -> int:
    applied = await database.create_schema()
    print("Applied:", ", ".join(applied) if applied else "nothing (already current)")
    remaining = await database.report_schema_drift()
    if remaining:
        print("Still pending:")
        for item in remaining:
            print("  -", item)
        return 1
    print("Schema is current.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="change the database (default is a dry run)")
    args = parser.parse_args()
    try:
        return asyncio.run(apply() if args.apply else dry_run())
    finally:
        asyncio.run(database.engine.dispose())


if __name__ == "__main__":
    sys.exit(main())
