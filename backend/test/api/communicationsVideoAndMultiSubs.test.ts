import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createCommunicationSegment,
  createUser,
  listCommunicationSegments,
  listMultiSubscriptionsSegmentUserIds,
  listOpenedNoPurchaseSegmentUserIds,
  MULTI_SUBSCRIPTIONS_SEGMENT_ID,
  MULTI_SUBSCRIPTIONS_SEGMENT_NAME,
  OPENED_NO_PURCHASE_SEGMENT_ID,
  OPENED_NO_PURCHASE_SEGMENT_NAME,
  refreshMultiSubscriptionsSegment,
} from "../../src/db.ts";
import { recordBotOpen, recordWebAppOpen } from "../../src/statisticsStore.ts";
import { upsertPaymentSessionLog } from "../../src/paymentSessionLogStore.ts";
import * as tgApi from "../../src/telegram/api.ts";
import {
  sendTelegramPhotoBinary,
  sendTelegramVideoBinary,
} from "../../src/telegram/api.ts";

const sendPhotoMock = vi.mocked(sendTelegramPhotoBinary);
const sendVideoMock = vi.mocked(sendTelegramVideoBinary);

describe("Коммуникации: загрузка видео и сегмент «2 и более подписок»", () => {
  beforeEach(() => {
    resetTestData();
    sendPhotoMock.mockClear();
    sendVideoMock.mockClear();
    process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN";
  });

  it("формирует системный сегмент «2 и более подписок» только из клиентов с >= 2 подписками", async () => {
    // Клиент 1: только 1 подписка (не должен попасть)
    createUser({ name: "OneSubUser", tg_id: "880001", total_gb: 50, enable: 1 });

    // Клиент 2: 2 подписки на одном tg_id (должен попасть 1 раз)
    const u2a = createUser({ name: "TwoSubs_Phone", tg_id: "880002", total_gb: 50, enable: 1 });
    createUser({ name: "TwoSubs_Laptop", tg_id: "880002", total_gb: 50, enable: 1 });

    // Клиент 3: 3 подписки на одном tg_id (должен попасть 1 раз)
    const u3a = createUser({ name: "ThreeSubs_1", tg_id: "880003", total_gb: 50, enable: 1 });
    createUser({ name: "ThreeSubs_2", tg_id: "880003", total_gb: 50, enable: 1 });
    createUser({ name: "ThreeSubs_3", tg_id: "880003", total_gb: 50, enable: 0 });

    const ids = listMultiSubscriptionsSegmentUserIds();
    expect(ids).toEqual([u2a.id, u3a.id]);

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent.get("/api/communications/segments");
    expect(res.status).toBe(200);
    const seg = (res.body.segments as Array<{ id: string; name: string; user_ids: number[]; system_key?: string }>).find(
      (s) => s.id === MULTI_SUBSCRIPTIONS_SEGMENT_ID,
    );
    expect(seg).toBeDefined();
    expect(seg?.name).toBe(MULTI_SUBSCRIPTIONS_SEGMENT_NAME);
    expect(seg?.system_key).toBe("multi_subscriptions");
    expect(seg?.user_ids).toEqual([u2a.id, u3a.id]);

    // Системный сегмент защищён от удаления
    const delRes = await agent.delete(`/api/communications/segments/${MULTI_SUBSCRIPTIONS_SEGMENT_ID}`);
    expect(delRes.status).toBe(403);
  });

  it("отправляет видео-рассылку через sendTelegramVideoBinary и сохраняет видео в истории", async () => {
    const u1 = createUser({ name: "MultiClient", tg_id: "880010", total_gb: 50, enable: 1 });
    createUser({ name: "MultiClient_2", tg_id: "880010", total_gb: 50, enable: 1 });

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const fakeMp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const dataUrl = `data:video/mp4;base64,${fakeMp4Bytes.toString("base64")}`;

    const sendRes = await agent.post("/api/communications/send").send({
      mode: "single",
      user_id: u1.id,
      title: "Видео анонс массовой оплаты",
      text: "Теперь можно оплачивать все подписки сразу!",
      photo_base64: dataUrl,
      photo_mime: "video/mp4",
      photo_name: "bulk_pay_promo.mp4",
      buttons: ["webapp", "pay"],
    });

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.ok).toBe(true);
    expect(sendRes.body.sent).toBe(1);

    expect(sendVideoMock).toHaveBeenCalledTimes(1);
    expect(sendPhotoMock).not.toHaveBeenCalled();

    const [chatArg, , optsArg] = sendVideoMock.mock.calls[0]!;
    expect(chatArg).toBe(880010);
    expect(optsArg?.mimeType).toBe("video/mp4");
    expect(optsArg?.filename).toBe("bulk_pay_promo.mp4");
    expect(optsArg?.caption).toContain("Теперь можно оплачивать все подписки сразу!");

    // Проверяем историю и скачивание сохранённого видео
    const histRes = await agent.get("/api/communications/history");
    expect(histRes.status).toBe(200);
    const item = histRes.body.items[0];
    expect(item).toBeDefined();
    expect(item.has_photo).toBe(true);
    expect(item.photo_mime).toBe("video/mp4");
    expect(item.photo_name).toBe("bulk_pay_promo.mp4");

    const mediaRes = await agent.get(`/api/communications/history/${item.id}/photo`);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers["content-type"]).toContain("video/mp4");
  });

  it("удаляет пользователя из ручных и системных сегментов при ошибке Forbidden: bot was blocked by the user", async () => {
    const uOk = createUser({ name: "OkClient", tg_id: "990011", total_gb: 50, enable: 1 });
    const uBlocked1 = createUser({ name: "Blocked1", tg_id: "990022", total_gb: 50, enable: 1 });
    createUser({ name: "Blocked2", tg_id: "990022", total_gb: 50, enable: 1 });

    refreshMultiSubscriptionsSegment();
    const customSeg = createCommunicationSegment({
      name: "Тестовый ручной сегмент",
      user_ids: [uOk.id, uBlocked1.id],
      days_mode: "any",
      gb_mode: "any",
    });

    const tgApi = await import("../../src/telegram/api.js");
    const dialogSpy = vi.spyOn(tgApi, "telegramHasDialog").mockResolvedValue(true);
    const htmlSpy = vi.spyOn(tgApi, "sendTelegramHtml").mockImplementation(async (chatId) => {
      if (Number(chatId) === 990022) {
        throw new Error("Forbidden: bot was blocked by the user");
      }
    });

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const sendRes = await agent.post("/api/communications/send").send({
      mode: "segment",
      segment_id: customSeg.id,
      text: "Проверка очистки заблокировавших бота",
    });

    htmlSpy.mockRestore();
    dialogSpy.mockRestore();

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.sent).toBe(1);
    expect(sendRes.body.failed).toBe(1);

    // Заблокировавший пользователь удалён из ручного сегмента
    const updatedCustom = listCommunicationSegments().find((s) => s.id === customSeg.id);
    expect(updatedCustom?.user_ids).toEqual([uOk.id]);

    // И удалён из системного сегмента «2 и более подписок»
    const multiSeg = listCommunicationSegments().find((s) => s.id === "sys_multi_subscriptions");
    expect(multiSeg?.user_ids ?? []).not.toContain(uBlocked1.id);
  });

  it("формирует системный сегмент «Открыли бота/WebApp, не купили» и защищает от удаления", async () => {
    // 1. Открыл бота, ничего не купил -> должен попасть
    recordBotOpen({ tg_id: 991001, username: "bot_browser", first_name: "Bot", source: "start" });
    // 2. Открыл WebApp, ничего не купил -> должен попасть
    recordWebAppOpen({ tg_id: 991002, username: "webapp_looker", first_name: "Web" });
    // 3. Открыл бота, но уже есть UserRow (подписка) -> НЕ должен попасть
    recordBotOpen({ tg_id: 991003, username: "has_sub", first_name: "Sub" });
    createUser({ name: "SubUser", tg_id: "991003", total_gb: 50, enable: 1 });
    // 4. Открыл WebApp, но есть подтверждённая оплата -> НЕ должен попасть
    recordWebAppOpen({ tg_id: 991004, username: "paid_guest", first_name: "Paid" });
    upsertPaymentSessionLog({
      id: "pay-opened-seg-1",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      kind: "shop",
      status: "confirmed",
      tg_chat_id: 991004,
      tg_username: "paid_guest",
      amount_rub: 115,
      plan_title: "1 мес",
      messages: [],
    });

    expect(listOpenedNoPurchaseSegmentUserIds().sort((a, b) => b - a)).toEqual([-991001, -991002]);

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent.get("/api/communications/segments");
    expect(res.status).toBe(200);
    const seg = (res.body.segments as Array<{ id: string; name: string; user_ids: number[]; system_key?: string }>).find(
      (s) => s.id === OPENED_NO_PURCHASE_SEGMENT_ID,
    );
    expect(seg).toBeDefined();
    expect(seg?.name).toBe(OPENED_NO_PURCHASE_SEGMENT_NAME);
    expect(seg?.system_key).toBe("opened_no_purchase");
    expect(seg?.user_ids.slice().sort((a, b) => b - a)).toEqual([-991001, -991002]);

    const dialogSpy = vi.spyOn(tgApi, "telegramHasDialog").mockResolvedValue(true);
    const usersRes = await agent.get(`/api/communications/segments/${OPENED_NO_PURCHASE_SEGMENT_ID}/users`);
    dialogSpy.mockRestore();
    expect(usersRes.status).toBe(200);
    expect((usersRes.body.users as Array<{ tg_id: string }>).map((u) => u.tg_id).sort()).toEqual(["991001", "991002"]);

    const delRes = await agent.delete(`/api/communications/segments/${OPENED_NO_PURCHASE_SEGMENT_ID}`);
    expect(delRes.status).toBe(403);
  });
});
