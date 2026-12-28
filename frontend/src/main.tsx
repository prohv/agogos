import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowUpRight,
  ArrowRight,
  Bell,
  Bookmark,
  BriefcaseBusiness,
  Check,
  ChevronLeft,
  Download,
  Eye,
  FileText,
  Inbox,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Sun,
  RefreshCw,
  Search,
  Settings2,
  UserRound,
  X,
  Archive,
} from "lucide-react";
import {
  api,
  server,
  logout,
  ago,
  type Workspace,
  type Job,
  type Resume,
  type Save,
} from "./api";
import { ProfileEditor, Sources } from "./Setup";
import "@fontsource-variable/inter/index.css";
import "./style.css";

function ThemeToggle() {
  const [dark, setDark] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  function toggle() {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#f7f8fa" : "#0c121c");
    setDark(!dark);
    try {
      localStorage.setItem("agogos-theme", theme);
    } catch {
      // The toggle still works for this page without storage.
    }
  }
  return (
    <button
      className="theme-toggle"
      type="button"
      title={label}
      aria-label={label}
      onClick={toggle}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
}

function Brand() {
  return (
    <div className="brand">
      <img src="/agogos.svg" width="36" height="36" alt="" />
      agogos
    </div>
  );
}
function Login() {
  return (
    <main className="login">
      <div className="intro">
        <div className="row">
          <Brand />
          <ThemeToggle />
        </div>
        <div>
          <div className="eyebrow">
            <i />
            PRIVATE WORKSPACE
          </div>
          <h1>
            Your internship
            <br />
            radar<span>.</span>
          </h1>
          <p>
            Find relevant openings, review the evidence and take a tailored
            resume to each application.
          </p>
          <a className="primary button" href={server + "/auth/login"}>
            Sign in with Google <ArrowRight />
          </a>
        </div>
        <small>Single-user access · Applications stay in your hands</small>
      </div>
      <div className="poster" aria-hidden="true">
        <div className="row">
          <span>AG / 01</span>
          <span>OPPORTUNITY RADAR</span>
        </div>
        <svg viewBox="0 0 600 640">
          <defs>
            <radialGradient id="sun">
              <stop stopColor="#ffc65f" />
              <stop offset="1" stopColor="#ff6240" />
            </radialGradient>
          </defs>
          <circle cx="347" cy="266" r="148" fill="url(#sun)" />
          {Array.from({ length: 36 }, (_, i) => (
            <ellipse
              key={i}
              cx="300"
              cy="335"
              rx={275 - i * 3}
              ry={84 + i * 3}
              transform={"rotate(" + (-39 + i * 2) + " 300 335)"}
              fill="none"
              stroke="#bad5ec"
              opacity={0.7}
              strokeWidth="1.15"
            />
          ))}
          <circle cx="153" cy="159" r="10" fill="#ebf3e9" />
          <circle cx="455" cy="493" r="6" fill="#ff7141" />
        </svg>
        <div className="row">
          <span>01 / DISCOVER</span>
          <span>02 / PREPARE</span>
          <span>03 / APPLY</span>
        </div>
      </div>
    </main>
  );
}

type PDFState = { url?: string; error?: string; active?: boolean };

function status(job: Job, file?: PDFState) {
  if (job.dismissed || ["archive", "closed"].includes(job.state))
    return "Archived";
  if (job.state === "lead") return "Lead";
  if (file?.error) return "PDF failed";
  if (job.state === "incomplete") return "Profile incomplete";
  if (job.state === "stale" || job.state === "unavailable")
    return "Link unavailable";
  if (job.state === "processing" || file?.active) return "Processing";
  if (file?.url && job.state === "ready") return "Ready to apply";
  return "Queued";
}
function usePdfs(jobs: Job[], focus: number) {
  const [pdfs, set] = useState<Record<number, PDFState>>({});
  const busy = useRef(false);
  const queue = jobs
    .filter(
      (j) =>
        j.resume &&
        (j.id === focus || (j.state === "ready" && !j.dismissed && !j.outcome)),
    )
    .sort((a, b) => Number(b.id === focus) - Number(a.id === focus));
  const next = queue.find((j) => !pdfs[j.resume!.id])?.resume;
  useEffect(() => {
    if (!next || busy.current) return;
    busy.current = true;
    set((prev) => ({ ...prev, [next.id]: { active: true } }));
    import("./pdf")
      .then(async (m) => {
        const doc = Array.isArray(next.content.bullets)
          ? next
          : await api<Resume>("resumes/" + next.id);
        return m.compile(doc.content);
      })
      .then((url) => ({ url }))
      .catch((e) => ({ error: e.message }))
      .then((result) => {
        busy.current = false;
        set((prev) => ({ ...prev, [next.id]: result }));
      });
  }, [next, pdfs]);
  useEffect(() => {
    const current = new Set(jobs.map((j) => j.resume?.id));
    const expired = Object.entries(pdfs).filter(
      ([id, file]) => !current.has(+id) && !file.active,
    );
    if (!expired.length) return;
    for (const [, file] of expired) if (file.url) URL.revokeObjectURL(file.url);
    set((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([id]) => !expired.some(([key]) => key === id),
        ),
      ),
    );
  }, [jobs, pdfs]);
  function retry(id: number) {
    set((prev) => {
      if (!prev[id]?.error) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  return { pdfs, retry };
}
function Initial({ job }: { job: Job }) {
  return (
    <span className={"initial shade" + (job.company.charCodeAt(0) % 4)}>
      {job.company.slice(0, 1).toUpperCase()}
    </span>
  );
}
function Detail({
  job: j,
  back,
  file,
  retryPDF,
  geminiPaused,
  geminiEnabled,
  save,
}: {
  job: Job;
  back: () => void;
  file?: PDFState;
  retryPDF: () => void;
  geminiPaused: boolean;
  geminiEnabled: boolean;
  save: Save;
}) {
  const [preview, show] = useState("");
  const [notes, set] = useState(j.notes);
  const [problem, error] = useState("");
  const [opening, setOpening] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [historyURL, setHistoryURL] = useState("");
  useEffect(
    () => () => {
      if (historyURL) URL.revokeObjectURL(historyURL);
    },
    [historyURL],
  );
  const update = (v: object) => save("jobs/" + j.id, "PATCH", v);
  const [versions, setVersions] =
    useState<{ id: number; created: number; method: string }[]>();
  async function loadVersions() {
    try {
      setVersions(await api("jobs/" + j.id + "/resumes"));
    } catch {
      error("Could not load résumé versions.");
    }
  }
  async function historical(version: number) {
    setOpening(true);
    error("");
    try {
      const doc = await api<Resume>("resumes/" + version);
      const url = await (await import("./pdf")).compile(doc.content);
      setHistoryURL(url);
      show(url);
    } catch {
      error("Unable to compile saved resume");
    } finally {
      setOpening(false);
    }
  }
  const external = j.state !== "closed" && j.state !== "stale";
  return (
    <section className="panel detail">
      <div className="row">
        <button className="plain" onClick={back}>
          <ChevronLeft />
          Back
        </button>
        <button
          aria-label="Toggle saved"
          onClick={() => update({ saved: !j.saved })}
        >
          <Bookmark fill={j.saved ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="flex hero">
        <Initial job={j} />
        <div>
          <h2>{j.title}</h2>
          <p>
            {j.company} · {j.location || "Location unknown"}
          </p>
        </div>
      </div>
      <div className="flex wrap">
        {external && (
          <a
            href={j.url}
            target="_blank"
            rel="noreferrer"
            className="button primary"
          >
            {j.feed?.startsWith("network:")
              ? "View listing"
              : "Open application"}
            <ArrowUpRight />
          </a>
        )}
        {file?.url && (
          <>
            <button onClick={() => show(file.url!)}>
              <Eye /> Preview
            </button>
            <a
              className="button"
              href={file.url}
              download={j.company + "-resume.pdf"}
            >
              <Download />
              PDF
            </a>
          </>
        )}
        <button onClick={() => update({ dismissed: !j.dismissed })}>
          {j.dismissed ? "Restore" : "Dismiss"}
        </button>
      </div>
      <p>
        {j.feed === "network:himalayas" ? (
          <a href="https://himalayas.app/" target="_blank" rel="noreferrer">
            Himalayas
          </a>
        ) : (
          new URL(j.url).hostname
        )}{" "}
        ·{" "}
        {j.posted
          ? "Posted " + new Date(j.posted).toLocaleDateString()
          : "Posting date unknown"}{" "}
        · Discovered {ago(j.seen)}
      </p>
      {file?.error && (
        <button onClick={retryPDF}>
          <RefreshCw /> Retry PDF
        </button>
      )}
      {j.resume && (
        <p>
          {j.resume.content.method} selection ·{" "}
          {file?.error ||
            (file?.url
              ? "One page verified"
              : file?.active
                ? "Preparing PDF"
                : "PDF queued")}
        </p>
      )}
      {preview && (
        <div className="overlay">
          <section>
            <div className="row">
              <a className="button" href={preview} download="resume.pdf">
                <Download />
                Download
              </a>
              <button onClick={() => show("")}>
                <X />
                Close
              </button>
            </div>
            <iframe title="Resume preview" src={preview} />
          </section>
        </div>
      )}
      <h3>
        {j.reasons.length
          ? "Why this matched · " + j.score + "/100"
          : status(j, file)}
      </h3>
      {j.feed?.startsWith("network:") && (
        <p>
          Third-party lead. Check eligibility and availability on the listing.
          Your résumé uses the listing details available from this source.
        </p>
      )}
      {j.state === "pending" && <p>Waiting for the next matching batch.</p>}
      {j.state === "prepare" && <p>Queued for resume preparation.</p>}
      {j.state === "processing" && (
        <p>Verifying the listing and preparing your resume.</p>
      )}
      <div className="flex wrap">
        {j.reasons.map((r) => (
          <span key={r} className="tag">
            {r}
          </span>
        ))}
      </div>
      {!external && (
        <p role="status">
          This listing is stale or closed. You can still download its saved
          résumé.
        </p>
      )}
      <h3>Job description</h3>
      <p className="description">
        {j.description || "See the official listing for details."}
      </p>
      {!!j.score && external && !j.dismissed && !j.outcome && (
        <button
          disabled={
            generating || ["pending", "prepare", "processing"].includes(j.state)
          }
          onClick={() => save("jobs/" + j.id + "/regenerate", "POST")}
        >
          <RefreshCw /> Regenerate résumé
        </button>
      )}
      {j.state === "ready" &&
        external &&
        !j.dismissed &&
        !j.outcome &&
        geminiEnabled && (
          <div className="line">
            <button
              disabled={geminiPaused || generating}
              aria-busy={generating}
              onClick={async () => {
                setGenerating(true);
                try {
                  await save("jobs/" + j.id + "/gemini", "POST");
                } finally {
                  setGenerating(false);
                }
              }}
            >
              {generating ? "Generating with Gemini…" : "Generate with Gemini"}
            </button>
            {geminiPaused && <small>Gemini is paused in Settings.</small>}
          </div>
        )}
      <h3>Application record</h3>
      <p>Update after you submit on the employer website.</p>
      <div className="flex wrap">
        <select
          aria-label="Application status"
          value={j.outcome}
          onChange={(e) =>
            update({
              outcome: e.target.value,
              submitted: e.target.value && !j.outcome ? j.resume?.id : null,
            })
          }
        >
          <option value="">Not applied</option>
          {["Applied", "Interviewing", "Offer", "Rejected", "Withdrawn"].map(
            (o) => (
              <option key={o}>{o}</option>
            ),
          )}
        </select>
        {j.submitted && (
          <button
            onClick={() => historical(j.submitted!)}
            disabled={opening}
            aria-busy={opening}
          >
            <FileText />
            {opening ? "Preparing PDF…" : "Saved version"}
          </button>
        )}
      </div>
      {j.resume && (
        <details
          onToggle={(e) => {
            if (e.currentTarget.open && !versions) loadVersions();
          }}
        >
          <summary>Résumé version history</summary>
          {versions?.map((v) => (
            <div key={v.id} className="row line wrap">
              <span>
                {new Date(v.created * 1000).toLocaleString()} · {v.method}
                {v.id === j.submitted
                  ? " · Submitted"
                  : v.id === j.resume?.id
                    ? " · Latest"
                    : ""}
              </span>
              <div className="flex wrap">
                <button disabled={opening} onClick={() => historical(v.id)}>
                  Preview
                </button>
                {j.outcome && v.id !== j.submitted && (
                  <button
                    onClick={() =>
                      update({ outcome: j.outcome, submitted: v.id })
                    }
                  >
                    Mark as submitted version
                  </button>
                )}
              </div>
            </div>
          ))}
        </details>
      )}
      <p>{problem}</p>
      <textarea
        placeholder="Private notes"
        value={notes}
        onChange={(e) => set(e.target.value)}
      />
      <button onClick={() => update({ notes })}>Save notes</button>
    </section>
  );
}

const pages = [
  "Discover",
  "Notifications",
  "Saved",
  "Applications",
  "Profile",
  "Settings",
  "Overview",
  "Résumés",
];
const icons = [
  LayoutGrid,
  Bell,
  Bookmark,
  BriefcaseBusiness,
  UserRound,
  Settings2,
  LayoutGrid,
  FileText,
];
function feedbackFor(path: string, body: unknown) {
  const fields = (body ?? {}) as Record<string, unknown>;
  if (path.startsWith("profile?")) return ["Saving profile…", "Profile saved"];
  if (path === "feed") return ["Updating sources…", "Sources updated"];
  if (path.startsWith("events"))
    return [
      "Updating notifications…",
      path.includes("archive=true")
        ? "Notification archived"
        : "Marked as read",
    ];
  if (path === "gemini")
    return ["Saving Gemini preference…", "Gemini preference saved"];
  if (path.endsWith("/gemini"))
    return ["Generating with Gemini…", "Gemini résumé prepared"];
  if (path.endsWith("/regenerate"))
    return ["Queueing résumé…", "Résumé queued"];
  if ("notes" in fields) return ["Saving notes…", "Notes saved"];
  if ("saved" in fields)
    return [
      "Updating saved roles…",
      fields.saved ? "Role saved" : "Removed from saved",
    ];
  if ("dismissed" in fields)
    return [
      "Updating role…",
      fields.dismissed ? "Role dismissed" : "Role restored",
    ];
  return ["Updating application…", "Application updated"];
}

function Dashboard() {
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState("");
  const [page, go] = useState(0);
  const [focus, select] = useState(0);
  const [listPage, setListPage] = useState(0);
  const [sort, setSort] = useState("Match");
  const [profileDetails, setProfileDetails] =
    useState<Pick<Workspace, "version" | "profile">>();
  const [detail, setDetail] = useState<{
    id: number;
    description: string;
    notes: string;
  }>();

  const [filter, choose] = useState("All");
  const [query, search] = useState("");
  const [mode, setMode] = useState("All modes");
  const [menu, open] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [activity, setActivity] = useState(false);
  const [bucket, setBucket] = useState("Processing");
  const [loading, busy] = useState(false);
  const [notice, notify] = useState<{
    text: string;
    kind: "busy" | "done" | "error";
  }>();
  const pending = useRef(new Set<string>());
  const request = useRef(0);
  useEffect(() => {
    if (notice?.kind !== "done") return;
    const timer = setTimeout(() => notify(undefined), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const jobs = data?.jobs || [];
  const { pdfs, retry } = usePdfs(jobs, focus);
  const refresh = async (manual = false) => {
    const id = ++request.current;
    if (manual) notify({ kind: "busy", text: "Refreshing workspace…" });
    busy(true);
    try {
      const workspace = await api<Workspace>("workspace?compact=true");
      if (id !== request.current) return false;
      set(workspace);
      fail("");
      if (manual) notify({ kind: "done", text: "Workspace refreshed" });
      return true;
    } catch (e) {
      if (id === request.current) {
        fail(String(e));
        if (manual)
          notify({ kind: "error", text: "Refresh failed. Try again." });
      }
      return false;
    } finally {
      if (id === request.current) busy(false);
    }
  };
  const processing = jobs.some((j) => j.state === "processing");
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    if (loading || !data) return;
    let active = true;
    const timer = setInterval(
      async () => {
        if (document.hidden) return;
        try {
          const state = await api<{ synced: number; running: boolean }>(
            "activity",
          );
          if (
            active &&
            (state.synced !== data.synced ||
              state.running !== data.running ||
              (state.running && !processing))
          )
            refresh();
        } catch {
          if (active && !activity) refresh();
        }
      },
      processing || activity ? 5000 : 30000,
    );
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [processing, activity, loading, data]);
  const save: Save = async (path, method = "PATCH", body) => {
    const key = path + JSON.stringify(body);
    if (pending.current.has(key)) return false;
    pending.current.add(key);
    const [working, done] = feedbackFor(path, body);
    notify({ kind: "busy", text: working });
    try {
      await api(path, method, body);
      const updated = await refresh();
      if (updated) notify({ kind: "done", text: done });
      else
        notify({
          kind: "error",
          text: "Saved. Refresh to load the latest changes.",
        });
      return true;
    } catch (e) {
      notify({
        kind: "error",
        text: e instanceof Error ? e.message : "Could not save. Try again.",
      });
      return false;
    } finally {
      pending.current.delete(key);
    }
  };
  const navigate = (i: number) => {
    go(i);
    select(0);
    choose("All");
    search("");
    setMode("All modes");
    open(false);
  };
  const selected = jobs.find((j) => j.id === focus);
  const selectedRevision = selected?.revision;
  useEffect(() => {
    setListPage(0);
  }, [page, query, mode, filter, sort]);
  useEffect(() => {
    if (page !== 4 || !data) return;
    let active = true;
    api<Pick<Workspace, "version" | "profile">>("profile")
      .then((result) => {
        if (active) setProfileDetails(result);
      })
      .catch(() => {
        if (active) fail("Could not load the master profile.");
      });
    return () => {
      active = false;
    };
  }, [page, data?.version]);
  useEffect(() => {
    if (!focus) return;
    let active = true;
    api<{ description: string; notes: string }>("jobs/" + focus + "/detail")
      .then((result) => {
        if (active)
          setDetail({
            id: focus,
            description: result.description || "",
            notes: result.notes || "",
          });
      })
      .catch(() => {
        if (active) fail("Could not load listing details.");
      });
    return () => {
      active = false;
    };
  }, [focus, selectedRevision]);
  useEffect(() => {
    if (!focus) return;
    function close(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        !document.querySelector("dialog[open]") &&
        !document.querySelector(".overlay")
      ) {
        select(0);
      }
    }
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [focus]);
  const unread = data?.events.filter((e) => !e.read).length || 0;
  const filters =
    page === 1
      ? ["All", "Unread"]
      : [
          "All",
          "Ready to apply",
          "Queued",
          "Processing",
          "Leads",
          "Blocked",
          "Archived",
        ];
  const group = (j: Job) => status(j, j.resume ? pdfs[j.resume.id] : undefined);
  const work = jobs.filter((j) => !j.outcome && !j.dismissed);
  const count = (name: string) => work.filter((j) => group(j) === name).length;
  const activeCount = count("Processing");
  const pendingPDFs = work.filter(
    (j) =>
      j.state === "ready" &&
      j.resume &&
      !pdfs[j.resume.id]?.url &&
      !pdfs[j.resume.id]?.error,
  ).length;
  const failedPDFs = count("PDF failed");
  const showPDFStatus =
    page === 0 &&
    filter === "Ready to apply" &&
    (pendingPDFs > 0 || failedPDFs > 0);
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Los_Angeles",
  });
  const filtered = jobs.filter(
    (j) =>
      (mode === "All modes" || j.mode === mode) &&
      (page === 7
        ? !!j.resume
        : page === 2
          ? j.saved
          : page === 3
            ? j.outcome
            : !j.outcome &&
              (filter === "All"
                ? group(j) !== "Archived"
                : filter === "Leads"
                  ? j.feed?.startsWith("network:") && group(j) !== "Archived"
                  : filter === "Blocked"
                    ? [
                        "Profile incomplete",
                        "PDF failed",
                        "Link unavailable",
                      ].includes(group(j))
                    : group(j) === filter)) &&
      (j.title + " " + j.company + " " + j.location)
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  filtered.sort((a, b) =>
    sort === "Newest" ? b.seen - a.seen : b.score - a.score,
  );
  const groups = new Map<string, Job[]>();
  for (const job of filtered) {
    const identity = [job.company, job.title, job.location]
      .map((value) => (value || "").trim().toLowerCase().replace(/\s+/g, " "))
      .join("|");
    const cluster = groups.get(identity) || [];
    cluster.push(job);
    groups.set(identity, cluster);
  }
  const hidden = new Set<number>();
  if (page === 0 && filter === "All")
    for (const cluster of groups.values()) {
      const official = cluster.find(
        (job) =>
          job.feed &&
          !job.feed.startsWith("network:") &&
          !["closed", "stale", "archive"].includes(job.state),
      );
      if (!official) continue;
      for (const job of cluster)
        if (job.feed?.startsWith("network:") && !job.saved && !job.outcome)
          hidden.add(job.id);
    }
  const listings = filtered.filter((job) => !hidden.has(job.id));
  const pageCount = Math.max(1, Math.ceil(listings.length / 20));
  const shownPage = Math.min(listPage, pageCount - 1);
  const visibleJobs = listings.slice(shownPage * 20, shownPage * 20 + 20);
  return (
    <div className={"shell" + (selected ? " has-detail" : "")}>
      <aside className={menu ? "open" : ""}>
        <Brand />
        <div className="eyebrow">WORKSPACE</div>
        {[6, 0, 7, 2, 3, 1, 4, 5].map((i) => {
          const p = pages[i];
          const Icon = icons[i];
          return (
            <button
              key={p}
              className={page === i ? "active" : ""}
              onClick={() => navigate(i)}
            >
              <Icon />
              {p}
              {i === 1 && unread > 0 && <b>{unread}</b>}
            </button>
          );
        })}
        <div className="owner">
          <UserRound />
          <span>{data?.profile.name || "Private account"}</span>
          <button aria-label="Log out" onClick={logout}>
            <LogOut />
          </button>
        </div>
      </aside>
      <main>
        <header>
          <div className="flex">
            <button className="mobile" onClick={() => open(!menu)}>
              {menu ? <X /> : <Menu />}
            </button>
            <strong>{pages[page]}</strong>
          </div>
          <div className="flex">
            <button
              className="activity-button"
              aria-haspopup="dialog"
              disabled={!data}
              onClick={() => {
                open(false);
                setBucket("Processing");
                setActivity(true);
                dialog.current?.showModal();
                if (!loading) refresh();
              }}
            >
              <Activity />
              Live activity{activeCount > 0 && <b>{activeCount}</b>}
            </button>
            <small>
              {data?.synced
                ? "Synced " + ago(data.synced)
                : "Awaiting first sync"}
            </small>
            <ThemeToggle />
            <button
              className="plain"
              aria-label="Refresh"
              aria-busy={loading}
              disabled={loading}
              onClick={() => refresh(true)}
            >
              <RefreshCw />
            </button>
          </div>
        </header>
        {notice && (
          <div
            className={"feedback " + notice.kind}
            role={notice.kind === "error" ? "alert" : "status"}
          >
            {notice.kind === "busy" ? (
              <RefreshCw className="spin" />
            ) : notice.kind === "done" ? (
              <Check />
            ) : null}
            {notice.text}
            {notice.kind === "error" && (
              <button
                className="plain"
                aria-label="Dismiss message"
                onClick={() => notify(undefined)}
              >
                <X />
              </button>
            )}
          </div>
        )}
        <dialog
          ref={dialog}
          className="activity"
          aria-labelledby="activity-heading"
          onClose={() => setActivity(false)}
          onClick={(e) => {
            if (e.target === e.currentTarget) dialog.current?.close();
          }}
        >
          {data && activity && (
            <div>
              <div className="row">
                <h2 id="activity-heading">Live activity</h2>
                <button
                  className="plain"
                  aria-label="Close activity"
                  onClick={() => dialog.current?.close()}
                >
                  <X />
                </button>
              </div>
              <p>
                {data.synced
                  ? "Last sync · " + ago(data.synced)
                  : "Awaiting first sync"}{" "}
                · Refreshes every 5 seconds
              </p>
              {error && (
                <div role="alert">
                  Refresh failed. Showing the last available data.
                </div>
              )}
              <div className="buckets">
                {["Processing", "Queued", "Ready to apply"].map((name) => (
                  <button
                    key={name}
                    aria-pressed={bucket === name}
                    onClick={() => setBucket(name)}
                  >
                    <strong>{count(name)}</strong>
                    {name === "Ready to apply" ? "Ready" : name}
                  </button>
                ))}
              </div>
              <div className="activity-list">
                {work
                  .filter((j) => group(j) === bucket)
                  .map((j) => (
                    <div className="flex" key={j.id}>
                      <Initial job={j} />
                      <div>
                        <strong>
                          {j.company} · {j.title}
                        </strong>
                        <small>
                          {bucket === "Ready to apply"
                            ? "One-page PDF verified"
                            : bucket === "Processing"
                              ? j.resume
                                ? "Compiling and checking PDF"
                                : "Verifying listing and preparing resume"
                              : j.resume
                                ? "Waiting for PDF compilation"
                                : j.state === "pending"
                                  ? "Waiting for matching"
                                  : "Waiting for resume preparation"}
                        </small>
                      </div>
                    </div>
                  ))}
                {!count(bucket) && (
                  <p>
                    {bucket === "Processing"
                      ? "Nothing is processing right now."
                      : bucket === "Queued"
                        ? "The queue is empty."
                        : "No verified PDFs yet."}
                  </p>
                )}
              </div>
              {!data.version && (
                <p>Save your master profile to start matching.</p>
              )}
              <div className="row usage">
                <strong>Gemini today</strong>
                <span>
                  {data.limit
                    ? (data.quota.day === today ? data.quota.used || 0 : 0) +
                      " / " +
                      data.limit +
                      " requests"
                    : "Local selection only"}
                </span>
              </div>
            </div>
          )}
        </dialog>
        <article>
          {error && <div role="alert">{error}</div>}
          {!data ? (
            <p>
              {loading ? "Loading workspace…" : "Check the backend connection."}
            </p>
          ) : page === 4 ? (
            profileDetails ? (
              <ProfileEditor
                data={{ ...data, ...profileDetails }}
                save={save}
              />
            ) : (
              <p>Loading profile…</p>
            )
          ) : page === 5 ? (
            <Sources data={data} save={save} />
          ) : page === 6 ? (
            <>
              <h2>Overview</h2>
              <div className="overview-stats">
                <section className="panel">
                  <small>Matching opportunities</small>
                  <h3>
                    {
                      work.filter(
                        (j) =>
                          !["stale", "closed", "archive"].includes(j.state),
                      ).length
                    }
                  </h3>
                </section>
                <section className="panel">
                  <small>Prepared résumés</small>
                  <h3>{jobs.filter((j) => j.resume).length}</h3>
                </section>
                <section className="panel">
                  <small>Applications</small>
                  <h3>{jobs.filter((j) => j.outcome).length}</h3>
                </section>
              </div>
              <div className="overview-columns">
                <section className="panel">
                  <h3>Daily shortlist</h3>
                  {work
                    .filter(
                      (j) =>
                        j.score > 0 &&
                        !["stale", "closed", "archive", "unavailable"].includes(
                          j.state,
                        ),
                    )
                    .sort((a, b) => b.score - a.score || b.seen - a.seen)
                    .slice(0, 5)
                    .map((j) => (
                      <button
                        className="entry shortlist-row"
                        key={j.id}
                        onClick={() => select(j.id)}
                      >
                        <span>
                          <strong>{j.title}</strong>
                          <small>
                            {j.company} · {j.mode}
                            {j.reasons.length > 0 && " · " + j.reasons[0]}
                          </small>
                        </span>
                        <span className="score">{j.score}</span>
                      </button>
                    ))}
                </section>
                <section className="panel">
                  <h3>Discovery health</h3>
                  <p>Last completed {ago(data.synced).toLowerCase()}</p>
                  {(!data.synced || Date.now() / 1000 - data.synced > 1200) && (
                    <p role="alert">Discovery is overdue.</p>
                  )}
                  <p>
                    {data.feeds.filter((f) => f.success).length} sources checked
                    successfully
                  </p>
                  <p>
                    {data.feeds.filter((f) => f.error).length} sources reporting
                    errors
                  </p>
                  <button onClick={() => navigate(5)}>View sources</button>
                </section>
              </div>
            </>
          ) : (
            <>
              <div className="row wrap">
                <h2>
                  {[
                    "Internships in India",
                    "Notifications",
                    "Saved roles",
                    "Applications",
                  ][page] || pages[page]}
                </h2>
                {page === 1 ? (
                  <button onClick={() => save("events")}>
                    <Check />
                    Mark all read
                  </button>
                ) : (
                  <div className="flex wrap">
                    <select
                      aria-label="Sort listings"
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      <option>Match</option>
                      <option>Newest</option>
                    </select>
                    <select
                      value={mode}
                      aria-label="Work mode"
                      onChange={(e) => setMode(e.target.value)}
                    >
                      {[
                        "All modes",
                        "Remote",
                        "On-site",
                        "Hybrid",
                        "Unspecified",
                      ].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                    <label className="search">
                      <Search />
                      <input
                        placeholder="Search roles or companies"
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                    </label>
                  </div>
                )}
              </div>
              {page === 0 && (!data.version || !data.feeds.length) && (
                <section className="welcome">
                  <div className="eyebrow">GET STARTED</div>
                  <h2>Set up your radar</h2>
                  <p>
                    Add your target roles, skills and verified projects. Only
                    matching internships in India will appear here.
                  </p>
                  <div className="flex wrap">
                    <button onClick={() => navigate(4)}>
                      Build profile <ArrowRight />
                    </button>
                    <button onClick={() => navigate(5)}>Add boards</button>
                  </div>
                </section>
              )}
              {(page === 1 || (page === 0 && data.version > 0)) && (
                <div className="tabs">
                  {filters.map((f) => (
                    <button
                      key={f}
                      className={f === filter ? "current" : ""}
                      onClick={() => choose(f)}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
              {page === 1 ? (
                <section className="list">
                  {data.events
                    .filter((e) => filter === "All" || !e.read)
                    .map((e) => {
                      const j = jobs.find((x) => x.id === e.job_id);
                      return (
                        <div
                          className={"row item " + (!e.read ? "unread" : "")}
                          key={e.id}
                        >
                          <button
                            className="entry"
                            onClick={() => {
                              save("events?key=" + e.id);
                              select(e.job_id);
                            }}
                          >
                            <Bell />
                            <div>
                              <strong>
                                {e.label} · {j?.company}
                              </strong>
                              <p>
                                {j?.title} · {ago(e.created)}
                              </p>
                            </div>
                          </button>
                          <button
                            aria-label="Archive notification"
                            onClick={() =>
                              save("events?key=" + e.id + "&archive=true")
                            }
                          >
                            <Archive />
                          </button>
                        </div>
                      );
                    })}
                  <Empty />
                </section>
              ) : page === 0 && !data.version ? null : (
                <section className="list">
                  {showPDFStatus && (
                    <div className="item" role="status">
                      {pendingPDFs > 0 && (
                        <p>
                          Preparing PDFs in this browser · {pendingPDFs}{" "}
                          remaining. Keep this tab open.
                        </p>
                      )}
                      {failedPDFs > 0 && (
                        <div className="row wrap">
                          <span>
                            PDF generation failed for {failedPDFs}{" "}
                            {failedPDFs === 1 ? "résumé" : "résumés"}.
                          </span>
                          <button onClick={() => choose("Blocked")}>
                            View blocked items
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {visibleJobs.length > 0 && (
                    <div className="listing-labels" aria-hidden="true">
                      <span>Internship</span>
                      <span>Status</span>
                      <span>Match</span>
                    </div>
                  )}
                  {visibleJobs.map((j) => (
                    <div
                      key={j.id}
                      className={
                        "row item listing-row" +
                        (j.id === focus ? " selected-listing" : "")
                      }
                    >
                      <button className="entry" onClick={() => select(j.id)}>
                        <Initial job={j} />
                        <div>
                          <strong>{j.title}</strong>
                          <p>
                            {j.company} · {j.location || "Unknown location"} ·{" "}
                            {ago(j.seen)}
                          </p>
                          <small>
                            {j.mode || "Unspecified"}
                            {j.feed?.startsWith("network:") && " · Third-party"}
                          </small>
                        </div>
                        <span className="listing-status">
                          {j.outcome || group(j)}
                        </span>
                        {j.reasons.length > 0 && (
                          <div className="score">
                            {j.score}
                            <small> / 100</small>
                          </div>
                        )}
                      </button>
                      {j.feed === "network:himalayas" && (
                        <a
                          href="https://himalayas.app/"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Himalayas
                        </a>
                      )}
                      <button
                        aria-label="Toggle saved"
                        onClick={() =>
                          save("jobs/" + j.id, "PATCH", { saved: !j.saved })
                        }
                      >
                        <Bookmark fill={j.saved ? "currentColor" : "none"} />
                      </button>
                    </div>
                  ))}
                  <Empty />
                </section>
              )}
            </>
          )}
          {page !== 1 &&
            page !== 4 &&
            page !== 5 &&
            page !== 6 &&
            pageCount > 1 && (
              <nav aria-label="Listing pages" className="row listing-pages">
                <button
                  disabled={shownPage === 0}
                  onClick={() => setListPage(shownPage - 1)}
                >
                  Previous
                </button>
                <small>
                  Page {shownPage + 1} of {pageCount} · {listings.length}{" "}
                  listings
                </small>
                <button
                  disabled={shownPage + 1 === pageCount}
                  onClick={() => setListPage(shownPage + 1)}
                >
                  Next
                </button>
              </nav>
            )}
        </article>
        {selected && (
          <section className="listing-drawer" aria-label="Internship details">
            {detail?.id === selected.id ? (
              <Detail
                key={focus}
                job={{
                  ...selected,
                  description: detail.description,
                  notes: detail.notes,
                }}
                back={() => select(0)}
                save={save}
                file={selected.resume ? pdfs[selected.resume.id] : undefined}
                geminiEnabled={!!data?.limit}
                geminiPaused={!!data?.quota?.gemini_paused}
                retryPDF={() => {
                  if (selected.resume) retry(selected.resume.id);
                }}
              />
            ) : (
              <div className="panel">
                <button onClick={() => select(0)}>Back</button>
                <p>Loading listing details…</p>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
function Empty() {
  return (
    <div className="empty">
      <Inbox />
      <h3>Nothing here yet</h3>
      <p>New items will appear here after your next sync.</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  sessionStorage.getItem("token") ? <Dashboard /> : <Login />,
);
