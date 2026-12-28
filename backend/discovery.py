import hashlib
import html
import json
import re
from collections import Counter, deque
from datetime import datetime, timezone
from time import monotonic
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select, update

from db import Event, Job, now

BOARDS = {
    "smartrecruiters": (
        "https://api.smartrecruiters.com/v1/companies/{}/postings",
        ("jobs.smartrecruiters.com",),
    ),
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

INDIA = re.compile(
    r"\b(?:india|bengaluru|bangalore|gurugram|gurgaon|mumbai|hyderabad|chennai|pune|"
    r"noida|delhi|kolkata|ahmedabad|jaipur|kochi|cochin|indore|coimbatore|chandigarh|"
    r"mohali|thiruvananthapuram|trivandrum|mysuru|mysore|nagpur|surat|bhubaneswar|"
    r"karnataka|maharashtra|telangana|tamil nadu|kerala|gujarat|uttar pradesh|haryana|"
    r"rajasthan|madhya pradesh|west bengal|andhra pradesh|goa|odisha|lucknow|vadodara)\b",
    re.I,
)


def india_location(row):
    """Require positive location evidence. Remote alone gives no country."""
    categories = row.get("categories") or {}
    primary = row.get("location") or categories.get("location") or ""
    if isinstance(primary, dict):
        primary = primary.get("name") or ""
    address = (row.get("address") or {}).get("postalAddress") or {}
    country = row.get("country") or address.get("addressCountry") or ""
    options = [(primary, country)]
    options.extend((loc, "") for loc in categories.get("allLocations") or [])
    for extra in row.get("secondaryLocations") or []:
        postal = (extra.get("address") or {}).get("postalAddress") or {}
        options.append(
            (extra.get("location") or "", postal.get("addressCountry") or "")
        )
    for name, code in options:
        if code and code.lower() not in ("india", "in", "ind"):
            continue
        if not (code or INDIA.search(name) or name == "IN"):
            continue
        label = (
            name
            if re.search(r"\bindia\b", name, re.I)
            else ", ".join(x for x in [name, "India"] if x)
        )
        mode = row.get("workplaceType") or ("Remote" if row.get("isRemote") else "")
        if (
            mode
            and mode.lower() not in ("unspecified", "unknown")
            and mode.lower() not in label.lower()
        ):
            label += " · " + mode
        return label
    return None


def freshness_window(feed):
    return 7 * 86400 if feed.startswith("network:") else 86400


def fresh_jobs():
    from sqlalchemy import case

    return Job.verified > now() - case(
        (Job.feed.startswith("network:"), 7 * 86400), else_=86400
    )


def work_mode(job):
    for value in (job.location, job.title):
        if re.search(r"\bhybrid\b", value, re.I):
            return "Hybrid"
        if re.search(
            r"\b(on[- ]?site|in[- ]office|non[- ]remote|work from office|wfo)\b",
            value,
            re.I,
        ):
            return "On-site"
        if re.search(r"\b(remote|work from home|wfh)\b", value, re.I):
            return "Remote"
    return "Unspecified"


def balanced(jobs, recent=()):
    """Interleave known modes at 55:45 without inventing or dropping openings."""
    counts = Counter(work_mode(j) for j in recent)
    queues = {"Remote": deque(), "On-site": deque()}
    modes = [work_mode(j) for j in jobs]
    for j, mode in zip(jobs, modes):
        if mode in queues:
            queues[mode].append(j)
    result = []
    for j, mode in zip(jobs, modes):
        if mode not in queues:
            result.append(j)
            continue
        prefer_remote = 9 * counts["Remote"] <= 11 * counts["On-site"] + 0.5
        pick = (
            "Remote"
            if queues["Remote"] and (prefer_remote or not queues["On-site"])
            else "On-site"
        )
        result.append(queues[pick].popleft())
        counts[pick] += 1
    return result


def parse_key(key):
    provider, _, slug = key.partition(":")
    if provider not in BOARDS or not re.fullmatch("[a-zA-Z0-9_-]{1,90}", slug):
        raise ValueError(
            "Use greenhouse, ashby, lever or smartrecruiters followed by :company"
        )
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
        location = india_location(row)
        if not location:
            continue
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
            location=location,
            url=url,
            description=clean(description),
            posted=posted,
        )
        yield dict(
            **fields,
            identity=key + ":" + str(row.get("id") or url),
            revision=hashlib.sha256(repr(fields).encode()).hexdigest(),
        )


