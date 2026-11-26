.PHONY: help install dev dev-offline test test-py test-web test-e2e types types-check smoke cli pin-sune

help:
	@echo "make install      install Python (uv) and Node (pnpm) dependencies"
	@echo "make dev          run the agent server (:8000) and the page (:3000), no Docker; needs .env"
	@echo "make dev-offline  the same with the scripted model and recorded V2 answers; no keys"
	@echo "make test         both test suites and the generated-types check; no keys"
	@echo "make test-e2e     one browser test per scenario (Playwright); no keys"
	@echo "make types        regenerate packages/ui-types from the agent's Pydantic models"
	@echo "make smoke        live contract check against V2; needs V2_TENANT_ID and V2_API_KEY"
	@echo "make cli          talk to the agent from a terminal; needs .env"

install:
	uv sync
	pnpm install

# One Ctrl-C stops both.
dev:
	@trap 'kill 0' INT TERM EXIT; \
	uv run uvicorn care_plan_api.server:app --reload --port 8000 & \
	AGENT_URL=http://localhost:8000/agent COPILOTKIT_TELEMETRY_DISABLED=true pnpm --filter web dev & \
	wait

dev-offline:
	@DEMO_OFFLINE=1 $(MAKE) dev

test: test-py types-check test-web

test-py:
	uv run pytest -q

test-web:
	pnpm --filter web test

test-e2e:
	pnpm --filter web exec playwright install chromium
	pnpm --filter web test:e2e

types:
	uv run python scripts/export_ui_schema.py
	pnpm --filter @care-plan/ui-types generate

types-check:
	uv run python scripts/export_ui_schema.py --check
	pnpm --filter @care-plan/ui-types check

smoke:
	uv run python tests/live_smoke.py

cli:
	uv run care-plan

pin-sune:
	python3 scripts/pin_sune_vocabulary.py
