#!/usr/bin/env node
// fhir-client-docs で変わった写真を、最後のコミットの写真と画素で比べる。撮り直すと WebP の中身は毎回変わるので、
// 見た目が本当に変わったか(画素の何 % が変わったか)を出す。大きさが違う写真は SIZE と出す。
// 使い方: photo-diff.mjs [<シーン名> ...](fhir-client-docs の場所は FHIR_CLIENT_DOCS_DIR、既定は ../fhir-client-docs)
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = execFileSync("git", ["-C", path.dirname(fileURLToPath(import.meta.url)), "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const docs = path.resolve(root, process.env.FHIR_CLIENT_DOCS_DIR || "../fhir-client-docs");
const sharp = createRequire(path.join(docs, "package.json"))("sharp");
const scenes = process.argv.slice(2);
const paths = scenes.length ? scenes.map((s) => `docs/manual/img/${s}`) : ["docs/manual/img"];
const git = (...args) => execFileSync("git", ["-C", docs, ...args], { maxBuffer: 1 << 28 });
const files = git("diff", "--name-only", "--diff-filter=M", "--", ...paths).toString().trim().split("\n").filter(Boolean);

const rows = [];
for (const file of files) {
  const before = await sharp(git("show", `HEAD:${file}`)).raw().toBuffer({ resolveWithObject: true });
  const after = await sharp(path.join(docs, file)).raw().toBuffer({ resolveWithObject: true });
  const [a, b] = [before.info, after.info];
  if (a.width !== b.width || a.height !== b.height) {
    rows.push([Infinity, `SIZE ${a.width}x${a.height} -> ${b.width}x${b.height}  ${file}`]);
    continue;
  }
  let changed = 0;
  for (let i = 0; i < before.data.length; i += a.channels) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(before.data[i + c] - after.data[i + c]));
    if (d > 40) changed++;
  }
  const pct = (100 * changed) / (a.width * a.height);
  rows.push([pct, `${pct.toFixed(3).padStart(7)}%  ${file}`]);
}
rows.sort((x, y) => y[0] - x[0]);
console.log(rows.length ? rows.map((r) => r[1]).join("\n") : "変わった写真はない");
