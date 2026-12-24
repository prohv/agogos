import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { unlinkSync } from "node:fs";

import { x } from "tar";

const revision = "95397797f681e817c3a7c6d6aa847b0401226ea6";
const dir = "public/texmf";
cpSync("node_modules/@lsd-cat/tstex/dist", "public/engine", {
  recursive: true,
});
if (!existsSync(dir + "/" + revision)) {
  mkdirSync(dir, { recursive: true });
  const archive = await fetch(
    "https://codeload.github.com/lsd-cat/tstex/tar.gz/" + revision,
  );
  if (!archive.ok) throw Error("TeX bundle unavailable " + archive.status);
  writeFileSync("bundle.tgz", new Uint8Array(await archive.arrayBuffer()));
  await x({
    file: "bundle.tgz",
    cwd: dir,
    strip: 3,
    filter: (path) =>
      path.startsWith("tstex-" + revision + "/bundles/minimal/"),
  });
  unlinkSync("bundle.tgz");

  if (!existsSync(dir + "/fmt/latex.fmt")) throw Error("Incomplete TeX bundle");
  writeFileSync(dir + "/" + revision, "");
}
// Hosts may transparently decompress .gz, but the engine expects raw gzip bytes.
import { readFileSync, copyFileSync } from "node:fs";
copyFileSync(dir + "/index.json.gz", dir + "/index.bin");
const worker = "public/engine/worker.js";
writeFileSync(
  worker,
  readFileSync(worker, "utf8").replace("index.json.gz", "index.bin"),
);
