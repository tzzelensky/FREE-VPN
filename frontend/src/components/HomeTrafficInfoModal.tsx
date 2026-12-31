import { formatTrafficAmount } from "../dashboardStats";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { useAdminI18n } from "../i18n/adminI18n";

type Props = {
  total: number;
  up: number;
  down: number;
  onClose: () => void;
};

export default function HomeTrafficInfoModal({ total, up, down, onClose }: Props) {
  const { t } = useAdminI18n();
  return (
    <AdminModalBackdrop className="home-stats-modal-backdrop" onClose={onClose}>
      <div
        className="modal card home-stats-modal home-stats-modal--traffic"
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-traffic-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="home-stats-modal__head">
          <div className="home-stats-modal__head-text">
            <div className="home-stats-modal__eyebrow">
              <span className="home-stats-modal__traffic-dot" aria-hidden />
              {t("Сводка")}
            </div>
            <h3 id="home-traffic-modal-title">{t("Как считается трафик")}</h3>
            <p className="home-stats-modal__sub">
              {t("Цифра на главной — сумма счётчиков клиентов, снятых с VPN-серверов.")}
            </p>
          </div>
          <div className="home-stats-modal__count" aria-label={t("Всего {amount}", { amount: formatTrafficAmount(total) })}>
            {formatTrafficAmount(total)}
          </div>
        </div>

        <div className="home-stats-modal__body home-traffic-modal__body">
          <div className="home-traffic-modal__totals" style={{ ["--row-i" as string]: 0 }}>
            <div className="home-traffic-modal__stat">
              <span className="home-traffic-modal__stat-label">{t("Всего")}</span>
              <span className="home-traffic-modal__stat-value">{formatTrafficAmount(total)}</span>
            </div>
            <div className="home-traffic-modal__stat home-traffic-modal__stat--up">
              <span className="home-traffic-modal__stat-label">↑ Upload</span>
              <span className="home-traffic-modal__stat-value">{formatTrafficAmount(up)}</span>
            </div>
            <div className="home-traffic-modal__stat home-traffic-modal__stat--down">
              <span className="home-traffic-modal__stat-label">↓ Download</span>
              <span className="home-traffic-modal__stat-value">{formatTrafficAmount(down)}</span>
            </div>
          </div>

          <ul className="home-traffic-modal__points">
            <li style={{ ["--row-i" as string]: 1 }}>
              <strong>{t("Только с серверов.")}</strong>{" "}
              {t("Учитывается трафик с развёрнутых VPN-узлов (Xray / Hysteria), которые панель опрашивает при синхронизации статистики.")}
            </li>
            <li style={{ ["--row-i" as string]: 2 }}>
              <strong>{t("По клиентам.")}</strong>{" "}
              {t("У каждого клиента есть счётчики входящего и исходящего трафика. На главной — их сумма по всем клиентам.")}
            </li>
            <li style={{ ["--row-i" as string]: 3 }}>
              <strong>{t("Агрегация по узлам.")}</strong>{" "}
              {t("Если клиент ходил на несколько серверов, байты с узлов складываются в один счётчик пользователя.")}
            </li>
            <li style={{ ["--row-i" as string]: 4 }}>
              <strong>{t("Не входит.")}</strong>{" "}
              {t("Telegram-прокси, сайты панели и прочий трафик вне VPN-нод в эту цифру не попадают.")}
            </li>
            <li style={{ ["--row-i" as string]: 5 }}>
              <strong>{t("Обновление.")}</strong>{" "}
              {t("Значения обновляются при sync статистики с серверов (топбар / фоновая синхронизация), а не в реальном времени посекундно.")}
            </li>
          </ul>
        </div>

        <div className="home-stats-modal__footer">
          <span />
          <button type="button" className="ghost" onClick={onClose}>
            {t("Закрыть")}
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
