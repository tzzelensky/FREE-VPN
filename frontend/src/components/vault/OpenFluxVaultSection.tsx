import { useEffect, useState } from "react";
import OpenFluxModal, { type OpenFluxModalPrefill } from "../OpenFluxModal";
import OpenFluxQrModal from "../OpenFluxQrModal";
import { OPENFLUX_APP_LINKS, OPENFLUX_CLIENT_VERSION } from "../../lib/openfluxLinks";
import {
  listOpenFluxChannels,
  toggleOpenFluxChannel,
  deleteOpenFluxChannel,
  generateOpenFluxAiConfig,
  listServers,
  type OpenFluxAiConfigResultDto,
  type OpenFluxCarrierType,
  type OpenFluxMode,
  type OpenFluxChannelDto,
  type ServerDto,
} from "../../api";

export default function OpenFluxVaultSection({
  onNotify,
}: {
  onNotify?: (type: "ok" | "err", text: string) => void;
}) {
  const [channels, setChannels] = useState<OpenFluxChannelDto[]>([]);
  const [servers, setServers] = useState<ServerDto[]>([]);
  const [selectedServerId, setSelectedServerId] = useState<number | "">("");
  const [loading, setLoading] = useState(true);
  const [deployServer, setDeployServer] = useState<ServerDto | null>(null);
  const [deployPrefill, setDeployPrefill] = useState<OpenFluxModalPrefill | null>(null);
  const [qrModalChannel, setQrModalChannel] = useState<OpenFluxChannelDto | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [carrierFilter, setCarrierFilter] = useState<"all" | "cupsonline" | "vyandex" | "mailru">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive" | "rescue">("all");

  // DeepSeek AI Studio state
  const [aiStudioOpen, setAiStudioOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiCarrier, setAiCarrier] = useState<OpenFluxCarrierType | "">("");
  const [aiServerId, setAiServerId] = useState<number | "">("");
  const [aiMode, setAiMode] = useState<OpenFluxMode>("l3");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<OpenFluxAiConfigResultDto | null>(null);
  const [copiedAiLink, setCopiedAiLink] = useState(false);
  const [copiedAiJson, setCopiedAiJson] = useState(false);
  const [showAiQrModal, setShowAiQrModal] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      const [chRes, srvRes] = await Promise.all([
        listOpenFluxChannels(),
        listServers(),
      ]);
      if (chRes.ok) setChannels(chRes.channels);
      if (Array.isArray(srvRes)) setServers(srvRes);
    } catch (e) {
      console.error("Ошибка загрузки OpenFlux:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleToggle = async (channelId: string) => {
    try {
      const res = await toggleOpenFluxChannel(channelId);
      if (res.ok) {
        setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
        onNotify?.("ok", `Статус канала изменен на ${res.channel.status}`);
      }
    } catch (e) {
      onNotify?.("err", e instanceof Error ? e.message : String(e));
    }
  };

  const handleDelete = async (channelId: string) => {
    if (!window.confirm("Удалить этот канал OpenFlux?")) return;
    try {
      const res = await deleteOpenFluxChannel(channelId);
      if (res.ok) {
        setChannels((prev) => prev.filter((c) => c.id !== channelId));
        onNotify?.("ok", "Канал OpenFlux удален");
      }
    } catch (e) {
      onNotify?.("err", e instanceof Error ? e.message : String(e));
    }
  };

  const handleCopy = (id: string, link: string) => {
    navigator.clipboard.writeText(link);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleGenerateAiConfig = async () => {
    setAiLoading(true);
    setAiResult(null);
    try {
      const res = await generateOpenFluxAiConfig({
        prompt: aiPrompt.trim() || undefined,
        server_id: aiServerId ? Number(aiServerId) : undefined,
        carrier_type: aiCarrier ? (aiCarrier as OpenFluxCarrierType) : undefined,
        mode: aiMode,
      });
      if (res.ok) {
        setAiResult(res);
        onNotify?.("ok", "Конфигурация успешно сгенерирована через DeepSeek AI");
      } else {
        onNotify?.("err", res.error || "Не удалось сгенерировать конфиг");
      }
    } catch (e) {
      onNotify?.("err", e instanceof Error ? e.message : String(e));
    } finally {
      setAiLoading(false);
    }
  };

  const serverMap = new Map(servers.map((s) => [s.id, s]));
  const activeCount = channels.filter((c) => c.status === "active").length;
  const rescueReady = channels.some((c) => c.is_rescue && c.status === "active");

  const filteredChannels = channels.filter((ch) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const srv = serverMap.get(ch.server_id);
      const match =
        ch.channel_name.toLowerCase().includes(q) ||
        ch.carrier_type.toLowerCase().includes(q) ||
        String(ch.direct_port).includes(q) ||
        (srv && (srv.name.toLowerCase().includes(q) || srv.host.toLowerCase().includes(q)));
      if (!match) return false;
    }
    if (carrierFilter !== "all" && ch.carrier_type !== carrierFilter) return false;
    if (statusFilter === "active" && ch.status !== "active") return false;
    if (statusFilter === "inactive" && ch.status === "active") return false;
    if (statusFilter === "rescue" && !ch.is_rescue) return false;
    return true;
  });

  return (
    <div className="openflux-redesign-wrap">
      {/* Hero Header */}
      <div className="openflux-hero-banner">
        <div className="openflux-hero-info">
          <div className="openflux-hero-title-row">
            <h2 className="openflux-hero-title">OpenFlux Белосписочные Туннели</h2>
            <span className="openflux-badge openflux-badge--version">v1.3.1</span>
            <span className="openflux-badge openflux-badge--ai">🤖 DeepSeek AI Powered</span>
          </div>
          <p className="openflux-hero-desc">
            Протокол экстренного туннелирования трафика через доверенные российские сервисы (Cups.online,
            Яндекс.Документы, Mail.ru). Позволяет клиентам выходить в интернет при тотальных блокировках протоколов ТСПУ.
          </p>
        </div>
        <div className="openflux-hero-actions">
          {servers.length > 1 && (
            <select
              className="input input-sm"
              value={selectedServerId || servers[0]?.id || ""}
              onChange={(e) => setSelectedServerId(Number(e.target.value))}
              style={{ width: "auto" }}
            >
              {servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.host})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn"
            style={{
              background: aiStudioOpen ? "var(--accent)" : "color-mix(in srgb, #8b5cf6 25%, var(--surface))",
              borderColor: "#8b5cf6",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
            onClick={() => setAiStudioOpen(!aiStudioOpen)}
          >
            <span>✨</span>
            {aiStudioOpen ? "Скрыть DeepSeek Studio" : "DeepSeek Конструктор"}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (servers.length === 0) {
                onNotify?.("err", "Нет доступных серверов");
                return;
              }
              const target = servers.find((s) => s.id === selectedServerId) || servers[0];
              setDeployPrefill(null);
              setDeployServer(target);
            }}
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <span>⚡</span> Развернуть туннель
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadData}
            title="Обновить список туннелей"
          >
            🔄
          </button>
        </div>
      </div>

      {/* Bento Stats */}
      <div className="openflux-bento-stats">
        <div className="openflux-stat-tile">
          <div className="openflux-stat-header">
            <span>Всего туннелей</span>
            <span>🌐</span>
          </div>
          <div className="openflux-stat-val">
            {channels.length}
          </div>
          <div className="openflux-stat-meta">
            <span style={{ color: "var(--ok)", fontWeight: 600 }}>● {activeCount} активных</span>
            <span>·</span>
            <span>{channels.length - activeCount} выключено</span>
          </div>
        </div>

        <div className="openflux-stat-tile">
          <div className="openflux-stat-header">
            <span>Спасательный канал</span>
            <span>🛡️</span>
          </div>
          <div className="openflux-stat-val" style={{ fontSize: "1.3rem", color: rescueReady ? "var(--ok)" : "var(--warn)" }}>
            {rescueReady ? "✓ Активен и готов" : "Не назначен"}
          </div>
          <div className="openflux-stat-meta">
            {rescueReady ? "Автоматически выдаётся клиентам при сбоях" : "Рекомендуется отметить флаг «Спасательный»"}
          </div>
        </div>

        <div className="openflux-stat-tile">
          <div className="openflux-stat-header">
            <span>Транспорты маскировки</span>
            <span>📦</span>
          </div>
          <div className="openflux-stat-val" style={{ fontSize: "1.15rem", display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className="openflux-carrier-tag openflux-carrier-tag--cups">
              Cups: {channels.filter((c) => c.carrier_type === "cupsonline").length}
            </span>
            <span className="openflux-carrier-tag openflux-carrier-tag--yandex">
              Яндекс: {channels.filter((c) => c.carrier_type === "vyandex").length}
            </span>
            <span className="openflux-carrier-tag openflux-carrier-tag--mailru">
              Mail.ru: {channels.filter((c) => c.carrier_type === "mailru").length}
            </span>
          </div>
          <div className="openflux-stat-meta">
            Поддерживаются доверенные платформы РФ
          </div>
        </div>

        <div className="openflux-stat-tile">
          <div className="openflux-stat-header">
            <span>AI Конфигуратор</span>
            <span>🤖</span>
          </div>
          <div className="openflux-stat-val" style={{ fontSize: "1.15rem", color: "#a78bfa" }}>
            DeepSeek Chat
          </div>
          <div className="openflux-stat-meta">
            Сборка конфига по словесному описанию
          </div>
        </div>
      </div>

      {/* DeepSeek AI Configuration Studio */}
      {aiStudioOpen && (
        <section className="openflux-ai-studio">
          <div className="openflux-ai-studio-head">
            <div className="openflux-ai-studio-title">
              <span>🤖</span>
              <span>DeepSeek AI Конструктор Конфигураций OpenFlux</span>
              <span className="openflux-badge openflux-badge--ai">Только в админке</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setAiStudioOpen(false)}
            >
              ✕ Закрыть
            </button>
          </div>

          <p style={{ margin: "0 0 12px 0", fontSize: "0.86rem", color: "var(--muted)" }}>
            Нейросеть DeepSeek спроектирует оптимальный JSON-профиль OpenFlux с генерацией комнат, подбором транспорта, кодека и прямого fallback-порта.
          </p>

          <div className="openflux-ai-chips-row">
            <span style={{ fontSize: "0.8rem", color: "var(--muted)", alignSelf: "center" }}>Пресеты:</span>
            <button
              type="button"
              className="openflux-ai-prompt-chip"
              onClick={() => {
                setAiPrompt("Максимальный обход ТСПУ через Cups.online с прямым fallback-портом");
                setAiCarrier("cupsonline");
              }}
            >
              ⚡ Cups.online + Direct Dial
            </button>
            <button
              type="button"
              className="openflux-ai-prompt-chip"
              onClick={() => {
                setAiPrompt("Скоростной туннель L3 через Яндекс Документы для мобильных клиентов");
                setAiCarrier("vyandex");
              }}
            >
              🚀 Яндекс Документы High-Speed
            </button>
            <button
              type="button"
              className="openflux-ai-prompt-chip"
              onClick={() => {
                setAiPrompt("Резервный скрытый туннель Mail.ru с кодеком batched");
                setAiCarrier("mailru");
              }}
            >
              🛡️ Резерв Mail.ru Batched
            </button>
            <button
              type="button"
              className="openflux-ai-prompt-chip"
              onClick={() => {
                setAiPrompt("Защищенный туннель с криптостойким 32-байтовым ключом и автопереговором");
              }}
            >
              🔒 Сверхзащищенный туннель
            </button>
          </div>

          <textarea
            className="openflux-ai-prompt-input"
            placeholder="Опишите желаемый туннель (например: Нужен быстрый и устойчивый канал для Android с транспортом Cups.online и прямым портом 4443)..."
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
          />

          <div className="openflux-ai-toolbar">
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              {servers.length > 0 && (
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.82rem" }}>
                  <span className="muted">Сервер:</span>
                  <select
                    className="input input-sm"
                    value={aiServerId}
                    onChange={(e) => setAiServerId(e.target.value ? Number(e.target.value) : "")}
                  >
                    <option value="">Автовыбор сервера</option>
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.host})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.82rem" }}>
                <span className="muted">Транспорт:</span>
                <select
                  className="input input-sm"
                  value={aiCarrier}
                  onChange={(e) => setAiCarrier(e.target.value as any)}
                >
                  <option value="">Авто (AI выбор)</option>
                  <option value="cupsonline">Cups.online</option>
                  <option value="vyandex">Яндекс Документы</option>
                  <option value="mailru">Mail.ru</option>
                </select>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.82rem" }}>
                <span className="muted">Режим:</span>
                <select
                  className="input input-sm"
                  value={aiMode}
                  onChange={(e) => setAiMode(e.target.value as any)}
                >
                  <option value="l3">L3 (TUN / IP)</option>
                  <option value="l4">L4 (SOCKS / TCP)</option>
                </select>
              </label>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={aiLoading}
              onClick={handleGenerateAiConfig}
              style={{
                background: "linear-gradient(135deg, #8b5cf6, #6366f1)",
                borderColor: "#8b5cf6",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span>{aiLoading ? "⏳" : "✨"}</span>
              {aiLoading ? "Генерация через DeepSeek..." : "Собрать конфиг через DeepSeek"}
            </button>
          </div>

          {/* AI Result View */}
          {aiResult && (
            <div className="openflux-ai-result-box">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: "1.2rem" }}>✅</span>
                  <strong style={{ fontSize: "1.05rem" }}>
                    {aiResult.config?.name || "Конфигурация OpenFlux готова"}
                  </strong>
                  <span className="openflux-badge openflux-badge--version">
                    {aiResult.model_used || "DeepSeek"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      navigator.clipboard.writeText(JSON.stringify(aiResult.config, null, 2));
                      setCopiedAiJson(true);
                      setTimeout(() => setCopiedAiJson(false), 2000);
                    }}
                  >
                    {copiedAiJson ? "✓ Скопировано!" : "📋 Скопировать JSON"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowAiQrModal(true)}
                  >
                    📱 Показать QR-код
                  </button>
                </div>
              </div>

              {aiResult.explanation && (
                <div className="openflux-ai-explanation">
                  <strong>💡 Архитектурный разбор DeepSeek:</strong>
                  <p style={{ margin: "4px 0 0 0" }}>{aiResult.explanation}</p>
                </div>
              )}

              {aiResult.share_link && (
                <div>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginBottom: 4 }}>
                    Ссылка подключения (openflux://v1/):
                  </div>
                  <div className="openflux-ai-link-row">
                    <input
                      type="text"
                      className="openflux-ai-link-input"
                      readOnly
                      value={aiResult.share_link}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        if (aiResult.share_link) {
                          navigator.clipboard.writeText(aiResult.share_link);
                          setCopiedAiLink(true);
                          setTimeout(() => setCopiedAiLink(false), 2000);
                        }
                      }}
                    >
                      {copiedAiLink ? "✓ Скопировано!" : "Скопировать"}
                    </button>
                  </div>
                </div>
              )}

              {aiResult.recommendation && (
                <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                  💡 <em>Рекомендация: {aiResult.recommendation}</em>
                </div>
              )}

              {/* Action: Deploy this config */}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const srv =
                      (aiServerId ? servers.find((s) => s.id === Number(aiServerId)) : undefined) ||
                      servers[0];
                    if (srv) {
                      const carrierTransport = aiResult.config?.transports?.find((t: any) => t.type !== "direct");
                      const directTransport = aiResult.config?.transports?.find((t: any) => t.type === "direct");
                      let dPort: number | undefined;
                      if (directTransport?.dial) {
                        const parts = String(directTransport.dial).split(":");
                        const p = Number(parts[parts.length - 1]);
                        if (Number.isFinite(p) && p > 0) dPort = p;
                      }
                      setDeployPrefill({
                        channelName: aiResult.config?.name,
                        carrierType: (carrierTransport?.type as OpenFluxCarrierType) || (aiCarrier as OpenFluxCarrierType) || "cupsonline",
                        carrierUrl: carrierTransport?.url,
                        mode: aiMode,
                        directPort: dPort,
                      });
                      setDeployServer(srv);
                      setAiStudioOpen(false);
                    }
                  }}
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <span>⚡</span> Развернуть этот канал на сервере
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Toolbar & Filter Bar */}
      <div className="openflux-toolbar-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 260 }}>
          <input
            type="text"
            className="input input-sm"
            placeholder="Поиск по названию канала, серверу или порту..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ width: "100%", maxWidth: 360 }}
          />
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div className="openflux-filter-pills">
            <button
              type="button"
              className={`openflux-filter-btn ${carrierFilter === "all" ? "is-active" : ""}`}
              onClick={() => setCarrierFilter("all")}
            >
              Все транспорты
            </button>
            <button
              type="button"
              className={`openflux-filter-btn ${carrierFilter === "cupsonline" ? "is-active" : ""}`}
              onClick={() => setCarrierFilter("cupsonline")}
            >
              Cups.online
            </button>
            <button
              type="button"
              className={`openflux-filter-btn ${carrierFilter === "vyandex" ? "is-active" : ""}`}
              onClick={() => setCarrierFilter("vyandex")}
            >
              Яндекс
            </button>
            <button
              type="button"
              className={`openflux-filter-btn ${carrierFilter === "mailru" ? "is-active" : ""}`}
              onClick={() => setCarrierFilter("mailru")}
            >
              Mail.ru
            </button>
          </div>

          <div className="openflux-filter-pills">
            <button
              type="button"
              className={`openflux-filter-btn ${statusFilter === "all" ? "is-active" : ""}`}
              onClick={() => setStatusFilter("all")}
            >
              Все ({channels.length})
            </button>
            <button
              type="button"
              className={`openflux-filter-btn ${statusFilter === "active" ? "is-active" : ""}`}
              onClick={() => setStatusFilter("active")}
            >
              Активные ({activeCount})
            </button>
            <button
              type="button"
              className={`openflux-filter-btn ${statusFilter === "rescue" ? "is-active" : ""}`}
              onClick={() => setStatusFilter("rescue")}
            >
              Спасательные
            </button>
          </div>
        </div>
      </div>

      {/* Channels Bento Grid */}
      {loading ? (
        <div style={{ padding: "32px 16px", textAlign: "center", color: "var(--muted)" }}>
          <div className="page-loading" style={{ margin: "0 auto 12px auto" }} />
          Загрузка каналов OpenFlux...
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="panel" style={{ padding: "36px 20px", textAlign: "center", color: "var(--muted)" }}>
          <div style={{ fontSize: "2.4rem", marginBottom: 12 }}>📡</div>
          <h3 style={{ margin: "0 0 8px 0", color: "var(--text)" }}>
            {channels.length === 0 ? "Каналы OpenFlux пока не развернуты" : "Ничего не найдено по фильтрам"}
          </h3>
          <p style={{ margin: "0 0 16px 0", fontSize: "0.88rem" }}>
            {channels.length === 0
              ? "Разверните первый туннель на любом сервере или воспользуйтесь DeepSeek Конструктором."
              : "Попробуйте изменить поисковый запрос или сбросить фильтры."}
          </p>
          {channels.length === 0 && servers.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setDeployPrefill(null);
                setDeployServer(servers[0]);
              }}
            >
              ⚡ Развернуть первый канал на {servers[0].name}
            </button>
          )}
        </div>
      ) : (
        <div className="openflux-channels-grid">
          {filteredChannels.map((ch) => {
            const srv = serverMap.get(ch.server_id);
            const inUse = ch.live?.client_connected || ch.live?.client_state === "in_use";
            const carrierClass =
              ch.carrier_type === "vyandex"
                ? "openflux-carrier-tag--yandex"
                : ch.carrier_type === "mailru"
                ? "openflux-carrier-tag--mailru"
                : "openflux-carrier-tag--cups";

            return (
              <div
                key={ch.id}
                className={`openflux-channel-bento-card ${inUse ? "is-in-use" : ""}`}
              >
                <div className="openflux-channel-card-head">
                  <div>
                    <h4 className="openflux-channel-card-title">
                      {ch.channel_name}
                      {ch.is_rescue && (
                        <span className="badge" style={{ backgroundColor: "rgba(16, 185, 129, 0.15)", color: "var(--ok)", fontSize: "0.7rem" }}>
                          Спасательный
                        </span>
                      )}
                      <span className="badge" style={{ textTransform: "uppercase", fontSize: "0.68rem" }}>
                        {ch.mode}
                      </span>
                    </h4>
                    <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: 4 }}>
                      {srv ? `${srv.name} (${srv.host})` : `Сервер #${ch.server_id}`}
                    </div>
                  </div>

                  <span className={`openflux-carrier-tag ${carrierClass}`}>
                    {ch.carrier_type === "cupsonline"
                      ? "Cups.online"
                      : ch.carrier_type === "vyandex"
                      ? "Яндекс"
                      : "Mail.ru"}
                  </span>
                </div>

                <div className="openflux-channel-details">
                  <div className="openflux-channel-detail-item">
                    <span className="openflux-detail-label">Direct Порт</span>
                    <span className="openflux-detail-val">:{ch.direct_port}</span>
                  </div>

                  <div className="openflux-channel-detail-item">
                    <span className="openflux-detail-label">Статус службы</span>
                    <span
                      className="openflux-detail-val"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        color: ch.status === "active" ? "var(--ok)" : "var(--danger)",
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          backgroundColor: ch.status === "active" ? "var(--ok)" : "var(--danger)",
                        }}
                      />
                      {ch.status === "active" ? "Активен" : "Отключен"}
                    </span>
                  </div>

                  <div className="openflux-channel-detail-item" style={{ gridColumn: "1 / -1" }}>
                    <span className="openflux-detail-label">Клиентское подключение</span>
                    <span
                      className="openflux-detail-val"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        color: inUse ? "var(--warn)" : ch.status === "active" ? "var(--ok)" : "var(--muted)",
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          backgroundColor: inUse ? "var(--warn)" : ch.status === "active" ? "var(--ok)" : "var(--muted)",
                        }}
                      />
                      {inUse
                        ? `Занято клиентом${ch.live?.last_session_transport ? ` (${ch.live.last_session_transport})` : ""}`
                        : ch.status === "active"
                        ? "Канал свободен"
                        : "—"}
                    </span>
                  </div>
                </div>

                <div className="openflux-channel-actions">
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleCopy(ch.id, ch.share_link)}
                      title="Скопировать ссылку openflux://"
                    >
                      {copiedId === ch.id ? "✓ Ссылка" : "Ссылка"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setQrModalChannel(ch)}
                      title="Показать QR-код для подключения"
                    >
                      QR
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleToggle(ch.id)}
                    >
                      {ch.status === "active" ? "Выкл" : "Вкл"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDelete(ch.id)}
                      title="Удалить канал с сервера"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Client Applications Bento Hub */}
      <div className="openflux-apps-hub">
        <div>
          <strong style={{ fontSize: "1rem" }}>📱 Клиентские приложения OpenFlux</strong>
          <p style={{ margin: "2px 0 0 0", fontSize: "0.82rem", color: "var(--muted)" }}>
            Поддерживают мгновенное подключение по ссылкам openflux:// и встроенное сканирование QR-кодов
          </p>
        </div>

        <div className="openflux-apps-grid">
          <a
            href={OPENFLUX_APP_LINKS.androidApk}
            target="_blank"
            rel="noreferrer"
            className="openflux-app-tile"
          >
            <div>
              <div style={{ fontWeight: 600, color: "var(--text)" }}>Android APK</div>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>Официальный клиент {OPENFLUX_CLIENT_VERSION}</div>
            </div>
            <span className="btn btn-secondary btn-sm">Скачать ↗</span>
          </a>

          <a
            href={OPENFLUX_APP_LINKS.iosTestFlight}
            target="_blank"
            rel="noreferrer"
            className="openflux-app-tile"
          >
            <div>
              <div style={{ fontWeight: 600, color: "var(--text)" }}>iOS / iPadOS</div>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>Apple TestFlight бета</div>
            </div>
            <span className="btn btn-secondary btn-sm">Открыть ↗</span>
          </a>

          <a
            href={OPENFLUX_APP_LINKS.desktop}
            target="_blank"
            rel="noreferrer"
            className="openflux-app-tile"
          >
            <div>
              <div style={{ fontWeight: 600, color: "var(--text)" }}>Windows & macOS</div>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>Десктопное приложение</div>
            </div>
            <span className="btn btn-secondary btn-sm">Скачать ↗</span>
          </a>
        </div>
      </div>

      {/* Deploy Modal */}
      {deployServer && (
        <OpenFluxModal
          server={deployServer}
          prefill={deployPrefill}
          onClose={() => {
            setDeployServer(null);
            setDeployPrefill(null);
          }}
          onSuccess={(msg) => {
            onNotify?.("ok", msg);
            loadData();
          }}
          onError={(err) => onNotify?.("err", err)}
        />
      )}

      {/* QR Modal for Channel */}
      <OpenFluxQrModal channel={qrModalChannel} onClose={() => setQrModalChannel(null)} />

      {/* QR Modal for DeepSeek AI Result */}
      {showAiQrModal && aiResult && (
        <OpenFluxQrModal
          channel={{
            channel_name: aiResult.config?.name || "OpenFlux AI Config",
            carrier_type: aiResult.config?.transports?.[0]?.type || "cupsonline",
            direct_port: 4443,
            share_link: aiResult.share_link || "",
            qr_svg: aiResult.qr_svg,
          }}
          onClose={() => setShowAiQrModal(false)}
        />
      )}
    </div>
  );
}
