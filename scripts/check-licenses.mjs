import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const read = file => JSON.parse(readFileSync(file, "utf8"));
const spdx = "AGPL-3.0-only";
const reviewed = new Map([
  ["buffers@0.1.1", "MIT"],
  ["buildcheck@0.0.7", "MIT"],
  ["cpu-features@0.0.10", "MIT"],
  ["ssh2@1.17.0", "MIT"],
]);
const permissive = new Set([
  "MIT", "MIT-0", "MIT/X11", "ISC", "0BSD", "BSD-2-Clause", "BSD-3-Clause",
  "Unlicense", "Apache-2.0", "(MIT AND Zlib)", "BlueOak-1.0.0",
]);
function classify(license, dev) {
  if (permissive.has(license)) return "retain notices";
  if (license === "(MIT OR GPL-3.0-or-later)") return "use MIT option";
  if (license === "GPL-3.0-or-later") return "GPLv3 section 13";
  if (["LGPL-3.0-or-later", "Apache-2.0 AND LGPL-3.0-or-later",
       "Apache-2.0 AND LGPL-3.0-or-later AND MIT"].includes(license)) return "native LGPL review";
  if (dev && license === "CC-BY-4.0") return "attribute if data shipped";
  throw new Error("Unreviewed license or scope: " + license);
}

assert.equal(read("package.json").license, spdx);
const rows = [["component", "path", "version", "scope", "optional", "license", "evidence", "conditions"]];
for (const dir of ["backend", "frontend"]) {
  const pkg = read(dir + "/package.json");
  const { packages } = read(dir + "/package-lock.json");
  assert.equal(pkg.license, spdx);
  assert.equal(packages[""].license, spdx);
  for (const [path, dep] of Object.entries(packages)) {
    if (!path) continue;
    const name = path.split("node_modules/").at(-1);
    const id = name + "@" + dep.version;
    const license = dep.license || reviewed.get(id);
    assert.ok(license, "Missing license for " + id);
    const direct = Object.hasOwn(pkg.dependencies ?? {}, name) || Object.hasOwn(pkg.devDependencies ?? {}, name);
    const scope = (dep.dev ? "dev" : "runtime") + (direct && path === "node_modules/" + name ? " direct" : " transitive");
    rows.push([dir, path, dep.version, scope, dep.optional ? "yes" : "no", license,
      dep.license ? "lock" : "manual", classify(license, dep.dev)]);
  }
}
const csv = rows.map(row => row.map(v => '"' + v.replaceAll('"', '""') + '"').join(",")).join("\n") + "\n";
if (process.argv.includes("--print")) {
  process.stdout.write(csv);
} else {
  const saved = readFileSync("docs/npm-licenses.csv", "utf8").replaceAll("\r\n", "\n");
  if (csv !== saved) throw new Error("Dependency inventory changed. Review licenses before regenerating docs/npm-licenses.csv");
  console.log("Reviewed dependency inventory matches both lockfiles (" + (rows.length - 1) + " entries).");
}
