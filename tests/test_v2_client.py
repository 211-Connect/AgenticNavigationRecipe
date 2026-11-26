"""Step 1: the V2 client. URL rules, both question shapes, errors. Recorded answers via respx."""

from __future__ import annotations

from urllib.parse import parse_qsl, urlsplit

import httpx
import pytest

from v2_client import (
    Question,
    SearchParams,
    SearchResponse,
    V2Client,
    V2Error,
    answer_changes,
    build_headers,
    build_search_url,
    canonical_type,
    emergency_question_of,
    group_by_matched_needs,
    hotlines_of,
    is_v2_body,
    is_weak_match,
    next_question_of,
    no_match_question_of,
    placement_of,
    total_of,
    visible_options,
    without_nx,
)

from .conftest import BASE_URL, TENANT, urls


def pairs(url: str) -> list[tuple[str, str]]:
    return parse_qsl(urlsplit(url).query)


# ---- request rules (ported from Norse v2-request.ts) ----


def test_tenant_and_locale_are_always_in_the_url_and_last():
    url = build_search_url(BASE_URL, TENANT, SearchParams(query="rent"), locale="es")
    assert url.startswith(f"{BASE_URL}/v2/search?")
    assert pairs(url) == [("query", "rent"), ("tenant_id", TENANT), ("locale", "es")]


def test_locale_defaults_to_en_and_a_missing_tenant_is_an_error():
    assert pairs(build_search_url(BASE_URL, TENANT, SearchParams()))[-1] == ("locale", "en")
    with pytest.raises(ValueError):
        build_search_url(BASE_URL, "", SearchParams(query="rent"))


def test_parameters_keep_one_order_and_empty_values_are_left_out():
    params = SearchParams(
        limit=10,
        clarify="never",
        urgency="U-1",
        passed_needs=("N-FOD-01",),
        needs=("N-HOU-02", "N-WRK-01"),
        query="  rent help  ",
        coords=(-122.33, 47.6),
    )
    assert pairs(build_search_url(BASE_URL, TENANT, params)) == [
        ("query", "rent help"),
        ("needs", "N-HOU-02,N-WRK-01"),
        ("passed_needs", "N-FOD-01"),
        ("urgency", "U-1"),
        ("clarify", "never"),
        ("coords", "-122.33,47.6"),
        ("limit", "10"),
        ("tenant_id", TENANT),
        ("locale", "en"),
    ]


def test_needs_never_carry_n_x():
    assert without_nx(["N-X", " N-HOU-02 ", "N-HOU-02", ""]) == ["N-HOU-02"]
    url = build_search_url(BASE_URL, TENANT, SearchParams(needs=("N-X",)))
    assert "needs" not in dict(pairs(url))


def test_only_the_key_goes_in_a_header():
    assert build_headers("secret") == {"x-api-key": "secret"}
    assert build_headers(None) == {}


# ---- the call ----


async def test_search_returns_the_url_and_the_parsed_answer(client, v2_mock):
    result = await client.search(
        SearchParams(
            query="rent assistance job search help veterans",
            needs=("N-HOU-02", "N-WRK-01"),
            urgency="U-3",
            clarify="never",
            limit=10,
        )
    )
    request = v2_mock.calls.last.request
    assert request.headers["x-api-key"] == "test-key"
    assert "x-tenant-id" not in request.headers and "accept-language" not in request.headers
    assert result.url == urls(v2_mock)[-1]
    assert "test-key" not in result.url
    assert total_of(result.response) == 37
    assert [n.source for n in result.response.intent.needs] == ["caller", "caller"]
    groups = group_by_matched_needs(result.response.hits, ["N-HOU-02", "N-WRK-01"])
    assert groups == ["all", "all", "some", "some", "some", "none"]


async def test_a_4xx_passes_through_and_a_5xx_is_a_502(fixtures):
    bad = fixtures["error_needs_nx"]
    replies = iter([httpx.Response(400, json=bad["body"]), httpx.Response(503, text="down")])
    http = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: next(replies)))
    client = V2Client(BASE_URL, TENANT, http=http)
    with pytest.raises(V2Error) as first:
        await client.search(SearchParams(query="x"))
    assert first.value.status == 400 and "N-X" in first.value.body["message"][0]
    with pytest.raises(V2Error) as second:
        await client.search(SearchParams(query="x"))
    assert second.value.status == 502


async def test_a_network_failure_is_a_502():
    def boom(request):
        raise httpx.ConnectError("no route")

    client = V2Client(BASE_URL, TENANT, http=httpx.AsyncClient(transport=httpx.MockTransport(boom)))
    with pytest.raises(V2Error) as error:
        await client.search(SearchParams(query="x"))
    assert error.value.status == 502


async def test_a_body_without_clarification_is_a_failed_call():
    http = httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, json={"search": {"hits": {"hits": []}}})
        )
    )
    with pytest.raises(V2Error):
        await V2Client(BASE_URL, TENANT, http=http).search(SearchParams(query="x"))
    assert not is_v2_body({"search": {"hits": {"hits": []}}})


