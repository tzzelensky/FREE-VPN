import { vi } from "vitest";

vi.mock("../src/userSync.ts", () => ({
  pushClientListToAllDeployedServers: vi.fn(async () => undefined),
  removeUserUuidFromAllServers: vi.fn(async () => undefined),
  clearSpeedLimitsOnAllDeployedServers: vi.fn(async () => undefined),
  resolveConfigPath: vi.fn(async () => "/tmp/fake-xray.json"),
  managedClientsForServer: vi.fn(() => []),
}));

vi.mock("../src/telegram/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/telegram/api.js")>();
  return {
    ...actual,
    sendTelegramMessage: vi.fn(async () => undefined),
    sendTelegramHtml: vi.fn(async () => 12345),
    sendTelegramHtmlKeep: vi.fn(async () => 12346),
    sendTelegramDocument: vi.fn(async () => undefined),
    sendTelegramDocumentBinary: vi.fn(async () => undefined),
    downloadTelegramFile: vi.fn(async () => null),
    sendTelegramPhoto: vi.fn(async () => ({ ok: true })),
    sendTelegramPhotoBinary: vi.fn(async () => 12345),
    sendTelegramVideoBinary: vi.fn(async () => 12345),
    deleteTelegramMessage: vi.fn(async () => true),
    editMessageText: vi.fn(async () => ({ ok: true })),
    editMessageCaption: vi.fn(async () => ({ ok: true })),
    editTelegramReplyMarkup: vi.fn(async () => ({ ok: true })),
    answerCallbackQuery: vi.fn(async () => true),
    sendTelegramInvoice: vi.fn(async () => ({ ok: true })),
    answerPreCheckoutQuery: vi.fn(async () => true),
  };
});
