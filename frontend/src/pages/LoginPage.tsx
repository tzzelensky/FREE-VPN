import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { adminRouteLoaders } from "../adminRouteModules";
import { login, loginVerifyCode } from "../api";
import AmbientThemeDock from "../components/AmbientThemeDock";
import LoginOrbitLoader from "../components/LoginOrbitLoader";
import { ADMIN_HOME_PATH } from "../homeSearchIndex";
import { useAdminI18n } from "../i18n/adminI18n";

export type LoginPhase = "idle" | "authenticating" | "returning" | "vortex" | "loader" | "entering";

export const LOGIN_ORBIT_MIN_MS = 480;
export const LOGIN_RETURN_MS = 340;
export const LOGIN_VORTEX_MS = 960;
export const LOGIN_LOADER_MIN_MS = 740;
export const LOGIN_ENTER_MS = 300;
export const LOGIN_ERROR_TOAST_MS = 5000;
export const LOGIN_HOME_CHUNK_TIMEOUT_MS = 4000;
export const LOGIN_2FA_CODE_LENGTH = 6;

export function canSubmitLoginForm(username: string, password: string): boolean {
  return username.trim().length > 0 && password.length > 0;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useAdminI18n();
  const nav = useNavigate();
  const location = useLocation();
  const uid = useId().replace(/:/g, "");
  const sessionExpired = Boolean((location.state as { sessionExpired?: boolean } | null)?.sessionExpired);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [awaitingCode, setAwaitingCode] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errKey, setErrKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<LoginPhase>("idle");

  const lastCodeAttempt = useRef("");
  const phaseTimersRef = useRef<number[]>([]);
  const errTimerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const fieldsRef = useRef<HTMLDivElement | null>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const clearErrorToast = useCallback(() => {
    if (errTimerRef.current !== null) {
      window.clearTimeout(errTimerRef.current);
      errTimerRef.current = null;
    }
    setErr(null);
  }, []);

  const showErrorToast = useCallback((message: string) => {
    if (errTimerRef.current !== null) {
      window.clearTimeout(errTimerRef.current);
      errTimerRef.current = null;
    }
    setErr(message);
    setErrKey((k) => k + 1);
    errTimerRef.current = window.setTimeout(() => {
      errTimerRef.current = null;
      if (!cancelledRef.current) setErr(null);
    }, LOGIN_ERROR_TOAST_MS);
  }, []);

  const clearPhaseTimers = useCallback(() => {
    for (const id of phaseTimersRef.current) {
      window.clearTimeout(id);
    }
    phaseTimersRef.current = [];
  }, []);

  const waitMs = useCallback((ms: number) => {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const id = window.setTimeout(resolve, ms);
      phaseTimersRef.current.push(id);
    });
  }, []);

  useEffect(() => {
    document.title = t("Вход");
  }, [t]);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
      clearPhaseTimers();
      if (errTimerRef.current !== null) {
        window.clearTimeout(errTimerRef.current);
        errTimerRef.current = null;
      }
    };
  }, [clearPhaseTimers]);

  const returnArrowToIdle = useCallback(async () => {
    clearPhaseTimers();
    if (cancelledRef.current) return;
    if (prefersReducedMotion()) {
      setPhase("idle");
      setLoading(false);
      return;
    }
    setPhase("returning");
    await waitMs(LOGIN_RETURN_MS);
    if (cancelledRef.current) return;
    setPhase("idle");
    setLoading(false);
  }, [clearPhaseTimers, waitMs]);

  const runTransition = useCallback(
    async (
      performAuth: () => Promise<{ outcome: "ok" } | { outcome: "2fa" }>,
    ): Promise<boolean> => {
      clearPhaseTimers();
      clearErrorToast();
      setLoading(true);
      setPhase("authenticating");

      const authStartedAt = Date.now();
      const result = await performAuth();
      if (cancelledRef.current) return false;

      if (result.outcome === "2fa") {
        setPhase("idle");
        setLoading(false);
        return false;
      }

      const reduced = prefersReducedMotion();
      if (!reduced) {
        const remainingOrbitMs = Math.max(0, LOGIN_ORBIT_MIN_MS - (Date.now() - authStartedAt));
        if (remainingOrbitMs > 0) {
          await waitMs(remainingOrbitMs);
          if (cancelledRef.current) return false;
        }
      }

      const vortexMs = reduced ? 0 : LOGIN_VORTEX_MS;
      const loaderMinMs = reduced ? 160 : LOGIN_LOADER_MIN_MS;
      const enterMs = reduced ? 100 : LOGIN_ENTER_MS;

      // Начинаем подгружать chunk главной страницы параллельно с анимацией перехода (с таймаутом, чтобы не зависнуть)
      const homeChunkPromise = Promise.race([
        adminRouteLoaders.home().catch(() => undefined),
        waitMs(LOGIN_HOME_CHUNK_TIMEOUT_MS),
      ]);
      setPhase(reduced ? "loader" : "vortex");

      const startedAt = Date.now();
      if (!reduced) {
        await waitMs(vortexMs);
        if (cancelledRef.current) return false;
      }

      setPhase("loader");

      const remainingLoaderMs = Math.max(0, vortexMs + loaderMinMs - (Date.now() - startedAt));
      await Promise.all([homeChunkPromise, waitMs(remainingLoaderMs)]);
      if (cancelledRef.current) return false;

      setPhase("entering");
      await waitMs(enterMs);
      if (cancelledRef.current) return false;

      onSuccess();
      nav(ADMIN_HOME_PATH, { replace: true });
      return true;
    },
    [clearErrorToast, clearPhaseTimers, nav, onSuccess, waitMs],
  );

  const verifyCode = useCallback(
    async (codeValue: string) => {
      try {
        await runTransition(async () => {
          await loginVerifyCode(codeValue);
          return { outcome: "ok" };
        });
      } catch (e) {
        if (cancelledRef.current) return;
        const txt = String(e);
        if (txt.includes("login_timeout")) {
          showErrorToast("Превышено время ожидания ответа сервера. Попробуйте ещё раз.");
          setCode("");
          lastCodeAttempt.current = "";
        } else if (txt.includes("2fa_code_expired")) {
          showErrorToast("Код истёк. Введите логин и пароль снова.");
          setAwaitingCode(false);
          setCode("");
          lastCodeAttempt.current = "";
        } else if (txt.includes("2fa_code_invalid")) {
          showErrorToast("Неверный код авторизации.");
          setCode("");
          lastCodeAttempt.current = "";
        } else if (txt.includes("no_pending_2fa")) {
          showErrorToast("Сессия авторизации не найдена. Введите логин и пароль снова.");
          setAwaitingCode(false);
          setCode("");
          lastCodeAttempt.current = "";
        } else {
          showErrorToast("Ошибка проверки кода.");
          setCode("");
          lastCodeAttempt.current = "";
        }
        await returnArrowToIdle();
      }
    },
    [returnArrowToIdle, runTransition, showErrorToast],
  );

  useEffect(() => {
    if (!awaitingCode || code.length !== LOGIN_2FA_CODE_LENGTH || loading) return;
    if (lastCodeAttempt.current === code) return;
    lastCodeAttempt.current = code;
    void verifyCode(code);
  }, [awaitingCode, code, loading, verifyCode]);

  const canSubmit = canSubmitLoginForm(username, password);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (phase !== "idle" || loading) return;

    if (awaitingCode) {
      if (code.length === LOGIN_2FA_CODE_LENGTH) {
        lastCodeAttempt.current = "";
        await verifyCode(code);
      }
      return;
    }

    if (!canSubmit) return;

    try {
      await runTransition(async () => {
        let accessPath: string | undefined;
        try {
          accessPath = window.sessionStorage.getItem("vpn_panel_access_path") ?? undefined;
        } catch {
          accessPath = undefined;
        }
        const res = await login(username, password, accessPath);
        if (res.ok) {
          return { outcome: "ok" };
        }
        if (res.requires_code) {
          setAwaitingCode(true);
          setCode("");
          lastCodeAttempt.current = "";
          clearErrorToast();
          return { outcome: "2fa" };
        }
        throw new Error("login_failed");
      });
    } catch (e) {
      if (cancelledRef.current) return;
      const txt = String(e);
      if (txt.includes("login_timeout")) {
        showErrorToast(t("Превышено время ожидания ответа сервера. Попробуйте ещё раз."));
      } else if (txt.includes("2fa_delivery_failed")) {
        showErrorToast(t("Не удалось отправить код в Telegram. Проверьте TELEGRAM_BOT_TOKEN и доступ бота."));
      } else if (txt.includes("invalid_access_path")) {
        showErrorToast(t("Вход доступен только по секретной ссылке панели."));
      } else if (txt.includes("too_many_2fa_attempts") || txt.includes("Слишком много попыток")) {
        showErrorToast(t("Слишком много попыток входа. Попробуйте через минуту."));
      } else if (
        txt.includes("Failed to fetch") ||
        txt.includes("NetworkError") ||
        txt.includes("Load failed")
      ) {
        showErrorToast(t("Нет связи с сервером. Проверьте подключение и попробуйте снова."));
      } else {
        showErrorToast(t("Неверный логин или пароль."));
      }
      await returnArrowToIdle();
    }
  }

  const outerSpiralD =
    "M 180.0 22.0 C 188.9 25.2, 217.7 32.2, 233.3 41.3 C 248.8 50.3, 262.8 63.2, 273.2 76.5 C 283.7 89.7, 291.4 105.8, 295.9 120.9 C 300.5 136.1, 301.6 152.7, 300.3 167.4 C 299.1 182.0, 294.3 196.8, 288.2 209.0 C 282.0 221.2, 272.9 232.3, 263.4 240.6 C 254.0 249.0, 242.3 255.3, 231.4 259.1 C 220.5 263.0, 208.4 264.3, 197.8 263.8 C 187.2 263.4, 176.6 260.3, 167.9 256.2 C 159.2 252.2, 151.4 246.0, 145.6 239.6 C 139.7 233.3, 135.5 225.4, 132.9 218.2 C 130.2 211.0, 129.5 203.0, 129.9 196.3 C 130.3 189.5, 132.5 182.9, 135.2 177.7 C 137.8 172.4, 142.0 168.0, 145.9 164.8 C 149.8 161.6, 154.6 159.7, 158.7 158.7 C 162.8 157.7, 167.1 158.0, 170.5 158.7 C 173.9 159.4, 176.9 161.4, 179.1 163.0 C 181.3 164.6, 182.9 167.7, 183.7 168.6";
  const innerSpiralD =
    "M 100.0 26.0 C 104.8 27.9, 120.8 32.0, 128.9 37.4 C 137.0 42.8, 144.0 50.7, 148.6 58.5 C 153.3 66.2, 156.0 75.6, 156.8 84.0 C 157.6 92.3, 156.1 101.2, 153.5 108.5 C 150.9 115.7, 146.1 122.5, 141.0 127.4 C 136.0 132.3, 129.4 136.0, 123.3 138.0 C 117.2 140.1, 110.4 140.4, 104.7 139.7 C 99.0 138.9, 93.3 136.5, 89.1 133.6 C 84.8 130.8, 81.3 126.6, 79.1 122.7 C 76.8 118.7, 75.8 114.0, 75.6 110.1 C 75.4 106.2, 76.4 102.2, 77.8 99.1 C 79.2 96.1, 81.7 93.5, 83.9 91.8 C 86.2 90.1, 89.0 89.3, 91.3 89.0 C 93.6 88.7, 95.9 89.3, 97.6 90.0 C 99.3 90.7, 100.5 92.2, 101.3 93.3 C 102.1 94.5, 102.2 96.2, 102.4 96.8";
  const gradAId = `login-vortex-a-${uid}`;
  const gradBId = `login-vortex-b-${uid}`;
  const armGradAId = `login-vortex-arma-${uid}`;
  const armGradBId = `login-vortex-armb-${uid}`;
  const fieldGradAId = `login-vortex-fa-${uid}`;
  const fieldGradBId = `login-vortex-fb-${uid}`;
  const coreGradId = `login-vortex-core-${uid}`;
  const isBusy = phase !== "idle";
  const isVortexActive = phase === "vortex" || phase === "loader" || phase === "entering";
  const orbitPhase =
    !awaitingCode && (phase === "authenticating" || phase === "returning" || phase === "vortex")
      ? phase
      : null;

  return (
    <div className="login-page" data-phase={phase}>
      {err ? (
        <div key={errKey} className="login-neu-push" role="alert">
          <span className="login-neu-push__dot" aria-hidden />
          <span className="login-neu-push__text">{err}</span>
        </div>
      ) : null}

      <AmbientThemeDock hidden={isVortexActive} />

      <div
        className={`login-neu-stage login-neu-stage--${phase}${awaitingCode ? " login-neu-stage--2fa" : ""}`}
        aria-busy={isBusy}
      >
        {sessionExpired ? (
          <div
            className={`login-neu-flash login-neu-flash--err login-neu-flash--session${isVortexActive ? " is-dismissing" : ""}`}
            role="status"
            aria-hidden={isVortexActive}
          >
            {t("Сессия завершена из‑за бездействия. Войдите снова.")}
          </div>
        ) : null}

        <form className="login-neu-form" onSubmit={onSubmit}>
          {!awaitingCode ? (
            <div className="login-neu-fields" ref={fieldsRef}>
              <div className="login-neu-group login-neu-group--user">
                <input
                  className="login-neu-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  aria-label={t("Логин")}
                  placeholder={t("Введите ваш логин")}
                  disabled={isBusy}
                />
              </div>

              <div className="login-neu-group login-neu-group--pass">
                <input
                  className="login-neu-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  aria-label={t("Пароль")}
                  placeholder="••••••••"
                  disabled={isBusy}
                />
              </div>

              {orbitPhase ? (
                <LoginOrbitLoader
                  phase={orbitPhase}
                  fieldsRef={fieldsRef}
                  submitBtnRef={submitBtnRef}
                  returnDurationMs={LOGIN_RETURN_MS}
                />
              ) : null}
            </div>
          ) : (
            <label className="login-neu-group login-neu-group--code">
              <span className="login-neu-label">{t("Код авторизации")}</span>
              <input
                className="login-neu-input login-neu-input--code"
                value={code}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, "").slice(0, LOGIN_2FA_CODE_LENGTH);
                  if (next.length < LOGIN_2FA_CODE_LENGTH) lastCodeAttempt.current = "";
                  setCode(next);
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="• • • • • •"
                autoFocus
                disabled={isBusy}
              />
              <span className="login-neu-hint">
                {loading ? t("Проверяем код…") : t("Код отправлен в Telegram администратору.")}
              </span>
            </label>
          )}

          <div className="login-neu-actions">
            {!awaitingCode ? (
              <button
                ref={submitBtnRef}
                className={`login-neu-submit${canSubmit ? " is-visible" : " is-hidden"}`}
                type="submit"
                aria-label={t("Войти")}
                title={t("Войти")}
                aria-hidden={!canSubmit || undefined}
                tabIndex={canSubmit && !isBusy ? 0 : -1}
                disabled={!canSubmit || isBusy || loading}
              >
                <svg
                  className="login-neu-submit__arrow"
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </button>
            ) : (
              <button
                className="login-neu-back"
                type="button"
                disabled={isBusy || loading}
                onClick={() => {
                  setAwaitingCode(false);
                  setCode("");
                  lastCodeAttempt.current = "";
                  clearErrorToast();
                }}
              >
                {t("Назад")}
              </button>
            )}
          </div>
        </form>

        {isVortexActive ? (
          <div
            className={`login-vortex-stage login-vortex-stage--${phase}`}
            role="status"
            aria-live="polite"
            aria-busy="true"
          >
            <div className="login-vortex-aura" aria-hidden />
            <svg className="login-vortex-field" viewBox="0 0 360 360" aria-hidden>
              <defs>
                <radialGradient id={fieldGradAId} gradientUnits="userSpaceOnUse" cx="180" cy="180" r="162">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
                  <stop offset="28%" stopColor="var(--login-a1)" stopOpacity="0.86" />
                  <stop offset="68%" stopColor="var(--login-a2)" stopOpacity="0.46" />
                  <stop offset="100%" stopColor="var(--login-a3)" stopOpacity="0" />
                </radialGradient>
                <radialGradient id={fieldGradBId} gradientUnits="userSpaceOnUse" cx="180" cy="180" r="162">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.88" />
                  <stop offset="30%" stopColor="var(--login-a2)" stopOpacity="0.82" />
                  <stop offset="70%" stopColor="var(--login-a3)" stopOpacity="0.42" />
                  <stop offset="100%" stopColor="var(--login-a1)" stopOpacity="0" />
                </radialGradient>
              </defs>
              <g className="login-vortex-field__spin">
                <g className="login-vortex-field__collapse">
                  {[0, 90, 180, 270].map((deg, idx) => {
                    const grad = idx % 2 === 0 ? fieldGradAId : fieldGradBId;
                    return (
                      <g key={deg} transform={deg ? `rotate(${deg} 180 180)` : undefined}>
                        <path
                          className="login-vortex-stream-arm login-vortex-stream-arm--glow"
                          pathLength={100}
                          d={outerSpiralD}
                          fill="none"
                          stroke={`url(#${grad})`}
                          strokeWidth="10"
                          strokeLinecap="round"
                        />
                        <path
                          className={`login-vortex-stream-arm login-vortex-stream-arm--${idx + 1}`}
                          pathLength={100}
                          d={outerSpiralD}
                          fill="none"
                          stroke={`url(#${grad})`}
                          strokeWidth={idx % 2 === 0 ? "3.8" : "3.1"}
                          strokeLinecap="round"
                        />
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
            <div className="login-vortex-well" aria-hidden>
              <div className="login-vortex-disc" />
              <svg className="login-vortex-svg" viewBox="0 0 200 200">
                <defs>
                  <linearGradient id={gradAId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="var(--login-a1)" />
                    <stop offset="55%" stopColor="var(--login-a2)" />
                    <stop offset="100%" stopColor="var(--login-a3)" />
                  </linearGradient>
                  <linearGradient id={gradBId} x1="100%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="var(--login-a3)" />
                    <stop offset="100%" stopColor="var(--login-a1)" />
                  </linearGradient>
                  <radialGradient id={armGradAId} gradientUnits="userSpaceOnUse" cx="100" cy="100" r="76">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                    <stop offset="35%" stopColor="var(--login-a1)" stopOpacity="0.9" />
                    <stop offset="75%" stopColor="var(--login-a2)" stopOpacity="0.52" />
                    <stop offset="100%" stopColor="var(--login-a3)" stopOpacity="0.04" />
                  </radialGradient>
                  <radialGradient id={armGradBId} gradientUnits="userSpaceOnUse" cx="100" cy="100" r="76">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
                    <stop offset="38%" stopColor="var(--login-a2)" stopOpacity="0.88" />
                    <stop offset="76%" stopColor="var(--login-a3)" stopOpacity="0.48" />
                    <stop offset="100%" stopColor="var(--login-a1)" stopOpacity="0.04" />
                  </radialGradient>
                  <radialGradient id={coreGradId} cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                    <stop offset="45%" stopColor="var(--login-a1)" stopOpacity="0.6" />
                    <stop offset="100%" stopColor="var(--login-a2)" stopOpacity="0" />
                  </radialGradient>
                </defs>

                <g className="login-vortex-arms">
                  <g className="login-vortex-arms__inner">
                    {[0, 120, 240].map((deg, idx) => {
                      const grad = idx % 2 === 0 ? armGradAId : armGradBId;
                      return (
                        <g key={deg} transform={deg ? `rotate(${deg} 100 100)` : undefined}>
                          <path
                            className="login-vortex-arm login-vortex-arm--glow"
                            pathLength={100}
                            d={innerSpiralD}
                            fill="none"
                            stroke={`url(#${grad})`}
                            strokeWidth="8.5"
                            strokeLinecap="round"
                          />
                          <path
                            className={`login-vortex-arm login-vortex-arm--${idx + 1}`}
                            pathLength={100}
                            d={innerSpiralD}
                            fill="none"
                            stroke={`url(#${grad})`}
                            strokeWidth={idx === 0 ? "3.6" : idx === 1 ? "3.1" : "2.7"}
                            strokeLinecap="round"
                          />
                        </g>
                      );
                    })}
                  </g>
                </g>

                <g className="login-loader-rings">
                  <circle className="login-loader-track" cx="100" cy="100" r="46" fill="none" strokeWidth="5" />
                  <circle
                    className="login-loader-arc login-loader-arc--outer"
                    cx="100"
                    cy="100"
                    r="46"
                    fill="none"
                    stroke={`url(#${gradAId})`}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray="115 175"
                  />
                  <circle
                    className="login-loader-arc login-loader-arc--inner"
                    cx="100"
                    cy="100"
                    r="32"
                    fill="none"
                    stroke={`url(#${gradBId})`}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray="48 154"
                  />
                </g>

                <g className="login-vortex-core">
                  <circle cx="100" cy="100" r="24" fill={`url(#${coreGradId})`} />
                  <circle className="login-vortex-core__dot" cx="100" cy="100" r="7" fill="var(--login-a1)" />
                </g>
              </svg>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
