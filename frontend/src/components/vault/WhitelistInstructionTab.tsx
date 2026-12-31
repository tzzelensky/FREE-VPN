import { useState, type Dispatch, type SetStateAction } from "react";
import {
  deleteWhitelistInstructionPhoto,
  patchWhitelistInstructionSettings,
  testWhitelistInstruction,
  uploadWhitelistInstructionPhoto,
  type WhitelistVaultOverviewDto,
  type WhitelistVaultSettingsDto,
} from "../../api";

type InstructionForm = WhitelistVaultSettingsDto["instruction"];

type Props = {
  setData: Dispatch<SetStateAction<WhitelistVaultOverviewDto | null>>;
  instructionForm: InstructionForm;
  setInstructionForm: Dispatch<SetStateAction<InstructionForm | null>>;
  busy: boolean;
  runBusy: (fn: () => Promise<void>) => Promise<void>;
  showToast: (type: "ok" | "err", text: string) => void;
};

export default function WhitelistInstructionTab({
  setData,
  instructionForm,
  setInstructionForm,
  busy,
  runBusy,
  showToast,
}: Props) {
  const [testAdminChatId, setTestAdminChatId] = useState("");

  return (
    <div className="vault-instruction-studio">
      <div className="vault-studio-grid">
        {/* Column 1: Instruction Editor */}
        <div className="vault-card-section">
          <h2 className="vault-section-title">Инструкция по обновлению подписки</h2>
          <p className="vault-hint" style={{ margin: 0 }}>
            Это сообщение отправляется пользователю в Telegram сразу после успешной покупки белых списков.
          </p>

          <label className="field">
            <span style={{ fontWeight: 600 }}>Заголовок сообщения</span>
            <input
              className="input"
              value={instructionForm.title}
              onChange={(e) =>
                setInstructionForm((p) => (p ? { ...p, title: e.target.value } : p))
              }
              placeholder="Например: Как обновить подписку и включить БС"
            />
          </label>

          <label className="field">
            <span style={{ fontWeight: 600 }}>Текст инструкции</span>
            <textarea
              className="input"
              rows={8}
              value={instructionForm.text}
              onChange={(e) =>
                setInstructionForm((p) => (p ? { ...p, text: e.target.value } : p))
              }
              placeholder="Пошаговые шаги для Happ, v2rayN или Shadowrocket…"
            />
          </label>

          {/* Photo uploader */}
          <div className="field">
            <span style={{ fontWeight: 600, display: "block", marginBottom: "0.45rem" }}>
              Изображение инструкции
            </span>

            {instructionForm.photo_path ? (
              <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
                <div className="vault-photo-preview-wrap">
                  <img
                    src={instructionForm.photo_path}
                    alt="Инструкция"
                    className="vault-photo-preview-img"
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <label className="btn ghost" style={{ cursor: "pointer" }}>
                    Заменить фото
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const r = new FileReader();
                        r.onload = () => {
                          void runBusy(async () => {
                            const updated = await uploadWhitelistInstructionPhoto(
                              String(r.result ?? ""),
                            );
                            setData(updated);
                            setInstructionForm(updated.settings.instruction);
                            showToast("ok", "Фото загружено");
                          });
                        };
                        r.readAsDataURL(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() =>
                      void runBusy(async () => {
                        const updated = await deleteWhitelistInstructionPhoto();
                        setData(updated);
                        setInstructionForm(updated.settings.instruction);
                        showToast("ok", "Фото удалено");
                      })
                    }
                  >
                    Удалить фото
                  </button>
                </div>
              </div>
            ) : (
              <label className="vault-photo-upload-zone">
                <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="3" width="18" height="18" rx="4" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
                <strong style={{ fontSize: "0.95rem" }}>Нажмите, чтобы загрузить скриншот</strong>
                <span className="vault-hint" style={{ margin: 0 }}>
                  PNG, JPG или WEBP до 5 МБ
                </span>
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const r = new FileReader();
                    r.onload = () => {
                      void runBusy(async () => {
                        const updated = await uploadWhitelistInstructionPhoto(
                          String(r.result ?? ""),
                        );
                        setData(updated);
                        setInstructionForm(updated.settings.instruction);
                        showToast("ok", "Фото загружено");
                      });
                    };
                    r.readAsDataURL(f);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>

          {/* Admin Test Flight */}
          <div style={{ padding: "0.85rem", borderRadius: "12px", background: "color-mix(in srgb, var(--surface) 60%, transparent)", border: "1px solid var(--border)" }}>
            <span style={{ fontWeight: 600, fontSize: "0.85rem", display: "block", marginBottom: "0.35rem" }}>
              Тестовая отправка админу
            </span>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <input
                className="input"
                placeholder="Telegram ID админа…"
                value={testAdminChatId}
                onChange={(e) => setTestAdminChatId(e.target.value)}
                style={{ flex: "1 1 12rem" }}
              />
              <button
                type="button"
                className="btn"
                disabled={!testAdminChatId.trim() || busy}
                onClick={() =>
                  void runBusy(async () => {
                    await testWhitelistInstruction(Number(testAdminChatId.trim()));
                    showToast("ok", "Тест отправлен");
                  })
                }
              >
                Отправить тест
              </button>
            </div>
          </div>

          <button
            type="button"
            className="btn primary"
            disabled={busy}
            style={{ alignSelf: "flex-start", marginTop: "0.5rem" }}
            onClick={() =>
              void runBusy(async () => {
                const updated = await patchWhitelistInstructionSettings(instructionForm);
                setData(updated);
                setInstructionForm(updated.settings.instruction);
                showToast("ok", "Инструкция сохранена");
              })
            }
          >
            Сохранить инструкцию
          </button>
        </div>

        {/* Column 2: Telegram Chat Mockup */}
        <div className="vault-tg-preview-container">
          <span className="vault-tg-preview-header">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor">
              <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
              <path fillRule="evenodd" d="M.664 10.59a1.651 1.651 0 0 1 0-1.186A10.004 10.004 0 0 1 10 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0 1 10 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" clipRule="evenodd" />
            </svg>
            <span>Превью сообщения в Telegram</span>
          </span>

          <div className="vault-tg-mockup">
            <div className="vault-tg-chat-bubble" style={{ maxWidth: "100%" }}>
              {instructionForm.photo_path ? (
                <img
                  src={instructionForm.photo_path}
                  alt="Инструкция превью"
                  className="vault-tg-bubble-photo"
                />
              ) : null}
              <h4 className="vault-tg-bubble-title">
                {instructionForm.title || "Инструкция по подключению"}
              </h4>
              <p className="vault-tg-bubble-text">
                {instructionForm.text ||
                  "1. Откройте приложение Happ / v2rayN.\n2. Нажмите «Обновить подписку».\n3. Выберите появившиеся узлы «БС»."}
              </p>
              <span className="vault-tg-bubble-time">12:00</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
