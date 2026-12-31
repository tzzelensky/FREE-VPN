import { useCallback, useEffect, useRef, useState } from "react";
import { generateCommunicationImagePrompt } from "../../api/comms";
import AdminModalBackdrop from "../AdminModalBackdrop";
import Spinner from "../Spinner";
import { IconCheck, IconCopy, IconImage, IconRefresh, IconSparkles, IconX } from "./commsIcons";

type Props = {
  text: string;
  title: string;
  markText: string;
  onClose: () => void;
};

export default function PromoPhotoPromptModal({ text, title, markText, onClose }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [tip, setTip] = useState("");
  const [copied, setCopied] = useState(false);

  const reqSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const runGenerate = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const res = await generateCommunicationImagePrompt({ text, title, markText });
      if (seq !== reqSeqRef.current) return;
      setPrompt(res.prompt ?? "");
      setAspectRatio(res.aspectRatio || "16:9");
      setTip(res.tip ?? "");
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Не удалось сгенерировать промпт");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [text, title, markText]);

  useEffect(() => {
    void runGenerate();
    return () => {
      reqSeqRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [runGenerate]);

  async function handleCopy() {
    if (!prompt.trim()) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(prompt.trim());
      } else {
        const ta = document.createElement("textarea");
        ta.value = prompt.trim();
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Не удалось скопировать текст. Выделите промпт вручную.");
    }
  }

  return (
    <AdminModalBackdrop onClose={onClose} escapeEnabled={!loading}>
      <div
        className="modal comms-img-prompt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="comms-img-prompt-title"
      >
        <div className="modal-head comms-img-prompt-head">
          <div className="comms-img-prompt-title-wrap">
            <span className="comms-img-prompt-badge" aria-hidden="true">
              <IconImage size={18} />
            </span>
            <div>
              <h3 id="comms-img-prompt-title">Промпт для рекламного фото</h3>
              <p className="comms-img-prompt-subtitle">
                Адаптирован под текст рассылки и стиль VPN-панели
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            disabled={loading}
            aria-label="Закрыть"
          >
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body comms-img-prompt-body">
          {loading ? (
            <div className="comms-img-prompt-state">
              <Spinner />
              <div>
                <strong>Составляем промпт…</strong>
                <p>Анализируем текст рассылки, акцент и фирменную палитру панели</p>
              </div>
            </div>
          ) : error ? (
            <div className="comms-img-prompt-error" role="alert">
              <p>{error}</p>
              <button type="button" className="btn btn-sm" onClick={() => void runGenerate()}>
                <IconRefresh size={14} />
                <span>Повторить</span>
              </button>
            </div>
          ) : (
            <>
              <div className="comms-img-prompt-meta">
                <span className="comms-img-prompt-chip">
                  <IconSparkles size={13} />
                  <span>Формат {aspectRatio}</span>
                </span>
                <span className="comms-img-prompt-chip comms-img-prompt-chip--muted">
                  ChatGPT · Gemini · Ideogram · Flux
                </span>
              </div>

              <div className="comms-img-prompt-field">
                <label htmlFor="comms-img-prompt-textarea" className="comms-img-prompt-label">
                  Готовый промпт (можно скопировать или отредактировать)
                </label>
                <textarea
                  id="comms-img-prompt-textarea"
                  className="comms-img-prompt-textarea"
                  rows={7}
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (copied) setCopied(false);
                  }}
                />
              </div>

              {tip ? (
                <div className="comms-img-prompt-tip">
                  <strong>Идея кадра:</strong> {tip}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="modal-footer comms-img-prompt-footer">
          <button
            type="button"
            className="btn ghost comms-img-prompt-regen"
            onClick={() => void runGenerate()}
            disabled={loading}
          >
            <IconRefresh size={14} />
            <span>Перегенерировать</span>
          </button>
          <div className="comms-img-prompt-footer-right">
            <button type="button" className="btn" onClick={onClose} disabled={loading}>
              Закрыть
            </button>
            <button
              type="button"
              className="btn primary comms-img-prompt-copy"
              onClick={() => void handleCopy()}
              disabled={loading || !prompt.trim()}
            >
              {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
              <span>{copied ? "Скопировано" : "Скопировать"}</span>
            </button>
          </div>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
