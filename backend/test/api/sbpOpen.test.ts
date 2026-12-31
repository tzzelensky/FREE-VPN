import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp } from "../helpers/app.js";

describe("GET /api/mysub/sbp-open — мост в приложение банка", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sbp-open-"));
  const prevCache = process.env.SBP_BANKS_CACHE_PATH;

  beforeAll(() => {
    process.env.SBP_BANKS_CACHE_PATH = path.join(dir, "sbp_banks_cache.json");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    if (prevCache === undefined) delete process.env.SBP_BANKS_CACHE_PATH;
    else process.env.SBP_BANKS_CACHE_PATH = prevCache;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("отдаёт https-страницу с СБП-диплинком банка (хост qr.nspk.ru, без Google Play)", async () => {
    const res = await request(getTestApp()).get("/api/mysub/sbp-open").query({ bank: "bank100000000111", phone: "+79991234567" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("Сбербанк");
    expect(res.text).toContain('href="bank100000000111://qr.nspk.ru/"');
    expect(res.text).toContain('"schema":"bank100000000111"');
    expect(res.text).toContain('"auto":true');
    expect(res.text).not.toContain("play.google.com");
    expect(res.text).not.toContain("package=");
    expect(res.text).toContain("+7 999 123-45-67");
    expect(res.text).toContain("Скопировать номер");
  });

  it("возврат после неудачной попытки (nf=1) — без повторного редиректа, с инструкцией", async () => {
    const res = await request(getTestApp())
      .get("/api/mysub/sbp-open")
      .query({ bank: "bank100000000111", phone: "+79991234567", nf: "1" });
    expect(res.status).toBe(200);
    expect(res.text).toContain('"auto":false');
    expect(res.text).toContain("Не получилось открыть приложение автоматически");
    expect(res.text).toContain("Попробовать ещё раз");
  });

  it("неизвестный банк — 404 без ссылки на открытие", async () => {
    const res = await request(getTestApp()).get("/api/mysub/sbp-open").query({ bank: "bank999999999999" });
    expect(res.status).toBe(404);
    expect(res.text).toContain("Банк не найден");
    expect(res.text).toContain('"schema":""');
    expect(res.text).not.toContain('id="open"');
  });

  it("мусор в параметрах не попадает в страницу", async () => {
    const res = await request(getTestApp())
      .get("/api/mysub/sbp-open")
      .query({ bank: "javascript:alert(1)", phone: "<script>alert(1)</script>" });
    expect(res.status).toBe(404);
    expect(res.text).not.toContain("javascript:alert");
    expect(res.text).not.toContain("<script>alert");
    expect(res.text).not.toContain("Номер для перевода");
  });
});
