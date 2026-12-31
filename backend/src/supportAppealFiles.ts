import { resolveDataPath } from "./runtimePaths.js";
import fs from "node:fs";
import path from "node:path";

const dataFile = resolveDataPath();
const appealsRoot =
  process.env.SUPPORT_APPEALS_FILES_DIR ?? path.join(path.dirname(dataFile), "support-appeals-files");

function mimeToExt(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

export const MAX_APPEAL_PHOTO_BYTES = 5 * 1024 * 1024;

export function detectImageMagicMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function saveAppealUserPhoto(appealId: string, index: number, bytes: Buffer, mime: string): string {
  if (bytes.length === 0 || bytes.length > MAX_APPEAL_PHOTO_BYTES) {
    throw new Error("appeal_photo_too_large");
  }
  const detectedMime = detectImageMagicMime(bytes);
  if (!detectedMime) {
    throw new Error("appeal_photo_invalid_format");
  }
  const ext = mimeToExt(detectedMime || mime);
  const rel = `${appealId}/user-${index}.${ext}`;
  const full = path.join(appealsRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, bytes);
  return rel;
}

export function saveAppealAdminReplyPhoto(appealId: string, index: number, bytes: Buffer, mime: string): string {
  const ext = mimeToExt(mime);
  const rel = `${appealId}/reply-${index}.${ext}`;
  const full = path.join(appealsRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, bytes);
  return rel;
}

export function deleteAppealFiles(appealId: string): void {
  const id = String(appealId ?? "").trim();
  if (!id || id.includes("..") || id.includes("/") || id.includes("\\")) return;
  const dir = path.join(appealsRoot, id);
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

export function readAppealStoredPhoto(relPath: string): { bytes: Buffer; mime: string } | null {
  const safe = String(relPath ?? "").replace(/\\/g, "/").trim();
  if (!safe || safe.includes("..")) return null;
  const full = path.join(appealsRoot, safe);
  if (!fs.existsSync(full)) return null;
  const bytes = fs.readFileSync(full);
  const ext = path.extname(full).toLowerCase();
  const mime =
    ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".gif" ? "image/gif" : "image/jpeg";
  return { bytes, mime };
}
