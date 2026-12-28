import asyncio
import logging
import secrets
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update

from auth import app, connection, owner
from db import Control, Event, Feed, Job, Profile, Resume, now
from db import settings as cfg
from discovery import balanced, freshness_window, parse_key, work_mode
from matching import ProfileData
from network import GROUPS, INTERVALS, search_limit, search_used
from pipeline import MODEL, latest, match_pending, tick

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app):
    enabled = (
        cfg.auto_discovery
        if cfg.auto_discovery is not None
        else cfg.api_url.startswith("https://")
    )
    if not enabled:
        yield
        return
    stop = asyncio.Event()

    async def scheduled_runs():
        while not stop.is_set():
            try:
                await asyncio.to_thread(tick, automatic=True)
            except Exception:
                logger.exception("Scheduled discovery failed")
            try:
                await asyncio.wait_for(stop.wait(), timeout=60)
            except TimeoutError:
                pass

    worker = asyncio.create_task(scheduled_runs())
    try:
        yield
    finally:
        stop.set()
        await worker


app.router.lifespan_context = lifespan


@app.get("/api/activity", dependencies=[Depends(owner)])
def activity(db=Depends(connection)):
    control = db.get(Control, 1)
    return dict(
        synced=control.synced,
        running=control.lease > now(),
        scheduler=control.quota.get("scheduler", {}),
    )


api = APIRouter(prefix="/api", dependencies=[Depends(owner)])


@app.post("/internal/tick")
def scheduled(authorization: str = Header("")):
    if len(cfg.cron_secret) < 32 or not secrets.compare_digest(
        authorization.encode(), ("Bearer " + cfg.cron_secret).encode()
    ):
        raise HTTPException(403)
    return tick()


@api.get("/workspace")
def workspace(db=Depends(connection), compact: bool = False):
    control = db.get(Control, 1)
    profile = latest(db)
    rows = []
    for j in balanced(
        list(
            db.scalars(
                select(Job)
                .where(
                    profile is not None,
                    Job.state != "outside",
                    (Job.score > 0) | Job.saved | (Job.outcome != ""),
                )
                .order_by(Job.score.desc(), Job.seen.desc())
            )
        )
    ):
        row = jsonable_encoder(
            j, exclude={"description", "notes"} if compact else set()
        )
        row["mode"] = work_mode(j)
        if j.state != "closed" and (
            j.misses or now() - j.verified > freshness_window(j.feed)
        ):
            row["state"] = "stale"
        elif j.state == "processing" and control.lease <= now():
            row["state"] = "prepare"
        rows.append(row)
    docs = {}
    if profile:
        for resume in db.scalars(
            select(Resume).where(
                Resume.id.in_(
                    select(func.max(Resume.id))
                    .where(Resume.job_id.in_([row["id"] for row in rows]))
                    .group_by(Resume.job_id)
                )
            )
        ):
            docs[resume.job_id] = resume
    for row in rows:
        doc = docs.get(row["id"])
        if doc:
            row["resume"] = (
                {
                    "id": doc.id,
                    "content": {"method": doc.content.get("method", "Local")},
                }
                if compact
                else doc
            )
    return dict(
        jobs=rows,
        profile=(
            {"name": profile.data.get("name", "")}
            if compact and profile
            else profile.data
            if profile
            else ProfileData()
        ),
        version=profile.id if profile else 0,
        feeds=list(db.scalars(select(Feed).order_by(Feed.key))),
        events=list(
            db.scalars(
                select(Event)
                .join(Job)
                .where(
                    ~Event.archived,
                    profile is not None,
                    Job.score > 0,
                    ~Job.dismissed,
                    Job.outcome == "",
                )
                .order_by(Event.id.desc())
            )
        ),
        synced=control.synced,
        running=control.lease > now(),
        discovery=dict(groups=GROUPS, limit=search_limit(), used=search_used(control)),
        quota=control.quota,
        model=MODEL,
        limit=cfg.gemini_rpd
        if cfg.gemini_api_key
        and cfg.gemini_unbilled
        and cfg.gemini_rpm
        and cfg.gemini_tpm
        else 0,
    )


@api.get("/profile")
def profile_details(db=Depends(connection)):
    profile = latest(db)
    return (
        dict(version=profile.id, profile=profile.data)
        if profile
        else dict(version=0, profile=ProfileData())
    )


