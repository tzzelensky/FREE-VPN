import { FormEvent, useEffect, useRef, useState } from "react";

export default function DecoyAuthCodePage() {
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = "Авторизация узла";
    inputRef.current?.focus();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError("Введите код авторизации");
      setShake(true);
      setTimeout(() => setShake(false), 500);
      inputRef.current?.focus();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/public/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
        credentials: "same-origin",
      });

      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      setError(data?.error || "Код авторизации недействителен или срок его действия истёк");
      setShake(true);
      setTimeout(() => setShake(false), 500);
    } catch {
      setError("Ошибка проверки кода. Повторите попытку позже.");
      setShake(true);
      setTimeout(() => setShake(false), 500);
    } finally {
      setLoading(false);
      setCode("");
      inputRef.current?.focus();
    }
  }

  return (
    <div className="decoy-auth-root">
      <div className="decoy-auth-glow decoy-auth-glow--1" />
      <div className="decoy-auth-glow decoy-auth-glow--2" />

      <main className={`decoy-auth-card ${shake ? "decoy-auth-card--shake" : ""}`}>
        <div className="decoy-auth-badge">
          <span className="decoy-auth-badge__dot" />
          <span>Шлюз защищён • TLS 1.3</span>
        </div>

        <div className="decoy-auth-icon-wrap" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="decoy-auth-icon">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>

        <h1 className="decoy-auth-title">Введите код авторизации</h1>
        <p className="decoy-auth-subtitle">
          Для доступа к узлу требуется действующий одноразовый ключ аутентификации
        </p>

        <form className="decoy-auth-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="decoy-auth-field">
            <input
              ref={inputRef}
              type="text"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (error) setError(null);
              }}
              placeholder="•••• ••••"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={loading}
              className={`decoy-auth-input ${error ? "decoy-auth-input--error" : ""}`}
            />
          </div>

          {error ? (
            <div className="decoy-auth-error" role="alert">
              <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16" aria-hidden="true">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
              <span>{error}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={loading}
            className="decoy-auth-submit"
          >
            {loading ? (
              <span className="decoy-auth-spinner-wrap">
                <span className="decoy-auth-spinner" />
                <span>Проверка ключа…</span>
              </span>
            ) : (
              "Подтвердить"
            )}
          </button>
        </form>

        <div className="decoy-auth-footer-note">
          Попытки несанкционированного доступа регистрируются журналом безопасности
        </div>
      </main>

      <style>{`
        .decoy-auth-root {
          min-height: 100vh;
          width: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 1.5rem;
          box-sizing: border-box;
          background: #090d16;
          color: #f1f5f9;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
          position: relative;
          overflow: hidden;
        }

        .decoy-auth-glow {
          position: absolute;
          border-radius: 50%;
          filter: blur(120px);
          pointer-events: none;
          opacity: 0.35;
        }

        .decoy-auth-glow--1 {
          width: 420px;
          height: 420px;
          top: -80px;
          left: 50%;
          transform: translateX(-50%);
          background: radial-gradient(circle, rgba(59, 130, 246, 0.45), transparent 70%);
        }

        .decoy-auth-glow--2 {
          width: 360px;
          height: 360px;
          bottom: -60px;
          right: 15%;
          background: radial-gradient(circle, rgba(99, 102, 241, 0.25), transparent 70%);
        }

        .decoy-auth-card {
          position: relative;
          z-index: 1;
          width: 100%;
          max-width: 410px;
          background: rgba(15, 23, 42, 0.78);
          border: 1px solid rgba(148, 163, 184, 0.16);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
          border-radius: 20px;
          padding: 2.25rem 2rem 1.85rem;
          box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
          text-align: center;
          box-sizing: border-box;
          transition: transform 0.2s ease;
        }

        .decoy-auth-card--shake {
          animation: decoy-shake 0.45s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
        }

        @keyframes decoy-shake {
          10%, 90% { transform: translate3d(-2px, 0, 0); }
          20%, 80% { transform: translate3d(4px, 0, 0); }
          30%, 50%, 70% { transform: translate3d(-6px, 0, 0); }
          40%, 60% { transform: translate3d(6px, 0, 0); }
        }

        .decoy-auth-badge {
          display: inline-flex;
          align-items: center;
          gap: 0.45rem;
          padding: 0.28rem 0.75rem;
          border-radius: 999px;
          background: rgba(30, 41, 59, 0.7);
          border: 1px solid rgba(148, 163, 184, 0.2);
          font-size: 0.73rem;
          font-weight: 500;
          color: #94a3b8;
          margin-bottom: 1.35rem;
          letter-spacing: 0.02em;
        }

        .decoy-auth-badge__dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #10b981;
          box-shadow: 0 0 8px rgba(16, 185, 129, 0.7);
        }

        .decoy-auth-icon-wrap {
          width: 56px;
          height: 56px;
          margin: 0 auto 1.15rem;
          border-radius: 16px;
          background: linear-gradient(135deg, rgba(59, 130, 246, 0.18), rgba(99, 102, 241, 0.08));
          border: 1px solid rgba(59, 130, 246, 0.3);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #60a5fa;
          box-shadow: 0 8px 24px -4px rgba(59, 130, 246, 0.35);
        }

        .decoy-auth-icon {
          width: 28px;
          height: 28px;
        }

        .decoy-auth-title {
          font-size: 1.35rem;
          font-weight: 700;
          letter-spacing: -0.015em;
          margin: 0 0 0.45rem;
          color: #f8fafc;
        }

        .decoy-auth-subtitle {
          font-size: 0.84rem;
          line-height: 1.45;
          color: #94a3b8;
          margin: 0 0 1.65rem;
        }

        .decoy-auth-form {
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }

        .decoy-auth-field {
          position: relative;
        }

        .decoy-auth-input {
          width: 100%;
          box-sizing: border-box;
          padding: 0.85rem 1rem;
          font-size: 1.15rem;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
          letter-spacing: 0.18em;
          text-align: center;
          color: #f1f5f9;
          background: rgba(15, 23, 42, 0.85);
          border: 1.5px solid rgba(148, 163, 184, 0.24);
          border-radius: 12px;
          outline: none;
          transition: all 0.2s ease;
        }

        .decoy-auth-input:focus {
          border-color: #3b82f6;
          box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.22);
          background: rgba(15, 23, 42, 0.95);
        }

        .decoy-auth-input--error {
          border-color: #ef4444;
          box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.18);
        }

        .decoy-auth-input::placeholder {
          color: #475569;
          letter-spacing: 0.25em;
        }

        .decoy-auth-error {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0.45rem;
          font-size: 0.81rem;
          color: #f87171;
          background: rgba(239, 68, 68, 0.12);
          border: 1px solid rgba(239, 68, 68, 0.25);
          padding: 0.55rem 0.85rem;
          border-radius: 10px;
          line-height: 1.35;
          text-align: left;
        }

        .decoy-auth-submit {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          padding: 0.82rem 1.25rem;
          font-size: 0.95rem;
          font-weight: 600;
          color: #ffffff;
          background: linear-gradient(135deg, #2563eb, #1d4ed8);
          border: none;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s ease;
          box-shadow: 0 6px 18px rgba(37, 99, 235, 0.35);
        }

        .decoy-auth-submit:hover:not(:disabled) {
          background: linear-gradient(135deg, #3b82f6, #2563eb);
          box-shadow: 0 8px 24px rgba(37, 99, 235, 0.45);
          transform: translateY(-1px);
        }

        .decoy-auth-submit:active:not(:disabled) {
          transform: translateY(0);
        }

        .decoy-auth-submit:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }

        .decoy-auth-spinner-wrap {
          display: inline-flex;
          align-items: center;
          gap: 0.55rem;
        }

        .decoy-auth-spinner {
          width: 16px;
          height: 16px;
          border: 2px solid rgba(255, 255, 255, 0.3);
          border-top-color: #ffffff;
          border-radius: 50%;
          animation: decoy-spin 0.8s linear infinite;
        }

        @keyframes decoy-spin {
          to { transform: rotate(360deg); }
        }

        .decoy-auth-footer-note {
          margin-top: 1.5rem;
          font-size: 0.72rem;
          color: #64748b;
          line-height: 1.4;
        }
      `}</style>
    </div>
  );
}
