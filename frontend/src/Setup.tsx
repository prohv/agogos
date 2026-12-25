import { useState } from "react";
import { Plus, Trash2, Check, Upload, Database, Radio } from "lucide-react";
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
  const add = (claims: Claim[]) =>
    set({ ...p, claims: [...claims, ...p.claims] });
  async function load(file: File) {
    try {
      const raw = JSON.parse(await file.text());
      const docs = Array.isArray(raw) ? raw : [raw];
      const imported: Claim[] = docs.flatMap((d) =>
        d.claims.map((c: any) => ({
          ...draft(),
          id: d.repository + "#" + c.draft_id,
          heading: d.project.name || d.repository,
          text: c.candidate_bullet || c.implemented_behavior || "",
          tags: c.technologies_used || [],
          evidence: JSON.stringify({
            revision: d.revision,
            attribution: c.attribution,
            references: c.evidence,
            questions: c.questions,
          }),
        })),
      );
      const fresh = imported.filter(
        (c) => !p.claims.some((o) => o.id === c.id),
      );
      add(fresh);
      note(fresh.length + " drafts imported. Existing IDs were skipped.");
    } catch {
      note("Use the repository review JSON format.");
    }
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        note("");
        await save("profile?version=" + data.version, "PUT", p);
        note("Profile saved. Matches will refresh on the next sync.");
      }}
    >
      <div className="row wrap">
        <h2>Master profile</h2>
        <button className="primary">
          <Check />
          Save profile
        </button>
      </div>
      <p>
        Version {data.version} · Only approved evidence can appear on your
        resume. Separate list entries with commas.
      </p>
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
            key={k}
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
      <div className="row wrap">
        <h3>Evidence library · {p.claims.length}</h3>
        <div className="flex wrap">
          <label className="button">
            <Upload />
            Import repository JSON
            <input
              hidden
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) load(f);
                e.target.value = "";
              }}
            />
          </label>
          <button type="button" onClick={() => add([draft()])}>
            <Plus />
            Add evidence
          </button>
        </div>
      </div>
      <p>
        {status ||
          "Add one bullet at a time. Use the same heading to group bullets. Tags connect evidence to job descriptions."}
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
            <label>
              Section
              <select
                value={c.section}
                onChange={(e) => edit({ section: e.target.value })}
              >
                {["Projects", "Experience", "Awards"].map((s) => (
                  <option key={s}>{s}</option>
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
                onChange={(e) => edit({ variants: e.target.value.split("\n") })}
              />
            </label>
            <div className="wide flex wrap">
              <label className="check">
                <input
                  type="checkbox"
                  checked={c.approved}
                  onChange={(e) =>
                    edit({ approved: e.target.checked, public: false }, false)
                  }
                />
                Approve all wording
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={!c.approved}
                  checked={c.public}
                  onChange={(e) => edit({ public: e.target.checked }, false)}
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
      {p.claims.length > 0 && <button className="primary">Save profile</button>}
    </form>
  );
}
export function Sources({ data, save }: Props) {
  const [key, set] = useState("");
  return (
    <>
      <h2>Sources & usage</h2>
      <section className="panel">
        <h3>
          <Database /> Gemini usage
        </h3>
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
                onClick={() => save("feed", "PUT", { key: k })}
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
            await save("feed", "PUT", { key: key.trim() });
            set("");
          }}
        >
          <input
            required
            placeholder="provider:company"
            value={key}
            onChange={(e) => set(e.target.value)}
          />
          <button className="primary">
            <Plus />
            Add
          </button>
        </form>
        {data.feeds.map((f) => (
          <div className="row line" key={f.key}>
            <div>
              <strong>{f.key}</strong>
              <p>{f.error || "Last success · " + ago(f.success)}</p>
            </div>
            <button
              onClick={() =>
                save("feed", "PUT", { key: f.key, enabled: !f.enabled })
              }
            >
              {f.enabled ? "Pause" : "Enable"}
            </button>
          </div>
        ))}
      </section>
    </>
  );
}
