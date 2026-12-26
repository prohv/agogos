import { useState } from "react";
import { Copy, Upload, FileText, Braces } from "lucide-react";
import type { Profile, Claim } from "./api";
import {
  readResume,
  parseResume,
  parseEvidence,
  projectJson,
  prompt,
  example,
} from "./imports";

export function ResumeImport({
  apply,
}: {
  apply: (values: Partial<Profile>) => void;
}) {
  const [raw, set] = useState("");
  const [busy, loading] = useState(false);
  const [message, note] = useState("");
  return (
    <section className="panel importer">
      <h3>
        <FileText />
        Start with your resume
      </h3>
      <p>
        Upload a text-based PDF, LaTeX or text file, or paste below. Your
        browser reads it locally. Projects stay in the separate evidence
        library.
      </p>
      <label className="button">
        <Upload />
        {busy ? "Reading…" : "Choose resume"}
        <input
          type="file"
          hidden
          disabled={busy}
          accept=".pdf,.txt,.tex"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            loading(true);
            note("");
            try {
              set(await readResume(f));
              note(
                f.name + " loaded. Check the text before filling your profile.",
              );
            } catch (e) {
              note(String(e));
            } finally {
              loading(false);
            }
          }}
        />
      </label>
      <textarea
        rows={4}
        disabled={busy}
        aria-label="Resume text"
        placeholder="Paste resume text or LaTeX here…"
        value={raw}
        onChange={(e) => {
          set(e.target.value);
          note("");
        }}
      />
      <button
        type="button"
        disabled={!raw.trim() || busy}
        onClick={() => {
          const values = parseResume(raw);
          if (!Object.keys(values).length) {
            note(
              "No fields recognized. Check the text or fill the details below.",
            );
            return;
          }
          apply(values);
          note(
            "Detected " +
              Object.keys(values).join(", ") +
              ". Existing entries were kept. Review the fields below before saving.",
          );
        }}
      >
        Fill blank fields & merge skills
      </button>
      <small role="status">{message}</small>
    </section>
  );
}

export function EvidenceImport({
  claims,
  apply,
}: {
  claims: Claim[];
  apply: (claims: Claim[]) => void;
}) {
  const [raw, set] = useState("");
  const [message, note] = useState("");
  const [preview, show] = useState<Claim[]>([]);
  const [instructions, expand] = useState(false);
  const [copied, setCopied] = useState(false);
  const repos = [
    ...new Set(
      claims
        .filter((c) => c.section === "Projects" && c.id.includes("#"))
        .map((c) => c.id.split("#")[0]),
    ),
  ];
  const change = (text: string) => {
    set(text);
    show([]);
    note("");
  };
  const updates = preview.filter((c) =>
    claims.some((old) => old.id === c.id),
  ).length;
  return (
    <section className="panel importer">
      <h3>
        <Braces />
        Import project evidence
      </h3>
      <p>
        Give your coding agent your Git author aliases and the prompt. Paste its
        JSON here, edit it and review the changes. Matching repository and draft
        IDs update existing bullets.
      </p>
      <div className="flex wrap">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(prompt);
              setCopied(true);
              setTimeout(() => setCopied(false), 2500);
              note("Agent prompt copied.");
            } catch {
              expand(true);
              note("Select and copy the prompt below.");
            }
          }}
        >
          <Copy />
          {copied ? "Copied!" : "Copy agent prompt"}
        </button>
        <button
          type="button"
          aria-expanded={instructions}
          onClick={() => expand(!instructions)}
        >
          {instructions ? "Hide format" : "View prompt & JSON format"}
        </button>
        <label className="button">
          <Upload />
          Load JSON
          <input
            hidden
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f)
                try {
                  change(await f.text());
                } catch {
                  note("Could not read the JSON file.");
                }
            }}
          />
        </label>
      </div>
      {repos.length > 0 && (
        <label>
          Edit existing project JSON
          <select
            value=""
            onChange={(e) => {
              if (
                !raw.trim() ||
                confirm("Replace the text in the JSON editor?")
              )
                change(projectJson(claims, e.target.value));
            }}
          >
            <option value="" disabled>
              Choose an imported project
            </option>
            {repos.map((repo) => (
              <option key={repo}>{repo}</option>
            ))}
          </select>
          <small>Includes private evidence. Keep this JSON local.</small>
        </label>
      )}
      {instructions && (
        <textarea
          readOnly
          rows={12}
          aria-label="Agent prompt"
          value={prompt}
          onFocus={(e) => e.target.select()}
        />
      )}
      <textarea
        className="code"
        spellCheck={false}
        rows={9}
        aria-label="Project JSON"
        placeholder={example}
        value={raw}
        onChange={(e) => change(e.target.value)}
      />
      <button
        type="button"
        disabled={!raw.trim()}
        onClick={() => {
          try {
            const parsed = parseEvidence(raw, claims);
            show(parsed);
            note(parsed.length ? "" : "No new or changed bullets.");
          } catch (e) {
            show([]);
            note(String(e));
          }
        }}
      >
        Preview changes
      </button>
      <small role="status">{message}</small>
      {preview.length > 0 && (
        <div>
          <h3>
            {preview.length - updates} new · {updates} updated
          </h3>
          <p>
            Check that the cited commits are yours before approving any wording.
          </p>
          {preview.map((c) => (
            <p key={c.id}>
              <strong>{c.heading}</strong>
              <br />
              {c.text}
              <br />
              <small>
                {[...(c.project?.fields ?? []), ...c.tags].join(" · ")}
              </small>
            </p>
          ))}
          <p>
            Changed bullets lose previous approval and Gemini sharing
            permission. Unlisted bullets stay untouched.
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              apply([
                ...preview,
                ...claims.filter((c) => !preview.some((n) => n.id === c.id)),
              ]);
              change("");
              note("Drafts added below. Review and save your profile.");
            }}
          >
            Apply drafts
          </button>
        </div>
      )}
    </section>
  );
}
