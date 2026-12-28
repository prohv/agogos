import { createTeX } from "@lsd-cat/tstex";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { template, checkText } from "./src/template.ts";
import assert from "node:assert/strict";
const c = {
  name: "Test Student",
  contact: "test@example.org | GitHub",
  education: "B.Tech 2027",
  skills: ["C++", "SQL", "C#"],
  bullets: [
    {
      section: "Projects",
      heading: "Queue & worker · Backend",
      text: "Handled >50% more retries in the résumé parser's test_case.",
    },
  ],
};
const engine = createTeX({ texmf: "public/texmf/" });
const tex = template(c, 1);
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
assert(checkText(text, c, 1), text);
console.log("One-page LaTeX PDF passed extraction checks");
