import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { TeX } from "@lsd-cat/tstex";
import { template, checkText, minimumCount, type Content } from "./template";
GlobalWorkerOptions.workerSrc = worker;
let engine: TeX | undefined;
export async function compile(c: Content) {
  const path = "/engine/index.js";
  const lib: typeof import("@lsd-cat/tstex") = await import(
    /* @vite-ignore */ path
  );
  engine ??= lib.createTeX({ texmf: "/texmf/", cache: "persistent" });
  const minimum = minimumCount(c);
  for (let n = c.bullets.length; n >= minimum; n--) {
    const tex = template(c, n);
    const { pdf, log, ok } = await engine.compile({
      files: { "main.tex": tex },
      main: "main.tex",
      runs: 1,
      date: new Date(0),
      signal: AbortSignal.timeout(45000),
    });
    if (!pdf || !ok) throw Error("Check template or unsupported characters");
    if (log.includes("Overfull")) continue;
    const file = new Blob([new Uint8Array(pdf)], { type: "application/pdf" });
    const task = getDocument({ data: pdf });
    try {
      const doc = await task.promise;
      if (doc.numPages !== 1) continue;
      const page = await doc.getPage(1);
      const text = (await page.getTextContent()).items
        .map((x) => ("str" in x ? x.str : ""))
        .join("");
      if (!checkText(text, c, n))
        throw Error("Text extraction failed. Check profile characters.");
      return URL.createObjectURL(file);
    } finally {
      await task.destroy();
    }
  }
  throw Error("Content overflows one page. Shorten profile fields.");
}
