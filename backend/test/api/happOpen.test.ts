import { describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp } from "../helpers/app.js";

describe("GET /api/mysub/happ-open — мост для импорта подписки в Happ", () => {
  it("отдаёт https-страницу с deep link схеме happ://add/...", async () => {
    const subUrl = "https://sub.provider-e.example/test-key-123";
    const res = await request(getTestApp())
      .get("/api/mysub/happ-open")
      .query({ url: subUrl });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("happ://add/" + subUrl);
    expect(res.text).toContain("Открываем Happ…");
    expect(res.text).toContain("Скопировать ссылку");
    expect(res.text).toContain("https://happ.su/");
  });

  it("корректно обрабатывает пустой url", async () => {
    const res = await request(getTestApp()).get("/api/mysub/happ-open");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("happ://");
  });

  it("GET /api/mysub/incy-open — отдаёт https-страницу с deep link схеме incy://add/...", async () => {
    const subUrl = "https://sub.provider-e.example/test-key-123";
    const res = await request(getTestApp())
      .get("/api/mysub/incy-open")
      .query({ url: subUrl });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("incy://add/" + subUrl);
    expect(res.text).toContain("Открываем INCY…");
    expect(res.text).toContain("https://incy.cc/");
  });
});
