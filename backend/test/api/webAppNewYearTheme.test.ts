import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";

describe("webAppNewYearTheme setting & propagation", () => {
  const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
  let initialSetting = false;

  beforeAll(() => {
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    const current = getPanelSettings();
    initialSetting = current.ui.webAppNewYearTheme;
    savePanelSettings({
      ...current,
      ui: { ...current.ui, webAppNewYearTheme: false },
    });
  });

  afterAll(() => {
    const current = getPanelSettings();
    savePanelSettings({
      ...current,
      ui: { ...current.ui, webAppNewYearTheme: initialSetting },
    });
    if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
    else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
  });

  it("defaults to false and propagates to /api/public/webapp-theme and /api/mysub/webapp/profile", async () => {
    const app = getTestApp();
    const pubRes = await request(app).get("/api/public/webapp-theme").expect(200);
    expect(pubRes.body.new_year_theme).toBe(false);

    const profRes = await request(app)
      .post("/api/mysub/webapp/profile")
      .send({ init_data: "local-dev:777888999" })
      .expect(200);
    expect(profRes.body.webapp_new_year_theme).toBe(false);
  });

  it("updates via PUT /api/settings and PATCH /api/settings and reflects in public & profile endpoints", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const current = getPanelSettings();
    await agent
      .patch("/api/settings")
      .send({
        settings: {
          ...current,
          ui: { ...current.ui, webAppNewYearTheme: true },
        },
      })
      .expect(200);

    expect(getPanelSettings().ui.webAppNewYearTheme).toBe(true);

    const pubOn = await request(app).get("/api/public/webapp-theme").expect(200);
    expect(pubOn.body.new_year_theme).toBe(true);

    const profOn = await request(app)
      .post("/api/mysub/webapp/profile")
      .send({ init_data: "local-dev:777888998" })
      .expect(200);
    expect(profOn.body.webapp_new_year_theme).toBe(true);

    // Partial PATCH without webAppNewYearTheme preserves true
    await agent
      .patch("/api/settings")
      .send({
        settings: {
          ui: { showHints: current.ui.showHints },
        },
      })
      .expect(200);
    expect(getPanelSettings().ui.webAppNewYearTheme).toBe(true);

    // PATCH turns it back off
    await agent
      .patch("/api/settings")
      .send({
        settings: {
          ui: { webAppNewYearTheme: false },
        },
      })
      .expect(200);
    expect(getPanelSettings().ui.webAppNewYearTheme).toBe(false);

    const pubOff = await request(app).get("/api/public/webapp-theme").expect(200);
    expect(pubOff.body.new_year_theme).toBe(false);
  });
});
