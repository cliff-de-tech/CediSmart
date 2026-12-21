"""Cross-device profile photo persistence, legacy recovery and account scoping."""

import base64
from io import BytesIO

from PIL import Image

from tests.conftest import make_auth_headers

PROFILE = "/api/v1/users/me"


def photo(color: str = "green") -> str:
    image = Image.new("RGB", (800, 800), color)
    exif = Image.Exif()
    exif[0x010F] = "Private camera model"
    data = BytesIO()
    image.save(data, format="JPEG", exif=exif)
    return "data:image/jpeg;base64," + base64.b64encode(data.getvalue()).decode()


async def test_photo_follows_login_and_survives_cache_loss(
    client, make_user, fake_redis, db_session
):
    user = await make_user()
    headers = make_auth_headers(user.id)
    resp = await client.patch(PROFILE, headers=headers, json={"avatar_url": photo()})
    assert resp.status_code == 200
    saved = resp.json()["avatar_url"]
    with Image.open(BytesIO(base64.b64decode(saved.split(",")[1]))) as thumbnail:
        assert thumbnail.size == (512, 512)
        assert not thumbnail.getexif()
    await db_session.commit()
    db_session.expunge_all()
    fake_redis.clear()
    login = await client.post("/api/v1/auth/login", json={"phone": user.phone, "pin": "123456"})
    assert login.json()["user"]["avatar_url"] == saved
    edited = await client.patch(PROFILE, headers=headers, json={"full_name": "New Name"})
    assert edited.json()["avatar_url"] == saved
    assert (await client.get(PROFILE, headers=headers)).json()["avatar_url"] == saved
    other = await make_user(phone="+233201234568")
    assert (await client.get(PROFILE, headers=make_auth_headers(other.id))).json()[
        "avatar_url"
    ] is None
    mismatch = await client.patch(
        PROFILE, headers=headers, json={"avatar_url": "", "avatar_owner_id": str(other.id)}
    )
    assert mismatch.status_code == 409
    assert (await client.get(PROFILE, headers=headers)).json()["avatar_url"] == saved


async def test_old_upload_recovers_once_and_reset_wins(client, make_user, fake_redis):
    user = await make_user()
    headers = make_auth_headers(user.id)
    key = f"user_avatar:{user.id}"
    await fake_redis.set(key, photo())
    saved = (await client.get(PROFILE, headers=headers)).json()["avatar_url"]
    assert saved and not await fake_redis.get(key)
    assert (await client.get(PROFILE, headers=headers)).json()["avatar_url"] == saved
    removed = await client.patch(PROFILE, headers=headers, json={"avatar_url": ""})
    assert removed.json()["avatar_url"] is None
    assert removed.json()["avatar_initialized"]
    await fake_redis.set(key, photo())
    assert (await client.get(PROFILE, headers=headers)).json()["avatar_url"] is None
    stale = await client.patch(
        PROFILE, headers=headers, json={"avatar_url": photo(), "avatar_if_missing": True}
    )
    assert stale.json()["avatar_url"] is None


async def test_local_recovery_cannot_replace_a_newer_photo(client, make_user):
    headers = make_auth_headers((await make_user()).id)
    recovered = await client.patch(
        PROFILE, headers=headers, json={"avatar_url": photo(), "avatar_if_missing": True}
    )
    saved = recovered.json()["avatar_url"]
    assert saved
    new = await client.patch(PROFILE, headers=headers, json={"avatar_url": photo("red")})
    assert new.json()["avatar_url"] != saved
    stale = await client.patch(
        PROFILE, headers=headers, json={"avatar_url": photo(), "avatar_if_missing": True}
    )
    assert stale.json()["avatar_url"] == new.json()["avatar_url"]


async def test_invalid_photos_are_rejected_and_not_echoed(client, make_user):
    headers = make_auth_headers((await make_user()).id)
    for bad in [
        "file:///private",
        "https://example.com/me",
        "data:image/jpeg;base64,YmFk",
        "data:image/png;base64,???",
    ]:
        resp = await client.patch(PROFILE, headers=headers, json={"avatar_url": bad})
        assert resp.status_code == 422
        assert bad not in resp.text
    assert not (await client.get(PROFILE, headers=headers)).json()["avatar_initialized"]
