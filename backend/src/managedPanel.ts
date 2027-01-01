import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { randomUUID } from "node:crypto";
import express, { type Request } from "express";

const boot = randomUUID();
const runDir = process.env.FREE_VPN_RUNTIME;

export function markPanelLogin(req: Request) {
  if (runDir) Object.assign(req.session, { panelLoginBoot: boot });
}

export function mountManagedPanel(app: express.Express) {
  if (!runDir) return;
  const dist = path.resolve("../frontend/dist");
  app.use(["/api/settings/updates", "/api/settings/https"], (req, res, next) => {
    if (req.method === "GET") return next();
    res.status(409).json({ error: "Используйте sudo free-vpn на сервере" });
  });
  app.post("/api/auth/setup-confirm", (req, res) => {
    const session = req.session as typeof req.session & { panelLoginBoot?: string };
    if (session.user?.ok && session.panelLoginBoot === boot &&
        req.get("X-Panel-Page") === "home" && req.get("Sec-Fetch-Site") === "same-origin") {
      fs.writeFileSync(path.join(runDir, "confirmed"), req.secure ? "https" : "local");
    }
    res.sendStatus(204);
  });
  app.use(express.static(dist, { index: false, redirect: false }));
  app.get(/^\/(?!api(?:\/|$)|sub(?:\/|$)|goods(?:\/|$)|comfort$|assets\/).+$/, (_, res) => {
    res.set("Cache-Control", "no-store").sendFile(path.join(dist, "index.html"));
  });
}

export function startManagedTls(app: express.Express) {
  const port = Number(process.env.FREE_VPN_TLS_PORT);
  if (!runDir || !port) return;
  const dir = process.env.CREDENTIALS_DIRECTORY!;
  const server = https.createServer({
    key: fs.readFileSync(path.join(dir, "key")),
    cert: fs.readFileSync(path.join(dir, "chain")),
  }, app);
  server.listen(port);
  return server;
}
