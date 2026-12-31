function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type BridgeAppKind = "happ" | "incy";

/**
 * https-мост для импорта подписки в клиентское приложение (Happ / INCY) из Telegram WebApp
 * (`openLink` принимает только http/https, а кастомная схема `happ://` / `incy://` требует внешнего перехода).
 */
export function renderAppOpenBridgePage(app: BridgeAppKind, subUrl: string): string {
  const cleanUrl = String(subUrl ?? "").trim();
  const isIncy = app === "incy";
  const schemePrefix = isIncy ? "incy" : "happ";
  const scheme = cleanUrl ? `${schemePrefix}://add/${cleanUrl}` : `${schemePrefix}://`;
  const jsonUrl = JSON.stringify(cleanUrl).replace(/</g, "\\u003c");
  const jsonScheme = JSON.stringify(scheme).replace(/</g, "\\u003c");

  const title = isIncy ? "Подключение в INCY" : "Подключение в Happ";
  const heading = isIncy ? "Открываем INCY…" : "Открываем Happ…";
  const description = isIncy
    ? "Подписка автоматически импортируется в приложение INCY."
    : "Подписка автоматически импортируется в приложение Happ.";
  const openBtnText = isIncy ? "Открыть в приложении INCY" : "Открыть в приложении Happ";
  const downloadHref = isIncy ? "https://incy.cc/" : "https://happ.su/";
  const downloadText = isIncy ? "Скачать приложение INCY (incy.cc)" : "Скачать приложение Happ";

  const styles = isIncy
    ? `
    body { background-color: #0b100c; }
    .card {
      background: linear-gradient(180deg, #0d1e14 0%, #060b08 100%);
      border: 1.5px solid rgba(47, 192, 87, 0.4);
      padding: 2.2rem 1.6rem;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6), 0 0 20px rgba(47, 192, 87, 0.15);
    }
    .logo-wrap { margin: 0 auto 1.4rem; display: inline-block; }
    .logo-title {
      font-size: 2rem; font-weight: 900; letter-spacing: 0.05em;
      background: linear-gradient(90deg, #27cc63 0%, #3ece5d 40%, #6cd255 70%, #a0d84f 100%);
      -webkit-background-clip: text; -webkit-text-fill-color: transparent; display: inline-block;
    }
    h1 { font-weight: 800; }
    p { color: #94a3b8; }
    .btn { height: 48px; font-weight: 700; transition: all 0.2s ease; }
    .btn-primary {
      background: linear-gradient(180deg, #054823 0%, #032b15 45%, #070e0a 100%);
      border: 1.5px solid #2fc057; color: #ffffff;
      box-shadow: 0 4px 16px rgba(47, 192, 87, 0.3);
    }
    .btn-primary:hover { box-shadow: 0 6px 20px rgba(47, 192, 87, 0.5); }
    .btn-ghost { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.15); color: #e2e8f0; }
    .btn-link { color: #94a3b8; }
    .btn-link:hover { color: #a0d84f; }`
    : `
    body { background-color: #191b1f; }
    .card {
      background: #23262d;
      border: 1px solid rgba(255, 255, 255, 0.1);
      padding: 2rem 1.5rem;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);
    }
    .logo-wrap {
      width: 68px; height: 68px; margin: 0 auto 1.25rem; background: #2b2b2b;
      border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 18px;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    .logo-wrap svg { width: 32px; height: 39px; }
    h1 { font-weight: 700; }
    p { color: #9ca3af; }
    .btn { display: inline-flex; padding: 0.85rem 1rem; font-weight: 600; transition: all 0.15s ease; }
    .btn-primary {
      background: #2b2b2b; color: #ffffff; border: 1px solid rgba(255, 255, 255, 0.2);
      box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    }
    .btn-primary:hover { background: #363636; border-color: rgba(255, 255, 255, 0.3); }
    .btn-ghost { background: rgba(255, 255, 255, 0.06); color: #e5e7eb; border: 1px solid rgba(255, 255, 255, 0.08); }
    .btn-link { color: #9ca3af; }
    .btn-link:hover { color: #ffffff; }`;

  const logoHtml = isIncy
    ? `<div class="logo-title">INCY</div>`
    : `<svg viewBox="0 0 32 39" fill="none">
        <path d="M12.2983 4.41131L1.79344 14.9383L4.19455 0H13.1987L12.2983 4.41131Z" fill="#ffffff"/>
        <path d="M13.5989 4.81234L3.09405 15.3393L0 34.5887L10.5048 24.0617L10.7305 22.6581H12.0982L18.7012 16.0411H11.794L13.5989 4.81234Z" fill="#ffffff"/>
        <path d="M18.4011 34.1877L28.906 23.6607L32 4.41131L21.4952 14.9383L21.2695 16.3419H19.9018L13.2988 22.9589H20.206L18.4011 34.1877Z" fill="#ffffff"/>
        <path d="M30.3066 4.41131L19.8018 14.9383L22.2029 0H31.207L30.3066 4.41131Z" fill="#ffffff"/>
        <path d="M1.59335 34.5887L12.0982 24.0617L9.69709 39H0.692936L1.59335 34.5887Z" fill="#ffffff"/>
        <path d="M19.6017 34.5887L30.1065 24.0617L27.7054 39H18.7012L19.6017 34.5887Z" fill="#ffffff"/>
      </svg>`;

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      color: #f3f4f6;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.25rem;
    }
    .card {
      width: 100%;
      max-width: 420px;
      border-radius: 24px;
      text-align: center;
    }
    h1 { font-size: 1.35rem; margin-bottom: 0.5rem; color: #ffffff; }
    p { font-size: 0.92rem; line-height: 1.45; margin-bottom: 1.5rem; }
    .btn-stack { display: flex; flex-direction: column; gap: 0.75rem; }
    .btn {
      display: flex; align-items: center; justify-content: center; gap: 0.5rem;
      width: 100%; border-radius: 14px; font-size: 0.95rem; text-decoration: none; cursor: pointer; border: none;
    }
    .btn-ghost:hover { background: rgba(255, 255, 255, 0.1); }
    .btn-link { background: transparent; font-size: 0.85rem; padding: 0.5rem; }
    .toast { display: none; margin-top: 0.75rem; font-size: 0.82rem; color: #34d399; font-weight: 600; }
    ${styles}
  </style>
</head>
<body>
  <div class="card">
    <div class="logo-wrap">${logoHtml}</div>
    <h1>${heading}</h1>
    <p>${description}</p>
    <div class="btn-stack">
      <a id="openBtn" class="btn btn-primary" href="${esc(scheme)}">${openBtnText}</a>
      <button type="button" id="copyBtn" class="btn btn-ghost">Скопировать ссылку</button>
      <a class="btn btn-link" href="${downloadHref}" target="_blank" rel="noopener">${downloadText}</a>
    </div>
    <div id="toast" class="toast">Ссылка скопирована в буфер обмена!</div>
  </div>

  <script>
    (function() {
      var subUrl = ${jsonUrl};
      var appScheme = ${jsonScheme};

      if (appScheme && appScheme !== ${JSON.stringify(`${schemePrefix}://`)}) {
        try {
          window.location.href = appScheme;
        } catch (e) {}
      }

      var copyBtn = document.getElementById('copyBtn');
      var toast = document.getElementById('toast');
      if (copyBtn && subUrl) {
        copyBtn.addEventListener('click', function() {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(subUrl).then(showToast).catch(function() {
              fallbackCopy(subUrl);
            });
          } else {
            fallbackCopy(subUrl);
          }
        });
      }

      function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try {
          document.execCommand('copy');
          showToast();
        } catch (e) {}
        document.body.removeChild(ta);
      }

      function showToast() {
        if (!toast) return;
        toast.style.display = 'block';
        setTimeout(function() {
          toast.style.display = 'none';
        }, 2200);
      }
    })();
  </script>
</body>
</html>`;
}
