import { createTeX } from "@lsd-cat/tstex";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { template, checkText, minimumCount } from "./src/template.ts";
import assert from "node:assert/strict";
const c = {
  name: "Test Student",
  contact: "test@example.org | GitHub",
  education: "B.Tech 2027",
  skills: ["C++", "SQL", "C#"],
  bullets: [
    {
      id: "work",
      section: "Experience",
      heading: "Example Co · Jun 2025 – Present",
      role: "Engineer",
      links: "website https://example.org/",
      stack: "SQL",
      text: "Improved service availability.",
    },
    {
      id: "cert",
      section: "Awards",
      heading: "Cloud certification",
      text: "Issuer",
    },
    {
      section: "Projects",
      heading: "Queue & worker · Backend",
      text: "Handled >50% more retries in the résumé parser's test_case.",
    },
  ],
};
const engine = createTeX({ texmf: "public/texmf/" });
const count = minimumCount(c);
assert.equal(count, 3);
const tex = template(c, count);
assert(!template({ ...c, name: "\\input{file}" }, 1).includes("\\input{file}"));
const { pdf, ok, log } = await engine.compile({
  files: { "main.tex": tex },
  main: "main.tex",
  runs: 1,
});
assert(pdf && ok && !log.includes("Overfull"), log.slice(-1200));
const doc = await getDocument({ data: pdf }).promise;
assert.equal(doc.numPages, 1);
const text = (await (await doc.getPage(1)).getTextContent()).items
  .map((x) => x.str)
  .join("");
assert(checkText(text, c, count), text);
const page = await doc.getPage(1);
assert.deepEqual(page.view.map(Math.round), [0, 0, 612, 792]);
assert(
  (await page.getAnnotations()).some((a) => a.url === "https://example.org/"),
);
assert.match(text, /Skills.*Experience.*Projects.*Certifications.*Education/is);
console.log("One-page LaTeX PDF passed extraction checks");
