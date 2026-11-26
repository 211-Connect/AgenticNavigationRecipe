"""Write OpenUI Lang for the page to render (https://www.openui.com/docs).

OpenUI Lang is a small line-oriented language for generative UI: one statement per line,
`name = Component(positional, arguments)`, with `root` as the entry point. It is usually
written by a model. Here plain code writes it from V2's answer, so every name, phone number
and address on a card is exactly what V2 sent, on any model.

The components are defined once, on the page side, in apps/web/src/openui/library.tsx. The
argument ORDER below must match the prop order there. A golden file checked by both test
suites (fixtures/openui/) fails when the two drift.

    root = ResourceCarousel(needCode, needLabel, urgency, urgencyLabel, query, total, [o1, o2])
    o1 = ResourceOption(id, name, organization, fit, covers, distanceMiles, hours, phone,
                        description, website, email, address, ages, source, directionsUrl)
"""

from __future__ import annotations

import json
from typing import Any

from sune import Resource, label_of

ROOT = "ResourceCarousel"
OPTION = "ResourceOption"


def literal(value: Any) -> str:
    """One OpenUI Lang literal. Strings are double-quoted with backslash escapes, as in JSON,
    so a newline or a quote in V2's text can never end the statement or start a new one."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return json.dumps(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(literal(v) for v in value) + "]"
    return json.dumps(str(value), ensure_ascii=False)


def call(name: str, *args: str) -> str:
    return f"{name}({', '.join(args)})"


def fit_of(resource: Resource, sent_needs: list[str]) -> str:
    """Why this option is here, in plain words, from the hit's `matched_needs`."""
    covered = [code for code in sent_needs if code in resource.matched_needs]
    if not sent_needs or not covered:
        return "Matches your search words"
    if len(sent_needs) == 1:
        return f"Covers {label_of(covered[0])}"
    if len(covered) == len(sent_needs):
        return f"Covers all {len(sent_needs)} of your needs"
    return f"Covers {len(covered)} of your {len(sent_needs)} needs"


def ages_of(resource: Resource) -> str | None:
    low, high = resource.minimum_age, resource.maximum_age
    if low is None and high is None:
        return None
    if low is not None and high is not None:
        return f"Ages {low:g} to {high:g}"
    return f"Ages {low:g} and up" if low is not None else f"Up to age {high:g}"


def resource_carousel(
    need_code: str,
    need_label: str,
    urgency: str,
    urgency_label: str,
    query: str | None,
    total: int | None,
    resources: list[Resource],
    sent_needs: list[str],
) -> str:
    """The OpenUI Lang program for one group of search results: a carousel of options."""
    names = [f"o{i + 1}" for i in range(len(resources))]
    lines = [
        "root = "
        + call(
            ROOT,
            literal(need_code),
            literal(need_label),
            literal(urgency),
            literal(urgency_label),
            literal(query),
            literal(total),
            "[" + ", ".join(names) + "]",
        )
    ]
    for name, r in zip(names, resources):
        lines.append(
            f"{name} = "
            + call(
                OPTION,
                literal(r.id),
                literal(r.name),
                literal(r.organization),
                literal(fit_of(r, sent_needs)),
                literal([label_of(code) for code in r.matched_needs]),
                literal(r.distance_miles),
                literal(r.schedule),
                literal(r.phone),
                literal(r.description),
                literal(r.website),
                literal(r.email),
                literal(r.address),
                literal(ages_of(r)),
                literal(r.attribution),
                literal(r.directions_url),
            )
        )
    return "\n".join(lines)
