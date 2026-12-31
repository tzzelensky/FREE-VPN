import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ConfigVaultSettingsModal from "./ConfigVaultSettingsModal";
import type { ConfigVaultSettingsDto } from "../../api";

const BASE_SETTINGS: ConfigVaultSettingsDto = {
  auto_check_enabled: false,
  interval_minutes: 15,
  attempts_per_check: 2,
  attempt_timeout_sec: 4,
  test_url: "https://www.google.com/generate_204",
  notify_on_unavailable: true,
  notify_on_recovery: false,
  notify_cooldown_minutes: 45,
  last_auto_run_at: null,
  check_via_ru_server: false,
  ru_server_auto_manage_subs: true,
  ru_server_client_emulation: "happ",
  fastest_mode_enabled: true,
  auto_fastest_enabled: true,
  fastest_limit: 0,
  exclude_unavailable_keys: true,
  max_latency_filter_ms: null,
  sync_interval_minutes: 120,
};

describe("ConfigVaultSettingsModal SSR", () => {
  it("renders AUTO-SPEED switch and uses toggle switches instead of checkboxes for Telegram alerts", () => {
    const html = renderToStaticMarkup(
      <ConfigVaultSettingsModal
        isOpen={true}
        onClose={vi.fn()}
        settings={BASE_SETTINGS}
        autoSpeedStatus={{
          enabled: true,
          key_id: 42,
          key_name: "🇩🇪 DE Fast",
          latency_ms: 48,
          checked_at: "2026-12-08T10:00:00.000Z",
          probe_source: "kazan_socks5",
        }}
        onProbeAutoSpeed={vi.fn(async () => {})}
        onSave={vi.fn(async () => {})}
        busy={false}
      />,
    );

    expect(html).toContain("Авто самый быстрый конфиг");
    expect(html).toContain("🇪🇺 ⚡ AUTO-SPEED");
    expect(html).toContain("Текущий лидер: 🇩🇪 DE Fast (48 мс)");
    expect(html).toContain("Пингануть с РУ");

    expect(html).toContain("Оповещения администраторам в Telegram");
    expect(html).toContain("Оповещать при недоступности узла");
    expect(html).toContain("Оповещать при восстановлении связи");

    // Никаких квадратных чекбоксов в настройках не осталось — только toggle ios-switch
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('aria-label="Оповещать при недоступности узла"');
    expect(html).toContain('aria-label="Оповещать при восстановлении связи"');
    expect(html).toContain('aria-label="Авто самый быстрый конфиг AUTO-SPEED"');
  });

  it("shows candidate leader preview and probing label while RU probe is in progress before save", () => {
    const html = renderToStaticMarkup(
      <ConfigVaultSettingsModal
        isOpen={true}
        onClose={vi.fn()}
        settings={{ ...BASE_SETTINGS, auto_fastest_enabled: true }}
        autoSpeedStatus={{
          enabled: false,
          key_id: null,
          key_name: null,
          latency_ms: null,
          checked_at: null,
          candidate_key_id: 7,
          candidate_key_name: "🇫🇮 Helsinki Fast",
          candidate_latency_ms: 31,
          probe_source: "cascade_bridge",
        }}
        panelProbing={true}
        onProbeAutoSpeed={vi.fn(async () => {})}
        onSave={vi.fn(async () => {})}
        busy={false}
      />,
    );

    expect(html).toContain("Текущий лидер: 🇫🇮 Helsinki Fast (31 мс)");
    expect(html).toContain("Замер с РУ…");
  });

  it("renders min-limit auto-hunt switch and 40 configs preset", () => {
    const html = renderToStaticMarkup(
      <ConfigVaultSettingsModal
        isOpen={true}
        onClose={vi.fn()}
        settings={{
          ...BASE_SETTINGS,
          fastest_limit: 40,
          auto_hunt_below_fastest_limit: true,
        }}
        onSave={vi.fn(async () => {})}
        busy={false}
      />,
    );

    expect(html).toContain("40 конфигов");
    expect(html).toContain("Не допускать меньше лимита конфигов (автопоиск триалов)");
    expect(html).toContain("станет меньше 40");
    expect(html).toContain("до набора ≥ 40 конфигов с автодобавлением");
    expect(html).toContain('aria-label="Не допускать меньше лимита конфигов"');
    expect(html).not.toContain('type="checkbox"');
  });
});
