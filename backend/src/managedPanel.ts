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

// A tunnel must never point at the administrative listener. Only serve the
// Mini App entry point, its assets and customer endpoints on this loopback port.
export function miniAppRoute(method: string, rawUrl: string) {
  const pathname = rawUrl.split("?", 1)[0];
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(pathname) || pathname.includes("..") || pathname.includes("//")) return false;
  if (!["GET", "HEAD", "POST"].includes(method)) return false;
  if (pathname.startsWith("/api/mysub/webapp/")) return true;
  if (method === "POST") return false;
  return ["/mysub", "/mysub/", "/favicon.svg", "/api/public/webapp-theme", "/api/mysub/sbp-banks",
    "/api/mysub/sbp-open", "/api/mysub/happ-open", "/api/mysub/incy-open"].includes(pathname)
    || /^\/(?:assets|api\/webapp-banners\/image|api\/whitelist-vault\/instruction\/photo)\/[\w.-]+$/.test(pathname);
}

export function startMiniAppListener(app: express.Express) {
  const port = Number(process.env.FREE_VPN_MINI_PORT);
  if (!runDir || !port) return;
  const mini = express();
  mini.disable("x-powered-by");
  mini.use((req, res) => {
    if (!miniAppRoute(req.method, req.originalUrl)) {
      res.sendStatus(404);
      return;
    }
    delete req.headers.cookie;
    delete req.headers.authorization;
    app(req, res);
  });
  return mini.listen(port, "127.0.0.1");
}
