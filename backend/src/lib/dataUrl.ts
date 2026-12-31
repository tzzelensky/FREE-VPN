/** Parse a `data:<mime>;base64,<payload>` URL into its MIME type and raw bytes. */
export function parseDataUrl(input: string): { mime: string; bytes: Buffer } | null {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(input ?? "").trim());
  if (!m) return null;
  const mime = m[1] || "image/jpeg";
  const b64 = m[2] || "";
  try {
    const bytes = Buffer.from(b64, "base64");
    if (!bytes.length) return null;
    return { mime, bytes };
  } catch {
    return null;
  }
}
