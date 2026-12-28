import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

import auth
import pipeline
from db import Base, Control, Feed, Job, now, settings
from discovery import normalize, parse_key, sync
from main import app
from matching import ProfileData, assemble, evaluate

PROFILE = dict(
    name="Example",
    contact="a@example.org",
    education="Student",
    graduation=2027,
    locations=["India"],
    skills=["Python", "SQL", "Docker"],
    claims=[
        dict(
            id="c1",
            section="Projects",
            heading="Queue",
            tags=["SQL"],
            text="Built SQL queues",
            approved=True,
        ),
        dict(
            id="c2",
            section="Experience",
            heading="Team",
            tags=["SQL"],
            text="Unverified",
        ),
    ],
)
ROW = dict(
    title="Backend Intern",
    id=1,
    location={"name": "India"},
    absolute_url="https://job-boards.greenhouse.io/acme/jobs/1",
    content="Design and build production Python SQL Docker services with mentorship.",
)
KEY = "greenhouse:acme"


@pytest.fixture()
def harness(tmp_path, monkeypatch):
    engine = create_engine("sqlite:///" + str(tmp_path / "test.db"))
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    with sessions.begin() as db:
        db.add(Control(id=1, owner="owner"))
    for module in [auth, pipeline]:
        monkeypatch.setattr(module, "Session", sessions)
    monkeypatch.setattr(settings, "auto_discovery", False)
    monkeypatch.setattr(settings, "cron_secret", "z" * 40)
    monkeypatch.setattr(settings, "gemini_unbilled", False)
    monkeypatch.setattr(pipeline, "verify", lambda j: True)
    monkeypatch.setattr(
        pipeline, "fetch", lambda key: list(normalize(key, {"jobs": [ROW, ROW]}))
    )
    with TestClient(app) as client:
        yield client, sessions


def test_only_active_batch_is_processing(harness, monkeypatch):
    client, sessions = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    client.put("/api/feed", json={"key": KEY})
    monkeypatch.setattr(
        pipeline,
        "fetch",
        lambda key: list(
            normalize(key, {"jobs": [{**ROW, "id": i} for i in range(5)]})
        ),
    )

    def states():
        return [j["state"] for j in client.get("/api/workspace").json()["jobs"]]

    pipeline.tick()
    assert states() == []
    client.put("/api/profile?version=0", json=PROFILE)
    assert states() == ["prepare"] * 5

    def check_batch(job):
        active = states()
        assert active.count("processing") == 3
        assert active.count("prepare") == 2
        raise RuntimeError("worker interrupted")

    monkeypatch.setattr(pipeline, "verify", check_batch)
    with pytest.raises(RuntimeError, match="interrupted"):
        pipeline.tick()
    assert states() == ["prepare"] * 5
    monkeypatch.setattr(pipeline, "verify", lambda job: True)
    pipeline.tick()
    assert states().count("ready") == 3
    assert states().count("prepare") == 2


def test_profile_filters_cached_jobs_without_waiting_for_cron(harness, monkeypatch):
    client, _ = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    client.put("/api/feed", json={"key": KEY})
    rows = [
        {**ROW, "id": i, "title": title}
        for i, title in enumerate(
            ["Software Engineer Intern", "Talent Acquisition Intern", "Platform Intern"]
        )
    ]
    monkeypatch.setattr(
        pipeline, "fetch", lambda key: list(normalize(key, {"jobs": rows}))
    )
    pipeline.tick()
    assert not client.get("/api/workspace").json()["jobs"]
    client.put("/api/profile?version=0", json=PROFILE)
    assert {j["title"] for j in client.get("/api/workspace").json()["jobs"]} == {
        "Software Engineer Intern",
        "Platform Intern",
    }
    client.put(
        "/api/profile?version=1", json={**PROFILE, "roles": ["design"], "skills": []}
    )
    assert not client.get("/api/workspace").json()["jobs"]


def test_owner_and_cron_are_separate(harness):
    client, _ = harness
    assert client.get("/api/workspace").status_code in (401, 403)
    assert client.post("/internal/tick").status_code == 403
    assert (
        client.get(
            "/api/workspace",
            headers={"Authorization": "Bearer " + auth.tokens.dumps("other")},
        ).status_code
        == 403
    )


