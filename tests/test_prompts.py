"""The agent prompt's rules that live traces showed the model needs spelled out."""

from care_plan_api.prompts import AGENT_PROMPT


def test_a_named_program_at_a_place_needs_only_the_place():
    # Seen live (LangSmith, 2026-11-27, twice): "Where is the WIC office?" drew "Who is the WIC
    # help for?" and "When do you need this?", which change nothing about where the office is.
    text = " ".join(AGENT_PROMPT.split())
    assert "A named program or office at a place" in text
    assert "do not ask who it is for or when" in text
