import { useEffect, useRef, useState } from "react";

export type VaultCopyBtnProps = {
  onCopy: () => boolean | void | Promise<boolean | void>;
  label?: string;
  title?: string;
  toastText?: string;
};

export default function VaultCopyBtn({
  onCopy,
  label = "Копия",
  title = "Скопировать ключ",
  toastText = "Ключ скопирован",
}: VaultCopyBtnProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current != null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleClick = async () => {
    const res = await onCopy();
    if (res === false) return;
    setCopied(true);
    if (timeoutRef.current != null) {
      window.clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="vault-copy-wrap">
      <button
        type="button"
        className={`vault-quick-copy ${copied ? "is-copied" : ""}`}
        onClick={handleClick}
        title={copied ? "Скопировано!" : title}
        aria-label={copied ? "Скопировано" : title}
      >
        {copied ? (
          <>
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
              <path d="M3 8.5l3.5 3.5L13 4" />
            </svg>
            <span>✓</span>
          </>
        ) : (
          <>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            <span>{label}</span>
          </>
        )}
      </button>

      {copied && (
        <div className="vault-copy-toast" role="status" aria-live="polite">
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
            <path d="M3 8.5l3.5 3.5L13 4" />
          </svg>
          <span>{toastText}</span>
        </div>
      )}
    </div>
  );
}
