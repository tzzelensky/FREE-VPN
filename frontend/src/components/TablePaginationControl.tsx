import { useState } from "react";
import { calculatePagination } from "../lib/paginationHelper";
import { useAdminI18n } from "../i18n/adminI18n";

export interface TablePaginationControlProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  loading?: boolean;
  className?: string;
}

export default function TablePaginationControl({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50],
  itemLabel = "записей",
  loading = false,
  className = "",
}: TablePaginationControlProps) {
  const { t } = useAdminI18n();
  const { safePage, safePageSize, totalPages, startDisplay, endDisplay, pageNumbers } =
    calculatePagination(page, pageSize, total);
  const [customInput, setCustomInput] = useState<string>("");
  const itemLabelText = t(itemLabel);

  return (
    <div className={`table-pagination-ctrl ${className}`.trim()} role="navigation" aria-label={t("Пагинация таблицы")}>
      <div className="table-pagination-ctrl__left">
        <span className="table-pagination-ctrl__info">
          {total === 0 ? (
            `0 ${itemLabelText}`
          ) : (
            <>
              {t("Показано")} <strong>{startDisplay}–{endDisplay}</strong> {t("из")} <strong>{total}</strong> {itemLabelText}
            </>
          )}
        </span>

        <div className="table-pagination-ctrl__size-picker">
          <span className="table-pagination-ctrl__size-label">{t("Строк:")}</span>
          <div className="table-pagination-ctrl__size-chips" role="group" aria-label={t("Быстрый выбор количества строк")}>
            {pageSizeOptions.map((sz) => (
              <button
                key={sz}
                type="button"
                className={`table-pagination-ctrl__size-btn${safePageSize === sz ? " is-active" : ""}`}
                disabled={loading}
                onClick={() => {
                  if (safePageSize !== sz) {
                    onPageSizeChange(sz);
                    onPageChange(1);
                  }
                }}
              >
                {sz}
              </button>
            ))}
          </div>

          <input
            type="number"
            min={1}
            max={50}
            className="table-pagination-ctrl__size-input"
            value={customInput !== "" ? customInput : safePageSize}
            disabled={loading}
            title={t("Лимит строк от 1 до 50")}
            aria-label={t("Лимит строк от 1 до 50")}
            onChange={(e) => {
              const val = e.target.value;
              setCustomInput(val);
              const n = parseInt(val, 10);
              if (Number.isFinite(n) && n >= 1 && n <= 50) {
                onPageSizeChange(n);
                onPageChange(1);
              }
            }}
            onBlur={() => setCustomInput("")}
          />
        </div>
      </div>

      {totalPages > 0 ? (
        <div className="table-pagination-ctrl__right">
          <button
            type="button"
            className="ghost table-pagination-ctrl__nav-btn"
            disabled={safePage <= 1 || loading}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            aria-label={t("Предыдущая страница")}
          >
            {t("‹ Назад")}
          </button>

          <div className="table-pagination-ctrl__pages">
            {pageNumbers[0] > 1 ? (
              <>
                <button
                  type="button"
                  className={`table-pagination-ctrl__page-btn ${safePage === 1 ? "primary is-active" : "ghost"}`}
                  disabled={loading}
                  onClick={() => onPageChange(1)}
                  aria-current={safePage === 1 ? "page" : undefined}
                >
                  1
                </button>
                {pageNumbers[0] > 2 ? <span className="table-pagination-ctrl__ellipsis">…</span> : null}
              </>
            ) : null}

            {pageNumbers.map((p) => (
              <button
                key={p}
                type="button"
                className={`table-pagination-ctrl__page-btn ${p === safePage ? "primary is-active" : "ghost"}`}
                disabled={loading}
                onClick={() => onPageChange(p)}
                aria-current={p === safePage ? "page" : undefined}
              >
                {p}
              </button>
            ))}

            {pageNumbers[pageNumbers.length - 1] < totalPages ? (
              <>
                {pageNumbers[pageNumbers.length - 1] < totalPages - 1 ? (
                  <span className="table-pagination-ctrl__ellipsis">…</span>
                ) : null}
                <button
                  type="button"
                  className={`table-pagination-ctrl__page-btn ${safePage === totalPages ? "primary is-active" : "ghost"}`}
                  disabled={loading}
                  onClick={() => onPageChange(totalPages)}
                  aria-current={safePage === totalPages ? "page" : undefined}
                >
                  {totalPages}
                </button>
              </>
            ) : null}
          </div>

          <button
            type="button"
            className="ghost table-pagination-ctrl__nav-btn"
            disabled={safePage >= totalPages || loading}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            aria-label={t("Следующая страница")}
          >
            {t("Вперёд ›")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
