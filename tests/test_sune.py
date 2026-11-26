"""Step 2: the pinned vocabulary, the tool schema and the query rules."""

from __future__ import annotations

from sune import (
    CarePlanUpdate,
    CodeDetail,
    NeedUpdate,
    build_query,
    care_plan_schema,
    care_plan_tool,
    catalogue_text,
    label_of,
    leaks_case_note,
    need_codes,
    needs,
    sanitize,
    vocabulary,
    words_for,
)


def test_the_pinned_list_is_16_tier_1_and_74_tier_2_codes():
    v = vocabulary()["needs"]
    assert (len(v["tier1"]), len(v["tier2"])) == (16, 74)
    assert len(set(need_codes())) == 90
    assert "N-X" not in needs()
    assert all(n["display"] and n["description"] for n in needs().values())
    assert all(n["code"].startswith(n["tier1"] + "-") for n in v["tier2"])


def test_labels_are_plain_words():
    assert label_of("N-HOU-02") == "Keeping My Home"
    assert label_of("U-1") == "Today"
    assert label_of("E-BAR-COST") == "Can't afford it"
    assert label_of("S-REL-CHILD") == "Adult child"


def test_the_tool_schema_closes_the_need_code_to_the_pinned_list():
    schema = care_plan_schema()
    assert schema["$defs"]["NeedUpdate"]["properties"]["code"]["enum"] == need_codes()
    tool = care_plan_tool()
    assert tool["function"]["name"] == "update_care_plan"
    assert "N-HOU-02: Keeping My Home" in catalogue_text()


def test_sanitize_drops_unknown_codes():
    update = CarePlanUpdate(
        needs=[NeedUpdate(code="N-HOU-02"), NeedUpdate(code="N-X"), NeedUpdate(code="N-NOPE")],
        characteristics=[CodeDetail(code="E-VET", value="Veteran"), CodeDetail(code="E-NOPE")],
        stance_direction="S-DIR-NOPE",
    )
    clean = sanitize(update)
    assert [n.code for n in clean.needs] == ["N-HOU-02"]
    assert [c.code for c in clean.characteristics] == ["E-VET"]
    assert clean.stance_direction is None


def test_codes_add_words_from_the_fixed_table_only():
    words = words_for(
        [
            CodeDetail(code="E-VET", value="Veteran"),
            CodeDetail(code="E-AGE", value="Older adult (60+)"),
            CodeDetail(code="E-AGE", value="Adult (25–59)"),
            CodeDetail(code="E-HH", value="Has minor children"),
            CodeDetail(code="E-LANG", value="es"),
        ],
        [CodeDetail(code="E-BAR-COST"), CodeDetail(code="E-BAR-ACCESS", detail="no car")],
        access_word="delivery",
    )
    assert words == ["veterans", "seniors", "families", "Spanish", "free", "delivery"]


def test_sensitive_codes_add_no_words():
    sensitive = [
        CodeDetail(code=c, value="anything")
        for c in ("E-IMM", "E-ID", "E-DIS", "E-PREG", "E-JUST", "E-INS")
    ]
    assert words_for(sensitive, []) == []


def test_a_query_is_cut_to_six_words_and_gets_the_table_words():
    query = build_query("emergency rent assistance for my family this month", "x", ["veterans"], [])
    assert query == "emergency rent assistance for my family veterans"


def test_a_query_that_repeats_a_case_note_is_replaced():
    notes = ["No shelters with a curfew"]
    assert leaks_case_note("shelters with a curfew", notes)
    assert not leaks_case_note("emergency shelter", notes)
    assert build_query("shelters with a curfew", "Lack of Safe Shelter", [], notes) == (
        "Lack of Safe Shelter"
    )
    assert build_query("", "Housing Instability", ["free"], []) == "Housing Instability free"


def test_a_table_word_the_query_already_has_is_not_added_twice():
    assert build_query("veteran rent assistance", "x", ["veterans", "free"], []) == (
        "veteran rent assistance free"
    )
