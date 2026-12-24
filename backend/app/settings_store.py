"""Operator-tunable rules. Defaults live here; overrides live in platform_settings."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Group(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PeakWindow(Group):
    label: str = Field(min_length=2, max_length=40)
    days: list[int] = Field(min_length=1, description="0 = Monday")
    start: str = Field(pattern=r"^\d\d:\d\d$")
    end: str = Field(pattern=r"^\d\d:\d\d$")
    multiplier: float = Field(ge=1, le=3)


class Pricing(Group):
    base_fee: int = Field(2000, ge=0, le=100000)
    per_100m: int = Field(400, ge=0, le=50000)
    per_floor: int = Field(200, ge=0, le=50000)
    size_medium: int = Field(1000, ge=0, le=100000)
    size_large: int = Field(2500, ge=0, le=100000)
    priority_express: int = Field(1000, ge=0, le=100000)
    priority_urgent: int = Field(2000, ge=0, le=100000)
    commission_pct: float = Field(15, ge=0, le=60)
    cancel_fee_pct: float = Field(40, ge=0, le=100)
    demand_enabled: bool = True
    demand_max_multiplier: float = Field(1.3, ge=1, le=3)
    max_declared_value: int = Field(1000000, ge=0)
    peak_windows: list[PeakWindow] = [PeakWindow(label="Lunch rush", days=[5, 6, 0, 1, 2], start="12:00", end="14:00", multiplier=1.2)]


class Dispatch(Group):
    mode: Literal["hybrid", "marketplace", "auto"] = "hybrid"
    offer_seconds: int = Field(45, ge=10, le=600)
    offer_rounds: int = Field(3, ge=1, le=20)
    reserve_seconds: int = Field(90, ge=15, le=600)
    max_active_jobs: int = Field(2, ge=1, le=10)
    job_ttl_minutes: int = Field(45, ge=5, le=1440)
    schedule_lead_minutes: int = Field(15, ge=0, le=240)
    no_show_minutes: int = Field(20, ge=3, le=240)
    auto_confirm_minutes: int = Field(60, ge=1, le=2880)
    stale_partner_minutes: int = Field(60, ge=5, le=1440)
    weight_distance: int = Field(45, ge=0, le=100)
    weight_performance: int = Field(25, ge=0, le=100)
    weight_fairness: int = Field(20, ge=0, le=100)
    weight_zone: int = Field(10, ge=0, le=100)


class Wallet(Group):
    hold_hours: float = Field(24, ge=0, le=720)
    min_withdrawal: int = Field(10000, ge=100)
    max_withdrawal: int = Field(1000000, ge=100)
    min_topup: int = Field(5000, ge=100)
    max_topup: int = Field(500000, ge=100)
    # A method is offered to customers only once its receiving number is filled in.
    bkash_number: str = Field("", pattern=r"^(01\d{9})?$")
    nagad_number: str = Field("", pattern=r"^(01\d{9})?$")
    rocket_number: str = Field("", pattern=r"^(01\d{9})?$")
    desk_instructions: str = Field("", max_length=200)


class Incentives(Group):
    referrer_bonus: int = Field(5000, ge=0)
    referee_bonus: int = Field(3000, ge=0)
    referral_deliveries: int = Field(5, ge=1, le=100)


class Trust(Group):
    max_code_attempts: int = Field(5, ge=3, le=20)
    code_lock_minutes: int = Field(10, ge=1, le=240)
    pair_daily_limit: int = Field(4, ge=1, le=50)
    min_duration_ratio: float = Field(0.2, ge=0, le=1)
    drops_weekly_limit: int = Field(5, ge=1, le=100)


class Access(Group):
    allowed_email_domains: list[str] = ["uiu.ac.bd"]


GROUPS: dict[str, type[Group]] = {"pricing": Pricing, "dispatch": Dispatch, "wallet": Wallet, "incentives": Incentives, "trust": Trust, "access": Access}


async def load(conn, group: type[Group]):
    key = next(k for k, v in GROUPS.items() if v is group)
    return group(**(await conn.fetchval("select value from platform_settings where key=$1", key) or {}))
