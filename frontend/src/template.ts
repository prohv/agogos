export type Content = {
  name: string;
  contact: string;
  education: string;
  skills: string[];
  method: string;
  bullets: { id: string; section: string; heading: string; text: string }[];
};
const escapes: Record<string, string> = {
  _: "\\texttt{\\char95}",
  "\\": "\\textbackslash{}",
  "^": "\\textasciicircum{}",
  "~": "\\textasciitilde{}",
};
const escape = (s: string) =>
  s
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\^~#$%&_{}]/g, (x) => escapes[x] ?? "\\" + x);
export function template(c: Content, count: number) {
  const lines = [
    String.raw`\documentclass[10pt,a4paper]{article}
\usepackage[margin=18mm]{geometry}
\input glyphtounicode
\pdfgentounicode=1
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{4pt}
\begin{document}
\raggedright
\begin{center}
{\LARGE\bfseries ` +
      escape(c.name) +
      String.raw`}\par
` +
      escape(c.contact) +
      String.raw`
\end{center}
\section*{Education}
` +
      escape(c.education),
  ];
  for (const section of ["Experience", "Projects", "Awards"]) {
    const items = c.bullets
      .slice(0, count)
      .filter((x) => x.section === section);
    if (!items.length) continue;
    lines.push("\\section*{" + section + "}");
    for (const title of new Set(items.map((x) => x.heading))) {
      lines.push("\\textbf{" + escape(title) + "}\\par");
      for (const b of items.filter((x) => x.heading === title))
        lines.push(
          "\\hangindent=1em \\textbullet\\enspace " + escape(b.text) + "\\par",
        );
    }
  }
  if (c.skills.length)
    lines.push("\\section*{Skills}", escape(c.skills.join(", ")));
  return [...lines, "\\end{document}"].join("\n");
}
export function checkText(text: string, c: Content, count: number) {
  const norm = (s: string) => s.normalize("NFKC").replace(/[\s\-]+/g, "");
  const extracted = norm(text);
  return [
    c.name,
    c.contact,
    c.education,
    ...c.skills,
    ...c.bullets.slice(0, count).flatMap((b) => [b.heading, b.text]),
  ].every((x) => extracted.includes(norm(x)));
}
