import type { ReactNode } from "react";

export function FormRow({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className={`server-sub-row ${error ? "has-error" : ""}`.trim()}>
      <div className="server-sub-row__label">
        <span>{label}</span>
        {hint ? (
          <span className="server-sub-row__hint" title={hint} aria-label={hint} tabIndex={0}>
            ?
          </span>
        ) : null}
      </div>
      <div className="server-sub-row__control">
        {children}
        {error ? <span className="field-hint err">{error}</span> : null}
      </div>
    </div>
  );
}

export function SwitchRow({
  label,
  hint,
  warn,
  on,
  disabled,
  onToggle,
}: {
  label: string;
  hint?: string;
  warn?: string;
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <FormRow label={label} hint={hint}>
      <div className="server-sub-switch">
        <button
          type="button"
          className={`toggle toggle-sm ${on ? "on" : ""}`}
          aria-pressed={on}
          aria-label={label}
          disabled={disabled}
          onClick={onToggle}
        />
        {on && warn ? <span className="server-sub-inline-warn">{warn}</span> : null}
      </div>
    </FormRow>
  );
}

export function Seg<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="server-sub-seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "is-active" : ""}
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