def download(url, limit=20_000_000):
    started = monotonic()
    with httpx.stream("GET", url, timeout=7) as response:
        response.raise_for_status()
        raw = bytearray()
        for chunk in response.iter_bytes():
            raw.extend(chunk)
            if len(raw) > limit or monotonic() - started > 15:
                raise ValueError("Feed too large")
    return raw


def smartrecruiters(slug):
    started = monotonic()
    base = BOARDS["smartrecruiters"][0].format(slug)
    rows = []
    for offset in range(0, 500, 100):
        data = json.loads(
            download(f"{base}?country=in&q=intern&limit=100&offset={offset}")
        )
        for item in data["content"]:
            if not re.search(r"\bintern(?:ship)?s?\b", item["name"], re.I):
                continue
            if (
                monotonic() - started > 20
                or len(rows) >= 20
                or not str(item["id"]).isdigit()
            ):
                raise ValueError("Incomplete board")
            detail = json.loads(download(base + "/" + str(item["id"])))
            loc = detail["location"]
            if loc.get("country", "").lower() != "in":
                continue
            sections = detail["jobAd"]["sections"]
            rows.append(
                dict(
                    id=item["id"],
                    title=detail["name"],
                    company_name=item["company"]["name"],
                    location=loc.get("fullLocation") or loc.get("city"),
                    country="IN",
                    workplaceType="Hybrid"
                    if loc.get("hybrid")
                    else "Remote"
                    if loc.get("remote")
                    else "",
                    jobUrl=detail["postingUrl"],
                    publishedAt=detail.get("releasedDate"),
                    content=" ".join(
                        s.get("text", "")
                        for s in sections.values()
                        if isinstance(s, dict)
                    ),
                )
            )
        if offset + len(data["content"]) >= data["totalFound"]:
            return {"jobs": rows}
    raise ValueError("Incomplete board")


def fill_description(row, provider, slug):
    if row["description"]:
        return
    job_id = row["identity"].rsplit(":", 1)[-1]
    if provider == "greenhouse" and job_id.isdigit():
        endpoint = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{job_id}"
    elif provider == "lever" and re.fullmatch(r"[a-f0-9-]{36}", job_id, re.I):
        endpoint = f"https://api.lever.co/v0/postings/{slug}/{job_id}?mode=json"
    else:
        return
    try:
        response = httpx.get(endpoint, timeout=3)
        response.raise_for_status()
        data = response.json()
        if str(data.get("id")) != job_id:
            return
        description = clean(data.get("content") or data.get("descriptionPlain") or "")
        if description:
            row["description"] = description
            row["revision"] = hashlib.sha256(
                (row["revision"] + description).encode()
            ).hexdigest()
    except (httpx.HTTPError, ValueError, AttributeError, TypeError):
        return


def fetch(key):
    provider, slug = parse_key(key)
    if provider == "smartrecruiters":
        return list(normalize(key, smartrecruiters(slug)))
    raw = download(BOARDS[provider][0].format(slug))

    rows = list(normalize(key, json.loads(raw)))
    for row in [r for r in rows if not r["description"]][:2]:
        fill_description(row, provider, slug)
    return rows


def sync(db, feed, rows, *, partial=False):
    previous = {
        j.identity: j for j in db.scalars(select(Job).where(Job.feed == feed.key))
    }
    if partial and rows:
        duplicates = set(
            db.scalars(
                select(Job.identity).where(
                    Job.feed != feed.key,
                    Job.identity.in_([r["identity"] for r in rows]),
                )
            )
        )
        rows = [r for r in rows if r["identity"] not in duplicates]
    if partial and rows:
        urls = {
            j.url
            for j in db.scalars(
                select(Job).where(
                    Job.feed != feed.key,
                    Job.url.in_([r["url"] for r in rows]),
                    Job.state.not_in(["closed", "outside"]),
                )
            )
        }
        rows = [r for r in rows if r["url"] not in urls or r["identity"] in previous]
    for fields in {r["identity"]: r for r in rows}.values():
        job = previous.pop(fields["identity"], None)
        if not job:
            db.add(Job(feed=feed.key, **fields))
            continue
        if job.revision != fields["revision"] or job.state in ("closed", "outside"):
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
        if partial:
            if job.verified < now() - 7 * 86400:
                job.state = "closed"
            continue
        if job.state == "outside":
            continue
        job.misses += 1
        if job.misses >= 2:
            job.state = "closed"
    feed.success = now()
    feed.error = ""
