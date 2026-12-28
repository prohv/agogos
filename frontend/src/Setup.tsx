import { EvidenceImport, ResumeImport } from "./ImportPanel";
import { useState } from "react";
import { Plus, Trash2, Check, Database, Radio } from "lucide-react";
import { ago, type Claim, type Workspace, type Save } from "./api";
type Props = { data: Workspace; save: Save };
function ListField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (a: string[]) => void;
}) {
  const [raw, set] = useState(value.join(", "));
  return (
    <label>
      {label}
      <input
        value={raw}
        onChange={(e) => {
          set(e.target.value);
          onChange(
            e.target.value
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
          );
        }}
      />
    </label>
  );
}
function draft(): Claim {
  return {
    id: crypto.randomUUID(),
    section: "Projects",
    heading: "",
    text: "",
    tags: [],
    variants: [],
    evidence: "",
    approved: false,
    public: false,
  };
}
export function ProfileEditor({ data, save }: Props) {
  const [p, set] = useState(data.profile);
  const [status, note] = useState("");
  const [saving, setSaving] = useState(false);
  const add = (claims: Claim[]) =>
    set({ ...p, claims: [...claims, ...p.claims] });
  const [library, openLibrary] = useState(false);
  const [imports, bump] = useState(0);
  const [bulk, setBulk] = useState(new Set<string>());
  const drafts = p.claims.filter((c) => !c.approved);
  function approveAll() {
    setBulk(new Set(drafts.map((c) => c.id)));
    set({
      ...p,
      claims: p.claims.map((c) =>
        c.approved ? c : { ...c, approved: true, public: false },
      ),
    });
    note("");
  }
  function undoApproval() {
    set({
      ...p,
      claims: p.claims.map((c) =>
        bulk.has(c.id) ? { ...c, approved: false, public: false } : c,
      ),
    });
    setBulk(new Set());
  }
  return (
    <form
      onChange={() => note("")}
      onSubmit={async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        note("");
        const ok = await save("profile?version=" + data.version, "PUT", p);
        setSaving(false);
        if (ok) {
          setBulk(new Set());
          note("Profile saved. Your matches have been updated.");
        }
      }}
    >
      <fieldset className="profile-form" disabled={saving}>
        <div className="row wrap">
          <h2>Master profile</h2>
          <button className="primary" aria-busy={saving}>
            <Check />
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
        <p>
          Version {data.version} · Only approved evidence can appear on your
          resume. Separate list entries with commas.
        </p>
        <div className="tabs">
          <button
            type="button"
            className={!library ? "current" : ""}
            onClick={() => openLibrary(false)}
          >
            Profile & preferences
          </button>
          <button
            type="button"
            className={library ? "current" : ""}
            onClick={() => openLibrary(true)}
          >
            Evidence library ({p.claims.length})
          </button>
        </div>
        {status && <p role="status">{status}</p>}
        <div hidden={library} onInvalidCapture={() => openLibrary(false)}>
          <ResumeImport
            apply={(values) => {
              set({
                ...p,
                name: p.name || values.name || "",
                contact: p.contact || values.contact || "",
                education: p.education || values.education || "",
                graduation: p.graduation ?? values.graduation ?? null,
                skills: [...new Set([...p.skills, ...(values.skills || [])])],
              });
              bump((x) => x + 1);
              note("");
            }}
          />
          <h3>Details & matching preferences</h3>
          <section className="panel fields">
            {(["name", "contact", "education"] as const).map((k) => (
              <label key={k}>
                {k}
                <input
                  value={p[k]}
                  onChange={(e) => set({ ...p, [k]: e.target.value })}
                />
              </label>
            ))}
            <label>
              Graduation year
              <input
                type="number"
                min="2000"
                max="2100"
                value={p.graduation ?? ""}
                onChange={(e) =>
                  set({ ...p, graduation: Number(e.target.value) || null })
                }
              />
            </label>
            {(
              [
                "skills",
                "roles",
                "locations",
                "authorization",
                "exclusions",
              ] as const
            ).map((k, i) => (
              <ListField
                key={k === "skills" ? k + imports : k}
                label={
                  [
                    "Verified skills",
                    "Target roles",
                    "Preferred locations within India",
                    "Authorized locations",
                    "Exclude keywords",
                  ][i]
                }
                value={p[k]}
                onChange={(a) => set({ ...p, [k]: a })}
              />
            ))}
          </section>
        </div>
        <div hidden={!library} onInvalidCapture={() => openLibrary(true)}>
          {p.claims.length > 0 && (
            <div className="row wrap">
              <p role="status">
                {p.claims.length - drafts.length} of {p.claims.length} approved
                · Gemini sharing stays separate.
              </p>
              <div className="flex wrap">
                {bulk.size > 0 && (
                  <button type="button" onClick={undoApproval}>
                    Undo bulk approval
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={!drafts.length}
                  onClick={approveAll}
                >
                  <Check />
                  {drafts.length
                    ? "Approve all (" + drafts.length + ")"
                    : "All approved"}
                </button>
              </div>
            </div>
          )}
          <EvidenceImport
            claims={p.claims}
            apply={(claims) => {
              set({ ...p, claims });
              bump((x) => x + 1);
              note("");
            }}
          />
          <div className="row wrap">
            <h3>Evidence library · {p.claims.length}</h3>
            <div className="flex wrap">
              <button type="button" onClick={() => add([draft()])}>
                <Plus />
                Add evidence
              </button>
            </div>
          </div>
          <p>
            Use the same heading to group bullets. Tags connect evidence to job
            descriptions.
          </p>
          {p.claims.map((c) => {
            const edit = (v: Partial<Claim>, reset = true) =>
              set({
                ...p,
                claims: p.claims.map((x) =>
                  x === c
                    ? {
                        ...x,
                        ...(reset ? { approved: false, public: false } : {}),
                        ...v,
                      }
                    : x,
                ),
              });
            return (
              <section className="panel fields" key={c.id}>
                {c.project && (
                  <details className="wide">
                    <summary>
                      {c.project.fields.join(" · ") || c.section} · Entry
                      details
                    </summary>
                    {Object.entries(c.project)
                      .filter(
                        ([k, v]) =>
                          !["fields", "role", "stack", "links"].includes(k) &&
                          v.length,
                      )
                      .map(([k, v]) => (
                        <p key={k}>
                          <strong>{k}</strong>{" "}
                          {Array.isArray(v) ? v.join(" · ") : v}
                        </p>
                      ))}
                    {(["role", "stack", "links"] as const).map((key) => (
                      <label key={key}>
                        {key === "links"
                          ? "Public links (one label and HTTPS URL per line)"
                          : key}
                        <textarea
                          value={c.project?.[key] || ""}
                          onChange={(e) =>
                            edit({
                              project: { ...c.project!, [key]: e.target.value },
                            })
                          }
                        />
                      </label>
                    ))}
                    <p>
                      Review the commit references against your Git history
                      before approving.
                    </p>
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {c.evidence}
                    </pre>
                  </details>
                )}
                <label>
                  Section
                  <select
                    value={c.section}
                    onChange={(e) => edit({ section: e.target.value })}
                  >
                    {["Projects", "Experience", "Awards"].map((s) => (
                      <option key={s} value={s}>
                        {s === "Awards" ? "Certifications" : s}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Heading and dates
                  <input
                    required
                    value={c.heading}
                    onChange={(e) => edit({ heading: e.target.value })}
                  />
                </label>
                <label className="wide">
                  Resume bullet
                  <textarea
                    required
                    maxLength={400}
                    value={c.text}
                    onChange={(e) => edit({ text: e.target.value })}
                  />
                </label>
                <ListField
                  key={imports}
                  label="Matching tags"
                  value={c.tags}
                  onChange={(tags) => edit({ tags })}
                />
                <label>
                  Private evidence
                  <input
                    value={c.evidence}
                    onChange={(e) => edit({ evidence: e.target.value })}
                  />
                </label>
                <label className="wide">
                  Alternative wording, one per line
                  <textarea
                    value={c.variants.join("\n")}
                    onChange={(e) =>
                      edit({ variants: e.target.value.split("\n") })
                    }
                  />
                </label>
                <div className="wide flex wrap">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={c.approved}
                      onChange={(e) =>
                        edit(
                          { approved: e.target.checked, public: false },
                          false,
                        )
                      }
                    />
                    Approve all wording
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!c.approved}
                      checked={c.public}
                      onChange={(e) =>
                        edit({ public: e.target.checked }, false)
                      }
                    />
                    Safe to share with free Gemini
                  </label>
                  <button
                    type="button"
                    aria-label="Remove evidence"
                    onClick={() =>
                      set({ ...p, claims: p.claims.filter((x) => x !== c) })
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              </section>
            );
          })}
        </div>
        <button className="primary" aria-busy={saving}>
          {saving ? "Saving…" : "Save profile"}
        </button>
      </fieldset>
    </form>
  );
}
export function Sources({ data, save }: Props) {
  const [key, set] = useState("");
  const [pending, working] = useState("");
  const [query, filterBoards] = useState("");
  const [size, show] = useState(20);
  const boards = data.feeds.filter((f) => !f.key.startsWith("network:"));
  const filtered = boards.filter((f) =>
    f.key.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const discovery = data.discovery;
  async function change(board: string, enabled = true) {
    working(board);
    const ok = await save("feed", "PUT", { key: board, enabled });
    working("");
    return ok;
  }
  return (
    <>
      <h2>Sources & usage</h2>
      <section className="panel">
        <h3>
          <Database /> Gemini usage
        </h3>
        <p>
          Automatic résumés use local tailoring. Gemini runs when you choose
          Generate with Gemini on an internship.
        </p>
        <button
          onClick={() =>
            save("gemini", "PUT", { paused: !data.quota.gemini_paused })
          }
        >
          {data.quota.gemini_paused ? "Resume Gemini" : "Pause Gemini"}
        </button>
        <p>
          {data.model} ·{" "}
          {data.limit
            ? (data.quota.used || 0) + " / " + data.limit + " requests today"
            : "Local selection only"}
        </p>
        {data.limit > 0 && (
          <progress max={data.limit} value={data.quota.used || 0} />
        )}
        {(data.quota.pause || 0) > Date.now() / 1000 && (
          <p>Gemini paused. Approved local wording is still available.</p>
        )}
        <p>
          Only mark non-personal, non-confidential bullet variants safe for
          Gemini. Matching skills and role keywords also go to Gemini. Keep
          personal details out of these fields.
        </p>
      </section>
      <section className="panel">
        <h3>
          <Radio /> Startup discovery
        </h3>
        <p>
          All matches with approved evidence enter résumé preparation
          automatically. Check third-party listings under Leads before applying.
        </p>
        {Object.entries({
          "network:yc": "Y Combinator · India startups",
          "network:india": "Dreamwork & InternScan · India",
          "network:himalayas": "Himalayas · remote India",
          "network:hasjob": "Hasjob · Indian tech",
          "network:employers": "Expand employer watchlist daily",
          "network:search": "Tavily · targeted web search",
        }).map(([id, label]) => {
          const feed = data.feeds.find((f) => f.key === id);
          const locked = id === "network:search" && !discovery?.limit;
          return (
            <div key={id} className="row line">
              <div>
                <strong>{label}</strong>
                <p>
                  {locked
                    ? "Set TAVILY_API_KEY on the backend to unlock"
                    : feed?.error ||
                      (feed?.success
                        ? "Last success · " + ago(feed.success)
                        : feed?.enabled
                          ? "Awaiting next sync"
                          : "Off")}
                </p>
              </div>
              <button
                disabled={!!pending || (locked && !feed?.enabled)}
                aria-busy={pending === id}
                onClick={() => change(id, !feed?.enabled)}
              >
                {feed?.enabled ? "Pause" : "Enable"}
              </button>
            </div>
          );
        })}
        {discovery && (
          <details>
            <summary>
              Search targets · {Object.keys(discovery.groups).length} groups
            </summary>
            <p>
              When enabled, one basic search per hour sends a role keyword and
              India location terms to Tavily. Use a dedicated free account with
              pay-as-you-go off.
            </p>
            {!!discovery.limit && (
              <p>
                {discovery.used} / {discovery.limit} monthly searches
              </p>
            )}
            {Object.entries(discovery.groups).map(([name, domains]) => (
              <p key={name}>
                <strong>{name}</strong> · {domains.join(", ")}
              </p>
            ))}
          </details>
        )}
        <p>Pausing expansion keeps previously added boards on the watchlist.</p>
      </section>
      <section className="panel">
        <h3>
          <Radio /> Company boards
        </h3>
        <p>
          Only openings with an Indian location are imported. Remote, hybrid and
          on-site roles are included.
        </p>
        <div className="flex wrap">
          {[
            "greenhouse:rubrik",
            "greenhouse:cloudsek",
            "lever:paytm",
            "lever:fampay",
            "greenhouse:towerresearchcapital",
          ]
            .filter((k) => !data.feeds.some((f) => f.key === k))
            .map((k) => (
              <button
                type="button"
                key={k}
                disabled={!!pending}
                aria-busy={pending === k}
                onClick={() => change(k)}
              >
                <Plus />
                {k}
              </button>
            ))}
        </div>
        <br />
        <form
          className="flex"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await change(key.trim())) set("");
          }}
        >
          <input
            required
            placeholder="provider:company"
            disabled={!!pending}
            value={key}
            onChange={(e) => set(e.target.value)}
          />
          <button
            className="primary"
            disabled={!!pending || !key.trim()}
            aria-busy={!!pending && pending === key.trim()}
          >
            <Plus />
            Add
          </button>
        </form>
        <p>
          {boards.filter((f) => f.enabled).length} enabled ·{" "}
          {boards.filter((f) => f.success && !f.error).length} responding ·{" "}
          {boards.filter((f) => f.error).length} errors
        </p>
        <input
          type="search"
          placeholder="Find a company board"
          value={query}
          onChange={(e) => {
            filterBoards(e.target.value);
            show(20);
          }}
        />
        {filtered.slice(0, size).map((f) => (
          <div className="row line" key={f.key}>
            <div>
              <strong>{f.key}</strong>
              <p>
                {f.error ||
                  (f.success
                    ? "Last success · " + ago(f.success)
                    : "Not checked yet")}
              </p>
            </div>
            <button
              disabled={!!pending}
              aria-busy={pending === f.key}
              onClick={() => change(f.key, !f.enabled)}
            >
              {f.enabled ? "Pause" : "Enable"}
            </button>
          </div>
        ))}
        {filtered.length > size && (
          <button onClick={() => show(size + 30)}>
            Show more boards ({filtered.length - size} remaining)
          </button>
        )}
      </section>
    </>
  );
}
