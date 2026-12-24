from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

Category = Literal["document", "book", "stationery", "food", "electronics", "clothing", "other"]
Size = Literal["envelope", "small", "medium", "large"]
Priority = Literal["normal", "express", "urgent"]
Method = Literal["bkash", "nagad", "rocket", "desk"]


def text(lo, hi):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=lo, max_length=hi)]


Phone = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\+?[0-9]{10,15}$")]
BdMobile = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^01[0-9]{9}$")]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("*", mode="before")
    @classmethod
    def blank_is_none(cls, v, info):
        if isinstance(v, str) and not v.strip() and cls.model_fields[info.field_name].default is None:
            return None
        return v


class Signup(Body):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: text(2, 80)
    phone: Phone


class Login(Body):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class Refresh(Body):
    refresh_token: str = Field(min_length=10, max_length=2000)


class CodeTicket(Body):
    ticket: UUID


class Confirm(CodeTicket):
    code: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9]{6}$")]


class Forgot(Body):
    email: EmailStr


class Reset(Confirm):
    password: str = Field(min_length=8, max_length=128)


class ProfilePatch(Body):
    full_name: text(2, 80)
    phone: Phone


class PushEndpoint(Body):
    endpoint: text(20, 1000)


class PushDevice(PushEndpoint):
    p256dh: text(80, 100)
    auth: text(20, 30)
    new_jobs: bool | None = None


class Route(Body):
    pickup_location_id: int
    pickup_floor: int = 0
    dropoff_location_id: int
    dropoff_floor: int = 0


class QuoteIn(Route):
    size: Size
    priority: Priority = "normal"
    scheduled_for: AwareDatetime | None = None


class DeliveryIn(QuoteIn):
    client_request_id: UUID
    expected_charge: int = Field(gt=0)
    category: Category
    description: text(3, 300)
    instructions: text(1, 500) | None = None
    declared_value: int = Field(0, ge=0)
    pickup_room: text(1, 40) | None = None
    pickup_contact: text(1, 80) | None = None
    dropoff_room: text(1, 40) | None = None
    recipient_name: text(2, 80)
    recipient_phone: Phone


class Reason(Body):
    reason: text(3, 500)


class Message(Body):
    body: text(1, 1000)


class Code(Body):
    code: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\d{6}$")]


class Rating(Body):
    stars: int = Field(ge=1, le=5)
    comment: text(1, 500) | None = None


class Hours(Body):
    day: int = Field(ge=0, le=6)
    start: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    end: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")

    @field_validator("end")
    @classmethod
    def after_start(cls, v, info):
        if v <= info.data.get("start", ""):
            raise ValueError("End time must be after the start time")
        return v


class Preferences(Body):
    categories: list[Category] = Field(min_length=1)
    max_size: Size
    preferred_zones: list[int] = Field(max_length=20)
    working_hours: list[Hours] = Field(max_length=21)
    accepts_offers: bool


class Availability(Body):
    online: bool


class Position(Body):
    node: str | None = Field(None, max_length=40)
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


class Topup(Body):
    amount: int = Field(gt=0)
    method: Method
    reference: text(4, 40)
    sender_number: BdMobile | None = None


class Withdrawal(Body):
    amount: int = Field(gt=0)
    method: Method
    account_number: BdMobile | None = None


class Post(Body):
    body: text(1, 2000)


class Comment(Body):
    body: text(1, 500)


class Ticket(Body):
    kind: Literal["question", "complaint"]
    subject: text(3, 120)
    body: text(1, 2000)
    delivery_id: UUID | None = None


class Review(Body):
    approve: bool
    note: text(3, 300) | None = None


class PartnerReview(Body):
    status: Literal["approved", "rejected", "suspended"]
    note: text(3, 300) | None = None


class Payout(Body):
    approve: bool
    payout_reference: text(3, 60) | None = None
    note: text(3, 300) | None = None


class DeskCredit(Body):
    email: EmailStr
    amount: int = Field(gt=0)
    receipt: text(4, 40)


class Suspension(Body):
    suspended: bool
    reason: text(3, 300) | None = None


class Assign(Body):
    partner_id: UUID


class Resolve(Body):
    partner_amount: int = Field(ge=0)
    refund_amount: int = Field(ge=0)
    note: text(3, 500)


class FlagReview(Body):
    status: Literal["cleared", "confirmed"]


class LocationIn(Body):
    code: Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z0-9-]{2,24}$")]
    name: text(2, 60)
    kind: Literal["gate", "wing", "food", "library", "office", "lab", "classroom", "outdoor", "transport"]
    zone_id: int
    building_id: int | None = None
    node_id: str
    fixed_floor: int | None = Field(None, ge=-3, le=40)
    is_active: bool = True
    position_verified: bool = False


class Toggle(Body):
    active: bool


class BuildingPatch(Body):
    floor_min: int = Field(ge=-3, le=0)
    floor_max: int = Field(ge=0, le=40)


class EdgePatch(Body):
    a: str
    b: str
    is_open: bool


class Announcement(Body):
    body: text(3, 2000)
    is_pinned: bool = False
    notify: bool = True


class CompetitionIn(Body):
    title: text(3, 100)
    metric: Literal["earnings", "deliveries"]
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    prizes: list[Annotated[int, Field(gt=0, le=10_000_000)]] = Field(min_length=1, max_length=10)
