"""Public internship feeds and opt-in, domain-restricted startup search."""

import hashlib
import html
import json
import re
from datetime import UTC, datetime
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree

import httpx
from sqlalchemy import select

from db import Control, Feed, now, settings
from discovery import INDIA, clean, download, india_location, parse_key

DIRECT = {
    "jobs.ashbyhq.com": "ashby",
    "jobs.lever.co": "lever",
    "jobs.smartrecruiters.com": "smartrecruiters",
    "boards.greenhouse.io": "greenhouse",
    "job-boards.greenhouse.io": "greenhouse",
}
# Only these fixed hosts can be queried. Search hits never control a server URL.
GROUPS = {
    "founders": [
        "ycombinator.com",
        "workatastartup.com",
        "wellfound.com",
        "startup.jobs",
        "foundit.in",
    ],
    "india": [
        "cutshort.io",
        "instahyre.com",
        "weekday.works",
        "hasjob.co",
        "hirist.tech",
        "hirist.com",
        "obby.in",
    ],
    "early-stage": [
        "jobs.accel.com",
        "jobs.techstars.com",
        "jobs.lsvp.com",
        "jobs.antler.co",
        "jobs.blume.vc",
        "jobs.firstround.com",
    ],
    "portfolio": [
        "jobs.a16z.com",
        "jobs.bvp.com",
        "jobs.generalcatalyst.com",
        "jobs.indexventures.com",
        "jobs.insightpartners.com",
    ],
    "remote": [
        "himalayas.app",
        "remotive.com",
        "weworkremotely.com",
        "remoteok.com",
        "remote.co",
    ],
    "specialist": [
        "infosec-jobs.com",
        "cybersecurityjobs.com",
        "devitjobs.com",
        "web3.career",
        "cryptojobslist.com",
        "ai-jobs.net",
    ],
    "campus": [
        "unstop.com",
        "internshala.com",
        "jobs.yourstory.com",
        "linkedin.com",
        "glassdoor.co.in",
    ],
    "boards": list(DIRECT),
}
INTERVALS = {
    "network:india": 7200,
    "network:yc": 3600,
    "network:himalayas": 7200,
    "network:hasjob": 3600,
    "network:employers": 86400,
    "network:search": 3600,
}
STARTUPS = {
    "ashby": "lovable semgrep braintrust elevenlabs railway posthog interview-kickstart linear mercor certa exa zapier supabase coderabbit aistudio openai cohere modal perplexity vapi langchain notion sentry lyzr composio replit",
    "greenhouse": "elastic canonical gitlab airbnb cloudsek datadog mongodb okta twilio grafanalabs roblox hackerrank stripe coinbase netlify newrelic databricks remotecom zscaler vercel cockroachlabs sentinellabs fivetran rubrik figma",
    "lever": "parallelwireless zoox paytm uei zeta fampay netomi",
}
CATALOG = "https://raw.githubusercontent.com/dreamworkhq/Open-Tech-Internships-2027/main/data/"
INTERNSHIP = re.compile(r"\b(?:interns?|internships?|co[- ]?op)\b", re.I)


def board(url):
    parts = urlsplit(url)
    provider = DIRECT.get(parts.hostname)
    if (
        not provider
        or parts.scheme != "https"
        or parts.username
        or parts.netloc != parts.hostname
    ):
        return None
    slug = parts.path.lstrip("/").partition("/")[0]
    if not re.fullmatch(r"[\w-]{1,90}", slug, re.ASCII):
        return None
    return f"{provider}:{slug}"


def register(db, keys, priority=False):
    known = {key.lower() for key in db.scalars(select(Feed.key))}
    for key in keys:
        if key.lower() in known or len(known) >= 1500:
            continue
        if key not in INTERVALS:
            parse_key(key)
        db.add(Feed(key=key, checked=-1 if priority else 0))
        known.add(key.lower())