@api.get("/jobs/{key}/detail")
def job_details(key: int, db=Depends(connection)):
    job = db.get(Job, key)
    if not job:
        raise HTTPException(404)
    return dict(description=job.description, notes=job.notes)


@api.put("/profile")
def save_profile(profile: ProfileData, version: int, db=Depends(connection)):
    db.get(Control, 1, with_for_update=True)
    current = latest(db)
    if (current.id if current else 0) != version:
        raise HTTPException(409, "Profile changed. Refresh before saving.")
    if len({c.id for c in profile.claims}) != len(profile.claims):
        raise HTTPException(422, "Duplicate claim IDs")
    for claim in profile.claims:
        claim.variants = [v.strip() for v in claim.variants if v.strip()]
        if not claim.approved:
            claim.public = False
    data = profile.model_dump()
    if current and data == current.data:
        return {"changed": False}
    db.add(Profile(data=data))
    db.execute(
        update(Job)
        .where(Job.state.not_in(["closed", "outside"]), Job.outcome == "")
        .values(state="pending", attempts=0, next_attempt=0, score=0, reasons=[])
    )
    db.execute(update(Event).values(archived=True))
    match_pending(db, profile)
    return {"changed": True}


class Source(BaseModel):
    key: str
    enabled: bool = True


@api.put("/feed")
def feed(source: Source, db=Depends(connection)):
    try:
        if source.key not in INTERVALS:
            parse_key(source.key)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    db.merge(Feed(key=source.key, enabled=source.enabled))
    return {"ok": True}


@api.post("/jobs/{key}/regenerate")
def regenerate(key: int, db=Depends(connection)):
    db.get(Control, 1, with_for_update=True)
    job = db.get(Job, key, with_for_update=True)
    if not job:
        raise HTTPException(404)
    if (
        job.outcome
        or job.dismissed
        or job.score <= 0
        or job.state in ("closed", "outside", "archive")
    ):
        raise HTTPException(409, "This listing cannot be queued for regeneration.")
    if job.misses or now() - job.verified > freshness_window(job.feed):
        raise HTTPException(409, "Refresh the listing before regenerating.")
    if job.state != "processing":
        job.state = "pending"
        job.attempts = job.next_attempt = 0
    return {"ok": True}


class Change(BaseModel):
    saved: bool | None = None
    dismissed: bool | None = None
    notes: str | None = Field(None, max_length=4000)
    outcome: (
        Literal["", "Applied", "Interviewing", "Offer", "Rejected", "Withdrawn"] | None
    ) = None
    submitted: int | None = None


@api.patch("/jobs/{key}")
def change(key: int, data: Change, db=Depends(connection)):
    j = db.get(Job, key, with_for_update=True)
    if not j:
        raise HTTPException(404)
    if data.submitted:
        doc = db.get(Resume, data.submitted)
        if not doc or doc.job_id != key or not data.outcome:
            raise HTTPException(422)
        j.submitted = doc.id
    if data.outcome is not None:
        j.applied = (j.applied or now()) if data.outcome else None
        if not data.outcome:
            j.submitted = None
    for k, v in data.model_dump(exclude_none=True, exclude={"submitted"}).items():
        setattr(j, k, v)
    return {"ok": True}


@api.get("/jobs/{key}/resumes")
def resume_versions(key: int, db=Depends(connection)):
    if not db.get(Job, key):
        raise HTTPException(404)
    versions = db.scalars(
        select(Resume).where(Resume.job_id == key).order_by(Resume.id.desc())
    )
    return [
        dict(id=doc.id, created=doc.created, method=doc.content.get("method", "Local"))
        for doc in versions
    ]


@api.get("/resumes/{key}")
def historical(key: int, db=Depends(connection)):
    doc = db.get(Resume, key)
    if not doc:
        raise HTTPException(404)
    return doc


@api.patch("/events")
def events(key: int | None = None, archive: bool = False, db=Depends(connection)):
    query = update(Event)
    if key is not None:
        query = query.where(Event.id == key)
    db.execute(
        query.values(
            **({"archived": True, "read": True} if archive else {"read": True})
        )
    )
    return {"ok": True}


app.include_router(api)