async def test_pins(client):
    pins = await client.pins(SearchParams(query="WIC office"))
    assert (pins.total, pins.truncated, len(pins.pins)) == (2, False, 2)


# ---- both question shapes (ported from Norse v2-contract.ts) ----


def response_of(fixtures, name) -> SearchResponse:
    return SearchResponse.model_validate(fixtures[name]["body"])


def test_contract_v2_shape_reads_placement(fixtures):
    response = response_of(fixtures, "unsafe_check")
    question = emergency_question_of(response)
    assert question and canonical_type(question.type) == "emergency"
    assert placement_of(question) == "popup"
    assert [(h.label, h.number) for h in hotlines_of(question)] == [
        ("Suicide and Crisis Lifeline", "988"),
        ("Emergency", "911"),
    ]
    assert [o.value for o in question.options] == ["U-0", "U-1", "U-2"]


def test_legacy_shape_derives_placement_from_importance(fixtures):
    questions = response_of(fixtures, "legacy_shape").questions
    assert [canonical_type(q.type) for q in questions] == ["emergency", "urgency", "need"]
    assert [placement_of(q) for q in questions] == ["popup", "before_results", "with_results"]
    # Only a legacy question carries a fake "None of these" option; it is never drawn.
    assert [o.value for o in visible_options(questions[2])] == ["N-HOU-02"]


def test_weak_match_means_ask_never_no_help_exists(fixtures):
    response = response_of(fixtures, "nonsense_weak_match")
    assert is_weak_match(response) and total_of(response) == 0
    assert no_match_question_of(response).id == "no_match"
    assert [placement_of(q) for q in response.questions] == ["before_results", "before_results"]
    # The emergency question comes first; a skipped one lets the next question come.
    assert next_question_of(response).id == "emergency"
    assert next_question_of(response, asked=["emergency"]).id == "no_match"


def test_hotlines_are_exactly_what_v2_sent():
    question = Question(
        id="emergency", type="emergency", stem="?",
        hotlines=[{"label": " Crisis ", "number": " 988 "}, {"label": "", "number": "1"}, "junk",
                  {"label": "A", "number": "1"}, {"label": "B", "number": "2"},
                  {"label": "C", "number": "3"}, {"label": "D", "number": "4"}],
    )
    assert [h.number for h in hotlines_of(question)] == ["988", "1", "2", "3"]
    assert hotlines_of(Question(id="e", type="emergency", stem="?")) == []


def test_an_answer_appends_each_option_to_its_own_parameter(fixtures):
    question = response_of(fixtures, "legacy_shape").questions[2]
    picked = answer_changes(question, ["N-HOU-02"], needs=["N-FOD-01"], passed_needs=[])
    assert picked.needs == ["N-FOD-01", "N-HOU-02"] and picked.urgency is None
    # Left unpicked, a need option joins passed_needs, so V2 does not offer it again.
    skipped = answer_changes(question, [], needs=[], passed_needs=[])
    assert "N-HOU-02" in skipped.passed_needs


def test_no_match_options_are_guesses_and_a_skipped_urgency_is_u_x(fixtures):
    no_match = no_match_question_of(response_of(fixtures, "nonsense_weak_match"))
    answer = answer_changes(no_match, ["N-FOD-01"], needs=[], passed_needs=[])
    assert answer.needs == ["N-FOD-01"] and answer.passed_needs is None
    urgency = response_of(fixtures, "legacy_shape").questions[1]
    assert answer_changes(urgency, [], [], []).urgency == "U-X"
    assert answer_changes(urgency, ["U-1"], [], []).urgency == "U-1"


# ---- Regions ----


@pytest.mark.parametrize("text, wanted", [
    ("King County, Washington", ("King County", "WA")),
    ("king county washington", ("king county", "WA")),
    ("Spokane, wa", ("Spokane", "WA")),
    ("Kansas City MO", ("Kansas City", "MO")),
    ("Charleston, West Virginia", ("Charleston", "WV")),
    ("Washington", ("Washington", None)),
    ("food near me", ("food near me", None)),
    ("King County", ("King County", None)),
])
def test_a_spelled_out_state_becomes_the_states_bias(text, wanted):
    from v2_client import split_state

    assert split_state(text) == wanted


def test_a_zip_code_on_its_own_is_read_as_one():
    from v2_client import zip_of

    assert zip_of(" 98101 ") == "98101" and zip_of("98101-1234") == "98101"
    assert zip_of("near 98101") is None and zip_of("9810") is None


async def test_region_lookup_and_outline_take_the_v2_key_and_no_tenant(client, v2_mock):
    found = await client.regions("King County", limit=5)
    assert [r.id for r in found.items][:2] == ["county:48269", "county:53033"]
    region = await client.region("county:53033")
    assert region.geometry["type"] == "Polygon" and region.attribution.text.startswith("County data")
    request = v2_mock.calls.last.request
    assert request.url.path.endswith("/v1/internal/regions/county:53033")
    assert request.headers["x-api-key"] == "test-key" and request.headers["x-api-version"] == "1"
    assert "tenant_id" not in str(request.url) and "x-tenant-id" not in request.headers
