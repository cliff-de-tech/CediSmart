"""Read wallet categorization activity and review only the category."""

from typing import Annotated, Any
from uuid import UUID

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.dependencies import CurrentUser, DBSession
from app.core.redis import get_redis
from app.modules.transactions import smart_categories

router = APIRouter()
RedisConn = Annotated[aioredis.Redis, Depends(get_redis)]


class ReviewCategory(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    expected_category_id: UUID
    category_id: UUID | None = None
    new_category_name: str | None = Field(default=None, min_length=1, max_length=64)
    remember: bool = False
    undo: bool = False

    @model_validator(mode="after")
    def one_action(self) -> "ReviewCategory":
        if self.undo:
            if self.category_id or self.new_category_name or self.remember:
                raise ValueError("Undo must be a separate action.")
        elif (self.category_id is None) == (self.new_category_name is None):
            raise ValueError("Choose exactly one existing or new category.")
        return self


@router.get("/activity")
async def activity(
    user_id: CurrentUser,
    db: DBSession,
    response: Response,
    offset: int = Query(0, ge=0, le=10000),
    limit: int = Query(30, ge=1, le=50),
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    return await smart_categories.activity(user_id, db, offset, limit)


@router.patch("/{transaction_id}")
async def review(
    transaction_id: UUID,
    body: ReviewCategory,
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
    response: Response,
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    return await smart_categories.review(
        user_id,
        transaction_id,
        body.expected_category_id,
        db,
        redis,
        category_id=body.category_id,
        new_category_name=body.new_category_name,
        remember=body.remember,
        undo=body.undo,
    )
