import PrimaryButton from "../components/PrimaryButton";
import Card from "../components/Card";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

export default function SupportTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const {
    supportText,
    setSupportText,
    supportPhotos,
    setSupportPhotos,
    supportBusy,
    submitSupportAppeal,
    setTab,
    previewMode,
  } = ctrl;

  return (
    <div className="mn-support">
      <Card className="mn-support__card">
        <span className="mn-invite__kicker">{t("Поддержка")}</span>
        <h2 className="mn-title">{t("Сообщить о проблеме")}</h2>
        <p className="mn-support__lead">{t("Опишите, что случилось. При необходимости приложите фото — до пяти штук.")}</p>
        <textarea
          className="mn-input mn-textarea"
          rows={6}
          value={supportText}
          onChange={(e) => setSupportText(e.target.value)}
          placeholder={t("Что произошло?")}
          maxLength={8000}
          disabled={supportBusy}
        />
        <label className="mn-upload__btn mn-file-label">
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            disabled={supportBusy || supportPhotos.length >= 5}
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              setSupportPhotos((prev) => [...prev, ...list].slice(0, 5));
              e.target.value = "";
            }}
          />
          {t("Приложить фото")}
        </label>
        <p className="mn-muted">{supportPhotos.length ? t("Выбрано файлов: {count}", { count: supportPhotos.length }) : t("Фото не выбраны")}</p>
        {supportPhotos.length > 0 ? (
          <ul className="mn-support__files">
            {supportPhotos.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span>{f.name}</span>
                <button
                  type="button"
                  disabled={supportBusy}
                  onClick={() => setSupportPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                >
                  {t("убрать")}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <PrimaryButton
          fullWidth
          disabled={supportBusy || previewMode}
          onClick={() => void submitSupportAppeal()}
          style={{ marginTop: "0.85rem" }}
        >
          {previewMode ? t("Превью — отправка отключена") : supportBusy ? t("Отправка…") : t("Отправить")}
        </PrimaryButton>
        <button type="button" className="mn-support__cancel" disabled={supportBusy} onClick={() => setTab("more")}>
          {t("Назад")}
        </button>
      </Card>
    </div>
  );
}
