import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  listUsers,
  loadAdminMySubWebAppProfile,
  type MySubProfileDto,
  type UserDto,
} from "../api";
import { subscriptionLabel } from "../subscriptionLabel";
import Spinner from "./Spinner";
import MySubWebAppNew from "../mysub-new/MySubWebAppNew";
import MySubLoadingScreen from "../mysub-new/components/MySubLoadingScreen";
import { cachedWebAppAccent } from "../webAppAccents";
import { useWebAppPreviewController } from "../mysub-new/useWebAppPreviewController";
import { MySubPortalProvider } from "../mysub-new/portalContext";
import type { MySubTheme } from "../mysub-new/types";
import "../mysub-new/mysubNew.css";

function parseTgId(raw: string | null | undefined): number | null {
  const n = Number(String(raw ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

function uniqueByTg(users: UserDto[]): Array<{ tgId: number; label: string; sample: UserDto }> {
  const map = new Map<number, { tgId: number; label: string; sample: UserDto; names: string[] }>();
  for (const u of users) {
    const tgId = parseTgId(u.tg_id);
    if (!tgId) continue;
    const prev = map.get(tgId);
    if (!prev) {
      map.set(tgId, { tgId, label: "", sample: u, names: [u.name] });
    } else {
      prev.names.push(u.name);
      if (u.id < prev.sample.id) prev.sample = u;
    }
  }
  return [...map.values()]
    .map((row) => ({
      tgId: row.tgId,
      sample: row.sample,
      label: `${row.sample.name}${row.names.length > 1 ? ` (+${row.names.length - 1})` : ""} · tg ${row.tgId}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
}

type PhoneHostProps = {
  profile: MySubProfileDto;
  theme: MySubTheme;
  onRefresh: () => Promise<void>;
  onThemeChange: (t: MySubTheme) => void;
};

function PreviewPhoneHost({ profile, theme, onRefresh, onThemeChange }: PhoneHostProps) {
  const ctrl = useWebAppPreviewController({ profile, theme, onRefresh, onThemeChange });
  return <MySubWebAppNew ctrl={ctrl} embedInAdmin />;
}

export default function WebAppPreviewPanel() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [users, setUsers] = useState<UserDto[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedTgId, setSelectedTgId] = useState<number | null>(() => parseTgId(searchParams.get("tgId")));
  const [profile, setProfile] = useState<MySubProfileDto | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<MySubTheme>("light");
  const [frameKey, setFrameKey] = useState(0);
  const [phonePortalRoot, setPhonePortalRoot] = useState<HTMLElement | null>(null);
  const [previewLoader, setPreviewLoader] = useState(false);

  const tgOptions = useMemo(() => uniqueByTg(users), [users]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tgOptions;
    return tgOptions.filter((o) => {
      const hay = `${o.label} ${o.sample.id} ${o.sample.name} ${o.tgId} ${o.sample.email}`.toLowerCase();
      return hay.includes(q);
    });
  }, [query, tgOptions]);

  useEffect(() => {
    let cancelled = false;
    setUsersLoading(true);
    void listUsers()
      .then((rows) => {
        if (!cancelled) setUsers(rows);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setUsersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [scale, setScale] = useState<"fit" | "85" | "100">("fit");
  const [currentTime, setCurrentTime] = useState(() =>
    new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }));
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  const loadProfile = useCallback(async (tgId: number) => {
    setProfileLoading(true);
    setError(null);
    try {
      let p: MySubProfileDto | null = null;
      let lastErr: unknown = null;
      for (let i = 0; i < 2; i++) {
        try {
          p = await loadAdminMySubWebAppProfile(tgId);
          break;
        } catch (e) {
          lastErr = e;
          if (!(e instanceof Error) || e.message !== "Failed to fetch" || i === 1) throw e;
          await new Promise((r) => window.setTimeout(r, 300));
        }
      }
      if (!p) throw (lastErr instanceof Error ? lastErr : new Error("Failed to fetch"));
      setProfile(p);
      setFrameKey((k) => k + 1);
    } catch (e) {
      setProfile(null);
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg === "Failed to fetch" ? "Не удалось загрузить профиль (проверьте API/сеть)." : msg);
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedTgId) {
      setProfile(null);
      return;
    }
    void loadProfile(selectedTgId);
  }, [selectedTgId, loadProfile]);

  useEffect(() => {
    const fromUrl = parseTgId(searchParams.get("tgId"));
    if (fromUrl && fromUrl !== selectedTgId) setSelectedTgId(fromUrl);
  }, [searchParams, selectedTgId]);

  function selectTg(tgId: number | null) {
    setSelectedTgId(tgId);
    const next = new URLSearchParams(searchParams);
    if (tgId) next.set("tgId", String(tgId));
    else next.delete("tgId");
    setSearchParams(next, { replace: true });
  }

  const selectedMeta = tgOptions.find((o) => o.tgId === selectedTgId) ?? null;

  return (
    <div className="webapp-preview">
      <aside className="webapp-preview__sidebar">
        <div className="webapp-preview__title-block">
          <div className="webapp-preview__title-row">
            <h2 className="webapp-preview__title">Превью WebApp</h2>
            <span className="webapp-preview__badge" title="Мутации отключены">
              Только просмотр
            </span>
          </div>
          <p className="webapp-preview__subtitle">Как клиент видит Mini App на своих текущих данных</p>
        </div>

        <div className="webapp-preview__device-badge">
          <span className="webapp-preview__device-icon">📱</span>
          <div className="webapp-preview__device-text">
            <span className="webapp-preview__device-title">Google Pixel 11</span>
            <span className="webapp-preview__device-sub">412 × 880 dp · Android</span>
          </div>
        </div>

        <div className="webapp-preview__controls">
          <label className="webapp-preview__field">
            <span>Поиск</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Имя, tg id, id подписки…"
              autoComplete="off"
            />
          </label>
          <label className="webapp-preview__field webapp-preview__field--select">
            <span>Пользователь</span>
            <select
              value={selectedTgId ? String(selectedTgId) : ""}
              disabled={usersLoading}
              onChange={(e) => {
                const v = e.target.value;
                selectTg(v ? Number(v) : null);
              }}
            >
              <option value="">{usersLoading ? "Загрузка…" : "Выберите пользователя"}</option>
              {filteredOptions.map((o) => (
                <option key={o.tgId} value={o.tgId}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <div className="webapp-preview__field">
            <span>Тема превью</span>
            <div className="webapp-preview__theme" role="group" aria-label="Тема превью">
              <button
                type="button"
                className={theme === "light" ? "is-active" : ""}
                onClick={() => setTheme("light")}
              >
                Светлая
              </button>
              <button
                type="button"
                className={theme === "dark" ? "is-active" : ""}
                onClick={() => setTheme("dark")}
              >
                Тёмная
              </button>
            </div>
          </div>

          <div className="webapp-preview__field">
            <span>Масштаб</span>
            <div className="webapp-preview__theme" role="group" aria-label="Масштаб экрана">
              <button
                type="button"
                className={scale === "fit" ? "is-active" : ""}
                onClick={() => setScale("fit")}
                title="Автоподгонка под высоту экрана"
              >
                Авто
              </button>
              <button
                type="button"
                className={scale === "85" ? "is-active" : ""}
                onClick={() => setScale("85")}
                title="85% (компактный вид)"
              >
                85%
              </button>
              <button
                type="button"
                className={scale === "100" ? "is-active" : ""}
                onClick={() => setScale("100")}
                title="100% (реальный размер)"
              >
                100%
              </button>
            </div>
          </div>

          <button
            type="button"
            className="ghost webapp-preview__refresh"
            disabled={!selectedTgId || profileLoading}
            onClick={() => selectedTgId && void loadProfile(selectedTgId)}
          >
            {profileLoading ? (
              <>
                <Spinner /> Обновление…
              </>
            ) : (
              "Обновить"
            )}
          </button>
          <button
            type="button"
            className={`ghost webapp-preview__refresh ${previewLoader ? "is-active" : ""}`}
            style={{ marginLeft: "0.5rem" }}
            onClick={() => setPreviewLoader((p) => !p)}
            title="Показать / скрыть лоадер загрузки"
          >
            🛡️ Лоадер
          </button>
        </div>

        {selectedMeta ? (
          <p className="webapp-preview__meta">
            {subscriptionLabel(selectedMeta.sample)}
            <br />
            Telegram ID <b>{selectedMeta.tgId}</b>
          </p>
        ) : null}
        {error ? <div className="flash err webapp-preview__error">{error}</div> : null}
      </aside>

      <div className={`webapp-preview__stage webapp-preview__stage--scale-${scale}`}>
        {!selectedTgId ? (
          <div className="webapp-preview__empty">
            <div className="webapp-preview__empty-card">
              <p className="webapp-preview__empty-title">Выберите пользователя</p>
              <p className="webapp-preview__empty-text">
                Найдите клиента слева — справа откроется его WebApp в полноразмерном смартфоне Google Pixel 11.
              </p>
            </div>
          </div>
        ) : (
          <div className="webapp-preview__device-wrapper">
            <div
              key={frameKey}
              className={`webapp-preview__pixel-device webapp-preview__pixel-device--${theme}`}
            >
              {/* Аппаратные боковые кнопки */}
              <div className="webapp-preview__hw-btn webapp-preview__hw-btn--power" aria-hidden="true" />
              <div className="webapp-preview__hw-btn webapp-preview__hw-btn--volume" aria-hidden="true" />

              {/* Корпус телефона */}
              <div className="webapp-preview__chassis">
                {/* Разговорный динамик в верхней рамке */}
                <div className="webapp-preview__speaker-slit" aria-hidden="true" />

                {/* Дисплей смартфона */}
                <div className="webapp-preview__phone-screen" ref={setPhonePortalRoot}>
                  {/* Android Status Bar */}
                  <div className="webapp-preview__status-bar" aria-hidden="true">
                    <span className="webapp-preview__status-time">{currentTime}</span>
                    <div className="webapp-preview__camera-cutout">
                      <div className="webapp-preview__camera-lens" />
                    </div>
                    <div className="webapp-preview__status-indicators">
                      <span className="webapp-preview__status-net">5G</span>
                      <svg
                        className="webapp-preview__status-icon webapp-preview__status-icon--wifi"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <path
                          d="M12 4C7.31 4 3.07 5.9 0 8.98L12 21 24 8.98C20.93 5.9 16.69 4 12 4zm0 3.5c3.6 0 6.9 1.4 9.38 3.73L12 18.52 2.62 11.23C5.1 8.9 8.4 7.5 12 7.5z"
                          fill="currentColor"
                        />
                      </svg>
                      <div className="webapp-preview__status-battery">
                        <div className="webapp-preview__battery-fill" />
                      </div>
                    </div>
                  </div>

                  {/* Тело экрана Mini App */}
                  <div className="webapp-preview__screen-scroll">
                    {previewLoader || (profileLoading && !profile) ? (
                      <MySubLoadingScreen
                        theme={theme}
                        ready={false}
                        accent={profile?.settings?.accent || profile?.webapp_accent || cachedWebAppAccent()}
                        newYearTheme={profile ? Boolean(profile.webapp_new_year_theme) : undefined}
                        embedInAdmin
                      />
                    ) : profile && phonePortalRoot ? (
                      <MySubPortalProvider root={phonePortalRoot}>
                        <div
                          className={`webapp-preview__app mn-app mn-app--${theme}${theme === "light" ? " mysub-wrap--light" : ""}`}
                        >
                          <PreviewPhoneHost
                            profile={profile}
                            theme={theme}
                            onThemeChange={setTheme}
                            onRefresh={async () => {
                              if (selectedTgId) await loadProfile(selectedTgId);
                            }}
                          />
                        </div>
                      </MySubPortalProvider>
                    ) : profile ? (
                      <div className="webapp-preview__phone-loading">
                        <Spinner />
                        <span>Загрузка…</span>
                      </div>
                    ) : (
                      <div className="webapp-preview__phone-loading">
                        <span>Не удалось загрузить профиль</span>
                      </div>
                    )}
                  </div>

                  {/* Нижняя жестовая полоска Android */}
                  <div className="webapp-preview__gesture-bar" aria-hidden="true">
                    <div className="webapp-preview__gesture-pill" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

