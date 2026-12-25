import secrets
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import select, update

from auth import app, connection, owner
from db import Control, Event, Feed, Job, Profile, Resume, now
from db import settings as cfg
from discovery import parse_key
from matching import ProfileData, candidates
from pipeline import MODEL, latest, match_pending, tick

api = APIRouter(prefix="/api", dependencies=[Depends(owner)])


@app.post("/internal/tick")
def scheduled(authorization: str = Header("")):
    if len(cfg.cron_secret) < 32 or not secrets.compare_digest(
        authorization.encode(), ("Bearer " + cfg.cron_secret).encode()
    ):
        raise HTTPException(403)
    return tick()


@api.get("/workspace")
def workspace(db=Depends(connection)):
    control = db.get(Control, 1)
    profile = latest(db)
    rows = []
    for j in db.scalars(
        select(Job)
        .where(
            profile is not None,
            Job.state != "outside",
            (Job.score > 0) | Job.saved | (Job.outcome != ""),
        )
        .order_by(Job.score.desc(), Job.seen.desc())
    ):
        row = jsonable_encoder(j)
        if j.state != "closed" and (j.misses or now() - j.verified > 86400):
            row["state"] = "stale"
        elif j.state == "processing" and control.lease <= now():
            row["state"] = "prepare"
        rows.append(row)
    docs = {}
    if profile:
        for resume in db.scalars(
            select(Resume).where(Resume.profile_id == profile.id).order_by(Resume.id)
        ):
            docs[resume.job_id] = resume
    for row in rows:
        doc = docs.get(row["id"])
        if row["state"] == "ready" and doc and doc.revision == row["revision"]:
            row["resume"] = doc
    return dict(
        jobs=rows,
        profile=profile.data if profile else ProfileData(),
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
                    Job.state.in_(["ready", "review"]),
                    Job.misses == 0,
                    Job.verified > now() - 86400,
                    Job.outcome == "",
                )
                .order_by(Event.id.desc())
            )
        ),
        synced=control.synced,
        quota=control.quota,
        model=MODEL,
        limit=cfg.gemini_rpd
        if cfg.gemini_api_key
        and cfg.gemini_unbilled
        and cfg.gemini_rpm
        and cfg.gemini_tpm
        else 0,
    )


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
        parse_key(source.key)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    db.merge(Feed(key=source.key, enabled=source.enabled))
    return {"ok": True}


@api.post("/jobs/{key}/confirm")
def confirm(key: int, revision: str, db=Depends(connection)):
    job = db.get(Job, key, with_for_update=True)
    if (
        not job
        or job.state != "review"
        or job.revision != revision
        or job.misses
        or now() - job.verified > 86400
    ):
        raise HTTPException(409, "The listing changed. Refresh before confirming.")
    p = ProfileData(**latest(db).data)
    if not (p.name and p.contact and p.education and candidates(job, p)):
        raise HTTPException(
            422, "Complete your profile and approve matching evidence first."
        )
    job.state = "prepare"
    job.attempts = job.next_attempt = 0
    job.reasons = [
        "Eligibility confirmed by you",
        *[x for x in job.reasons if "+" in x or "•" in x],
    ]
    db.execute(update(Event).where(Event.job_id == key).values(archived=True))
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
