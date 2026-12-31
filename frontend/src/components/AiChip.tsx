import type { ReactNode, SVGProps } from "react";
import Spinner from "./Spinner";

export function IconSparkle(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden {...p}>
      <path d="M12 3l1.15 4.55L18 8.7l-4.85 1.15L12 14.4l-1.15-4.55L6 8.7l4.85-1.15L12 3z" />
      <path d="M19.2 14.2l.55 2.15L22 16.9l-2.25.55L19.2 19.6l-.55-2.15L16.4 16.9l2.25-.55.55-2.15z" />
    </svg>
  );
}

export default function AiChip({
  label,
  disabled,
  busy = false,
  expand = "right",
  tone = "accent",
  file,
  accept = "image/*",
  onFile,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  busy?: boolean;
  expand?: "left" | "right";
  tone?: "accent" | "danger";
  file?: boolean;
  accept?: string;
  onFile?: (file: File) => void;
  onClick?: () => void;
  children: ReactNode;
}) {
  const className = [
    "comms-wiz-ai-chip",
    `comms-wiz-ai-chip--${expand}`,
    `comms-wiz-ai-chip--${tone}`,
    busy ? "is-busy" : "",
    disabled ? "is-disabled" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const inner = (
    <>
      <span className="comms-wiz-ai-chip-ico">{busy ? <Spinner /> : children}</span>
      <span className="comms-wiz-ai-chip-label">{label}</span>
    </>
  );
  if (file) {
    return (
      <label className={className} aria-label={label}>
        <input
          type="file"
          accept={accept}
          disabled={disabled}
          className="comms-file-input"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (picked) onFile?.(picked);
          }}
        />
        {inner}
      </label>
    );
  }
  return (
    <button type="button" className={className} disabled={disabled} aria-label={label} onClick={onClick}>
      {inner}
    </button>
  );
}
