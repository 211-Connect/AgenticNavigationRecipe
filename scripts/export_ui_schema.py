#!/usr/bin/env python3
"""Export the JSON Schema of everything that goes inside the AG-UI events.

  uv run python scripts/export_ui_schema.py           write packages/ui-types/schema.json
  uv run python scripts/export_ui_schema.py --check   exit 1 when the file is stale

The page's TypeScript types are generated from this file (packages/ui-types/generate.mjs),
so the agent's Pydantic models stay the one source of truth.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from care_plan_api.contract import UiContract

OUT = Path(__file__).resolve().parents[1] / "packages" / "ui-types" / "schema.json"


def render() -> str:
    return json.dumps(UiContract.model_json_schema(), indent=2, sort_keys=True) + "\n"


def main() -> int:
    text = render()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print("packages/ui-types/schema.json is stale. Run: make types", file=sys.stderr)
            return 1
        return 0
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(OUT.parents[2])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
