import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/createApp.ts";
import { loginAsAdmin } from "../helpers/auth.ts";
import { getConfigVaultSettings, saveConfigVaultSettings } from "../../src/configVaultDb.ts";
import { parseCascadeCheckOutput } from "../../src/vault/cascadeServers.ts";

describe("Каскадные серверы (РУ-мосты)", () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    app = createApp();
    saveConfigVaultSettings({
      cascade_servers: [],
      cascade_active_server_id: null,
      cascade: {
        enabled: false,
        server_id: null,
        host: "",
        ssh_port: 22,
        ssh_user: "root",
        clear_ssh_password: true,
        main_port: 8443,
        ai_port: 8444,
        api_port: 10089,
        sni: "www.microsoft.com",
        reality_public_key: "",
        reality_short_id: "",
        key_ids: [],
        main_label: "🇷🇺 ⚡ KK-DEMO-VPN",
        last_synced_at: null,
        last_sync_status: null,
        last_sync_error: null,
      },
    });
  });

  it("требует авторизацию", async () => {
    await request(app).get("/api/config-vault/cascade/servers").expect(401);
  });

  it("переносит уже настроенный мост в первый профиль и делает его активным", async () => {
    saveConfigVaultSettings({
      cascade: {
        host: "10.0.0.5",
        ssh_port: 2222,
        ssh_password: "secret-pass",
        reality_private_key: "priv-key-1",
        reality_public_key: "pub-key-1",
        reality_short_id: "abcd",
        main_label: "🇷🇺 ⚡ KK-DEMO-VPN Custom",
      },
    });
    const agent = await loginAsAdmin(app);
    const res = await agent.get("/api/config-vault/cascade/servers").expect(200);
    expect(res.body.servers).toHaveLength(1);
    const p = res.body.servers[0];
    expect(p).toMatchObject({ id: 1, host: "10.0.0.5", ssh_port: 2222, is_active: true, source: "manual" });
    expect(p.ssh_password_configured).toBe(true);
    expect(p.reality_private_key_configured).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("secret-pass");
    expect(JSON.stringify(res.body)).not.toContain("priv-key-1");
    expect(p).not.toHaveProperty("ssh_password_enc");
    expect(res.body.active_id).toBe(1);
  });

  it("создаёт, переключает активный мост с сохранением параметров прежнего и не трогает общие настройки", async () => {
    saveConfigVaultSettings({
      cascade: {
        host: "10.0.0.5",
        reality_private_key: "priv-A",
        reality_public_key: "pub-A",
        reality_short_id: "aa",
        main_label: "🇷🇺 ⚡ KK-DEMO-VPN Shared",
        key_ids: [1, 2],
      },
    });
    const agent = await loginAsAdmin(app);
    const created = await agent
      .post("/api/config-vault/cascade/servers")
      .send({ name: "Мост Б", host: "10.0.0.6", ssh_port: 22, main_port: 9443, ssh_password: "pw-b" })
      .expect(200);
    expect(created.body.servers).toHaveLength(2);
    const newId = created.body.created_id as number;
    expect(created.body.active_id).toBe(1);

    const act = await agent.post(`/api/config-vault/cascade/servers/${newId}/activate`).expect(200);
    expect(act.body.active_id).toBe(newId);
    expect(act.body.switched).toBe(true);
    expect(act.body.sync).toBeNull(); // каскад выключен — синхронизацию не запускаем

    const s = getConfigVaultSettings();
    expect(s.cascade.host).toBe("10.0.0.6");
    expect(s.cascade.main_port).toBe(9443);
    expect(s.cascade.main_label).toBe("🇷🇺 ⚡ KK-DEMO-VPN Shared");
    expect(s.cascade.key_ids).toEqual([1, 2]);
    // У нового моста своих Reality-ключей нет — остаются текущие
    expect(s.cascade.reality_public_key).toBe("pub-A");
    const old = s.cascade_servers.find((p) => p.id === 1)!;
    expect(old.host).toBe("10.0.0.5");
    expect(old.reality_private_key).toBe("priv-A");

    // Обратно на первый — параметры восстанавливаются
    await agent.post("/api/config-vault/cascade/servers/1/activate").expect(200);
    const back = getConfigVaultSettings();
    expect(back.cascade.host).toBe("10.0.0.5");
    expect(back.cascade.main_port).toBe(8443);
    expect(back.cascade_active_server_id).toBe(1);
  });

  it("редактирование активного моста применяется к каскаду; активный удалить нельзя", async () => {
    const agent = await loginAsAdmin(app);
    const first = await agent
      .post("/api/config-vault/cascade/servers")
      .send({ name: "Первый", host: "10.1.1.1" })
      .expect(200);
    // Первый мост при пустом каскаде сразу активен
    expect(first.body.active_id).toBe(first.body.created_id);
    expect(getConfigVaultSettings().cascade.host).toBe("10.1.1.1");

    await agent
      .patch(`/api/config-vault/cascade/servers/${first.body.created_id}`)
      .send({ host: "10.1.1.2", name: "Первый (новый IP)" })
      .expect(200);
    expect(getConfigVaultSettings().cascade.host).toBe("10.1.1.2");

    const del = await agent.delete(`/api/config-vault/cascade/servers/${first.body.created_id}`).expect(400);
    expect(del.body.error).toMatch(/активный/);
  });

  it("валидирует ввод", async () => {
    const agent = await loginAsAdmin(app);
    const noHost = await agent.post("/api/config-vault/cascade/servers").send({ name: "X" }).expect(400);
    expect(noHost.body.error).toMatch(/хост/);
    const clash = await agent
      .post("/api/config-vault/cascade/servers")
      .send({ name: "X", host: "1.2.3.4", main_port: 8444, ai_port: 8444 })
      .expect(400);
    expect(clash.body.error).toMatch(/Порты/);
    await agent.post("/api/config-vault/cascade/servers").send({ name: "X", host: "1.2.3.4", ssh_port: 70000 }).expect(400);
    await agent.post("/api/config-vault/cascade/servers/999/activate").expect(404);
  });

  it("разбирает вывод проверки моста", () => {
    const info = parseCascadeCheckOutput(
      "host=ru-bridge\nuptime=up 3 days, 2 hours\nxray=active\nmem_total=1987\nmem_avail=812\n",
    );
    expect(info).toEqual({
      hostname: "ru-bridge",
      uptime: "3 days, 2 hours",
      xray_active: true,
      mem_total_mb: 1987,
      mem_available_mb: 812,
    });
  });
});
