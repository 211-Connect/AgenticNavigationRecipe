#!/usr/bin/env python3
"""Pin the SUNE v1 vocabulary into packages/sune/src/sune/vocabulary.json.

V2 has no /v2/needs route yet, so the demo ships the list. The source is
architecture-docs proposed-changes/sune/v1/sune_v1.py, the same file Norse-API's
scripts/generate-sune-needs.py reads. Codes follow that script: a Tier 2 code is
its Tier 1 code + "-" + a 2-digit counter in file order.

Usage (from the repo root):
  python3 scripts/pin_sune_vocabulary.py --arch-docs ../architecture-docs [--ref origin/main]

Reads the files at --ref with `git show`, so a dirty working tree is never pinned.
"""
import argparse
import json
import os
import subprocess
import tempfile

FILES = ["sune_v1.py", "draft-1-extract.json"]
BASE = "proposed-changes/sune/v1"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "packages", "sune", "src", "sune", "vocabulary.json")


def load(arch: str, ref: str) -> tuple[dict, str]:
    tmp = tempfile.mkdtemp(prefix="sune-v1-")
    for name in FILES:
        data = subprocess.check_output(["git", "-C", arch, "show", f"{ref}:{BASE}/{name}"])
        with open(os.path.join(tmp, name), "wb") as fh:
            fh.write(data)
    commit = subprocess.check_output(["git", "-C", arch, "rev-parse", ref]).decode().strip()
    ns = {"__file__": os.path.join(tmp, "sune_v1.py"), "__name__": "sune_v1"}
    with open(ns["__file__"]) as fh:
        exec(compile(fh.read(), ns["__file__"], "exec"), ns)  # noqa: S102 - trusted, first-party file
    return ns, commit


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch-docs", default=os.path.join(HERE, "..", "..", "architecture-docs"))
    ap.add_argument("--ref", default="origin/main")
    a = ap.parse_args()
    ns, commit = load(a.arch_docs, a.ref)

    tier1 = [
        {"code": code, "name": name, "display": display, "description": definition}
        for code, name, display, definition, *_ in ns["T1"]
    ]
    counter: dict[str, int] = {}
    tier2 = []
    for row in ns["N"]:
        i = counter.get(row["tier1"], 0) + 1
        counter[row["tier1"]] = i
        tier2.append(
            {
                "code": f'{row["tier1"]}-{i:02d}',
                "tier1": row["tier1"],
                "name": row["name"],
                "display": row["display"],
                "description": row["spoken"],
            }
        )
    codes = [n["code"] for n in tier1 + tier2]
    assert len(set(codes)) == len(codes), "duplicate need code"
    assert (len(tier1), len(tier2)) == (16, 74), (len(tier1), len(tier2))

    out = {
        "version": "v1",
        "source": f"architecture-docs {BASE}/sune_v1.py @ {commit}",
        "needs": {"tier1": tier1, "tier2": tier2},
        "urgency": [
            {"code": c, "label": label, "definition": definition, "example": example}
            for c, label, definition, example, *_ in ns["URGENCY"]
        ],
        "stance_direction": [
            {"code": c, "label": label, "definition": d, "example": e}
            for c, label, d, e in ns["STANCE_DIRECTION"]
        ],
        "stance_relationship": [
            {"code": c, "label": label, "definition": d, "example": e}
            for c, label, d, e in ns["STANCE_RELATIONSHIP"]
        ],
        "characteristics": [
            {"code": c, "label": label, "values": values}
            for c, label, values, *_ in ns["CHARACTERISTICS"]
        ],
        "barriers": [
            {"code": c, "label": label, "definition": d, "example": e}
            for c, label, d, e, *_ in ns["BARRIERS"]
        ],
    }
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(f"pinned {len(tier1)} tier-1 and {len(tier2)} tier-2 needs from {commit[:10]} -> {os.path.relpath(OUT)}")


if __name__ == "__main__":
    main()
