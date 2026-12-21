import base64
import io
import json
import wave
from unittest.mock import patch

import httpx
import pytest

from app.modules.support.live import gemini_stream
from app.modules.support.service import SupportService
from tests.conftest import make_auth_headers


async def test_live_captions_reject_non_audio(client):
    r = await client.post("/api/v1/support/voice/captions", json={"audio_base64": "a" * 88})
    assert r.status_code == 422


async def test_live_captions_never_execute_commands(client):
    audio = io.BytesIO()
    with wave.open(audio, "wb") as f:
        f.setparams((1, 2, 16000, 0, "NONE", ""))
        f.writeframes(b"\x00" * 1600)
    data = {"audio_base64": base64.b64encode(audio.getvalue()).decode()}
    answer = {
        "candidates": [
            {"content": {"parts": [{"text": json.dumps({"transcript": "Log 20 cedis"})}]}}
        ]
    }
    send = httpx.AsyncClient.post
    with (
        patch("app.modules.support.live.settings.GEMINI_API_KEY", "test"),
        patch(
            "httpx.AsyncClient.post",
            return_value=httpx.Response(
                200, json=answer, request=httpx.Request("POST", "https://test")
            ),
        ),
        patch.object(SupportService, "process_voice") as action,
    ):
        result = await send(client, "/api/v1/support/voice/captions", json=data)
        assert result.json() == {"transcript": "Log 20 cedis"}
        action.assert_not_called()


@pytest.mark.parametrize("authenticated", [False, True])
async def test_stream_identity_and_final_answer(client, make_user, authenticated):
    user = await make_user()

    async def generate(messages, **kw):
        assert kw["user_id"] == (user.id if authenticated else None)
        assert kw["auto_pilot"] == authenticated
        assert not kw.get("phone")
        kw["emit"]("Hi")
        return "Hi there"

    with patch.object(SupportService, "generate_chat_response", side_effect=generate):
        r = await client.post(
            "/api/v1/support/respond",
            headers=make_auth_headers(user.id) if authenticated else {},
            json={
                "messages": [{"role": "user", "content": "hello"}],
                "phone": "000",
                "auto_pilot": True,
            },
        )
    assert [json.loads(x) for x in r.text.splitlines()] == [
        {"delta": "Hi"},
        {"response": "Hi there"},
    ]


async def test_provider_stream_filters_thoughts_and_keeps_unicode():
    lines = [
        {
            "candidates": [
                {"content": {"parts": [{"text": "internal", "thought": True}, {"text": "₵"}]}}
            ]
        },
        {"candidates": [{"content": {"parts": [{"text": "10"}]}, "finishReason": "STOP"}]},
    ]

    def fake(request):
        return httpx.Response(
            200, text="".join("data: " + json.dumps(event) + "\n\n" for event in lines)
        )

    output = []
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake)) as client:
        assert await gemini_stream(client, "test", {}, output.append) == "₵10"
    assert output == ["₵", "10"]


async def test_closing_stream_cancels_provider():
    import asyncio

    from app.modules.support.live import reply_events
    from app.modules.support.schemas import ChatRequest

    cancelled = asyncio.Event()

    async def generate(messages, **kw):
        kw["emit"]("first words")
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    with patch.object(SupportService, "generate_chat_response", side_effect=generate):
        stream = reply_events(ChatRequest(messages=[]), None, None)
        assert "first words" in await anext(stream)
        await stream.aclose()
        assert cancelled.is_set()
