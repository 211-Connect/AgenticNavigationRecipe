# The agent server. Build from the repo root:  docker build -f apps/api/Dockerfile .
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app

COPY pyproject.toml uv.lock ./
COPY apps/api apps/api
COPY packages/v2_client packages/v2_client
COPY packages/sune packages/sune
# Recorded V2 answers and scripted scenarios, for DEMO_OFFLINE=1.
COPY fixtures fixtures
RUN uv sync --frozen --no-dev --package care-plan-api

ENV PATH="/app/.venv/bin:$PATH" FIXTURES_DIR=/app/fixtures PYTHONUNBUFFERED=1
EXPOSE 8000
CMD ["uvicorn", "care_plan_api.server:app", "--host", "0.0.0.0", "--port", "8000"]
