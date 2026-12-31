import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import BotHunterModal, { BotHunterResultsTable } from "./BotHunterModal";
import { ConfigVaultToolbar } from "./ConfigVaultToolbar";
import { BotHunterSettingsTab } from "./BotHunterSettingsTab";
import { BotHunterLogsTab } from "./BotHunterLogsTab";

describe("BotHunterModal & Toolbar Variant 4 (Refined Compact)", () => {
  it("renders ConfigVaultToolbar with search/radar icon and live running indicator when botHunterRunning is true", () => {
    const idleHtml = renderToStaticMarkup(
      <ConfigVaultToolbar
        busy={false}
        checkRunning={false}
        botHunterRunning={false}
        onOpenAdd={vi.fn()}
        onOpenLinkImport={vi.fn()}
        onOpenBotHunter={vi.fn()}
        onOpenJsonImport={vi.fn()}
        onSyncGemini={vi.fn()}
        onCheckAll={vi.fn()}
        onOpenCascade={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(idleHtml).toContain("Автопоиск триалов");
    expect(idleHtml).not.toContain("vault-hunter-toolbar-dot");

    const runningHtml = renderToStaticMarkup(
      <ConfigVaultToolbar
        busy={false}
        checkRunning={false}
        botHunterRunning={true}
        onOpenAdd={vi.fn()}
        onOpenLinkImport={vi.fn()}
        onOpenBotHunter={vi.fn()}
        onOpenJsonImport={vi.fn()}
        onSyncGemini={vi.fn()}
        onCheckAll={vi.fn()}
        onOpenCascade={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(runningHtml).toContain("Поиск триалов...");
    expect(runningHtml).toContain("vault-hunter-toolbar-dot");
  });

  it("renders BotHunterModal compact command bar, table headers, and zero emojis", () => {
    const html = renderToStaticMarkup(
      <BotHunterModal isOpen={true} onClose={vi.fn()} />,
    );
    expect(html).toContain("Автопоиск VPN-ботов с триалом");
    expect(html).toContain("Логи поиска");
    expect(html).toContain("vault-hunter-command-bar");
    expect(html).toContain("3 чата/акк");
    expect(html).toContain("Запустить");
    expect(html).toContain("ESC");
    // Zero emojis
    expect(html).not.toMatch(/[⚡🛡🚨⏳👤]/u);
  });

  it("renders BotHunterSettingsTab with single deduplicated add-account button and zero emojis", () => {
    const html = renderToStaticMarkup(
      <BotHunterSettingsTab
        isMtProtoConfigured={true}
        effectiveReadyCount={1}
        accountsDraft={[
          {
            id: "acc-1",
            label: "Аккаунт 1",
            tg_api_id: 12345,
            tg_api_hash_masked: "••••",
            tg_session_configured: true,
            tg_phone: "+79001234567",
            enabled: true,
            apiHashInput: "",
            sessionInput: "",
          },
        ]}
        sharedApiIdFallback={12345}
        sharedHashSaved={true}
        sharedApiHashInputFallback=""
        authFlow={null}
        authBusy={false}
        authBusyAccountId={null}
        authCode=""
        setAuthCode={vi.fn()}
        authPassword=""
        setAuthPassword={vi.fn()}
        queriesText="vpn бот"
        setQueriesText={vi.fn()}
        excludedText=""
        setExcludedText={vi.fn()}
        settingsForm={{
          tg_api_id: 12345,
          tg_api_hash_masked: "••••",
          tg_session_configured: true,
          tg_phone: "+79001234567",
          auto_join_channels: true,
          auto_discover_bots: true,
          auto_hunt_on_outage: false,
          search_queries: ["vpn бот"],
          excluded_bots: [],
          stopping_rule_min_working: 20,
          max_subscriptions_target: 3,
          bots: [],
        }}
        setSettingsForm={vi.fn()}
        savingSettings={false}
        handleAddAccount={vi.fn()}
        updateAccountDraft={vi.fn()}
        handleRemoveAccount={vi.fn()}
        handleAuthStart={vi.fn()}
        handleAuthCodeSubmit={vi.fn()}
        handleAuthPasswordSubmit={vi.fn()}
        handleAuthCancel={vi.fn()}
        handleSaveSettings={vi.fn()}
      />,
    );

    const addMatches = html.match(/\+ Добавить аккаунт/g) ?? [];
    expect(addMatches.length).toBe(1);
    expect(html).not.toContain("Добавить ещё один аккаунт");
    expect(html).not.toMatch(/[⚡🛡🚨⏳👤]/u);
  });

  it("renders BotHunterResultsTable with remaining traffic and action buttons", () => {
    const GB = 1024 * 1024 * 1024;
    const html = renderToStaticMarkup(
      <BotHunterResultsTable
        results={[
          {
            id: "r-finite",
            bot_username: "fastvpn_bot",
            subscription_url: "https://sub.provider-f.example/t/8a9f",
            expiry_date_str: null,
            trial_duration_human: "3 дн.",
            sub_upload_bytes: 5 * GB,
            sub_download_bytes: 15 * GB,
            sub_total_bytes: 100 * GB,
            total_configs: 20,
            working_configs: 18,
            avg_latency_ms: 42,
            working_uris: ["vless://1@1.1.1.1:443"],
            raw_message_excerpt: "trial",
            created_at: new Date().toISOString(),
            added_to_vault: false,
            account_label: "Акк 1",
          },
          {
            id: "r-unlim",
            bot_username: "nordic_bot",
            subscription_url: "https://api.provider-g.example/sub/c4e2",
            expiry_date_str: null,
            trial_duration_human: "7 дн.",
            sub_total_bytes: 0,
            total_configs: 20,
            working_configs: 20,
            avg_latency_ms: 28,
            working_uris: ["vless://2@1.1.1.2:443"],
            raw_message_excerpt: "unlim",
            created_at: new Date().toISOString(),
            added_to_vault: true,
            account_label: "Акк 2",
          },
        ]}
        addingId={null}
        onAddToVault={vi.fn()}
        onDeleteResult={vi.fn()}
      />,
    );

    expect(html).toContain("ТРИАЛ / ТРАФИК");
    expect(html).toContain("@fastvpn_bot");
    expect(html).toContain("80 ГБ");
    expect(html).toContain("Добавить");
    expect(html).toContain("@nordic_bot");
    expect(html).toContain("Безлимит");
    expect(html).toContain("Добавлено");
    expect(html).not.toMatch(/[⚡🛡🚨⏳👤]/u);
  });

  it("renders BotHunterLogsTab with account, bot, subscription link, skip reasons and zero emojis", () => {
    const now = new Date().toISOString();
    const html = renderToStaticMarkup(
      <BotHunterLogsTab
        logs={[
          {
            id: "l1",
            task_id: "t1",
            bot_username: "good_trial_bot",
            account_id: "acc-1",
            account_label: "Аккаунт 1",
            status: "success",
            reason: "Получен триал: 13/14 серверов РФ · 420 ms",
            subscription_url: "https://proxy.example/sub/abc",
            started_at: now,
            updated_at: now,
            finished_at: now,
          },
          {
            id: "l2",
            task_id: "t1",
            bot_username: "low_traffic_bot",
            account_id: "acc-2",
            account_label: "Аккаунт 2",
            status: "skipped",
            reason: "Мало трафика: 20.0 ГБ (минимум > 50 ГБ)",
            subscription_url: "https://low.example/sub/xyz",
            started_at: now,
            updated_at: now,
            finished_at: now,
          },
          {
            id: "l3",
            task_id: "t1",
            bot_username: "checking_now_bot",
            account_id: "acc-1",
            account_label: "Аккаунт 1",
            status: "searching",
            reason: "Отправка /start",
            subscription_url: null,
            started_at: now,
            updated_at: now,
            finished_at: null,
          },
        ]}
        onClearLogs={vi.fn()}
      />,
    );

    expect(html).toContain("@good_trial_bot");
    expect(html).toContain("Аккаунт 1");
    expect(html).toContain("https://proxy.example/sub/abc");
    expect(html).toContain("@low_traffic_bot");
    expect(html).toContain("Аккаунт 2");
    expect(html).toContain("Мало трафика: 20.0 ГБ (минимум &gt; 50 ГБ)");
    expect(html).toContain("https://low.example/sub/xyz");
    expect(html).toContain("@checking_now_bot");
    expect(html).toContain("Диалог");
    expect(html).not.toMatch(/[⚡🛡🚨⏳👤]/u);
  });
});
