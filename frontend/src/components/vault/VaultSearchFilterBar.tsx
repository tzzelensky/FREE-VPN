export type FilterOption<T extends string> = {
  id: T;
  label: string;
  count?: number;
};

export type VaultSearchFilterBarProps<F extends string, S extends string> = {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  filter: F;
  onFilterChange: (filter: F) => void;
  filterOptions: FilterOption<F>[];
  sortBy: S;
  onSortChange: (sort: S) => void;
  sortOptions: { id: S; label: string }[];
  totalCount?: number;
  onSelectAll?: () => void;
  allSelected?: boolean;
};

export default function VaultSearchFilterBar<F extends string, S extends string>({
  search,
  onSearchChange,
  searchPlaceholder = "Поиск ключей…",
  filter,
  onFilterChange,
  filterOptions,
  sortBy,
  onSortChange,
  sortOptions,
  totalCount,
  onSelectAll,
  allSelected = false,
}: VaultSearchFilterBarProps<F, S>) {
  return (
    <div className="vault-filters">
      <div className="vault-search-box">
        <span className="vault-search-icon" aria-hidden>
          <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor">
            <path
              fillRule="evenodd"
              d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM2 9a7 7 0 1 1 12.45 4.39l3.58 3.58a.75.75 0 1 1-1.06 1.06l-3.58-3.58A7 7 0 0 1 2 9z"
              clipRule="evenodd"
            />
          </svg>
        </span>
        <input
          className="input vault-search-input"
          type="search"
          placeholder={searchPlaceholder}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        {search && (
          <button
            type="button"
            className="vault-search-clear"
            onClick={() => onSearchChange("")}
            title="Очистить поиск"
            aria-label="Очистить поиск"
          >
            ×
          </button>
        )}
      </div>

      <div className="vault-filters-actions">
        <div className="vault-filters-selects">
          <select
            className="input vault-select"
            value={filter}
            onChange={(e) => onFilterChange(e.target.value as F)}
            title="Фильтр статуса"
            aria-label="Фильтр статуса"
          >
            {filterOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
                {opt.count != null ? ` (${opt.count})` : ""}
              </option>
            ))}
          </select>

          <select
            className="input vault-select"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as S)}
            title="Сортировка"
            aria-label="Сортировка"
          >
            {sortOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {onSelectAll && (totalCount ?? 0) > 0 && (
          <button
            type="button"
            className={`btn btn-sm vault-select-all-btn ${allSelected ? "ghost" : "secondary"}`}
            disabled={allSelected}
            onClick={onSelectAll}
            title={allSelected ? "Все ключи в текущем списке уже выбраны" : "Выбрать все ключи в текущем списке"}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M13.5 4.5 6 12 2.5 8.5" />
            </svg>
            <span>{allSelected ? "Все выбраны" : `Выбрать все (${totalCount})`}</span>
          </button>
        )}
      </div>
    </div>
  );
}
