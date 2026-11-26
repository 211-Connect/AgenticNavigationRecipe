"""The page's types are generated from the agent's Pydantic models. Stale types fail here."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _exporter():
    spec = importlib.util.spec_from_file_location("export_ui_schema", ROOT / "scripts" / "export_ui_schema.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_schema_json_matches_the_pydantic_models():
    committed = (ROOT / "packages" / "ui-types" / "schema.json").read_text(encoding="utf-8")
    assert committed == _exporter().render(), "stale: run `make types`"


def test_the_generated_typescript_names_every_contract_type():
    schema = json.loads((ROOT / "packages" / "ui-types" / "schema.json").read_text(encoding="utf-8"))
    generated = (ROOT / "packages" / "ui-types" / "src" / "index.ts").read_text(encoding="utf-8")
    for name in schema["$defs"]:
        assert f"export interface {name} " in generated, f"{name} missing: run `make types`"
    # A field added to a model must reach the page too.
    for name, model in schema["$defs"].items():
        block = generated.split(f"export interface {name} ", 1)[1].split("\n}", 1)[0]
        for field in model.get("properties", {}):
            assert f"  {field}" in block, f"{name}.{field} missing: run `make types`"
