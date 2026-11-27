"""Small client for the Connect211 V2 Search API. Copy this package into your own stack."""

from .client import SearchResult, V2Client, V2Error
from .contract import (
    NO_MATCH_ID,
    Answer,
    Hit,
    Hotline,
    Intent,
    Option,
    PinsResponse,
    Question,
    SearchResponse,
    answer_changes,
    canonical_type,
    emergency_question_of,
    group_by_matched_needs,
    hotlines_of,
    is_legacy_question,
    is_v2_body,
    is_weak_match,
    next_question_of,
    no_match_question_of,
    placement_of,
    total_of,
    visible_options,
)
from .regions import (
    REGION_ID,
    RegionDetail,
    RegionSearch,
    RegionSummary,
    is_region_id,
    region_url,
    regions_url,
    split_state,
    zip_of,
)
from .resources import (
    BATCH_LIMIT,
    ResourceBatch,
    ResourceRecord,
    batch_url,
    resource_url,
)
from .request import (
    DEFAULT_LOCALE,
    V2_FORWARD,
    SearchParams,
    build_headers,
    build_search_url,
    without_nx,
)

__all__ = [
    "DEFAULT_LOCALE", "NO_MATCH_ID", "V2_FORWARD", "Answer", "Hit", "Hotline", "Intent",
    "Option", "PinsResponse", "Question", "SearchParams", "SearchResponse", "SearchResult",
    "V2Client", "V2Error", "answer_changes", "build_headers", "build_search_url",
    "canonical_type", "emergency_question_of", "group_by_matched_needs", "hotlines_of",
    "is_legacy_question", "is_v2_body", "is_weak_match", "next_question_of",
    "no_match_question_of", "placement_of", "total_of", "visible_options", "without_nx",
    "REGION_ID", "RegionDetail", "RegionSearch", "RegionSummary", "is_region_id", "region_url",
    "regions_url", "split_state", "zip_of",
    "BATCH_LIMIT", "ResourceBatch", "ResourceRecord", "batch_url", "resource_url",
]