def test_day_and_history(harness):
    client, sessions = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    assert client.put("/api/profile?version=0", json=PROFILE).is_success
    assert client.put("/api/feed", json={"key": KEY}).is_success
    assert client.put("/api/feed", json={"key": "lever:../private"}).status_code == 422

    def run():
        res = client.post(
            "/internal/tick",
            headers={"Authorization": "Bearer " + settings.cron_secret},
        )
        assert res.is_success
        return client.get("/api/workspace").json()

    run()
    with sessions.begin() as db:
        db.get(Feed, KEY).checked = 0
    data = run()
    assert len(data["events"]) == len(data["jobs"]) == 1
    j = data["jobs"][0]
    assert j["state"] == "ready" and j["outcome"] == ""
    doc = j["resume"]
    assert [c["id"] for c in doc["content"]["bullets"]] == ["c1"]
    assert client.patch(
        "/api/jobs/1", json={"outcome": "Applied", "submitted": doc["id"]}
    ).is_success
    assert client.put(
        "/api/profile?version=1", json={**PROFILE, "name": "Edited"}
    ).is_success
    assert client.get("/api/resumes/1").json()["content"]["name"] == "Example"
    assert client.put("/api/profile?version=1", json=PROFILE).status_code == 409


def test_eligibility():
    j = Job(**next(normalize(KEY, {"jobs": [ROW]})))
    p = ProfileData(**PROFILE)
    assert evaluate(j, p)[0] == "prepare"
    with pytest.raises(ValueError):
        assemble(j, p, [("c2", 0)])
    j.description += " Must graduate in 2028."
    assert evaluate(j, p)[0] == "archive"
    p.graduation = None
    assert evaluate(j, p)[0] == "prepare"


def test_modes_balance_and_fill_shortfalls():
    from discovery import balanced, work_mode

    remote = [Job(location="India · remote", title="Intern") for _ in range(14)]
    onsite = [Job(location="Mumbai, India · onsite", title="Intern") for _ in range(18)]
    jobs = balanced(onsite + remote)
    assert sum(work_mode(j) == "Remote" for j in jobs[:20]) == 11
    assert set(jobs) == set(remote + onsite)
    assert balanced(onsite) == onsite
    assert balanced(onsite + remote, remote[:2])[0] == onsite[0]
    assert work_mode(Job(location="India", title="Intern")) == "Unspecified"
    assert work_mode(Job(location="Hybrid", title="Remote Intern")) == "Hybrid"


def test_lifecycle(harness):
    _, sessions = harness
    with sessions.begin() as db:
        f = Feed(key=KEY)
        db.add(f)
        sync(db, f, list(normalize(KEY, {"jobs": [ROW]})))
        sync(db, f, [])
        j = db.scalar(select(Job))
        assert j.state != "closed"
        sync(db, f, [])
        assert j.state == "closed"
        sync(db, f, list(normalize(KEY, {"jobs": [ROW]})))
        assert j.state == "pending"
        db.get(Control, 1).lease = now() + 5
    assert pipeline.tick() == {"busy": True}


def test_limits(harness, monkeypatch):
    for k, v in dict(
        gemini_unbilled=True,
        gemini_api_key="test",
        gemini_rpm=10,
        gemini_rpd=1,
        gemini_tpm=100,
    ).items():
        monkeypatch.setattr(settings, k, v)
    assert not pipeline.reserve(90)
    assert pipeline.reserve(60)
    assert not pipeline.reserve(1)


def test_gemini_only_ranks_permitted_text(harness, monkeypatch):
    import httpx

    p = ProfileData(**PROFILE)
    p.claims[0].public = True
    p.claims[0].variants = ["Implemented SQL queues"]
    job = Job(id=7, **next(normalize(KEY, {"jobs": [ROW]})))
    monkeypatch.setattr(pipeline, "reserve", lambda n: True)

    def answer(url, headers, json, timeout):
        text = json["contents"][0]["parts"][0]["text"]
        assert (
            p.contact not in text
            and "Unverified" not in text
            and "Implemented SQL queues" in text
        )
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={"candidates": [{"content": {"parts": [{"text": '{"7":[[0,1]]}'}]}}]},
        )

    monkeypatch.setattr(pipeline.httpx, "post", answer)
    result = pipeline.rank_one(job, p)
    assert assemble(job, p, result[7])["bullets"][0]["text"] == "Implemented SQL queues"


