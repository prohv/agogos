export type Content = {
  name: string;
  contact: string;
  education: string;
  skills: string[];
  method: string;
  bullets: {
    id: string;
    section: string;
    heading: string;
    text: string;
    role?: string;
    stack?: string;
    links?: string;
  }[];
};
const escapes: Record<string, string> = {
  "\u00b7": "{\\normalfont\\textperiodcentered{}}",
  "|": "\\texttt{\\char124}",
  ">": "\\texttt{\\char62}",
  "<": "\\texttt{\\char60}",
  _: "\\texttt{\\char95}",
  "\\": "\\textbackslash{}",
  "^": "\\textasciicircum{}",
  "~": "\\textasciitilde{}",
};
const escape = (s: string) =>
  s
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\^~#$%&_{}\u00b7|<>]/g, (x) => escapes[x] ?? "\\" + x);
const bold = (s: string) => "\\textbf{" + escape(s) + "}";
const italic = (s: string) => "\\textit{" + escape(s) + "}";
const bar = "\\enspace\\texttt{\\char124}\\enspace{}";
const link = (url: string, label: string) => {
  if (!/^(?:https:\/\/|mailto:)[a-z0-9.@/+-]+$/i.test(url))
    return escape(label);
  return "\\href{" + url + "}{\\underline{" + escape(label) + "}}";
};
function contacts(c: Content) {
  return c.contact.split("|").map((part) => {
    const value = part.trim();
    if (/^[^ ]+@[^ ]+$/.test(value))
      return { label: value, url: "mailto:" + value };
    if (/^https:\/\//i.test(value))
      return {
        label: /^https:\/\/(www\.)?linkedin\.com\//i.test(value)
          ? "linkedin"
          : /^https:\/\/github\.com\//i.test(value)
            ? "github"
            : value.replace(/^https:\/\//, "").replace(/\/$/, ""),
        url: value,
      };
    return { label: value, url: "" };
  });
}
function heading(value: string) {
  const m = value.match(/^(.*)\s+·\s+((?:[A-Za-z]{3,9}\s+)?\d{4}.*)$/);
  return m ? [m[1], m[2]] : [value, ""];
}
function education(value: string) {
  const [school, ...rest] = value.split(/\s+·\s+/);
  const match = school.match(/^(.+?)\s+([A-Za-z]{3,9} \d{4}\s*[-–—].+)$/);
  const [degree, ...notes] = rest
    .join(" · ")
    .split(/\s+(?=(?:CGPA|GPA|Coursework):)/i);
  return [match?.[1] ?? school, match?.[2] ?? "", degree, notes.join(" ")];
}
const categories = [
  [
    "Languages",
    /^(go|golang|typescript|javascript|python|sql|c\+\+|c#|c|rust|java|kotlin|swift|ruby|php|bash)$/i,
  ],
  [
    "Backend",
    /^(node|express|fastapi|postgres|mongo|sqlite|rest|redis|graphql|mysql|django|flask|spring|grpc)/i,
  ],
  [
    "Frontend",
    /^(react|next|vite|tanstack|vue|angular|tailwind|css|html|svelte)/i,
  ],
  [
    "Cloud & DevOps",
    /^(aws|gcp|docker|linux|git|azure|kubernetes|terraform|ci\/cd)/i,
  ],
  ["Other", /.*/],
] as const;
function highlight(s: string, skills: string[]) {
  const words = skills
    .filter((x) => x.length > 1)
    .map((x) => x.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&"));
  const parts = s.split(
    new RegExp(
      "(\\b[0-9][0-9,.]*(?:%|K\\+|\\+|ms|ns)|\\b(?:" +
        [...words, "[0-9]+-member"].join("|") +
        ")(?!\\w))",
      "gi",
    ),
  );
  return parts.map((x, i) => (i % 2 ? bold(x) : escape(x))).join("");
}
export function minimumCount(c: Content) {
  // Core bullets precede supporting details. Never drop a role, the certification or the last project.
  const seen = new Set<string>();
  let min = 1;
  c.bullets.forEach((b, i) => {
    const key =
      b.section === "Projects"
        ? "project"
        : b.section === "Awards"
          ? b.id
          : b.heading;
    if (!seen.has(key)) min = i + 1;
    seen.add(key);
  });
  return min;
}
export function template(c: Content, count: number) {
  const lines = [
    String.raw`\documentclass[letterpaper,11pt]{article}
\usepackage[margin=0.5in]{geometry}
\usepackage[hidelinks]{hyperref}
\input glyphtounicode
\pdfgentounicode=1
\pagestyle{empty}
\raggedright\raggedbottom
\setlength{\parindent}{0pt}
\setlength{\parskip}{0pt}
\newcommand{\heading}[1]{\par\vspace{5pt}{\large\scshape #1\par}\vspace{1pt}\hrule\vspace{3pt}}
\newcommand{\entry}[2]{\par\vspace{2pt}\hspace*{.1in}#1\hfill#2\par}
\newcommand{\point}[1]{\par\hangindent=.38in\hspace*{.23in}\textbullet\enspace #1\par}
\begin{document}
\centerline{\Huge\scshape ` +
      escape(c.name) +
      "}",
    "\\vspace{2pt}\\centerline{\\small " +
      contacts(c)
        .map((x) => link(x.url, x.label))
        .join(bar) +
      "}",
    "\\small\\baselineskip=12pt",
  ];
  const section = (title: string) => lines.push("\\heading{" + title + "}");
  const entry = (left: string, right = "") =>
    lines.push("\\entry{" + left + "}{" + right + "}");
  if (c.skills.length) section("Skills");
  for (const group of categories) {
    const items = c.skills.filter(
      (skill) => categories.find(([, regex]) => regex.test(skill)) === group,
    );
    if (items.length)
      lines.push(
        "\\hspace*{.1in}" +
          bold(group[0] + ": ") +
          escape(items.join(", ")) +
          "\\par",
      );
  }
  const selected = c.bullets.slice(0, count);
  for (const type of ["Experience", "Projects"]) {
    const items = selected.filter((b) => b.section === type);
    if (!items.length) continue;
    section(type);
    for (const title of new Set(items.map((b) => b.heading))) {
      const bullets = items.filter((b) => b.heading === title);
      const { role, stack, links } = bullets[0];
      const [name, date] = heading(title);
      const refs = (links || "")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [label, url] = l.split(/\s+/);
          return link(url || "", label);
        });
      if (type === "Experience") {
        entry(
          "{\\normalsize " + bold(name) + "}",
          [...refs, escape(date)].filter(Boolean).join(bar),
        );
        if (role || stack)
          entry("\\textbf{" + italic(role || "") + "}", italic(stack || ""));
      } else entry([bold(name), ...refs].join(bar), escape(date));
      for (const b of bullets)
        lines.push("\\point{" + highlight(b.text, c.skills) + "}");
    }
  }
  const awards = selected.filter((b) => b.section === "Awards");
  if (awards.length) section("Certifications");
  for (const b of awards) entry(bold(b.heading) + bar + italic(b.text));
  section("Education");
  const [school, dates, degree, notes] = education(c.education);
  entry(bold(school), escape(dates));
  if (degree || notes) entry(escape(degree), escape(notes));
  return [...lines, "\\end{document}"].join("\n");
}
export function checkText(text: string, c: Content, count: number) {
  const norm = (s: string) =>
    s
      .replace(/\u00b4\s*([a-z])/gi, "$1\u0301")
      .replace(/[‘’]/g, "'")
      .normalize("NFKC")
      .replace(/[\s\-]+/g, "");
  const extracted = norm(text);
  return [
    c.name,
    ...contacts(c).map((x) => x.label),
    ...education(c.education),
    ...c.skills,
    ...c.bullets
      .slice(0, count)
      .flatMap((b) => [
        ...(b.section === "Awards" ? [b.heading] : heading(b.heading)),
        b.role || "",
        b.stack || "",
        b.text,
      ]),
  ].every((x) => extracted.includes(norm(x)));
}
