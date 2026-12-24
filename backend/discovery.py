import hashlib
import html
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select, update

from db import Event, Job, now

BOARDS = {
    "greenhouse": (
        "https://boards-api.greenhouse.io/v1/boards/{}/jobs?content=true",
        ("greenhouse.io",),
    ),
    "lever": ("https://api.lever.co/v0/postings/{}?mode=json", ("jobs.lever.co",)),
    "ashby": (
        "https://api.ashbyhq.com/posting-api/job-board/{}",
        ("jobs.ashbyhq.com",),
    ),
}


def parse_key(key):
    provider, _, slug = key.partition(":")
    if provider not in BOARDS or not re.fullmatch("[a-zA-Z0-9_-]{1,90}", slug):
        raise ValueError("Use greenhouse:company, ashby:company or lever:company")
    return provider, slug


def clean(text):
    return re.sub(
        r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", " ", html.unescape(text)))
    ).strip()[:30000]


def trusted(url, provider):
    parts = urlsplit(url)
    return (
        parts.scheme == "https"
        and not parts.username
        and parts.path.strip("/")
        and any(
            parts.hostname == domain or (parts.hostname or "").endswith("." + domain)
            for domain in BOARDS[provider][1]
        )
    )


def normalize(key, data):
    provider, slug = parse_key(key)
    rows = data if provider == "lever" else data["jobs"]
    if not isinstance(rows, list) or (
        provider == "greenhouse"
        and data.get("meta", {}).get("total", len(rows)) != len(rows)
    ):
        raise ValueError("Incomplete feed")
    for row in rows:
        if row.get("isListed") is False:
            continue
        title = row.get("title") or row.get("text") or ""
        if not re.search(
            r"\b(interns?|internships?|co[- ]?op|placement student)\b", title, re.I
        ):
            continue
        url = row.get("absolute_url") or row.get("hostedUrl") or row.get("jobUrl")
        # Some employers redirect to a custom site. Always enter through the
        # board's canonical job-specific link and never fetch a custom host.
        if (
            provider == "greenhouse"
            and str(row.get("id", "")).isdigit()
            and url
            and url.startswith("https://")
        ):
            url = f"https://job-boards.greenhouse.io/{slug}/jobs/{row['id']}"
        if not url or not trusted(url, provider):
            continue
        location = row.get("location") or row.get("categories", {}).get("location", "")
        description = (
            row.get("content")
            or row.get("descriptionPlain")
            or row.get("descriptionHtml")
            or ""
        )
        if provider == "lever":
            description += (
                " "
                + " ".join(x["content"] for x in row.get("lists", []))
                + " "
                + (row.get("additionalPlain") or "")
            )
        posted = row.get("publishedAt") or row.get("first_published") or ""
        if row.get("createdAt"):
            posted = datetime.fromtimestamp(
                row["createdAt"] / 1000, timezone.utc
            ).isoformat()
        fields = dict(
            company=row.get("company_name") or slug,
            title=title,
            location=location["name"] if isinstance(location, dict) else location,
            url=url,
            description=clean(description),
            posted=posted,
        )
        yield dict(
            **fields,
            identity=key + ":" + str(row.get("id") or url),
            revision=hashlib.sha256(repr(fields).encode()).hexdigest(),
        )


def fetch(key):
    provider, slug = parse_key(key)
    with httpx.stream("GET", BOARDS[provider][0].format(slug), timeout=7) as response:
        response.raise_for_status()
        raw = bytearray()
        for chunk in response.iter_bytes():
            raw.extend(chunk)
            if len(raw) > 20_000_000:
                raise ValueError("Feed too large")
    import json

    return list(normalize(key, json.loads(raw)))


def sync(db, feed, rows):
    previous = {
        j.identity: j for j in db.scalars(select(Job).where(Job.feed == feed.key))
    }
    for fields in {r["identity"]: r for r in rows}.values():
        job = previous.pop(fields["identity"], None)
        if not job:
            db.add(Job(feed=feed.key, **fields))
            continue
        if job.revision != fields["revision"] or job.state == "closed":
            db.execute(
                update(Event).where(Event.job_id == job.id).values(archived=True)
            )
            for k, v in fields.items():
                setattr(job, k, v)
            job.state = "pending"
            job.attempts = job.next_attempt = 0
        job.verified = now()
        job.misses = 0
    for job in previous.values():
        job.misses += 1
        if job.misses >= 2:
            job.state = "closed"
    feed.success = now()
    feed.error = ""
