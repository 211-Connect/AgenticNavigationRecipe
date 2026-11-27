"""Call `GET /v2/search` and `GET /v2/search/pins`.

A 4xx keeps its status and body, so the caller sees the real reason (for example 400 for
`needs=N-X`, which names the code). A 5xx or a network failure is a 502, as in Norse.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from .contract import PinsResponse, SearchResponse, is_v2_body
from .regions import RegionDetail, RegionSearch, region_url, regions_url
from .request import DEFAULT_LOCALE, SearchParams, build_headers, build_search_url
from .resources import (
    BATCH_LIMIT,
    ResourceBatch,
    ResourceRecord,
    batch_url,
    resource_headers,
    resource_url,
)


class V2Error(Exception):
    """A failed call. `url` is the exact URL, so it can be shown and rerun."""

    def __init__(self, status: int, body: Any, url: str):
        super().__init__(f"v2 search failed ({status}): {body!r}")
        self.status = status
        self.body = body
        self.url = url


@dataclass(frozen=True)
class SearchResult:
    #: The exact URL called. It holds no key (the key is a header), so it is safe to show.
    url: str
    response: SearchResponse


class V2Client:
    def __init__(
        self,
        base_url: str,
        tenant_id: str,
        api_key: str | None = None,
        locale: str = DEFAULT_LOCALE,
        http: httpx.AsyncClient | None = None,
        timeout: float = 15.0,
    ):
        self.base_url = base_url
        self.tenant_id = tenant_id
        self.locale = locale
        self._headers = build_headers(api_key)
        self._http = http or httpx.AsyncClient(timeout=timeout)

    def url_for(self, params: SearchParams, path: str = "/v2/search") -> str:
        return build_search_url(self.base_url, self.tenant_id, params, self.locale, path)

    async def _get(self, url: str, headers: dict[str, str] | None = None) -> Any:
        return await self._send("GET", url, headers)

    async def _send(
        self, method: str, url: str, headers: dict[str, str] | None = None, json: Any = None
    ) -> Any:
        try:
            reply = await self._http.request(
                method, url, headers={**self._headers, **(headers or {})}, json=json
            )
        except httpx.HTTPError as error:
            raise V2Error(502, {"error": "v2 search failed", "detail": type(error).__name__}, url)
        if reply.is_success:
            return reply.json()
        if 400 <= reply.status_code < 500:
            try:
                body = reply.json()
            except ValueError:
                body = {"error": "v2 search failed", "status": reply.status_code}
            raise V2Error(reply.status_code, body, url)
        raise V2Error(502, {"error": "v2 search failed", "status": reply.status_code}, url)

    async def search(self, params: SearchParams) -> SearchResult:
        url = self.url_for(params)
        body = await self._get(url)
        if not is_v2_body(body):
            raise V2Error(502, {"error": "not a v2 search body"}, url)
        return SearchResult(url=url, response=SearchResponse.model_validate(body))

    async def pins(self, params: SearchParams) -> PinsResponse:
        url = self.url_for(params, "/v2/search/pins")
        return PinsResponse.model_validate(await self._get(url))

    async def regions(
        self, q: str, types: tuple[str, ...] = (), states: tuple[str, ...] = (), limit: int = 5
    ) -> RegionSearch:
        """The Regions typeahead: typed words to ranked Region ids. No geometry."""
        url = regions_url(self.base_url, q, types, states, limit)
        return RegionSearch.model_validate(await self._get(url, {"x-api-version": "1"}))

    async def region(self, region_id: str) -> RegionDetail:
        """One Region with its GeoJSON outline."""
        url = region_url(self.base_url, region_id)
        return RegionDetail.model_validate(await self._get(url, {"x-api-version": "1"}))

    def resources_url(self) -> str:
        return batch_url(self.base_url, self.tenant_id, self.locale)

    async def resource(self, resource_id: str) -> ResourceRecord:
        """One full record, by a hit's `service_at_location_id`."""
        url = resource_url(self.base_url, resource_id, self.tenant_id, self.locale)
        body = await self._get(url, resource_headers(self.tenant_id, self.locale))
        return ResourceRecord.model_validate(body)

    async def resources(self, ids: list[str]) -> ResourceBatch:
        """Many full records in one call (at most 100). An id it cannot find is in `errors`."""
        wanted = list(dict.fromkeys(i for i in ids if i))[:BATCH_LIMIT]
        if not wanted:
            return ResourceBatch()
        body = await self._send(
            "POST", self.resources_url(), resource_headers(self.tenant_id, self.locale), {"ids": wanted}
        )
        return ResourceBatch.model_validate(body)

    async def aclose(self) -> None:
        await self._http.aclose()
