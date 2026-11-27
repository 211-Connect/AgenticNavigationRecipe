"""Follow-up questions: tap a choice, or answer in your own words."""

import pytest

from care_plan_api.followups import FollowUpError, parse, write_program


def test_a_question_with_no_choices_is_answered_in_own_words():
    program = 'root = FollowUps([q1], w)\nq1 = Question("What worries you most about next month?", [], false)\nw = OwnWords()'
    parsed = parse(program)
    assert parsed.questions[0].choices == []
    # Written again by code, it parses the same: the page reads exactly this.
    assert parse(write_program(parsed)).questions[0].stem == "What worries you most about next month?"


def test_one_choice_is_not_a_question():
    with pytest.raises(FollowUpError, match="no choices, or 2 to 5"):
        parse('root = FollowUps([q1], w)\nq1 = Question("Pick", [c1], false)\nc1 = Choice("Only", "only")\nw = OwnWords()')
