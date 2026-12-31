import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { listServers, type ServerDto, type UserDto } from "../api";
import { SECTION_NAV_ICONS } from "../adminNavIcons";
import { searchHomeIndex, type HomeSearchHit, type HomeSearchKind } from "../homeSearchIndex";
import { fetchWithCache } from "../lib/apiCache";
import { PANEL_NAV_SECTIONS } from "../panelNavUtils";
import { usePanelSettings } from "../panelSettingsContext";
import type { PanelSectionKey } from "../panelSettingsTypes";
import { useAdminI18n } from "../i18n/adminI18n";

const KIND_ORDER: HomeSearchKind[] = ["section", "tab", "setting", "user", "server"];
const KIND_LABEL: Record<HomeSearchKind, string> = {
  section: "Разделы",
  tab: "Вкладки",
  setting: "Настройки",
  user: "Клиенты",
  server: "Серверы",
};

function isMacShortcut(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}

function SettingsSearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function HeaderSearch({ users }: { users: UserDto[] }) {
  const { t } = useAdminI18n();
  const nav = useNavigate();
  const location = useLocation();
  const panel = usePanelSettings();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [servers, setServers] = useState<ServerDto[]>([]);
  const serversLoadedRef = useRef(false);
  const [modHint, setModHint] = useState("Ctrl");

  useEffect(() => {
    setModHint(isMacShortcut() ? "⌘" : "Ctrl");
  }, []);

  const ensureServersLoaded = useCallback(() => {
    if (serversLoadedRef.current) return;
    serversLoadedRef.current = true;
    void fetchWithCache("admin:servers", () => listServers(), {
      ttlMs: 30_000,
      onBackgroundUpdate: (fresh) => setServers(fresh),
    })
      .then((list) => setServers(list))
      .catch(() => {
        serversLoadedRef.current = false;
      });
  }, []);

  const visibleKeys = useMemo(() => {
    const keys = new Set<PanelSectionKey>();
    for (const s of PANEL_NAV_SECTIONS) {
      if (panel.settings?.sections[s.key] !== false) keys.add(s.key);
    }
    if (keys.size === 0) {
      for (const s of PANEL_NAV_SECTIONS) keys.add(s.key);
    }
    return keys;
  }, [panel.settings]);

  const hits = useMemo(
    () => searchHomeIndex({ query, visibleKeys, users, servers }),
    [query, visibleKeys, users, servers],
  );

  const grouped = useMemo(() => {
    const map = new Map<HomeSearchKind, HomeSearchHit[]>();
    for (const kind of KIND_ORDER) map.set(kind, []);
    for (const hit of hits) map.get(hit.kind)?.push(hit);
    return KIND_ORDER.map((kind) => ({ kind, items: map.get(kind) ?? [] })).filter((g) => g.items.length > 0);
  }, [hits]);

  const hitIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    hits.forEach((hit, i) => map.set(`${hit.kind}:${hit.path}:${hit.title}`, i));
    return map;
  }, [hits]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    if (selected >= hits.length) setSelected(0);
  }, [hits.length, selected]);

  // Закрываем результаты при переходе на другую страницу.
  useEffect(() => {
    setOpen(false);
    setQuery("");
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.code === "KeyK" || e.key.toLowerCase() === "k")) {
        e.preventDefault();
        ensureServersLoaded();
        setOpen(true);
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ensureServersLoaded]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const go = useCallback(
    (path: string) => {
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
      nav(path);
    },
    [nav],
  );

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (query) {
        e.preventDefault();
        setQuery("");
      } else {
        setOpen(false);
        inputRef.current?.blur();
      }
      return;
    }
    if (!hits.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((i) => (i + 1) % hits.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((i) => (i - 1 + hits.length) % hits.length);
    }
  };

  const onSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const hit = hits[selected] ?? hits[0];
    if (hit) go(hit.path);
  };

  const showDropdown = open && query.trim().length > 0;

  return (
    <div ref={containerRef} className="admin-header-search">
      <form className="admin-header-search__form" onSubmit={onSearchSubmit} role="search">
        <span className="admin-header-search__icon" aria-hidden>
          <SearchIcon />
        </span>
        <input
          ref={inputRef}
          type="search"
          className="admin-header-search__input"
          value={query}
          onFocus={() => {
            ensureServersLoaded();
            setOpen(true);
          }}
          onChange={(e) => {
            ensureServersLoaded();
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onSearchKeyDown}
          placeholder={t("Поиск по разделам, настройкам, клиентам и серверам")}
          autoComplete="off"
          spellCheck={false}
          aria-label={t("Поиск по панели")}
          aria-controls={showDropdown ? "admin-header-search-results" : undefined}
          aria-expanded={showDropdown}
        />
        {query ? (
          <button
            type="button"
            className="admin-header-search__clear"
            aria-label={t("Очистить поиск")}
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            ×
          </button>
        ) : (
          <kbd className="admin-header-search__kbd" title={t("Фокус поиска")}>
            {modHint}K
          </kbd>
        )}
      </form>

      {showDropdown ? (
        <div
          id="admin-header-search-results"
          className="admin-header-search__dropdown"
          role="region"
          aria-live="polite"
          aria-label={t("Результаты поиска")}
        >
          {hits.length === 0 ? (
            <p className="home-results__empty">
              {t("Ничего не найдено. Попробуйте название раздела, настройки или имя клиента.")}
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.kind} className="home-results__group">
                <h2 className="home-results__label">{t(KIND_LABEL[group.kind])}</h2>
                <ul className="home-results__list">
                  {group.items.map((hit) => {
                    const key = `${hit.kind}:${hit.path}:${hit.title}`;
                    const index = hitIndexByKey.get(key) ?? 0;
                    const Icon =
                      hit.kind === "setting"
                        ? SettingsSearchIcon
                        : hit.sectionKey
                          ? SECTION_NAV_ICONS[hit.sectionKey]
                          : null;
                    return (
                      <li key={key}>
                        <Link
                          to={hit.path}
                          className={`home-results__item${index === selected ? " is-active" : ""}`}
                          onMouseEnter={() => setSelected(index)}
                          onClick={() => {
                            setOpen(false);
                            setQuery("");
                          }}
                        >
                          {Icon ? (
                            <span className="home-results__icon">
                              <Icon />
                            </span>
                          ) : null}
                          <span className="home-results__text">
                            <span className="home-results__title">{hit.title}</span>
                            <span className="home-results__sub">{hit.subtitle}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
