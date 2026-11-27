"""Resource records: the full record behind a V2 hit, for a details view.

Two routes, through the gateway with the same V2 key:

* `POST /resource/batch` with `{"ids": [...]}`: many records in one call, with partial
  success. The body is `{"data": {id: record}, "errors": [...], "meta": {...}}`.
* `GET /resource/{id}`: one record.

Both are keyed by a hit's `_source.service_at_location_id`. A hit's `_id` is the service id,
which these routes answer 404 for (seen live on 2026-11-26). Unlike V2 search, they read the
tenant and the language from the `x-tenant-id` and `accept-language` headers; the client
sends them in the URL too, so a copied URL names both.

A record is the `TransformedResource` of Norse-API (`src/resource/types`): top-level fields
plus one `translation` in the asked language. The models accept unknown fields.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote, urlencode

from pydantic import BaseModel, ConfigDict, Field

#: Norse-API's batch limit (Norse fetches in chunks of this many).
BATCH_LIMIT = 100


class ResourceRecord(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    id: str | None = Field(default=None, alias="_id")
    serviceAtLocationId: str | None = None
    translation: dict[str, Any] = Field(default_factory=dict)


class BatchError(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    reason: str | None = None
    statusCode: int | None = None


class ResourceBatch(BaseModel):
    model_config = ConfigDict(extra="allow")

    data: dict[str, ResourceRecord] = Field(default_factory=dict)
    errors: list[BatchError] = Field(default_factory=list)


def _query(tenant_id: str, locale: str) -> str:
    return urlencode([("tenant_id", tenant_id), ("locale", locale)])


def resource_url(base_url: str, resource_id: str, tenant_id: str, locale: str) -> str:
    return f"{base_url.rstrip('/')}/resource/{quote(resource_id, safe='')}?{_query(tenant_id, locale)}"


def batch_url(base_url: str, tenant_id: str, locale: str) -> str:
    return f"{base_url.rstrip('/')}/resource/batch?{_query(tenant_id, locale)}"


def resource_headers(tenant_id: str, locale: str) -> dict[str, str]:
    return {"x-tenant-id": tenant_id, "accept-language": locale}
