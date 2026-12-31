#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

export const MAX_NEW_MODULE_LINES = 1200;

/**
 * Ratchet caps for existing files > 1200 lines.
 * Goal: prevent re-growth of already-decomposed files and cap remaining legacy files.
 * When a file shrinks below 1200 lines, remove it from this map.
 */
export const LEGACY_MAX_LINES = {};

function collectTsFiles(dirRel) {
  const absDir = path.join(REPO_ROOT, dirRel);
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = `${dirRel}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(rel));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.")
    ) {
      out.push(rel);
    }
  }
  return out;
}

export function checkModuleSizes() {
  const files = [...collectTsFiles("frontend/src"), ...collectTsFiles("backend/src")];
  const violations = [];
  for (const rel of files) {
    const abs = path.join(REPO_ROOT, rel);
    const content = fs.readFileSync(abs, "utf8");
    const lines = content === "" ? 0 : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    const cap = Object.prototype.hasOwnProperty.call(LEGACY_MAX_LINES, rel)
      ? LEGACY_MAX_LINES[rel]
      : MAX_NEW_MODULE_LINES;
    if (lines > cap) {
      violations.push({ file: rel, lines, cap });
    }
  }
  return { checkedCount: files.length, violations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { checkedCount, violations } = checkModuleSizes();
  if (violations.length > 0) {
    console.error("Module size guardrail failed:");
    for (const v of violations) {
      console.error(`  - ${v.file}: ${v.lines} lines (max ${v.cap}). Extract a sub-module/component.`);
    }
    process.exit(1);
  }
  console.log(`Module size guardrail OK (${checkedCount} files checked, max new module ${MAX_NEW_MODULE_LINES} lines).`);
}
