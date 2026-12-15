"""Drift test for the frontend contract fixtures (W3.1.2).

The fixtures in web/src/lib/__tests__/fixtures/contract/ are generated from the
backend models by scripts/export_contract.py. This test regenerates them in
memory and fails if the committed files differ or if an unexpected file is
present. To fix a failure: run `python scripts/export_contract.py`, review the
diff, and commit it with the model change.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "export_contract.py"


def _load_exporter():
    spec = importlib.util.spec_from_file_location("export_contract", _SCRIPT)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


exporter = _load_exporter()


def test_committed_fixtures_match_models():
    stale = exporter.check()
    assert not stale, (
        "Contract fixtures are stale: "
        + ", ".join(stale)
        + ". Run `python scripts/export_contract.py` and review the diff."
    )


@pytest.mark.parametrize("name", sorted(exporter.build_fixtures()))
def test_each_fixture_is_valid_json_with_the_model_content(name: str):
    path = exporter.FIXTURE_DIR / f"{name}.json"
    assert path.exists(), f"missing fixture {name}.json"
    committed = json.loads(path.read_text(encoding="utf-8"))
    assert committed == exporter.build_fixtures()[name]


def test_device_limit_fixture_keeps_the_detail_envelope():
    body = exporter.build_fixtures()["playback-device-limit"]
    assert set(body) == {"detail"}
    assert body["detail"]["code"] == "DEVICE_LIMIT"
    assert isinstance(body["detail"]["active"], list)
