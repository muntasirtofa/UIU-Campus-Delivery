from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND = Path(__file__).resolve().parent.parent


class Config(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND / ".env", extra="ignore")

    environment: Literal["development", "production", "test"] = "development"
    database_url: str = "postgresql://postgres@127.0.0.1:54329/campus_delivery"
    app_secret: str = ""
    cors_origins: str = "http://localhost:5173"
    app_url: str = "http://localhost:5173"
    auth_provider: Literal["local", "supabase"] = "local"
    storage_provider: Literal["local", "supabase"] = "local"
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_bucket: str = "identity"
    run_worker: bool = True
    worker_interval: float = 2.0

    @model_validator(mode="after")
    def check(self):
        if len(self.app_secret) < 32:
            raise ValueError("APP_SECRET must be at least 32 characters. See .env.example.")
        if self.environment == "production" and self.auth_provider != "supabase":
            raise ValueError("Local auth is for development only. Set AUTH_PROVIDER=supabase.")
        if "supabase" in (self.auth_provider, self.storage_provider) and not (
            self.supabase_url and self.supabase_anon_key and self.supabase_service_role_key):
            raise ValueError("SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are required.")
        return self


@lru_cache
def get_config() -> Config:
    return Config()