def lead(url, title, company, location, description="", posted=""):
    parts = urlsplit(url)
    if not (
        parts.scheme == "https"
        and parts.netloc == parts.hostname
        and parts.path.strip("/")
        and INTERNSHIP.search(title)
        and INDIA.search(location)
    ):
        return None
    canonical = urlunsplit(
        (
            parts.scheme,
            parts.netloc.lower(),
            parts.path.rstrip("/"),
            urlencode(
                sorted(
                    (k, v)
                    for k, v in parse_qsl(parts.query, keep_blank_values=True)
                    if not k.lower().startswith("utm_")
                    and k.lower() not in {"gclid", "fbclid", "gh_src", "trk"}
                )
            ),
            "",
        )
    )
    fields = dict(
        url=canonical,
        title=clean(title),
        company=clean(company),
        location=location,
        description=clean(description),
        posted=posted,
    )
    return dict(
        **fields,
        identity="lead:" + hashlib.sha256(canonical.encode()).hexdigest(),
        revision=hashlib.sha256(repr(fields).encode()).hexdigest(),
    )


def india():
    records = json.loads(download(CATALOG + "international-listings.json"))["listings"]
    listings = [
        (j["url"], j["title"], j["company"], j["location"], j.get("postedAt") or "")
        for j in records
        if j.get("locationCountryCode") == "IN"
    ]
    scan = json.loads(download("https://internscan.vercel.app/in/api/active.json"))[
        "jobs"
    ]
    listings.extend(
        (
            j["url"],
            j["title"],
            j["company"],
            ", ".join(j["locations"]),
            j.get("posted") or "",
        )
        for j in scan
        if j.get("country") == "in"
    )
    rows = []
    keys = []
    for url, title, company, location, date in listings:
        key = board(url)
        if key:
            keys.append(key)
            continue
        host = urlsplit(url).hostname or ""
        if not (
            host.endswith(
                (
                    ".myworkdayjobs.com",
                    ".keka.com",
                    ".zohorecruit.in",
                    ".oraclecloud.com",
                    ".eightfold.ai",
                )
            )
            or host
            in {
                "apply.careers.microsoft.com",
                "careers.hpe.com",
                "www.metacareers.com",
                "www.google.com",
                "www.amazon.jobs",
                "jobs.apple.com",
                "careers.google.com",
            }
        ):
            continue
        row = lead(
            url,
            title,
            company,
            location if INDIA.search(location) else location + ", India",
            posted=date,
        )
        if row:
            rows.append(row)
    return rows, keys


def employers():
    keys = [
        provider + ":" + slug
        for provider, slugs in STARTUPS.items()
        for slug in slugs.split()
    ]
    for name in (
        "international-listings",
        "listings",
        "crypto-listings",
        "business-listings",
    ):
        records = json.loads(download(CATALOG + name + ".json"))["listings"]
        keys.extend(k for r in records if (k := board(r["url"])))
    return [], keys


