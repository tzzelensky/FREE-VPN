import { describe, expect, it, vi } from "vitest";
import {
  isLanguageSelectionPrompt,
  pickRussianLanguageButton,
  collectJoinTargets,
  muteTelegramDialog,
  LANGUAGE_BUTTON_REGEX,
  LANGUAGE_PROMPT_REGEX,
  CHECK_SUBSCRIBE_BUTTON_REGEX,
  TRIAL_BUTTON_REGEX,
  extractSubscriptionUrlFromText,
  extractAllSubscriptionUrlsFromText,
  extractTelegramMessageDetails,
  extractSubscriptionUrlsFromMessage,
  isLikelyNonSubscriptionUrl,
  runBotTrialDialogue,
} from "../../src/botHunterGramService.ts";
import { extractEmbeddedSubUrlsFromHtml } from "../../src/botHunterService.ts";

describe("botHunterGramService - Language selection and Channel handling", () => {
  describe("Language selection", () => {
    it("recognizes language prompts in various forms", () => {
      expect(isLanguageSelectionPrompt("🌐 Выберите язык / Choose your language:", [])).toBe(true);
      expect(isLanguageSelectionPrompt("Please choose language", [])).toBe(true);
      expect(isLanguageSelectionPrompt("Пожалуйста, выберите язык:", [])).toBe(true);
      expect(isLanguageSelectionPrompt("Select language:", [])).toBe(true);

      // Matches when buttons have Russian and English
      expect(
        isLanguageSelectionPrompt("Welcome!", [
          { text: "🇷🇺 Русский" },
          { text: "🇬🇧 English" },
        ]),
      ).toBe(true);

      // Doesn't falsely trigger on normal main menu
      expect(
        isLanguageSelectionPrompt("Главное меню", [
          { text: "🚀 Подключиться" },
          { text: "🎁 Пробный период" },
        ]),
      ).toBe(false);
    });

    it("picks Russian language button correctly", () => {
      const buttons1 = [
        { text: "🇬🇧 English", data: Buffer.from("lang_en") },
        { text: "🇷🇺 Русский", data: Buffer.from("lang_ru") },
      ];
      const picked1 = pickRussianLanguageButton(buttons1, "🌐 Выберите язык / Choose your language:");
      expect(picked1).toBeDefined();
      expect(picked1?.text).toBe("🇷🇺 Русский");

      const buttons2 = [
        { text: "Russian", data: Buffer.from("ru") },
        { text: "English", data: Buffer.from("en") },
      ];
      const picked2 = pickRussianLanguageButton(buttons2);
      expect(picked2).toBeDefined();
      expect(picked2?.text).toBe("Russian");

      const buttons3 = [
        { text: "🇷🇺", data: Buffer.from("ru") },
        { text: "🇺🇸", data: Buffer.from("us") },
      ];
      const picked3 = pickRussianLanguageButton(buttons3);
      expect(picked3).toBeDefined();
      expect(picked3?.text).toBe("🇷🇺");
    });
  });

  describe("Channel / Group collection and join targets", () => {
    it("extracts @username channels from text (screenshot 2 case)", () => {
      const text =
        "❌ Для использования бота необходимо подписаться на наш канал: @catalyc. После подписки нажмите /start";
      const targets = collectJoinTargets(text, [], "my_test_bot");

      expect(targets.some((t) => t.kind === "username" && t.value.toLowerCase() === "catalyc")).toBe(true);
    });

    it("extracts multiple channels and skips self bot", () => {
      const text = "Подпишитесь на каналы @vpn_news и @catalyc_chat. Наш бот @trial_vpn_bot ждёт вас!";
      const targets = collectJoinTargets(text, [], "trial_vpn_bot");

      const names = targets.map((t) => t.value.toLowerCase());
      expect(names).toContain("vpn_news");
      expect(names).toContain("catalyc_chat");
      expect(names).not.toContain("trial_vpn_bot");
    });

    it("extracts t.me links and invite hashes from buttons and text", () => {
      const text = "Вступите в группу https://t.me/+AbCdEfGhIjKlMnOp";
      const buttons = [
        { text: "Канал спонсора", url: "https://t.me/sponsor_vpn" },
      ];
      const targets = collectJoinTargets(text, buttons);

      expect(targets.some((t) => t.kind === "invite" && t.value === "AbCdEfGhIjKlMnOp")).toBe(true);
      expect(targets.some((t) => t.kind === "username" && t.value.toLowerCase() === "sponsor_vpn")).toBe(true);
    });

    it("matches check subscription button regex", () => {
      expect(CHECK_SUBSCRIBE_BUTTON_REGEX.test("Проверить")).toBe(true);
      expect(CHECK_SUBSCRIBE_BUTTON_REGEX.test("Проверить подписку")).toBe(true);
      expect(CHECK_SUBSCRIBE_BUTTON_REGEX.test("Я подписался")).toBe(true);
      expect(CHECK_SUBSCRIBE_BUTTON_REGEX.test("Готово")).toBe(true);
      expect(CHECK_SUBSCRIBE_BUTTON_REGEX.test("Check subscription")).toBe(true);
    });

    it("matches extended trial button regex triggers", () => {
      expect(TRIAL_BUTTON_REGEX.test("🔑 Получить ключ")).toBe(true);
      expect(TRIAL_BUTTON_REGEX.test("🚀 Активировать доступ")).toBe(true);
      expect(TRIAL_BUTTON_REGEX.test("🎁 Забрать триал")).toBe(true);
      expect(TRIAL_BUTTON_REGEX.test("Попробовать бесплатно")).toBe(true);
      expect(TRIAL_BUTTON_REGEX.test("Start Free Trial")).toBe(true);
    });
  });

  describe("Subscription URL extraction priority", () => {
    it("prioritizes vless:// links over generic instruction / telegraph URLs", () => {
      const text =
        "Ваш тестовый доступ:\n" +
        "vless://11111111-2222-3333-4444-555555555555@198.51.100.148:443?type=tcp&security=reality#TestBot\n\n" +
        "Инструкция по настройке: https://telegra.ph/vpn-guide-12-34\n" +
        "Канал поддержки: https://t.me/vpn_support";
      const url = extractSubscriptionUrlFromText(text);
      expect(url).toBe(
        "vless://11111111-2222-3333-4444-555555555555@198.51.100.148:443?type=tcp&security=reality#TestBot",
      );
    });

    it("ignores telegra.ph, github and youtube when seeking subscription URL", () => {
      const text = "Ознакомьтесь с правилами: https://telegra.ph/rules и https://github.com/app";
      expect(extractSubscriptionUrlFromText(text)).toBeNull();
    });
  });

  describe("Muting notifications", () => {
    it("invokes UpdateNotifySettings with silent: true and muteUntil: 2147483647", async () => {
      let passedSettings: any = null;
      const fakeClient = {
        getInputEntity: vi.fn().mockResolvedValue({ className: "InputPeerChannel", channelId: 12345 }),
        invoke: vi.fn().mockImplementation((req: any) => {
          passedSettings = req.settings;
          return Promise.resolve(true);
        }),
      } as any;

      await muteTelegramDialog(fakeClient, { id: 12345 });

      expect(fakeClient.getInputEntity).toHaveBeenCalled();
      expect(fakeClient.invoke).toHaveBeenCalled();
      expect(passedSettings).toBeDefined();
      expect(passedSettings.silent).toBe(true);
      expect(passedSettings.muteUntil).toBe(2147483647);
    });
  });

  describe("Real bot screenshots: Vless VPN, BNK VPN, entities, WebApp & Copy buttons", () => {
    it("extracts BOTH primary and backup Remnawave subscription URLs from Vless VPN message", () => {
      const msg = extractTelegramMessageDetails({
        id: 102,
        out: false,
        message:
          "Ключ для ручной настройки\n↓ Кликни чтобы скопировать ↓\n\n" +
          "https://key.provider-a.example/rem/sub/4VPGQWC\n\n" +
          "Запасной ключ:\n" +
          "https://sub.provider-a.example/rem/sub/4VPGQWC\n\n" +
          "Выберите тип вашего устройства:",
        replyMarkup: {
          rows: [
            { buttons: [{ text: "IOS | MacOS", data: Buffer.from("ios") }] },
            { buttons: [{ text: "Android", data: Buffer.from("android") }] },
          ],
        },
      });

      const urls = extractSubscriptionUrlsFromMessage(msg);
      expect(urls).toEqual([
        "https://key.provider-a.example/rem/sub/4VPGQWC",
        "https://sub.provider-a.example/rem/sub/4VPGQWC",
      ]);
      expect(extractAllSubscriptionUrlsFromText(msg.text)).toEqual(urls);
    });

    it("does NOT falsely extract website/rules/support URL buttons from BNK VPN welcome menu", () => {
      const welcomeMsg = extractTelegramMessageDetails({
        id: 201,
        out: false,
        message: "👋 Добро пожаловать в BNK VPN!\nВыберите действие:",
        entities: [
          { className: "MessageEntityTextUrl", url: "https://provider-b.example/terms" },
          { className: "MessageEntityTextUrl", url: "https://t.me/bnkvpn_news" },
        ],
        replyMarkup: {
          rows: [
            { buttons: [{ text: "💳 Купить подписку", url: "https://provider-b.example/pay" }] },
            { buttons: [{ text: "🌐 Войти на сайт", url: "https://provider-b.example/" }] },
            { buttons: [{ text: "🎁 Пробный период 48 часов", data: Buffer.from("trial_48") }] },
            { buttons: [{ text: "🆘 Поддержка", url: "https://provider-b.example/support" }] },
            { buttons: [{ text: "ПРАВИЛА", url: "https://provider-b.example/rules" }] },
          ],
        },
      });

      expect(extractSubscriptionUrlsFromMessage(welcomeMsg)).toEqual([]);
      expect(isLikelyNonSubscriptionUrl("https://provider-b.example/")).toBe(true);
      expect(isLikelyNonSubscriptionUrl("https://provider-b.example/terms")).toBe(true);
      expect(isLikelyNonSubscriptionUrl("https://apps.apple.com/app/happ/id123")).toBe(true);

      // Скрытый канал из entityUrls должен собираться для авто-вступления
      const joinTargets = collectJoinTargets(
        welcomeMsg.text,
        welcomeMsg.buttons,
        "bnkvpn_bot",
        welcomeMsg.entityUrls,
      );
      expect(joinTargets.some((t) => t.value.toLowerCase() === "bnkvpn_news")).toBe(true);
    });

    it("extracts WebApp URL from BNK VPN «📱 Открыть подписку» button", () => {
      const trialMsg = extractTelegramMessageDetails({
        id: 205,
        out: false,
        message:
          "🎁 Пробный доступ активирован!\nДоступ: 2 дн.\n1. Нажмите «📱 Открыть подписку»",
        replyMarkup: {
          rows: [
            {
              buttons: [
                {
                  className: "KeyboardButtonWebView",
                  text: "📱 Открыть подписку",
                  url: "https://app.provider-b.example/u/testToken48h",
                },
              ],
            },
            { buttons: [{ text: "🏠 В меню", data: Buffer.from("menu") }] },
          ],
        },
      });

      expect(trialMsg.buttons[0]?.kind).toBe("webapp");
      const urls = extractSubscriptionUrlsFromMessage(trialMsg);
      expect(urls).toEqual(["https://app.provider-b.example/u/testToken48h"]);
    });

    it("extracts direct VLESS key from Telegram KeyboardButtonCopy", () => {
      const copyMsg = extractTelegramMessageDetails({
        id: 301,
        out: false,
        message: "Ваш тестовый ключ готов! Нажмите кнопку ниже, чтобы скопировать.",
        replyMarkup: {
          rows: [
            {
              buttons: [
                {
                  className: "KeyboardButtonCopy",
                  text: "📋 Скопировать ключ",
                  copyText: "vless://11111111-2222-3333-4444-555555555555@198.51.100.10:443?security=reality#CopyTrial",
                },
              ],
            },
          ],
        },
      });

      expect(copyMsg.buttons[0]?.kind).toBe("copy");
      expect(extractSubscriptionUrlsFromMessage(copyMsg)).toEqual([
        "vless://11111111-2222-3333-4444-555555555555@198.51.100.10:443?security=reality#CopyTrial",
      ]);
    });

    it("extracts embedded subscription URLs from HTML mini-app / subscription landing pages (incl. encoded & JSON-escaped)", () => {
      const html = `
        <!doctype html>
        <html>
          <body>
            <a href="happ://add/https://sub.provider-b.example/rem/sub/ABC123">Открыть в Happ</a>
            <a href="happ://add/https%3A%2F%2Fenc.provider-b.example%2Fsub%2FENC99">Encoded Happ</a>
            <a href="v2rayng://install-sub?url=https%3A%2F%2Fbackup.provider-b.example%2Fsub%2FXYZ789">v2rayNG</a>
            <script>window.__SUB__ = {"url":"https:\\/\\/json.provider-a.example\\/rem\\/sub\\/JS42?a=1&amp;b=2"};</script>
          </body>
        </html>
      `;
      const extracted = extractEmbeddedSubUrlsFromHtml(html);
      expect(extracted).toContain("https://sub.provider-b.example/rem/sub/ABC123");
      expect(extracted).toContain("https://enc.provider-b.example/sub/ENC99");
      expect(extracted).toContain("https://backup.provider-b.example/sub/XYZ789");
      expect(extracted).toContain("https://json.provider-a.example/rem/sub/JS42?a=1&b=2");
    });

    it("does NOT falsely extract /user-agreement entities, download/guide buttons, or pre-trial 'Моя подписка' WebApp button", () => {
      const vlessWelcome = extractTelegramMessageDetails({
        id: 501,
        out: false,
        message:
          'Добро пожаловать!\nНажмите "НАЧАТЬ ПОДКЛЮЧЕНИЕ 🌐"\nИспользуя сервис, вы соглашаетесь с условиями пользовательского соглашения',
        entities: [
          { className: "MessageEntityTextUrl", url: "https://provider-a.example/user-agreement" },
          { className: "MessageEntityTextUrl", url: "https://provider-a.example/ru/legal/oferta.pdf" },
          { className: "MessageEntityTextUrl", url: "https://t.me/vlesvpn_channel" },
        ],
        replyMarkup: {
          rows: [
            { buttons: [{ text: "НАЧАТЬ ПОДКЛЮЧЕНИЕ 🌐", data: Buffer.from("start_connect") }] },
          ],
        },
      });
      expect(extractSubscriptionUrlsFromMessage(vlessWelcome)).toEqual([]);

      const bnkWelcome = extractTelegramMessageDetails({
        id: 502,
        out: false,
        message: "👋 Добро пожаловать в BNK VPN!\nВыберите действие:",
        replyMarkup: {
          rows: [
            {
              buttons: [
                {
                  className: "KeyboardButtonWebView",
                  text: "📊 Моя подписка",
                  url: "https://app.provider-b.example/profile",
                },
              ],
            },
            {
              buttons: [
                { text: "📱 Скачать Happ", url: "https://happ.su/app" },
                { text: "📖 Инструкция по подключению", url: "https://provider-b.example/how-to-connect" },
              ],
            },
            { buttons: [{ text: "🎁 Пробный период 48 часов", data: Buffer.from("trial_48") }] },
          ],
        },
      });
      expect(extractSubscriptionUrlsFromMessage(bnkWelcome)).toEqual([]);
    });
  });

  describe("Multi-turn runBotTrialDialogue with DeepSeek AI + MTProto mock", () => {
    it("completes Vless VPN flow: ignores /user-agreement, joins hidden channel, AI clicks 'НАЧАТЬ ПОДКЛЮЧЕНИЕ', extracts primary + backup URLs", async () => {
      let clickedStartConnect = false;
      const joinedChannels: string[] = [];

      const fakeClient = {
        sendMessage: vi.fn().mockResolvedValue({ id: 100 }),
        getEntity: vi.fn().mockImplementation(async (name: string) => ({
          className: "Channel",
          username: name,
        })),
        getInputEntity: vi.fn().mockResolvedValue({ className: "InputPeerChannel" }),
        invoke: vi.fn().mockImplementation(async (req: any) => {
          if (req?.className === "channels.JoinChannel") {
            joinedChannels.push(req.channel?.username ?? "channel");
            return true;
          }
          if (req?.className === "messages.GetBotCallbackAnswer") {
            const payload = Buffer.from(req.data).toString("utf8");
            if (payload === "start_connect") clickedStartConnect = true;
            return { message: "" };
          }
          return true;
        }),
        getMessages: vi.fn().mockImplementation(async () => {
          const welcome = {
            id: 101,
            out: false,
            message:
              'Добро пожаловать!\nНажмите "НАЧАТЬ ПОДКЛЮЧЕНИЕ 🌐"\nПодпишись на НАШ КАНАЛ и получи 7 дней подписки',
            entities: [
              { className: "MessageEntityTextUrl", url: "https://provider-a.example/user-agreement" },
              { className: "MessageEntityTextUrl", url: "https://t.me/vlesvpn_channel" },
            ],
            replyMarkup: {
              rows: [
                { buttons: [{ text: "НАЧАТЬ ПОДКЛЮЧЕНИЕ 🌐", data: Buffer.from("start_connect") }] },
              ],
            },
          };
          if (!clickedStartConnect) return [welcome];
          const keyMsg = {
            id: 102,
            out: false,
            message:
              "Ключ для ручной настройки:\nhttps://key.provider-a.example/rem/sub/4VPGQWC\n\n" +
              "Запасной ключ:\nhttps://sub.provider-a.example/rem/sub/4VPGQWC\n\nВыберите тип вашего устройства:",
            replyMarkup: {
              rows: [{ buttons: [{ text: "Android", data: Buffer.from("android") }] }],
            },
          };
          return [keyMsg, welcome];
        }),
      } as any;

      const aiMock = vi.fn().mockResolvedValue({
        isVpn: true,
        action: "click_button" as const,
        buttonIndex: 0,
        buttonText: "НАЧАТЬ ПОДКЛЮЧЕНИЕ 🌐",
        sendText: null,
        subscriptionUrls: [],
        summary: "Нажимаем НАЧАТЬ ПОДКЛЮЧЕНИЕ",
      });

      const res = await runBotTrialDialogue(fakeClient, { id: 999 }, "vlesvpn_bot", {
        autoJoin: true,
        stepDelayMs: 0,
        isAiEnabled: () => true,
        analyzeWithAi: aiMock,
      });

      expect(joinedChannels).toContain("vlesvpn_channel");
      expect(aiMock).toHaveBeenCalledTimes(1);
      expect(res.ok).toBe(true);
      expect(res.subscription_url).toBe("https://key.provider-a.example/rem/sub/4VPGQWC");
      expect(res.subscription_urls).toEqual([
        "https://key.provider-a.example/rem/sub/4VPGQWC",
        "https://sub.provider-a.example/rem/sub/4VPGQWC",
      ]);
    });

    it("completes BNK VPN flow: skips pre-trial WebApp, AI clicks 'Пробный период 48 часов', resolves WebApp via RequestWebView and preserves 2 дн. duration", async () => {
      let trialActivated = false;

      const fakeClient = {
        sendMessage: vi.fn().mockResolvedValue({ id: 200 }),
        getInputEntity: vi.fn().mockResolvedValue({ className: "InputPeerUser", userId: 777 }),
        invoke: vi.fn().mockImplementation(async (req: any) => {
          if (req?.className === "messages.GetBotCallbackAnswer") {
            const payload = Buffer.from(req.data).toString("utf8");
            if (payload === "trial_48") trialActivated = true;
            return { message: "" };
          }
          if (req?.className === "messages.RequestWebView") {
            return { url: "https://app.provider-b.example/sub/tokenized48h#tgWebAppData=xyz" };
          }
          return true;
        }),
        getMessages: vi.fn().mockImplementation(async () => {
          const welcome = {
            id: 201,
            out: false,
            message: "👋 Добро пожаловать в BNK VPN!\nВыберите действие:",
            replyMarkup: {
              rows: [
                {
                  buttons: [
                    {
                      className: "KeyboardButtonWebView",
                      text: "📊 Моя подписка",
                      url: "https://app.provider-b.example/profile",
                    },
                  ],
                },
                { buttons: [{ text: "🎁 Пробный период 48 часов", data: Buffer.from("trial_48") }] },
              ],
            },
          };
          if (!trialActivated) return [welcome];
          const activated = {
            id: 202,
            out: false,
            message:
              "🎁 Пробный доступ активирован!\nДоступ: 2 дн.\n1. Нажмите «📱 Открыть подписку»",
            replyMarkup: {
              rows: [
                {
                  buttons: [
                    {
                      className: "KeyboardButtonWebView",
                      text: "📱 Открыть подписку",
                      url: "https://app.provider-b.example/u/raw48",
                    },
                  ],
                },
                { buttons: [{ text: "🏠 В меню", data: Buffer.from("menu") }] },
              ],
            },
          };
          return [activated, welcome];
        }),
      } as any;

      const aiMock = vi.fn().mockResolvedValue({
        isVpn: true,
        action: "click_button" as const,
        buttonIndex: 1,
        buttonText: "🎁 Пробный период 48 часов",
        sendText: null,
        subscriptionUrls: [],
        summary: "Активируем пробный период",
      });

      const res = await runBotTrialDialogue(fakeClient, { id: 777 }, "bnkvpn_bot", {
        autoJoin: true,
        stepDelayMs: 0,
        isAiEnabled: () => true,
        analyzeWithAi: aiMock,
      });

      expect(aiMock).toHaveBeenCalledTimes(1);
      expect(res.ok).toBe(true);
      expect(res.trial_duration_human).toBe("2 дн.");
      expect(res.subscription_url).toBe("https://app.provider-b.example/sub/tokenized48h#tgWebAppData=xyz");
      expect(res.subscription_urls).toEqual([
        "https://app.provider-b.example/sub/tokenized48h#tgWebAppData=xyz",
        "https://app.provider-b.example/u/raw48",
      ]);
    });

    it("does NOT grab stale pre-/start subscription URL on step 0 when bot replies slowly", async () => {
      let pollCount = 0;
      const fakeClient = {
        sendMessage: vi.fn().mockResolvedValue({ id: 300 }),
        invoke: vi.fn().mockResolvedValue(true),
        getMessages: vi.fn().mockImplementation(async () => {
          pollCount++;
          const staleOldMsg = {
            id: 250,
            out: false,
            message: "Старый просроченный ключ: https://old.example.com/sub/EXPIRED",
          };
          if (pollCount === 1) {
            // Бот ещё не успел ответить на /start (id=300)
            return [staleOldMsg];
          }
          const freshMsg = {
            id: 301,
            out: false,
            message: "Ваш новый ключ на 5 дней: https://fresh.example.com/sub/FRESH5D",
          };
          return [freshMsg, staleOldMsg];
        }),
      } as any;

      const res = await runBotTrialDialogue(fakeClient, { id: 555 }, "slow_vpn_bot", {
        autoJoin: false,
        stepDelayMs: 0,
        isAiEnabled: () => false,
      });

      expect(res.ok).toBe(true);
      expect(res.subscription_url).toBe("https://fresh.example.com/sub/FRESH5D");
      expect(res.trial_duration_human).toBe("5 дн.");
    });

    it("aborts runBotTrialDialogue immediately when AbortSignal fires", async () => {
      const ac = new AbortController();
      const fakeClient = {
        sendMessage: vi.fn().mockResolvedValue({ id: 400 }),
        invoke: vi.fn().mockResolvedValue(true),
        getMessages: vi.fn().mockResolvedValue([]),
      } as any;

      const t0 = Date.now();
      setTimeout(() => ac.abort(), 30);
      const res = await runBotTrialDialogue(fakeClient, { id: 444 }, "abort_test_bot", {
        autoJoin: false,
        stepDelayMs: 5000,
        isAiEnabled: () => false,
        signal: ac.signal,
      });
      const elapsed = Date.now() - t0;

      expect(res.ok).toBe(false);
      expect(res.error).toContain("Остановлено");
      expect(elapsed).toBeLessThan(1000);
    });

    it("includes bot reply excerpt in skip reason when bot refuses trial without AI", async () => {
      const fakeClient = {
        sendMessage: vi.fn().mockResolvedValue({ id: 500 }),
        invoke: vi.fn().mockResolvedValue(true),
        getMessages: vi.fn().mockResolvedValue([
          {
            id: 501,
            out: false,
            message: "Пробный период временно недоступен, выберите платный тариф.",
          },
        ]),
      } as any;

      const res = await runBotTrialDialogue(fakeClient, { id: 555 }, "refuse_bot", {
        autoJoin: false,
        stepDelayMs: 0,
        isAiEnabled: () => false,
      });

      expect(res.ok).toBe(false);
      expect(res.error).toContain("Бот не выдал ссылку на триал");
      expect(res.error).toContain("Пробный период временно недоступен");
    });
  });
});