def test_uncertain_location_prepares_without_confirmation(harness):
    client, sessions = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    client.put("/api/profile?version=0", json={**PROFILE, "locations": []})
    client.put("/api/feed", json={"key": KEY})
    pipeline.tick()
    job = client.get("/api/workspace").json()["jobs"][0]
    assert job["state"] == "ready"
    assert "Confirm location or remote eligibility" in job["reasons"]
    data = client.get("/api/workspace").json()
    assert data["jobs"][0]["state"] == "ready"
    assert len(data["events"]) == 1


@pytest.mark.parametrize(
    "location",
    ["Remote", "Remote - US", "Indianapolis, IN", "Singapore", "Hybrid", "London, UK"],
)
def test_exclude_unconfirmed_locations(location):
    assert not list(normalize(KEY, {"jobs": [{**ROW, "location": {"name": location}}]}))


@pytest.mark.parametrize(
    "fields",
    [
        {"location": "Bengaluru", "workplaceType": "onsite"},
        {"location": "Remote - India"},
        {"location": "Remote", "country": "IN"},
        {"location": "Mumbai", "workplaceType": "hybrid"},
        {"location": "London", "secondaryLocations": [{"location": "Gurugram"}]},
        {"location": "Boston", "categories": {"allLocations": ["Boston", "Pune"]}},
    ],
)
def test_india_modes(fields):
    row = next(normalize(KEY, {"jobs": [{**ROW, **fields}]}))
    assert "India" in row["location"]
    assert evaluate(Job(**row), ProfileData(**PROFILE))[0] == "prepare"


@pytest.mark.parametrize(
    "title,first",
    [
        ("Cybersecurity Intern", "Security"),
        ("Developer Tooling Intern", "DevTools"),
        ("Full-stack Intern", "Fullstack"),
    ],
)
def test_project_selection(title, first):
    job = Job(title=title, description="Python")
    claims = [
        dict(
            id=str(i),
            heading=name,
            section="Projects",
            text=f"Contribution {i}",
            tags=["Python"],
            approved=True,
            project={"fields": [name]},
        )
        for i, name in enumerate(
            ["Cloud", "DevTools", "Fullstack", "Security", "Security"]
        )
    ]
    p = ProfileData(claims=claims)
    bullets = assemble(job, p)["bullets"]
    assert bullets[0]["heading"] == first
    assert len({b["heading"] for b in bullets[:3]}) == 3
    assert len({b["heading"] for b in bullets}) == 3
    job.description = ""
    assert {b["heading"] for b in assemble(job, p)["bullets"]} == {first}


def test_sources():
    for k in ["lever:../../", "greenhouse:", "ashby:https://example.org"]:
        with pytest.raises(ValueError):
            parse_key(k)
    assert not list(
        normalize(KEY, {"jobs": [{**ROW, "absolute_url": "http://127.0.0.1"}]})
    )
    for provider, field, domain in [
        ("lever", "hostedUrl", "jobs.lever.co"),
        ("ashby", "jobUrl", "jobs.ashbyhq.com"),
    ]:
        row = {**ROW, "absolute_url": None, field: "https://" + domain + "/co/abc"}
        assert (
            len(
                list(
                    normalize(
                        provider + ":co",
                        [row] if provider == "lever" else {"jobs": [row]},
                    )
                )
            )
            == 1
        )


def test_expansion_and_leads(harness, monkeypatch):
    import network

    client, sessions = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    row = network.lead(
        "https://hasjob.co/a/123",
        "SDE Intern",
        "Example",
        "Bangalore, India",
        "Python SQL Docker",
    )
    for key in ["network:hasjob", "network:yc"]:
        assert client.put("/api/feed", json={"key": key}).is_success
        monkeypatch.setitem(pipeline.SOURCES, key, lambda: ([row, row], [KEY, KEY]))
    client.put("/api/feed", json={"key": KEY, "enabled": False})
    assert client.put("/api/feed", json={"key": "network:unknown"}).status_code == 422
    pipeline.tick()
    assert client.get("/api/workspace").json()["jobs"] == []
    client.put("/api/profile?version=0", json=PROFILE)
    with sessions.begin() as db:
        old = db.scalar(select(Job))
        old.state = "lead"
        old.verified = now() - 2 * 86400
    monkeypatch.setattr(
        pipeline, "verify", lambda j: pytest.fail("Do not fetch third-party links")
    )
    pipeline.tick()
    jobs = client.get("/api/workspace").json()["jobs"]
    assert [j["state"] for j in jobs] == ["ready"]
    assert jobs[0]["resume"]["content"]["bullets"]
    with sessions.begin() as db:
        assert not db.get(Feed, KEY).enabled
        job = db.get(Job, jobs[0]["id"])
        sync(db, db.get(Feed, job.feed), [], partial=True)
        assert job.state == "ready"
        job.verified = now() - 8 * 86400
        sync(db, db.get(Feed, job.feed), [], partial=True)
        assert job.state == "closed"


