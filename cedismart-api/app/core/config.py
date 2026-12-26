"""Application settings loaded from environment variables via pydantic-settings."""

from uuid import UUID

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application configuration.

    All values are read from environment variables (or a .env file in development).
    Secrets must NEVER be committed to version control.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # --- Database ---
    DATABASE_URL: str

    # --- Redis ---
    REDIS_URL: str = "redis://localhost:6379/0"

    # --- JWT / Security (RS256) ---
    RSA_PRIVATE_KEY: str = ""
    RSA_PUBLIC_KEY: str = ""
    ALGORITHM: str = "RS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # --- Application ---
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    ALLOWED_ORIGINS: str = (
        "http://localhost:3000,http://localhost:8080,http://localhost:8081,"
        "http://localhost:5173,http://127.0.0.1:8080,http://127.0.0.1:5173,"
        "https://cedismartweb.netlify.app,https://cedismart.com,https://www.cedismart.com"
    )

    # --- Smile ID ---
    SMILE_ID_PARTNER_ID: str = ""
    SMILE_ID_API_KEY: str = ""
    SMILE_ID_ENV: str = "sandbox"

    # --- Gemini, ChatGPT & Mistral (AI SMS Parsing, Support & Voxtral TTS) ---
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    MISTRAL_API_KEY: str = ""

    # --- Personal read-only MCP pilot (off unless an exact profile is configured) ---
    INSIGHTS_PILOT_USER_ID: UUID | None = None
    INSIGHTS_MCP_HOST: str = "cedismart-api.onrender.com"

    @field_validator("INSIGHTS_PILOT_USER_ID", mode="before")
    @classmethod
    def empty_pilot_id(cls, value: object) -> object:
        return None if value == "" else value

    # --- Clerk (Authentication) ---
    CLERK_SECRET_KEY: str = ""
    CLERK_PUBLISHABLE_KEY: str = ""

    # --- Paystack (Localized Mobile Money Billing) ---
    PAYSTACK_SECRET_KEY: str = ""

    # --- GitHub Bug Reporting & Discord Alert Webhooks ---
    GITHUB_ACCESS_TOKEN: str = ""
    GITHUB_REPO: str = "cliff-de-tech/CediSmart"
    DISCORD_WEBHOOK_URL: str | None = None
    DISCORD_BUGS_WEBHOOK_URL: str | None = None
    DISCORD_FEEDBACK_WEBHOOK_URL: str | None = None

    @field_validator("DATABASE_URL")
    @classmethod
    def validate_database_url(cls, v: str) -> str:
        if not v.startswith("postgresql"):
            raise ValueError("DATABASE_URL must use a PostgreSQL connection string")
        return v

    @property
    def allowed_origins_list(self) -> list[str]:
        """Parse comma-separated ALLOWED_ORIGINS into a list and always include official web origins."""
        configured = [
            origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()
        ]
        official = [
            "https://cedismartweb.netlify.app",
            "https://cedismart.com",
            "https://www.cedismart.com",
            "http://localhost:8080",
            "http://localhost:5173",
            "http://127.0.0.1:8080",
            "http://127.0.0.1:5173",
        ]
        for origin in official:
            if origin not in configured:
                configured.append(origin)
        return configured


settings = Settings()

# Trigger reload
