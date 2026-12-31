import { useState } from "react";
import type { SystemLogsFacetItemDto, SystemLogsStatsDto } from "../../api";
import { useAdminI18n } from "../../i18n/adminI18n";

export type FacetKey = "level" | "category" | "source" | "method" | "status";

type Props = {
  facets: SystemLogsStatsDto["facets"] | null;
  active: Record<FacetKey, string>;
  onToggle: (key: FacetKey, value: string) => void;
};

type GroupDef = {
  key: FacetKey;
  title: string;
  items: SystemLogsFacetItemDto[];
};

export function SystemLogsFacets({ facets, active, onToggle }: Props) {
  const { t } = useAdminI18n();
  const [collapsed, setCollapsed] = useState(false);

  const groups: GroupDef[] = [
    { key: "level", title: t("Уровень"), items: facets?.level ?? [] },
    { key: "category", title: t("Категория"), items: facets?.category ?? [] },
    { key: "status", title: t("HTTP-статус"), items: facets?.statusGroup ?? [] },
    { key: "method", title: t("Метод"), items: facets?.method ?? [] },
    { key: "source", title: t("Источник"), items: facets?.source ?? [] },
  ];

  return (
    <aside className={`elk-sidebar${collapsed ? " is-collapsed" : ""}`} aria-label={t("Фильтры полей")}>
      <div className="elk-sidebar__head">
        <span>{t("Поля и фильтры")}</span>
        <button
          type="button"
          className="btn btn-sm ghost elk-sidebar-toggle"
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? t("Показать") : t("Скрыть")}
        </button>
      </div>

      <div className="elk-facet-list" style={{ display: collapsed ? undefined : "flex", flexDirection: "column", gap: "0.75rem" }}>
        {groups.map((g) => (
          <div key={g.key} className="elk-facet">
            <div className="elk-facet__title">{g.title}</div>
            {g.items.length === 0 ? (
              <div className="elk-facet__empty">{t("Нет данных")}</div>
            ) : (
              g.items.map((item) => {
                const isActive = active[g.key] === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    className={`elk-facet__row${isActive ? " is-active" : ""}`}
                    onClick={() => onToggle(g.key, item.value)}
                    title={isActive ? t("Убрать фильтр") : t("Добавить фильтр")}
                  >
                    <span className="elk-facet__label">{item.value}</span>
                    <span className="elk-facet__count">{item.count}</span>
                  </button>
                );
              })
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
