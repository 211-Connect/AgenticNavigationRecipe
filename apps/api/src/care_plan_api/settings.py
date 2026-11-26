"""One typed config. A fork edits one `.env`; keys live only in this process."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

Mode = Literal["agent_led", "relay"]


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

    #: Scripted model and recorded V2 answers: the whole demo with no keys.
    demo_offline: bool = False
    #: Offline only: how long the scripted reply takes. A streamed reply takes seconds, and
    #: cards appear while it is still coming; the browser tests set this to be like that.
    offline_reply_delay_ms: int = 0
    #: agent_led (default): the model fills needs and urgency and sends clarify=never.
    #: relay: the model sends only a query and relays V2's questions.
    default_mode: Mode = "agent_led"
    result_limit: int = 10
    #: Questions per person, not counting the emergency question. Matches Norse's guide.
    question_limit: int = 3


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
