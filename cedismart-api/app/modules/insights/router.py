"""Opt-in grant management uses the existing authenticated app session."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from app.core.dependencies import CurrentUser, DBSession
from app.modules.insights import service

router = APIRouter()


class GrantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pin: SecretStr
    consent: Literal[True]

    @field_validator("pin")
    @classmethod
    def validate_pin(cls, value: SecretStr) -> SecretStr:
        raw = value.get_secret_value()
        if len(raw) != 6 or not raw.isascii() or not raw.isdecimal():
            raise ValueError("Enter your six-digit security PIN.")
        return value


class GrantStatus(BaseModel):
    available: bool
    grant_active: bool
    expires_at: datetime | None = None
    scopes: tuple[str, ...] = ()


class GrantCreated(BaseModel):
    key: str
    expires_at: datetime
    scopes: Annotated[tuple[str, ...], Field(description="Only these aggregate read tools")]


@router.get("/status", response_model=GrantStatus)
async def status(user_id: CurrentUser, db: DBSession, response: Response) -> GrantStatus:
    response.headers["Cache-Control"] = "no-store"
    enabled, expiry = await service.get_status(user_id, db)
    return GrantStatus(
        available=enabled,
        grant_active=expiry is not None,
        expires_at=expiry,
        scopes=service.SCOPES if enabled else (),
    )


@router.post("/grant", response_model=GrantCreated)
async def create_grant(
    body: GrantRequest,
    user_id: CurrentUser,
    db: DBSession,
    response: Response,
) -> GrantCreated:
    response.headers["Cache-Control"] = "no-store"
    key, expiry = await service.issue(user_id, body.pin.get_secret_value(), db)
    return GrantCreated(key=key, expires_at=expiry, scopes=service.SCOPES)


@router.delete("/grant", status_code=204)
async def revoke_grant(user_id: CurrentUser, db: DBSession) -> Response:
    await service.revoke(user_id, db)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
