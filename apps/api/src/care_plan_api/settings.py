"""One typed config. A fork edits one `.env`; keys live only in this process."""

from __future__ import annotations

from functools import lru_cache

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"), env_file_encoding="utf-8", extra="ignore"
    )

    #: The gateway base. Dev routes /v2 today; prod does not yet.
    v2_base_url: str = "https://dev-services.c211.io/norse-api"
    #: Issued by Connect211, together with the key that may read it.
    v2_tenant_id: str = ""
    v2_api_key: str = ""
    v2_locale: str = "en"

    openrouter_api_key: str = ""
    openrouter_model: str = "anthropic/claude-sonnet-5.5"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    #: Providers to try, in order, when an agent step is slow ("anthropic,amazon-bedrock"):
    #: OpenRouter's provider slugs or endpoint tags. Empty: retry once on the fastest.
    openrouter_providers: str = ""
    #: Seconds one agent step may take before it is tried again elsewhere. The last try has
    #: no limit, so a turn always gets an answer.
    model_step_timeout_s: float = 15.0
    #: A System One model (systemone.py) for quick judgments: how well each service fits, and
    #: what a short answer says. Empty: the agent model judges everything, as before.
    openrouter_systemone_model: str = ""
    #: Seconds one System One request may take. Past it, the agent model judges instead.
    systemone_timeout_s: float = 2.0

    #: Scripted model and recorded V2 answers: the whole demo with no keys.
    demo_offline: bool = False
    #: Offline only: how long the scripted present_plan step takes. A real step takes
    #: seconds, so taps land while a run is going; the browser tests set this to be like that.
    offline_reply_delay_ms: int = 0
    #: Offline only: how long the scripted agent's first step takes. A real one takes
    #: seconds, and the ack and the emergency question come before it ends.
    offline_read_delay_ms: int = 0
    #: Street addresses only (geocode.py). The web's public map key works here too.
    mapbox_api_key: str = Field(
        default="", validation_alias=AliasChoices("MAPBOX_API_KEY", "NEXT_PUBLIC_MAPBOX_API_KEY")
    )
    #: Postal codes the place typeahead ranks first ("WA" or "WA,OR"): a bias, not a filter.
    v2_home_states: str = ""
    #: The 211's own page for one resource, with `{id}` for the record id, such as
    #: "https://wa211.org/en/search/{id}". Set, the details view links to it.
    resource_page_url: str = ""
    #: Tracing of agent runs (tracing.py): empty for auto, `none`, or a name in TRACERS.
    tracing: str = ""
    #: LangSmith's own variables. Auto tracing starts when the first two are set.
    langsmith_tracing: bool = False
    langsmith_api_key: str = ""
    langsmith_endpoint: str = ""
    langsmith_project: str = ""
    #: An agent and one of its environments: runs go there, in place of a project.
    langsmith_agent_id: str = ""
    langsmith_agent_environment: str = ""
    result_limit: int = 10
    #: Questions per person, not counting the emergency question. Matches Norse's guide.
    question_limit: int = 3


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
