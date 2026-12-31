import { resolveDataPath } from "./runtimePaths.js";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const dataFile = resolveDataPath();
const bannersRoot =
  process.env.WEBAPP_BANNERS_FILES_DIR ?? path.join(path.dirname(dataFile), "webapp-banners-files");

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export type WebappBannerImageKind = "png" | "jpeg";

export function webappBannersFilesRoot(): string {
  return bannersRoot;
}

export function isPngBuffer(bytes: Buffer): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

export function isJpegBuffer(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export function detectWebappBannerImageKind(bytes: Buffer): WebappBannerImageKind | null {
  if (isPngBuffer(bytes)) return "png";
  if (isJpegBuffer(bytes)) return "jpeg";
  return null;
}

function safeRelName(relPath: string): string | null {
  const safe = String(relPath ?? "").replace(/\\/g, "/").trim();
  if (!safe || safe.includes("..") || safe.includes("/")) return null;
  if (!/\.(png|jpe?g)$/i.test(safe)) return null;
  return safe;
}

export function mimeForWebappBannerFile(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === ".png") return "image/png";
  return "image/jpeg";
}

/** Сохраняет PNG/JPEG, возвращает относительное имя файла. */
export function saveWebappBannerImage(bytes: Buffer): string {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error("empty_image");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("image_too_large");
  const kind = detectWebappBannerImageKind(bytes);
  if (!kind) throw new Error("image_png_or_jpeg_required");
  const ext = kind === "png" ? "png" : "jpg";
  const name = `${randomBytes(12).toString("hex")}.${ext}`;
  fs.mkdirSync(bannersRoot, { recursive: true });
  fs.writeFileSync(path.join(bannersRoot, name), bytes);
  return name;
}

/** @deprecated use saveWebappBannerImage */
export function saveWebappBannerPng(bytes: Buffer): string {
  return saveWebappBannerImage(bytes);
}

export function deleteWebappBannerFile(relPath: string): void {
  const safe = safeRelName(relPath);
  if (!safe) return;
  const full = path.join(bannersRoot, safe);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

export function readWebappBannerFile(relPath: string): Buffer | null {
  const safe = safeRelName(relPath);
  if (!safe) return null;
  const full = path.join(bannersRoot, safe);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full);
}
