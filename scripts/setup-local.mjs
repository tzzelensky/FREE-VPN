import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const env = new URL("../backend/.env", import.meta.url);
const template = readFileSync(new URL("../backend/.env.example", import.meta.url), "utf8");
const config = template.replace(/^(SESSION_SECRET|APP_SECRET)=$/gm,
  (_, name) => name + "=" + randomBytes(32).toString("hex"));
writeFileSync(env, config, { flag: "wx", mode: 0o600 });
console.log("Создан backend/.env. Задайте пароль командой npm run admin:reset-password --prefix backend");
