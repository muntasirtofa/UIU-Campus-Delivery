import os
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND = Path(__file__).resolve().parent.parent


class Config(BaseSettings):
    # ENV_FILE picks another settings file, for example ENV_FILE=.env.staging
    model_config = SettingsConfigDict(env_file=BACKEND / os.environ.get("ENV_FILE", ".env"), extra="ignore")

    environment: Literal["development", "production", "test"] = "development"
    database_url: str = "postgresql://postgres@127.0.0.1:54329/campus_delivery"
    app_secret: str = ""
    cors_origins: str = "http://localhost:5173"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = ""
    web_dir: Path = BACKEND.parent / "frontend" / "dist"  # served by the API when serve_web is on
    serve_web: bool = False
    run_worker: bool = True
    worker_interval: float = 2.0

    @field_validator("database_url")
    @classmethod
    def usable(cls, url):
        """Accept a connection string pasted straight from a hosting provider."""
        url = "postgresql://" + url.removeprefix("postgres://") if url.startswith("postgres://") else url
        u = urlsplit(url)
        if "-pooler." in (u.hostname or "") or u.port == 6543:
            raise ValueError("DATABASE_URL must be the direct connection, not the pooled one: live updates use LISTEN, which transaction poolers do not support.")
        return urlunsplit(u._replace(query=urlencode([(k, v) for k, v in parse_qsl(u.query) if k != "channel_binding"])))

    @model_validator(mode="after")
    def check(self):
        if len(self.app_secret) < 32:
            raise ValueError("APP_SECRET must be at least 32 characters. See .env.example.")
        if self.environment == "production" and not self.smtp_host:
            raise ValueError("SMTP_HOST is required in production, because every address is confirmed by an emailed code.")
        if self.smtp_host and "@" not in self.mail_from:
            raise ValueError("MAIL_FROM is required with SMTP_HOST, for example: Campus Delivery <no-reply@example.com>")
        return self


@lru_cache
def get_config() -> Config:
    return Config()
