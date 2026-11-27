"""The agent prompt's rules that live traces showed the model needs spelled out."""

from care_plan_api.prompts import AGENT_PROMPT

TEXT = " ".join(AGENT_PROMPT.split())


def test_a_named_program_at_a_place_needs_only_the_place_before_the_results():
    # Seen live (LangSmith, 2026-11-27, twice): "Where is the WIC office?" drew "Who is the WIC
    # help for?" and "When do you need this?" before any office was found. Asked after the
    # list, as refining questions, "who is it for" is the right question (kids under 5: WIC).
    assert "needs only the place before the results" in TEXT
    assert "ask who it is for afterwards, in refine" in TEXT


def test_the_message_claims_nothing_before_a_search():
    # Seen live (LangSmith, 2026-11-27, twice): with no search run yet, the model said
    # "WIC offices are near you" and "Moving help is near you".
    assert "Before any search has found something, never say help is near the person" in TEXT


def test_refining_questions_narrow_first_then_broaden():
    assert "whenever you list services, write 1 to 3 questions that could find better help" in TEXT
    assert TEXT.lower().index("narrowing first") < TEXT.lower().index("then broadening")


def test_a_clear_request_is_searched_first():
    assert 'A clear request ("food bank", "WIC office") is searched at once: results first, then refine.' in TEXT


def test_a_narrowing_answer_can_change_the_kind_of_help():
    # "Food bank" for a grandfather over 70 who cannot get out, every week: home-delivered meals.
    assert "home-delivered meals (N-FOD-04) than a food bank, so correct the need with replaces" in TEXT


def test_a_question_can_be_answered_in_own_words():
    assert "or no choices (`[]`) when the answer is best in the person's own words" in TEXT


def test_broadening_follows_the_sune_map_and_answers_with_need_codes():
    assert "from the SUNE map in the notes: a need next door in the same category, more general help" in TEXT
    assert "A broadening Choice's value is that need's code" in TEXT
