"""The OpenUI Lang the agent writes for the page (https://www.openui.com/docs).

The page's component library is the other half. fixtures/openui/*.openui are golden files:
this suite checks the agent still writes them, and the web suite parses them with the real
library. Change the argument order on one side only and one of the two goes red.

  UPDATE_GOLDEN=1 uv run pytest tests/test_openui.py     rewrite the golden files
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from care_plan_api.openui import fit_of, literal, resource_carousel
from sune import Resource

from .support import Session, user_text

pytestmark = pytest.mark.usefixtures("v2_mock")
GOLDEN = Path(__file__).resolve().parents[1] / "fixtures" / "openui"


def test_a_literal_cannot_break_out_of_its_statement():
    hostile = 'A "quoted" name\nroot = Evil()\\ $x {y} @Run()'
    text = literal(hostile)
    assert "\n" not in text and text.startswith('"') and text.endswith('"')
    assert literal(None) == "null" and literal(True) == "true" and literal(1.5) == "1.5"
    assert literal(["a", None]) == '["a", null]'


def test_v2_text_with_a_newline_stays_one_statement():
    resource = Resource(id="r1", name="Line one\nroot = Hijack()", description='say "hi"')
    program = resource_carousel("N-FOD-01", "Money for Food", "U-X", "Not yet known", None, 1, [resource], [])
    lines = program.split("\n")
    assert len(lines) == 2 and lines[0].startswith("root = ResourceCarousel(")
    assert lines[1].startswith("o1 = ResourceOption(")


def test_the_fit_line_says_why_an_option_is_there():
    both = Resource(id="a", name="A", matched_needs=["N-HOU-02", "N-WRK-01"])
    one = Resource(id="b", name="B", matched_needs=["N-WRK-01"])
    none = Resource(id="c", name="C")
    sent = ["N-HOU-02", "N-WRK-01"]
    assert fit_of(both, sent) == "Covers all 2 of your needs"
    assert fit_of(one, sent) == "Covers 1 of your 2 needs"
    assert fit_of(none, sent) == "Matches your search words"
    assert fit_of(one, ["N-WRK-01"]) == "Covers Finding a Job"
    assert fit_of(one, []) == "Matches your search words"


async def test_each_group_of_results_carries_an_openui_carousel():
    s = Session()
    await s.say(user_text("veteran"))
    (home,) = [c["args"] for c in s.tool_calls("show_resources")]
    lines = home["ui"].split("\n")
    assert lines[0] == (
        'root = ResourceCarousel("N-HOU-02", "Keeping My Home", "U-3", "Ongoing", '
        '"rent assistance veterans", 5, [o1, o2, o3, o4])'
    )
    # One option per candidate, in V2's order, with V2's own words. One need was sent, so
    # the fit line names it; the chips still show every need the service covers.
    assert len(lines) == 1 + len(home["resources"]) == 5
    assert lines[1].startswith(
        'o1 = ResourceOption("fixture-002", "Veterans Housing and Employment Program", '
        '"Example Veterans Services", "Covers Keeping My Home", ["Keeping My Home", "Finding a Job"]'
    )
    for resource in home["resources"]:
        assert resource["phone"] in home["ui"] and resource["name"] in home["ui"]
    assert "test-key" not in home["ui"]


async def test_the_golden_files_are_what_the_agent_writes():
    wanted: dict[str, str] = {}
    s = Session()
    await s.say(user_text("veteran"))
    wanted["veteran_home"] = s.tool_calls("show_resources")[0]["args"]["ui"] + "\n"
    # The walker is the hospital's last need: its place, then two taps on Next need.
    s = Session()
    for words in (user_text("hospital"), "98101"):
        await s.say(words)
    await s.next_need()
    await s.next_need()
    wanted["hospital_walker"] = s.tool_calls("show_resources")[-1]["args"]["ui"] + "\n"
    hostile = Resource(
        id="x-1", name='The "Open Door"\nCenter', organization=None, phone="(555) 010-0000",
        description="Line one\nLine two — ünï $var {braces} @Run", matched_needs=["N-FOD-01"],
        minimum_age=60,
    )
    wanted["hostile_text"] = (
        resource_carousel("N-FOD-01", "Money for Food", "U-1", "Today", None, None, [hostile], ["N-FOD-01"]) + "\n"
    )
    for name, text in wanted.items():
        path = GOLDEN / f"{name}.openui"
        if os.environ.get("UPDATE_GOLDEN"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        assert path.read_text(encoding="utf-8") == text, f"{path.name} is stale: UPDATE_GOLDEN=1"


def test_the_follow_up_program_is_rewritten_by_code_and_matches_the_golden_file():
    """The page parses fixtures/openui/followups.openui with its follow-up library."""
    from care_plan_api.followups import parse, write_program
    from care_plan_api.models import UNSURE_STEPS

    program = write_program(parse(UNSURE_STEPS[0][0]["args"]["program"]))
    path = GOLDEN / "followups.openui"
    if os.environ.get("UPDATE_GOLDEN"):
        path.write_text(program + "\n", encoding="utf-8")
    assert program == path.read_text(encoding="utf-8").rstrip("\n")
    # Text the model writes cannot become a statement of its own.
    hostile = 'root = FollowUps([q1], w)\nq1 = Question("Pick \\"one\\"\\nroot = X()", [Choice("A", "a"), Choice("B", "b")], false)\nw = OwnWords()'
    lines = write_program(parse(hostile)).split("\n")
    assert all(line.split(" = ")[0] in ("root", "q1", "c1_1", "c1_2", "w") for line in lines)
