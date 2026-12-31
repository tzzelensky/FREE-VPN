import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import { decodeQrFromRgba, qrTextToPaymentUrl } from "./qrDecode";

const PAY_URL = "https://qr.nspk.ru/AS1A0000TEST?type=02&bank=100000000004&sum=9000";

type Raster = { data: Uint8ClampedArray; width: number; height: number };

function rasterize(text: string, opts: { scale?: number; quiet?: number; invert?: boolean } = {}): Raster {
  const scale = opts.scale ?? 6;
  const quiet = opts.quiet ?? 4;
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const side = (size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const inside = mx >= 0 && my >= 0 && mx < size && my < size;
      let dark = inside && qr.modules.get(my, mx) === 1;
      if (opts.invert) dark = !dark;
      const v = dark ? 0 : 255;
      const i = (y * side + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width: side, height: side };
}

describe("qrDecode", () => {
  it("распознаёт ссылку из чёткого QR", () => {
    const r = rasterize(PAY_URL);
    expect(decodeQrFromRgba(r.data, r.width, r.height)).toBe(PAY_URL);
  });

  it("распознаёт мелкий QR (2 px на модуль)", () => {
    const r = rasterize(PAY_URL, { scale: 2 });
    expect(decodeQrFromRgba(r.data, r.width, r.height)).toBe(PAY_URL);
  });

  it("распознаёт инвертированный QR (светлый код на тёмном фоне)", () => {
    const r = rasterize(PAY_URL, { invert: true });
    expect(decodeQrFromRgba(r.data, r.width, r.height)).toBe(PAY_URL);
  });

  it("на шуме QR не находит", () => {
    const side = 200;
    const data = new Uint8ClampedArray(side * side * 4);
    let seed = 42;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = seed % 2 === 0 ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    expect(decodeQrFromRgba(data, side, side)).toBeNull();
  });

  it("qrTextToPaymentUrl принимает только http(s)", () => {
    expect(qrTextToPaymentUrl(PAY_URL)).toEqual({ ok: true, url: PAY_URL });
    expect(qrTextToPaymentUrl("  https://pay.example/x  ")).toEqual({ ok: true, url: "https://pay.example/x" });
    expect(qrTextToPaymentUrl(null)).toEqual({ ok: false, reason: "not_found" });
    expect(qrTextToPaymentUrl("ST00012|Name=ООО Ромашка|PersonalAcc=40702810")).toMatchObject({
      ok: false,
      reason: "not_url",
    });
    expect(qrTextToPaymentUrl("javascript:alert(1)")).toMatchObject({ ok: false, reason: "not_url" });
  });

  it("QR, сгенерированный из распознанной ссылки, распознаётся в ту же ссылку", () => {
    const first = rasterize(PAY_URL, { scale: 3 });
    const decoded = decodeQrFromRgba(first.data, first.width, first.height);
    expect(decoded).toBe(PAY_URL);
    const again = rasterize(decoded!, { scale: 5 });
    expect(decodeQrFromRgba(again.data, again.width, again.height)).toBe(PAY_URL);
  });
});