def test_search_limits_and_targets(harness, monkeypatch):
    import network

    _, sessions = harness
    p = ProfileData(**PROFILE)
    monkeypatch.setattr(settings, "tavily_api_key", "")
    with sessions.begin() as db:
        assert network.search(db, p) is None
        monkeypatch.setattr(settings, "tavily_api_key", "test")
        monkeypatch.setattr(settings, "tavily_monthly_limit", 1)
        payload = network.search(db, p)
        assert payload["search_depth"] == "basic" and p.contact not in str(payload)
        assert network.search(db, p) is None
        monkeypatch.setattr(network, "now", lambda: now() + 7200)
        assert network.search(db, p) is None
        assert network.search_used(db.get(Control, 1)) == 1
    assert network.board("https://jobs.lever.co/a/abc") == "lever:a"
    assert not network.board("https://jobs.lever.co")
    assert not network.board("https://jobs.lever.co.evil.com/a/abc")
    assert not network.lead("https://hasjob.co/a/1", "SDE Intern", "X", "Remote USA")


def test_search_filters(harness, monkeypatch):
    import httpx

    import network

    urls = [
        "https://wellfound.com/jobs/123",
        "https://wellfound.com.example.org/jobs/123",
        "https://jobs.lever.co/acme/abc",
    ]
    results = [dict(url=url, title="Software Engineer Intern India") for url in urls]
    results.append(
        dict(
            url=urls[0],
            title="Developer Intern USA",
            content="Our clients are in India",
        )
    )
    monkeypatch.setattr(
        httpx,
        "post",
        lambda *a, **kw: httpx.Response(
            200, json={"results": results}, request=httpx.Request("POST", a[0])
        ),
    )
    rows, keys = network.web_results(
        {"include_domains": ["wellfound.com", "jobs.lever.co"]}
    )
    assert keys == ["lever:acme"]
    assert [r["url"] for r in rows] == urls[:1]


def test_resume_preserves_roles_and_certifications_without_keyword_overlap():
    job = Job(title="Backend Intern", description="Python")
    claims = [
        dict(
            id=str(i),
            heading=f"Tool {i}",
            section="Projects",
            text=f"Built {i}",
            tags=["Python"],
            approved=True,
        )
        for i in range(8)
    ]
    claims.extend(
        dict(
            id=f"role{i}",
            heading=f"Team {i}",
            section="Experience",
            text="Maintained services",
            approved=True,
            project=dict(
                role="Developer", stack="Go", links="site https://example.org"
            ),
        )
        for i in range(3)
    )
    claims.append(
        dict(
            id="cert",
            section="Awards",
            heading="Certificate",
            text="Issuer",
            approved=True,
        )
    )
    claims.append(
        dict(id="draft", section="Experience", heading="Draft", text="Private")
    )
    p = ProfileData(claims=claims)
    result = assemble(job, p)
    assert [b["id"] for b in result["bullets"]] == [
        "role0",
        "role1",
        "role2",
        "cert",
        "0",
    ]
    assert result["bullets"][0]["role"] == "Developer"
    with pytest.raises(ValueError):
        assemble(Job(title="Sales", description=""), p)