def himalayas():
    rows = []
    # Rotate pages in pairs to stay within the public feed's limits.
    for page in [1, 2 + (now() // 7200) % 8]:
        data = json.loads(
            download(
                f"https://himalayas.app/jobs/api/search?employment_type=Intern&country=India&page={page}"
            )
        )
        for j in data["jobs"]:
            if (
                "India" not in j["locationRestrictions"]
                or int(j.get("expiryDate") or 0) < now()
            ):
                continue
            if urlsplit(j["guid"]).hostname != "himalayas.app":
                continue
            row = lead(
                j["guid"],
                j["title"],
                j["companyName"],
                "Remote · India",
                j["description"],
                datetime.fromtimestamp(int(j["pubDate"]), UTC).isoformat(),
            )
            if row:
                rows.append(row)
    return rows, []


def yc():
    rows = []
    cities = ["bengaluru", "bangalore", "mumbai", "delhi", "hyderabad"]
    city = cities[(now() // 3600) % len(cities)]
    for region in ["india", city]:
        page = download("https://www.ycombinator.com/jobs/location/" + region).decode()
        data = re.search(r'data-page="([^"]+)"', page)
        if not data:
            raise ValueError("Missing YC board")
        for job in json.loads(html.unescape(data[1]))["props"]["jobPostings"]:
            if not re.fullmatch(r"/companies/[\w-]+/jobs/[\w-]+", job["url"]):
                continue
            title = job["title"]
            if job["type"] == "Internship" and not INTERNSHIP.search(title):
                title += " Intern"
            places = [
                p.strip()
                for p in job["location"].split("/")
                if INDIA.search(p) or re.search(r", IN$", p.strip())
            ]
            if not places:
                continue
            location = india_location({"location": " / ".join(places), "country": "IN"})
            row = lead(
                "https://www.ycombinator.com" + job["url"],
                title,
                job["companyName"],
                location,
                job.get("companyOneLiner") or "",
            )
            if row:
                rows.append(row)
    return rows, []


def hasjob():
    raw = download("https://hasjob.co/feed", 2_000_000)
    if b"<!DOCTYPE" in raw.upper():
        raise ValueError("Unsupported XML")
    root = ElementTree.fromstring(raw)
    rows = []
    for entry in root.findall("{*}entry"):
        url = entry.findtext("{*}id", "")
        if urlsplit(url).hostname != "hasjob.co":
            continue
        place = india_location({"location": entry.findtext("{*}location", "")})
        if not place:
            continue
        row = lead(
            url,
            entry.findtext("{*}title", ""),
            urlsplit(url).path.split("/")[1],
            place,
            entry.findtext("{*}content", ""),
            entry.findtext("{*}published", ""),
        )
        if row:
            rows.append(row)
    return rows, []


def search_limit():
    return (
        min(900, max(0, settings.tavily_monthly_limit))
        if settings.tavily_api_key
        else 0
    )


def search_used(control):
    usage = control.quota.get("search", {})
    return (
        usage.get("used", 0)
        if usage.get("month") == datetime.now(UTC).strftime("%Y-%m")
        else 0
    )


def search(db, p):
    control = db.get(Control, 1, with_for_update=True)
    month = datetime.now(UTC).strftime("%Y-%m")
    usage = control.quota.get("search", {})
    used = search_used(control)
    if used >= search_limit() or usage.get("last", 0) > now() - 3600:
        return None
    control.quota = {
        **control.quota,
        "search": {"month": month, "used": used + 1, "last": now()},
    }
    # Reserve one basic search before releasing the lock and contacting Tavily.
    roles = [x for x in p.roles if re.fullmatch(r"[\w +#./-]{2,60}", x)] or [
        "software engineering"
    ]
    group = list(GROUPS)[used % len(GROUPS)]
    role = roles[(used // len(GROUPS) + used) % len(roles)]
    return dict(
        query=f"{role} internship India "
        + (
            "remote"
            if (used + used // len(GROUPS)) % 2 == 0
            else "Bengaluru Hyderabad Pune"
        ),
        include_domains=GROUPS[group],
        search_depth="basic",
        auto_parameters=False,
        max_results=15,
        time_range="month",
        include_answer=False,
        include_raw_content=False,
    )


def web_results(payload):
    res = httpx.post(
        "https://api.tavily.com/search",
        headers={"Authorization": "Bearer " + settings.tavily_api_key},
        json=payload,
        timeout=10,
    )
    res.raise_for_status()
    rows = []
    keys = []
    for item in res.json()["results"]:
        url = item["url"].split("#")[0]
        host = urlsplit(url).hostname or ""
        if not any(
            host == d or host.endswith("." + d) for d in payload["include_domains"]
        ):
            continue
        title = item["title"]
        snippet = clean(item.get("content") or "")
        if not (
            INTERNSHIP.search(title)
            and (
                INDIA.search(title)
                or re.search(
                    r"\b(?:location|based in|remote in)\s*[:\-]?\s*" + INDIA.pattern,
                    snippet,
                    re.I,
                )
            )
        ):
            continue
        key = board(url)
        if key:
            keys.append(key)
            continue
        if not re.search(r"/(?:[^/]+/)+[^/]+", urlsplit(url).path) or re.search(
            r"\b\d+\+? (?:jobs|internships)|internships in\b", title, re.I
        ):
            continue
        row = lead(url, title, host, "India · check listing", snippet)
        if row:
            rows.append(row)
    return rows, keys


SOURCES = {
    "network:india": india,
    "network:yc": yc,
    "network:employers": employers,
    "network:himalayas": himalayas,
    "network:hasjob": hasjob,
}
