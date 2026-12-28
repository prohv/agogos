import type { Content } from "./template";
export type Claim = {
  project?: {
    role?: string;
    stack?: string;
    links?: string;
    fields: string[];
    problem: string;
    architecture: string;
    contribution: string;
    highlights: string[];
    tradeoffs: string;
    validation: string;
  };
  id: string;
  heading: string;
  section: string;
  text: string;
  tags: string[];
  evidence: string;
  approved: boolean;
  public: boolean;
  variants: string[];
};
export type Profile = {
  name: string;
  contact: string;
  education: string;
  graduation: number | null;
  roles: string[];
  locations: string[];
  authorization: string[];
  exclusions: string[];
  skills: string[];
  claims: Claim[];
};
export type Resume = { id: number; content: Content };
export type Job = {
  id: number;
  title: string;
  company: string;
  location: string;
  mode: string;
  description: string;
  score: number;
  revision: string;
  state: string;
  reasons: string[];
  feed: string;
  url: string;
  posted: string;
  seen: number;
  verified: number;
  saved: boolean;
  dismissed: boolean;
  outcome: string;
  notes: string;
  submitted: number | null;
  resume?: Resume;
};
export type Feed = {
  key: string;
  enabled: boolean;
  success: number;
  error: string;
};
export type Workspace = {
  profile: Profile;
  version: number;
  jobs: Job[];
  events: {
    id: number;
    job_id: number;
    created: number;
    label: string;
    read: boolean;
  }[];
  feeds: Feed[];
  discovery?: { groups: Record<string, string[]>; limit: number; used: number };
  synced: number;
  running?: boolean;
  quota: {
    used?: number;
    pause?: number;
    day?: string;
    gemini_paused?: boolean;
  };
  limit: number;
  model: string;
};
export const server = import.meta.env.VITE_API_URL || "http://localhost:8000";
if (location.hash.startsWith("#session=")) {
  sessionStorage.setItem("token", location.hash.slice(9));
  history.replaceState(null, "", location.pathname);
}
export async function logout() {
  sessionStorage.removeItem("token");
  try {
    if ("caches" in window) await caches.delete("agogos-pdf-v2");
  } catch {
    // Sign-out also works without browser storage.
  }
  location.replace("/");
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch(server + "/api/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + sessionStorage.getItem("token"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if ([401, 403].includes(res.status)) {
    logout();
    throw Error("Sign in again");
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    throw Error(
      typeof detail === "string"
        ? detail
        : detail?.[0]?.msg || "Request failed. Please retry.",
    );
  }
  return res.json();
}
export type Save = (
  path: string,
  method?: string,
  body?: unknown,
) => Promise<boolean>;
export function ago(t: number) {
  if (!t) return "Never";
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - t) / 60));
  return minutes < 1
    ? "Just now"
    : minutes < 60
      ? minutes + "m ago"
      : minutes < 1440
        ? Math.floor(minutes / 60) + "h ago"
        : Math.floor(minutes / 1440) + "d ago";
}