def test_projects_cover_distinct_requirements_ahead_of_keyword_repetition():
    job = Job(title="Backend Intern", description="Python FastAPI SQL Docker")
    claims = [
        dict(
            id=str(i),
            heading=name,
            section="Projects",
            text=bullet,
            tags=tags,
            project={"fields": ["Backend"]},
            approved=True,
            public=True,
        )
        for i, (name, bullet, tags) in enumerate(
            [
                ("Service A", "Built a service.", ["Python", "FastAPI", "SQL"]),
                ("Service B", "Built another service.", ["Python", "FastAPI", "SQL"]),
                ("Service C", "Built a third service.", ["Python", "FastAPI", "SQL"]),
                ("Deployment", "Automated deployment and monitoring.", ["Docker"]),
                ("Worker pool", "Built parallel workers.", ["Python"]),
            ]
        )
    ]
    profile = ProfileData(claims=claims)
    expected = ["Service A", "Deployment", "Worker pool"]
    for picks in (None, [("0", 0), ("3", 0)]):
        bullets = assemble(job, profile, picks)["bullets"]
        assert [bullet["heading"] for bullet in bullets] == expected


def test_automatic_tick_respects_persisted_schedule(harness, monkeypatch):
    _, sessions = harness
    calls = []
    monkeypatch.setattr(pipeline, "poll", lambda lease: calls.append(lease))
    assert pipeline.tick(automatic=True) == {"ok": True}
    assert pipeline.tick(automatic=True) == {"due": False}
    assert len(calls) == 1
    with sessions() as db:
        control = db.get(Control, 1)
        assert control.lease == 0
        assert control.quota["scheduler"]["finish"] == control.synced


def test_tracking_parameters_do_not_duplicate_leads():
    from network import lead

    a = lead(
        "https://example.org/jobs/1?id=2&utm_source=feed#apply",
        "Backend Intern",
        "Example",
        "India",
    )
    b = lead("https://example.org/jobs/1?id=2", "Backend Intern", "Example", "India")
    assert a == b


def test_gemini_edits_preserve_quantities_and_qualifiers():
    from matching import grounded_wording

    source = "Developed a service for up to 20 users in order to test latency."
    assert grounded_wording(
        "Built a service for up to 20 users to test latency.", source
    ).startswith("Built")
    assert (
        grounded_wording("Built a service for 20 users to test latency.", source)
        == source
    )
    assert (
        grounded_wording("Built a service for up to 200 users to test latency.", source)
        == source
    )


def test_compact_workspace_keeps_private_fields_in_detail_endpoints(harness):
    client, _ = harness
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    client.put("/api/feed", json={"key": KEY})
    client.put("/api/profile?version=0", json=PROFILE)
    pipeline.tick()
    data = client.get("/api/workspace?compact=true").json()
    assert set(data["profile"]) == {"name"}
    (job,) = data["jobs"]
    assert "description" not in job and "notes" not in job
    assert set(job["resume"]["content"]) == {"method"}
    assert client.get(f"/api/jobs/{job['id']}/detail").json()["description"]
    assert client.get(f"/api/resumes/{job['resume']['id']}").json()["content"][
        "bullets"
    ]


def test_gemini_is_manual_and_pause_preserves_previous_resume(harness, monkeypatch):
    import main

    client, sessions = harness
    monkeypatch.setattr(main, "Session", sessions)
    client.headers["Authorization"] = "Bearer " + auth.tokens.dumps("owner")
    client.put("/api/feed", json={"key": KEY})
    data = {**PROFILE, "claims": [{**PROFILE["claims"][0], "public": True}]}
    client.put("/api/profile?version=0", json=data)

    def unexpected(*args):
        pytest.fail("Automatic processing must not call Gemini")

    monkeypatch.setattr(pipeline, "rank_one", unexpected)
    pipeline.tick()
    [job] = client.get("/api/workspace").json()["jobs"]
    assert job["resume"]["content"]["method"] == "Local"
    path = f"/api/jobs/{job['id']}/gemini"
    client.put("/api/gemini", json={"paused": True})
    assert client.post(path).status_code == 409
    client.put("/api/gemini", json={"paused": False})
    monkeypatch.setattr(main, "rank_one", lambda job, p: {})
    assert client.post(path).status_code == 503
    monkeypatch.setattr(main, "rank_one", lambda job, p: {job.id: [("c1", 0)]})
    assert client.post(path).is_success
    versions = client.get(f"/api/jobs/{job['id']}/resumes").json()
    assert [doc["method"] for doc in versions] == ["Gemini", "Local"]
