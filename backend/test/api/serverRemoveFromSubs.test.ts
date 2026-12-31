import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createServer, createUser, getUser, updateServer } from "../../src/db.js";

describe("remove-from-all-subscriptions excludes server from new subscriptions", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("does not add removed server to newly created regular or test subscriptions until re-added", async () => {
    const s1Id = createServer({
      name: "Main-DE",
      host: "198.51.100.11",
      ssh_user: "root",
      ssh_port: 22,
      auth_type: "password",
      encrypted_secret: "x",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
      vless_uuid: "11111111-1111-1111-1111-111111111111",
    } as never);
    const s2Id = createServer({
      name: "Hidden-RU",
      host: "198.51.100.12",
      ssh_user: "root",
      ssh_port: 22,
      auth_type: "password",
      encrypted_secret: "x",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
      vless_uuid: "22222222-2222-2222-2222-222222222222",
    } as never);

    const u1 = createUser({ name: "u1" });
    expect(u1.subscription_server_ids).toEqual([s1Id, s2Id]);

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const rmRes = await agent.post(`/api/servers/${s2Id}/remove-from-all-subscriptions`);
    expect(rmRes.status).toBe(200);
    expect(rmRes.body.updated_users).toBe(1);
    expect(rmRes.body.server?.exclude_from_new_subscriptions).toBe(true);
    expect(getUser(u1.id)?.subscription_server_ids).toEqual([s1Id]);

    // Новая обычная и новая тестовая подписки не получают убранный сервер
    const u2 = createUser({ name: "u2" });
    expect(u2.subscription_server_ids).toEqual([s1Id]);

    const uTest = createUser({ name: "uTest", is_test_subscription: 1 });
    expect(uTest.subscription_server_ids).toEqual([s1Id]);

    // Повторное добавление во все подписки возвращает сервер и снимает исключение
    const addRes = await agent.post(`/api/servers/${s2Id}/add-to-all-subscriptions`);
    expect(addRes.status).toBe(200);
    expect(addRes.body.server?.exclude_from_new_subscriptions).toBe(false);
    expect(getUser(u1.id)?.subscription_server_ids).toEqual([s1Id, s2Id]);
    expect(getUser(u2.id)?.subscription_server_ids).toEqual([s1Id, s2Id]);

    const u3 = createUser({ name: "u3" });
    expect(u3.subscription_server_ids).toEqual([s1Id, s2Id]);
    // Убеждаемся, что явное отключение не ломается updateServer
    updateServer(s2Id, { name: "Hidden-RU-2" });
    expect(getUser(u3.id)?.subscription_server_ids).toEqual([s1Id, s2Id]);
  });
});
