import time

from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import JSON, ForeignKey, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "sqlite:///local.db"
    api_url: str = "http://localhost:8000"
    app_url: str = "http://localhost:5173"
    google_client_id: str = ""
    google_client_secret: str = ""
    owner_email: str = ""
    session_secret: str = ""
    cron_secret: str = ""
    auto_discovery: bool | None = None
    gemini_api_key: str = ""
    gemini_unbilled: bool = False
    gemini_rpm: int = 0
    gemini_tpm: int = 0
    gemini_rpd: int = 0
    tavily_api_key: str = ""
    tavily_monthly_limit: int = 720


settings = Settings()
engine = create_engine(
    settings.database_url.replace("postgresql://", "postgresql+psycopg://", 1),
    pool_pre_ping=True,
)
Session = sessionmaker(engine, expire_on_commit=False)


def now():
    return int(time.time())


class Base(DeclarativeBase):
    pass


class Profile(Base):
    __tablename__ = "profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)
    created: Mapped[int] = mapped_column(default=now)


class Feed(Base):
    __tablename__ = "feeds"
    key: Mapped[str] = mapped_column(primary_key=True)
    checked: Mapped[int] = mapped_column(default=0)
    success: Mapped[int] = mapped_column(default=0)
    error: Mapped[str] = mapped_column(default="")
    enabled: Mapped[bool] = mapped_column(default=True)


class Job(Base):
    __tablename__ = "jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    feed: Mapped[str] = mapped_column(ForeignKey("feeds.key"))
    identity: Mapped[str] = mapped_column(unique=True)
    url: Mapped[str]
    company: Mapped[str]
    title: Mapped[str]
    location: Mapped[str]
    description: Mapped[str]
    revision: Mapped[str]
    posted: Mapped[str] = mapped_column(default="")
    seen: Mapped[int] = mapped_column(default=now)
    verified: Mapped[int] = mapped_column(default=now)
    misses: Mapped[int] = mapped_column(default=0)
    state: Mapped[str] = mapped_column(default="pending", index=True)
    score: Mapped[int] = mapped_column(default=0)
    reasons: Mapped[list] = mapped_column(JSON, default=list)
    saved: Mapped[bool] = mapped_column(default=False)
    dismissed: Mapped[bool] = mapped_column(default=False)
    outcome: Mapped[str] = mapped_column(default="")
    notes: Mapped[str] = mapped_column(default="")
    submitted: Mapped[int | None]
    applied: Mapped[int | None]
    next_attempt: Mapped[int] = mapped_column(default=0)
    attempts: Mapped[int] = mapped_column(default=0)


class Resume(Base):
    __tablename__ = "resumes"
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("jobs.id"), index=True)
    profile_id: Mapped[int] = mapped_column(ForeignKey("profiles.id"))
    revision: Mapped[str]
    content: Mapped[dict] = mapped_column(JSON)
    created: Mapped[int] = mapped_column(default=now)


class Event(Base):
    __tablename__ = "events"
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("jobs.id"))
    label: Mapped[str]
    created: Mapped[int] = mapped_column(default=now)
    read: Mapped[bool] = mapped_column(default=False)
    archived: Mapped[bool] = mapped_column(default=False)


class Control(Base):
    __tablename__ = "control"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner: Mapped[str] = mapped_column(default="")
    lease: Mapped[int] = mapped_column(default=0)
    synced: Mapped[int] = mapped_column(default=0)
    quota: Mapped[dict] = mapped_column(JSON, default=dict)
