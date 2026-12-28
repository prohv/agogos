import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { TeX } from "@lsd-cat/tstex";
import { template, checkText, minimumCount, type Content } from "./template";
GlobalWorkerOptions.workerSrc = worker;
let engine: TeX | undefined;
const cacheName = "agogos-pdf-v2";
export async function compile(c: Content) {
  let cache: Cache | undefined;
  let key = "";
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(c)),
    );
    key = new URL(
      "/pdf-cache/" +
        Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join(""),
      location.origin,
    ).href;
    cache = await caches.open(cacheName);
    const hit = await cache.match(key);
    if (hit) return URL.createObjectURL(await hit.blob());
  } catch {
    cache = undefined;
  }
  const url = await render(c);
  if (cache && sessionStorage.getItem("token")) {
    try {
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - 39)))
        await cache.delete(old);
      await cache.put(key, await fetch(url));
    } catch {
      // Storage can be unavailable or full.
    }
  }
  return url;
}

async function render(c: Content) {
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
