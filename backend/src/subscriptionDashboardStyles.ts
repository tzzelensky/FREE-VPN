export const SUBSCRIPTION_DASHBOARD_CSS = `
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-tap-highlight-color: transparent;
    }

    :root {
      --bg: #0b0819;
      --bg-gradient: radial-gradient(circle at 18% 22%, rgba(99, 102, 241, 0.28) 0%, transparent 45%),
                     radial-gradient(circle at 82% 26%, rgba(236, 72, 153, 0.22) 0%, transparent 50%),
                     radial-gradient(circle at 50% 88%, rgba(16, 185, 129, 0.16) 0%, transparent 55%);
      --card-bg: rgba(255, 255, 255, 0.05);
      --card-inner: rgba(255, 255, 255, 0.04);
      --border: rgba(255, 255, 255, 0.12);
      --border-subtle: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(168, 85, 247, 0.4);
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --text-soft: #cbd5e1;
      --accent-grad: linear-gradient(135deg, #a855f7, #6366f1);
      --accent-shadow: rgba(168, 85, 247, 0.35);
      --pill-bg: rgba(255, 255, 255, 0.08);
      --status-active-bg: rgba(16, 185, 129, 0.15);
      --status-active-border: rgba(16, 185, 129, 0.35);
      --status-active-text: #34d399;
      --status-expired-bg: rgba(239, 68, 68, 0.15);
      --status-expired-border: rgba(239, 68, 68, 0.35);
      --status-expired-text: #f87171;
      --input-bg: rgba(0, 0, 0, 0.32);
      --qr-card-bg: rgba(255, 255, 255, 0.04);
      --qr-wrapper-bg: #ffffff;
      --qr-shadow: 0 16px 36px rgba(0, 0, 0, 0.4);
    }

    html[data-theme="light"] {
      --bg: #f4f3fb;
      --bg-gradient: radial-gradient(circle at 18% 22%, rgba(129, 140, 248, 0.22) 0%, transparent 45%),
                     radial-gradient(circle at 82% 26%, rgba(244, 114, 182, 0.18) 0%, transparent 50%),
                     radial-gradient(circle at 50% 88%, rgba(52, 211, 153, 0.14) 0%, transparent 55%);
      --card-bg: rgba(255, 255, 255, 0.72);
      --card-inner: rgba(255, 255, 255, 0.82);
      --border: rgba(168, 85, 247, 0.22);
      --border-subtle: rgba(168, 85, 247, 0.14);
      --border-hover: rgba(147, 51, 234, 0.45);
      --text: #0f172a;
      --text-muted: #64748b;
      --text-soft: #475569;
      --accent-grad: linear-gradient(135deg, #9333ea, #4f46e5);
      --accent-shadow: rgba(147, 51, 234, 0.25);
      --pill-bg: rgba(255, 255, 255, 0.85);
      --status-active-bg: rgba(16, 185, 129, 0.12);
      --status-active-border: rgba(16, 185, 129, 0.4);
      --status-active-text: #059669;
      --status-expired-bg: rgba(239, 68, 68, 0.12);
      --status-expired-border: rgba(239, 68, 68, 0.4);
      --status-expired-text: #dc2626;
      --input-bg: rgba(255, 255, 255, 0.9);
      --qr-card-bg: rgba(255, 255, 255, 0.8);
      --qr-wrapper-bg: #ffffff;
      --qr-shadow: 0 16px 36px rgba(168, 85, 247, 0.15);
    }

    body {
      min-height: 100vh;
      background-color: var(--bg);
      background-image: var(--bg-gradient);
      background-attachment: fixed;
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.5;
      padding: 32px 16px;
      margin: 0;
      box-sizing: border-box;
      transition: background-color 0.3s ease, color 0.3s ease;
      overflow-x: hidden;
      position: relative;
    }

    /* DYNAMIC AURORA & FLOATING PLAYING LINES */
    .bg-scene {
      position: fixed;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
      z-index: 0;
    }

    .aurora-orb {
      position: absolute;
      border-radius: 50%;
      filter: blur(80px);
      opacity: 0.42;
      will-change: transform, opacity;
      pointer-events: none;
    }

    html[data-theme="light"] .aurora-orb {
      opacity: 0.32;
      filter: blur(95px);
    }

    .orb-1 {
      width: 520px;
      height: 520px;
      top: -100px;
      left: -80px;
      background: radial-gradient(circle, #7c3aed 0%, rgba(124, 58, 237, 0) 70%);
      animation: float-orb-1 18s ease-in-out infinite alternate;
    }

    .orb-2 {
      width: 580px;
      height: 580px;
      top: 15%;
      right: -120px;
      background: radial-gradient(circle, #ec4899 0%, rgba(236, 72, 153, 0) 70%);
      animation: float-orb-2 22s ease-in-out infinite alternate;
    }

    .orb-3 {
      width: 500px;
      height: 500px;
      bottom: -100px;
      left: 20%;
      background: radial-gradient(circle, #3b82f6 0%, rgba(59, 130, 246, 0) 70%);
      animation: float-orb-3 26s ease-in-out infinite alternate;
    }

    @keyframes float-orb-1 {
      0% { transform: translate(0, 0) scale(1); }
      50% { transform: translate(60px, 80px) scale(1.12); }
      100% { transform: translate(-30px, 120px) scale(0.95); }
    }

    @keyframes float-orb-2 {
      0% { transform: translate(0, 0) scale(1); }
      50% { transform: translate(-80px, 60px) scale(1.08); }
      100% { transform: translate(-40px, -60px) scale(0.92); }
    }

    @keyframes float-orb-3 {
      0% { transform: translate(0, 0) scale(1); }
      50% { transform: translate(80px, -70px) scale(1.15); }
      100% { transform: translate(-50px, -40px) scale(0.9); }
    }

    .bg-lines {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0.38;
      pointer-events: none;
    }

    html[data-theme="light"] .bg-lines {
      opacity: 0.24;
    }

    .wave-line {
      will-change: transform, opacity;
    }

    .wave-1 {
      animation: float-wave-1 16s ease-in-out infinite alternate;
      filter: drop-shadow(0 0 12px rgba(139, 92, 246, 0.45));
    }

    .wave-2 {
      animation: float-wave-2 20s ease-in-out infinite alternate;
      filter: drop-shadow(0 0 10px rgba(6, 182, 212, 0.4));
    }

    .wave-3 {
      animation: float-wave-3 24s ease-in-out infinite alternate;
      filter: drop-shadow(0 0 8px rgba(236, 72, 153, 0.35));
    }

    @keyframes float-wave-1 {
      0% { transform: translateY(0) rotate(0deg); }
      50% { transform: translateY(35px) rotate(1deg); }
      100% { transform: translateY(-25px) rotate(-1deg); }
    }

    @keyframes float-wave-2 {
      0% { transform: translateY(0) rotate(0deg); }
      50% { transform: translateY(-30px) rotate(-1.5deg); }
      100% { transform: translateY(25px) rotate(1deg); }
    }

    @keyframes float-wave-3 {
      0% { stroke-dashoffset: 0; transform: translateY(0); }
      100% { stroke-dashoffset: 240; transform: translateY(20px); }
    }

    .dashboard-container {
      width: 100%;
      max-width: 900px;
      margin: 0 auto;
      box-sizing: border-box;
      position: relative;
      z-index: 1;
    }

    /* TOP BAR */
    .top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      padding: 0 4px;
      gap: 12px;
    }

    .brand-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .brand-icon {
      width: 38px;
      height: 38px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 8px 20px var(--accent-shadow);
    }

    .brand-text-col {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .brand-name {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.02em;
      background: var(--accent-grad);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      white-space: nowrap;
    }

    .brand-sub {
      font-size: 12px;
      color: var(--text-muted);
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .theme-toggle-btn {
      background: var(--pill-bg);
      border: 1px solid var(--border);
      color: var(--text);
      border-radius: 100px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      transition: all 0.2s ease;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
      flex-shrink: 0;
    }

    .theme-toggle-btn:hover {
      border-color: var(--border-hover);
      transform: translateY(-1px);
    }

    /* DESKTOP 2-COLUMN GRID */
    .dashboard-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
      gap: 24px;
      align-items: stretch;
      width: 100%;
      box-sizing: border-box;
    }

    @media (max-width: 820px) {
      .dashboard-grid {
        grid-template-columns: minmax(0, 1fr);
        gap: 16px;
      }
    }

    /* GLASS CARD BASE */
    .glass-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 28px;
      padding: 24px;
      backdrop-filter: blur(28px);
      -webkit-backdrop-filter: blur(28px);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.12);
      position: relative;
      overflow: hidden;
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
    }

    @media (max-width: 540px) {
      .glass-card {
        padding: 20px 16px;
        border-radius: 22px;
      }
    }

    /* USER INFO HEADER */
    .user-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
      gap: 10px;
      min-width: 0;
    }

    .user-title {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: var(--text);
      margin-bottom: 2px;
      word-break: break-word;
    }

    .user-subtitle {
      font-size: 13px;
      color: var(--text-muted);
    }

    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 100px;
      font-size: 12px;
      font-weight: 700;
      flex-shrink: 0;
    }

    .status-badge.active {
      background: var(--status-active-bg);
      border: 1px solid var(--status-active-border);
      color: var(--status-active-text);
    }

    .status-badge.expired {
      background: var(--status-expired-bg);
      border: 1px solid var(--status-expired-border);
      color: var(--status-expired-text);
    }

    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
      box-shadow: 0 0 8px currentColor;
    }

    /* METRICS ROW */
    .metrics-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 12px;
      margin-bottom: 20px;
      width: 100%;
      box-sizing: border-box;
    }

    @media (max-width: 520px) {
      .metrics-row {
        grid-template-columns: minmax(0, 1fr);
      }
    }

    .metric-box {
      background: var(--card-inner);
      border: 1px solid var(--border-subtle);
      border-radius: 20px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
      min-width: 0;
    }

    .metric-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }

    .metric-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    .metric-value {
      font-size: clamp(20px, 4vw, 24px);
      font-weight: 800;
      color: var(--text);
      letter-spacing: -0.02em;
      margin-bottom: 4px;
      word-break: break-word;
    }

    .metric-sub {
      font-size: 12px;
      color: var(--text-muted);
      line-height: 1.35;
    }

    /* AURORA PROGRESS BAR */
    .aurora-progress-track {
      width: 100%;
      height: 7px;
      background: rgba(255, 255, 255, 0.1);
      border-radius: 10px;
      overflow: hidden;
      margin-top: 10px;
      position: relative;
    }

    html[data-theme="light"] .aurora-progress-track {
      background: rgba(0, 0, 0, 0.08);
    }

    .aurora-progress-bar {
      height: 100%;
      border-radius: 10px;
      background: linear-gradient(90deg, #818cf8, #c084fc, #f472b6);
      transition: width 0.6s cubic-bezier(0.4, 0, 0.2, 1);
    }

    /* SUBSCRIPTION LINK SECTION */
    .sub-section-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      margin-bottom: 10px;
    }

    /* ICON-ALIGNED LINK ROW */
    .sub-link-row {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 20px;
      width: 100%;
      box-sizing: border-box;
    }

    .sub-url-box {
      flex: 1 1 0;
      min-width: 0;
      background: var(--input-bg);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 12px 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: var(--text-soft);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      user-select: all;
      cursor: pointer;
      box-sizing: border-box;
    }

    .btn-copy-icon {
      width: 44px;
      height: 44px;
      flex: 0 0 44px;
      background: var(--accent-grad);
      border: none;
      border-radius: 16px;
      color: #ffffff;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 8px 20px var(--accent-shadow);
      transition: all 0.2s ease;
      position: relative;
      box-sizing: border-box;
    }

    .btn-copy-icon:hover {
      transform: translateY(-2px);
      box-shadow: 0 12px 24px var(--accent-shadow);
    }

    .btn-copy-icon:active {
      transform: translateY(0) scale(0.96);
    }

    .btn-copy-icon.copied {
      background: #10b981;
      box-shadow: 0 8px 20px rgba(16, 185, 129, 0.4);
    }

    /* CLIENT LAUNCH BUTTONS */
    .clients-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 10px;
      width: 100%;
      box-sizing: border-box;
    }

    @media (max-width: 500px) {
      .clients-grid {
        grid-template-columns: minmax(0, 1fr);
      }
    }

    .btn-client {
      display: flex;
      align-items: center;
      gap: 12px;
      background: var(--card-inner);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 13px 16px;
      text-decoration: none;
      color: var(--text);
      font-size: 14px;
      font-weight: 700;
      transition: all 0.2s ease;
      cursor: pointer;
    }

    .btn-client:hover {
      border-color: var(--border-hover);
      transform: translateY(-2px);
      background: rgba(255, 255, 255, 0.08);
    }

    html[data-theme="light"] .btn-client:hover {
      background: rgba(255, 255, 255, 0.95);
    }

    .btn-client-logo {
      width: 36px;
      height: 36px;
      border-radius: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .btn-client-logo.happ {
      background: #1f1f2e;
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #ffffff;
    }

    .btn-client-logo.happ svg {
      width: 20px;
      height: 24px;
    }

    .btn-client-logo.incy {
      background: linear-gradient(135deg, #054823 0%, #032b15 100%);
      border: 1px solid #2fc057;
      color: #34d399;
      font-size: 11px;
      font-weight: 900;
      letter-spacing: 0.05em;
    }

    .btn-client-info {
      display: flex;
      flex-direction: column;
      text-align: left;
    }

    .btn-client-title {
      font-size: 14px;
      font-weight: 700;
    }

    .btn-client-desc {
      font-size: 11px;
      color: var(--text-muted);
      font-weight: 500;
    }

    /* RIGHT COLUMN: QR & GUIDE */
    .qr-card-content {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      height: 100%;
      justify-content: flex-start;
      gap: 16px;
      box-sizing: border-box;
    }

    .qr-header {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .qr-title {
      font-size: 17px;
      font-weight: 800;
      color: var(--text);
    }

    .qr-desc {
      font-size: 12.5px;
      color: var(--text-muted);
      line-height: 1.4;
    }

    .qr-code-wrapper {
      background: var(--qr-wrapper-bg);
      border-radius: 24px;
      padding: 16px;
      box-shadow: var(--qr-shadow), 0 0 35px rgba(139, 92, 246, 0.18);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      position: relative;
      cursor: zoom-in;
      transition: transform 0.25s ease, box-shadow 0.25s ease;
      user-select: none;
    }

    .qr-code-wrapper:hover {
      transform: scale(1.025);
      box-shadow: var(--qr-shadow), 0 0 45px rgba(139, 92, 246, 0.28);
    }

    .qr-code-wrapper svg {
      display: block;
      width: 250px;
      height: 250px;
      border-radius: 12px;
    }

    @media (max-width: 820px) {
      .qr-code-wrapper svg {
        width: min(210px, 62vw);
        height: min(210px, 62vw);
      }
    }

    /* GUIDE STEPS */
    .guide-steps {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 11px;
      text-align: left;
      background: var(--card-inner);
      border: 1px solid var(--border-subtle);
      border-radius: 20px;
      padding: 15px 18px;
      box-sizing: border-box;
      margin-top: 4px;
    }

    .guide-step {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 12.5px;
      color: var(--text-soft);
      line-height: 1.4;
    }

    .step-num {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--pill-bg);
      border: 1px solid var(--border);
      color: #a855f7;
      font-weight: 800;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
    }

    /* DISCREET SUPPORT LINK */
    .support-hint-block {
      margin-top: 10px;
      padding: 4px 0 2px;
      text-align: center;
      width: 100%;
    }

    .support-discreet-link {
      font-size: 12px;
      color: var(--text-muted);
      text-decoration: none;
      cursor: pointer;
      display: inline-block;
      transition: color 0.2s ease, opacity 0.2s ease;
      opacity: 0.75;
      font-weight: 400;
      letter-spacing: -0.01em;
      background: transparent;
      border: none;
      padding: 0;
    }

    .support-discreet-link:hover {
      color: var(--text);
      opacity: 1;
      text-decoration: underline;
    }

    /* QR ZOOM MODAL */
    .qr-modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(8, 6, 18, 0.78);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      z-index: 99999;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.3s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.3s;
    }

    html[data-theme="light"] .qr-modal-backdrop {
      background: rgba(15, 23, 42, 0.45);
    }

    .qr-modal-backdrop.open {
      opacity: 1;
      visibility: visible;
    }

    .qr-modal-dialog {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 32px;
      padding: 32px 28px 24px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6), 0 0 60px rgba(139, 92, 246, 0.25);
      max-width: 480px;
      width: 100%;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      position: relative;
      transform: scale(0.85) translateY(24px);
      transition: transform 0.32s cubic-bezier(0.18, 0.89, 0.32, 1.28), opacity 0.3s ease;
      opacity: 0;
    }

    .qr-modal-backdrop.open .qr-modal-dialog {
      transform: scale(1) translateY(0);
      opacity: 1;
    }

    .qr-modal-close {
      position: absolute;
      top: 18px;
      right: 18px;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: var(--pill-bg);
      border: 1px solid var(--border);
      color: var(--text-muted);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.2s ease;
    }

    .qr-modal-close:hover {
      color: var(--text);
      border-color: var(--border-hover);
      transform: rotate(90deg) scale(1.08);
    }

    .qr-modal-header {
      margin-bottom: 20px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 0 20px;
    }

    .qr-modal-title {
      font-size: 20px;
      font-weight: 800;
      color: var(--text);
      letter-spacing: -0.02em;
    }

    .qr-modal-sub {
      font-size: 13px;
      color: var(--text-muted);
      line-height: 1.4;
    }

    .qr-modal-code-wrapper {
      background: #ffffff;
      border-radius: 26px;
      padding: 20px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.35), 0 0 35px rgba(139, 92, 246, 0.2);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 20px;
    }

    .qr-modal-code-wrapper svg {
      display: block;
      width: 340px;
      height: 340px;
      border-radius: 12px;
    }

    @media (max-width: 520px) {
      .qr-modal-code-wrapper svg {
        width: min(280px, 70vw);
        height: min(280px, 70vw);
      }
    }

    .qr-modal-hint {
      font-size: 11.5px;
      color: var(--text-muted);
      opacity: 0.7;
    }

    /* TOAST NOTIFICATION */
    .toast-pill {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%) translateY(80px);
      background: rgba(16, 185, 129, 0.95);
      color: #ffffff;
      padding: 10px 22px;
      border-radius: 100px;
      font-size: 13px;
      font-weight: 700;
      backdrop-filter: blur(12px);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
      pointer-events: none;
      transition: transform 0.3s cubic-bezier(0.18, 0.89, 0.32, 1.28), opacity 0.3s ease;
      opacity: 0;
      z-index: 9999;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .toast-pill.show {
      transform: translateX(-50%) translateY(0);
      opacity: 1;
    }
`;
