"""Build the `GET /v2/search` request.

Ported from Norse `v2-request.ts` (Lucas, Norse-API PR #331). The rules:

* Tenant and language travel in the URL only (`tenant_id`, `locale`), always both and always
  last. v2 does not read `x-tenant-id` or `accept-language`, so a copied URL alone reproduces
  the exact search.
* Only the API key goes in a header (`x-api-key`).
* `needs` never carries `N-X` ("not yet known"): the route answers 400 for it.
* An empty value is left out, never sent as `key=`.
"""

from __future__ import annotations

from typing import Literal
from urllib.parse import urlencode

from pydantic import BaseModel, ConfigDict, Field

Urgency = Literal["U-0", "U-1", "U-2", "U-3", "U-4", "U-X"]
Clarify = Literal["auto", "never"]
Sort = Literal["relevance", "distance", "name", "organization"]

DEFAULT_LOCALE = "en"

#: The order the parameters are written in. `tenant_id` and `locale` follow, always.
V2_FORWARD = (
    "query",
    "needs",
    "passed_needs",
    "urgency",
    "clarify",
    "coords",
    "region",
    "distance",
    "taxonomy",
    "page",
    "sort",
    "limit",
)


def without_nx(codes: list[str] | tuple[str, ...] | None) -> list[str]:
    """Trimmed, de-duplicated need codes in the order given, without `N-X`."""
    kept: list[str] = []
    for code in codes or ():
        code = code.strip()
        if code and code != "N-X" and code not in kept:
            kept.append(code)
    return kept


class SearchParams(BaseModel):
    """The caller's side of one search. Every field is optional; see docs/v2-search.md."""

    model_config = ConfigDict(frozen=True)

    #: Free text, at most 500 characters. Classification and the emergency check read it.
    query: str | None = None
    #: Confirmed need codes. They boost and order results; they never filter.
    needs: tuple[str, ...] = ()
    #: Need codes the person declined. V2 never offers them again.
    passed_needs: tuple[str, ...] = ()
    #: One urgency per call. `U-X` counts as absent on the server.
    urgency: Urgency | None = None
    #: `never` keeps only the emergency question.
    clarify: Clarify | None = None
    #: (longitude, latitude), the order the API takes.
    coords: tuple[float, float] | None = None
    #: Region ids such as `county:53077` or `zip:98101`. Takes precedence over `coords`.
    region: tuple[str, ...] = ()
    distance: int | None = Field(default=None, ge=0)
    #: The only hard filter. The demo agent never sets it: no filtering on a model guess.
    taxonomy: tuple[str, ...] = ()
    page: int | None = Field(default=None, ge=1)
    sort: Sort | None = None
    limit: int | None = Field(default=None, ge=1, le=300)

    def pairs(self) -> list[tuple[str, str]]:
        """The query-string pairs, in `V2_FORWARD` order, empty values left out."""
        values: dict[str, str | None] = {
            "query": (self.query or "").strip() or None,
            "needs": ",".join(without_nx(self.needs)) or None,
            "passed_needs": ",".join(without_nx(self.passed_needs)) or None,
            "urgency": self.urgency,
            "clarify": self.clarify,
            "coords": f"{self.coords[0]},{self.coords[1]}" if self.coords else None,
            "region": ",".join(r.strip() for r in self.region if r.strip()) or None,
            "distance": str(self.distance) if self.distance is not None else None,
            "taxonomy": ",".join(t.strip() for t in self.taxonomy if t.strip()) or None,
            "page": str(self.page) if self.page is not None else None,
            "sort": self.sort,
            "limit": str(self.limit) if self.limit is not None else None,
        }
        return [(key, values[key]) for key in V2_FORWARD if values[key]]  # type: ignore[misc]


def build_search_url(
    base_url: str,
    tenant_id: str,
    params: SearchParams,
    locale: str = DEFAULT_LOCALE,
    path: str = "/v2/search",
) -> str:
    """The full URL of one call: the forwarded parameters, then `tenant_id` and `locale`."""
    if not tenant_id:
        raise ValueError("tenant_id is required: v2 reads the tenant from the URL only")
    pairs = params.pairs() + [("tenant_id", tenant_id), ("locale", locale or DEFAULT_LOCALE)]
    return f"{base_url.rstrip('/')}{path}?{urlencode(pairs)}"


def build_headers(api_key: str | None) -> dict[str, str]:
    """Only the key goes in a header. Tenant and language are in the URL, never here."""
    return {"x-api-key": api_key} if api_key else {}
