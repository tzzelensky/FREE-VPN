import jsQR from "jsqr";

export type QrDecodeResult =
  | { ok: true; url: string }
  | { ok: false; reason: "not_found" | "not_url" | "bad_image"; text?: string };

/** Распознаёт QR в RGBA-буфере. Возвращает текст или `null`. */
export function decodeQrFromRgba(data: Uint8ClampedArray, width: number, height: number): string | null {
  const hit = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
  const text = hit?.data?.trim() ?? "";
  return text || null;
}

/** Оплатить по QR можно только по http(s)-ссылке. */
export function qrTextToPaymentUrl(text: string | null): QrDecodeResult {
  if (!text) return { ok: false, reason: "not_found" };
  try {
    const u = new URL(text.trim());
    if (u.protocol === "http:" || u.protocol === "https:") return { ok: true, url: text.trim() };
  } catch {
    /* не URL */
  }
  return { ok: false, reason: "not_url", text };
}

async function loadImage(blob: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {
      /* HEIC и пр. — пробуем через <img> */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Мелкие фото увеличиваем, большие уменьшаем: jsQR лучше всего работает на 600–1200 px. */
const DECODE_SIDES = [1000, 640, 1400, 420];

export async function decodeQrFromBlob(blob: Blob): Promise<QrDecodeResult> {
  let img: CanvasImageSource & { width: number; height: number };
  try {
    img = await loadImage(blob);
  } catch {
    return { ok: false, reason: "bad_image" };
  }
  const srcW = img.width;
  const srcH = img.height;
  if (!srcW || !srcH) return { ok: false, reason: "bad_image" };
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { ok: false, reason: "bad_image" };

  let lastText: string | null = null;
  for (const side of DECODE_SIDES) {
    const scale = side / Math.max(srcW, srcH);
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const text = decodeQrFromRgba(ctx.getImageData(0, 0, w, h).data, w, h);
    if (!text) continue;
    const res = qrTextToPaymentUrl(text);
    if (res.ok) return res;
    lastText = text;
  }
  return qrTextToPaymentUrl(lastText);
}
