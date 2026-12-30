"""Run with python3 -m unittest discover -s deploy."""
import gzip
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().with_name("backup-neon.sh")


class BackupNeonTest(unittest.TestCase):
    def test_pg_dump_receives_password_through_private_file(self):
        for dump_exit in ("0", "7"):
            with self.subTest(dump_exit=dump_exit), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                pg_dump = root / "pg_dump"
                pg_dump.write_text(
                    r"""#!/usr/bin/env python3
import os
from pathlib import Path
import stat
import sys

assert sys.argv[1:] == [
    "postgresql://role%40name@ep.example/db%20name",
    "--format=plain", "--no-owner", "--no-privileges",
]
assert os.environ["PGSSLMODE"] == "require"
assert "DATABASE_URL" not in os.environ
assert "PGPASSWORD" not in os.environ
passfile = Path(os.environ["PGPASSFILE"])
assert stat.S_IMODE(passfile.stat().st_mode) == 0o600
assert passfile.read_bytes() == rb"*:*:*:*:fixture\:pass\\word@+" + b"\n"
print("-- PostgreSQL database dump complete")
sys.exit(int(os.environ["DUMP_EXIT"]))
"""
                )
                pg_dump.chmod(0o700)
                spool = root / "tmp"
                spool.mkdir()
                env = {
                    "PATH": f"{root}:{os.defpath}",
                    "DATABASE_URL": (
                        "postgresql+asyncpg://role%40name:fixture%3Apass%5Cword%40+"
                        "@ep-pooler.example/db%20name?sslmode=disable"
                    ),
                    "PGPASSWORD": "unrelated-fixture",
                    "TMPDIR": str(spool),
                    "DUMP_EXIT": dump_exit,
                }
                result = subprocess.run(
                    [str(SCRIPT), str(root / "out")], env=env, capture_output=True, timeout=10
                )
                self.assertEqual(result.returncode, int(dump_exit), result.stderr)
                self.assertEqual(list(spool.iterdir()), [])
                if dump_exit == "0":
                    (archive,) = (root / "out").glob("hearth_*.sql.gz")
                    self.assertEqual(
                        gzip.decompress(archive.read_bytes()),
                        b"-- PostgreSQL database dump complete\n",
                    )
