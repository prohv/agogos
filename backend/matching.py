import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from db import now


class Project(BaseModel):
    role: str = ""
    stack: str = ""
    links: str = ""
    fields: list[str] = []
    problem: str = ""
    architecture: str = ""
    contribution: str = ""
    highlights: list[str] = []
    tradeoffs: str = ""
    validation: str = ""


class Claim(BaseModel):
    project: Project | None = None
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=100)
    heading: str = Field(min_length=1, max_length=145)
    section: str = Field(pattern="^(Projects|Experience|Awards)$")
    text: str = Field(min_length=1, max_length=400)
    tags: list[str] = []
    evidence: str = ""
    approved: bool = False
    public: bool = False
    variants: list[str] = []


class ProfileData(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = ""
    contact: str = ""
    education: str = ""
    graduation: int | None = None
    roles: list[str] = [
        "backend",
        "software engineering",
        "platform engineering",
        "developer tools",
        "cloud security",
        "cybersecurity",
    ]
    locations: list[str] = ["India"]
    exclusions: list[str] = []
    authorization: list[str] = []
    skills: list[str] = []
    claims: list[Claim] = []


def contains(text, term):
    return bool(
        term.strip()
        and re.search(r"(?<!\w)" + re.escape(term.strip()) + r"(?!\w)", text, re.I)
    )


def evaluate(job, p):
    title = job.title.lower()
    if getattr(job, "feed", "") == "network:search" and re.search(
        r"\b[\d,]+\+? .*?\b(?:jobs|internships) in\b", title
    ):
        return "archive", 0, ["Search results page"]
    text = title + " " + job.description.lower()
    if any(contains(text, x) for x in p.exclusions):
        return "archive", 0, ["Excluded keyword"]
    if re.search(r"\bph\.?d\.?(?: student)?\b", title):
        education = p.education.lower()
        if not re.search(r"\bph\.?d\.?|doctorate|doctoral\b", education):
            return "archive", 0, ["Doctoral internship conflicts with education"]
    location = job.location
    place = any(contains(location, x) for x in p.locations)
    gaps = []
    if not place:
        gaps.append("Confirm location or remote eligibility")
    if not job.description:
        gaps.append("Missing job description")
    for sentence in re.split(r"[.;\n]", job.description):
        if re.search(r"graduat|class of|batch of", sentence, re.I):
            years = [int(y) for y in re.findall(r"\b20[2-4]\d\b", sentence)]
            if years and p.graduation not in years:
                if (
                    p.graduation
                    and len(set(years)) == 1
                    and re.search(r"\b(must|only|required)\b", sentence, re.I)
                    and not re.search("before|after|by |earlier|later", sentence, re.I)
                ):
                    return (
                        "archive",
                        0,
                        ["Graduation requirement conflicts with profile"],
                    )
                gaps.append("Check graduation window")
    if re.search(
        r"visa|sponsorship|authorized to work|work authori|citizenship|security clearance|right to work|permanent resident",
        text,
    ):
        if not any(contains(location, x) for x in p.authorization) or re.search(
            r"citizenship|security clearance|permanent resident", text
        ):
            gaps.append("Confirm work authorization")
    if re.search(
        r"\b(must|required|mandatory)\b.{0,75}\b(phd|ph\.d|masters?|fluent|available|enrolled)\b",
        text,
    ):
        gaps.append("Confirm mandatory qualifications")

    def role_name(value):
        value = re.sub(r"\bengineering\b", "engineer", value.lower().replace("-", " "))
        value = re.sub(
            r"\b(sde|swe|software development engineer|software developer)\b",
            "software engineer",
            value,
        )
        value = re.sub(
            r"\b(cyber security|security engineer|information security)\b",
            "cybersecurity",
            value,
        )
        return re.sub(r"\bfull stack\b", "fullstack", value)

    direct = any(contains(role_name(title), role_name(x)) for x in p.roles)
    skills = [s for s in dict.fromkeys(p.skills) if contains(text, s)]
    matches = candidates(job, p)
    # Recruiting and sales ads often mention the engineering teams they support.
    unrelated = re.search(
        r"\b(hr|talent acquisition|recruit\w*|sales|marketing|business development|people operations|business growth)\b",
        title,
    )
    if not direct and (unrelated or len(skills) < 2 or not matches):
        return "archive", 0, ["Outside target roles"]
    if not matches or not p.name or not p.contact or not p.education:
        gaps.append("Complete profile and approve relevant evidence")
    value = [
        x
        for x in [
            "mentor",
            "mentorship",
            "ship",
            "design",
            "build",
            "production",
            "stipend",
            "salary",
        ]
        if contains(text, x)
    ]
    fresh = 4
    if job.posted:
        try:
            age = now() - datetime.fromisoformat(job.posted).timestamp()
            fresh = 10 if age < 3 * 86400 else 6 if age < 14 * 86400 else 1
        except ValueError:
            pass
    parts = {
        "Role" if direct else "Adjacent role": 25 if direct else 19,
        "Skills": min(25, 9 * len(skills)),
        "Evidence": 15 if matches else 0,
        "Opportunity": min(15, 5 * len(value)),
        "Freshness": fresh,
        "Location": 10 if place else 0,
    }
    score = sum(parts.values())
    reasons = list(dict.fromkeys(gaps)) + [f"{k} +{v}" for k, v in parts.items()]
    if skills:
        reasons.append("Matched • " + ", ".join(skills))
    if matches:
        reasons.append("Evidence • " + matches[0].heading)
    if value:
        reasons.append("Listing mentions • " + ", ".join(value))
    complete = matches and p.name and p.contact and p.education
    return ("prepare" if complete else "incomplete"), score, reasons


def field_text(value):
    value = re.sub(r"[-_]+", " ", value.lower())
    value = re.sub(r"\bdev(?:eloper)?\s*tool(?:s|ing)?\b", "developer tools", value)
    value = re.sub(r"\b(full|front|back) (stack|end)\b", r"\1\2", value)
    return re.sub(r"\bcyber\s*security\b", "security", value)


PROJECT_STRENGTHS = {
    "performance": r"\b(latency|throughput|benchmark|profil\w*|cach\w*|allocations?)\b",
    "reliability": r"\b(retr(?:y|ies)|idempot\w*|failover|recovery|observability)\b",
    "concurrency": r"\b(concurren\w*|parallel\w*|asynchron\w*|workers?)\b",
    "security": r"\b(auth(?:entication|orization)|security|encrypt\w*|permission\w*)\b",
    "delivery": r"\b(deploy\w*|monitor\w*|ci/cd|infrastructure)\b",
    "user experience": r"\b(accessibility|responsive|usability|user interface)\b",
    "data": r"\b(ingestion|data pipeline\w*|schema\w*|indexing|query optimization)\b",
    "testing": r"\b(unit test\w*|integration test\w*|regression test\w*|test coverage)\b",
}


def project_coverage(job_text, claims):
    coverage = {}
    for claim in claims:
        for tag in claim.tags:
            key = field_text(tag).strip()
            if key and contains(job_text, key):
                coverage["skill", key] = 3
        for field in claim.project.fields if claim.project else ():
            key = field_text(field).strip()
            if key:
                coverage["domain", key] = 4 if contains(job_text, key) else 1
        for name, pattern in PROJECT_STRENGTHS.items():
            if re.search(pattern, claim.text, re.I):
                coverage["strength", name] = (
                    4 if re.search(pattern, job_text, re.I) else 1
                )
    return coverage


def candidates(job, p, *, shareable=False):
    title = field_text(job.title)
    text = job.title + " " + job.description
    description = field_text(job.description)

    def relevance(c):
        fields = c.project.fields if c.project and c.section == "Projects" else []
        domain = max(
            (
                8
                if contains(title, field_text(f))
                else 3
                if contains(description, field_text(f))
                else 0
                for f in fields
            ),
            default=0,
        )
        if not domain and re.search(
            r"\b(?:software (?:engineer(?:ing)?|developer)|sde|swe)\b", title
        ):
            if any(
                field_text(f)
                in {"fullstack", "backend", "frontend", "developer tools", "systems"}
                for f in fields
            ):
                domain = 1
        return domain + min(6, sum(contains(text, t) for t in set(c.tags)))

    ranked = sorted(
        (
            (relevance(c), c)
            for c in p.claims
            if c.approved and (not shareable or c.public)
        ),
        key=lambda pair: -pair[0],
    )
    projects = {}
    scores = {}
    other = []
    for score, c in ranked:
        if not score:
            continue
        if c.section != "Projects":
            other.append(c)
        else:
            projects.setdefault(c.heading, []).append(c)
            scores.setdefault(c.heading, score)
    job_text = field_text(text)
    coverage = {
        name: project_coverage(job_text, claims) for name, claims in projects.items()
    }
    selected = []
    covered = set()

    def gain(name):
        new = [weight for key, weight in coverage[name].items() if key not in covered]
        return (sum(weight for weight in new if weight > 1), new.count(1))

    while projects and len(selected) < (7 if shareable else 3):
        if not selected:
            name = max(projects, key=lambda name: (scores[name], gain(name)))
        else:
            name = max(projects, key=lambda name: (gain(name), scores[name]))
            if gain(name) == (0, 0):
                break
        claims = projects.pop(name)
        if selected:
            # Lead with the evidence that explains why this project earned a slot.
            best = max(
                range(len(claims)),
                key=lambda i: sum(
                    weight
                    for key, weight in project_coverage(job_text, [claims[i]]).items()
                    if key not in covered
                ),
            )
            claims.insert(0, claims.pop(best))
        selected.append(claims)
        covered.update(coverage[name])
    # Reserve one bullet per selected project before adding supporting detail.
    primary = [items[0] for items in selected]
    extra = [c for items in selected for c in items[1:3]]
    return (primary + other[:6] + extra)[:20]


def grounded_wording(proposed, original):
    """Allow stylistic edits with identical claims, numbers, and qualifiers."""
    if not isinstance(proposed, str) or not proposed.strip() or len(proposed) > 400:
        return original
    # A shortlist of equivalent verbs gives the model room to tighten phrasing.
    synonyms = {
        "developed": "built",
        "created": "built",
        "implemented": "built",
        "utilized": "used",
        "leveraged": "used",
        "decreased": "reduced",
    }

    def facts(text):
        text = re.sub(r"\b(?:in order to|with the aim of)\b", "to", text.casefold())
        tokens = re.findall(r"[\w]+|[.%+<>=/#-]", text.rstrip("."))
        # Limit interchangeable action verbs to sentence starts.
        if tokens:
            tokens[0] = synonyms.get(tokens[0], tokens[0])
        return tokens

    return proposed.strip() if facts(proposed) == facts(original) else original


def assemble(job, p, picks=None):
    pool = candidates(job, p)
    if not pool:
        raise ValueError("No approved evidence")
    choices = {
        c.id: c for c in [*pool, *(candidates(job, p, shareable=True) if picks else [])]
    }
    ordered = []
    for key, index, *rewrite in picks or []:
        if (
            key not in choices
            or not isinstance(index, int)
            or not 0 <= index <= len(choices[key].variants)
        ):
            raise ValueError("Unknown evidence")
        c = choices.pop(key)
        original = [c.text, *c.variants][index]
        text = (
            grounded_wording(rewrite[0], original) if rewrite and c.public else original
        )
        ordered.append((c, text))
    ordered.extend((c, c.text) for c in choices.values())
    # Supplement the matched pool only after relevance has been established.
    # Otherwise unrelated jobs could qualify on the strength of a fixed role.
    included = {c.id for c, _ in ordered}
    for c in p.claims:
        if (
            c.approved
            and c.section in ("Experience", "Awards")
            and c.id not in included
        ):
            ordered.append((c, c.text))
    # Keep every role and certification ahead of optional supporting bullets.
    priority = list(dict.fromkeys(c.heading for c in pool if c.section == "Projects"))
    roles = list(
        dict.fromkeys(
            c.heading for c in p.claims if c.approved and c.section == "Experience"
        )
    )
    groups = {}
    for c, line in ordered:
        groups.setdefault((c.section, c.heading), []).append((c, line))
    experience = [groups["Experience", h] for h in roles]
    projects = [groups["Projects", h] for h in priority]
    awards = [pair for pair in ordered if pair[0].section == "Awards"]
    ordered = [g[0] for g in experience] + awards + [g[0] for g in projects]
    for i in (1, 2):
        ordered.extend(g[i] for g in experience if len(g) > i)
        ordered.extend(g[i] for g in projects if len(g) > i)
    bullets = []
    for c, line in ordered:
        if not any(
            b["section"] == c.section
            and b["heading"] == c.heading
            and b["text"] == line
            for b in bullets
        ):
            details = (
                c.project.model_dump(include={"role", "stack", "links"})
                if c.project
                else {}
            )
            bullets.append(
                dict(
                    id=c.id, heading=c.heading, section=c.section, text=line, **details
                )
            )
    return dict(
        name=p.name,
        contact=p.contact,
        education=p.education,
        skills=sorted(p.skills, key=lambda s: not contains(job.description, s))[:24],
        bullets=bullets[: max(13, len(roles) + len(awards) + len(projects))],
        method="Gemini" if picks else "Local",
        template="letter-v2",
        prompt="evidence-v2",
    )
