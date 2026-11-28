import { Calendar, Chart, Chat, Search, UserPlus } from './icons';
import { SearchInput } from './search-input';

type Tab = 'resumen' | 'conversaciones' | 'citas' | 'leads';
// Each module keeps its hue (tone) on its icon only: color tells you where you are, not decoration.
const TABS: [Tab, string, string, React.ReactNode, string][] = [
  ['resumen', 'Resumen', '/panel', <Chart key="i" />, 'brand'],
  ['conversaciones', 'Conversaciones', '/panel/conversaciones', <Chat key="i" />, 'info'],
  ['citas', 'Citas', '/panel/citas', <Calendar key="i" />, 'brand'],
  ['leads', 'Leads', '/panel/leads', <UserPlus key="i" />, 'lead'],
];

export interface SearchBox {
  q?: string;
  placeholder: string;
  /** Query params the GET form must carry so a search keeps the current filters. */
  keep: Record<string, string>;
}

/** `filters` sits left of the period picker; `period: false` for a page that isn't a look back (upcoming bookings). */
export function Nav({ active, days, filters, period = true, search }: {
  active: Tab; days: 7 | 30 | 90; filters?: React.ReactNode; period?: boolean; search?: SearchBox;
}) {
  const path = TABS.find(([id]) => id === active)![2];
  const q = search?.q;
  return (
    <>
      <nav className="tabs">
        {TABS.map(([id, label, href, icon, tone]) => (
          <a key={id} href={`${href}?dias=${days}`} className={`tone-${tone}`} aria-current={id === active ? 'page' : undefined}>
            <span className="tab-icon">{icon}</span>{label}
          </a>
        ))}
      </nav>
      {(period || filters || search) && (
        <div className="toolbar">
          {search && (
            <form className="search" role="search" action={path} method="get">
              {Object.entries(search.keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <Search size={16} />
              <SearchInput path={path} keep={search.keep} q={q} placeholder={search.placeholder} />
            </form>
          )}
          {filters ?? (!search && <span />)}
          {period && (
            <div className={`period${q ? ' is-muted' : ''}`} aria-label="Periodo">
              {[7, 30, 90].map((d) => (
                <a key={d} href={`${path}?${new URLSearchParams({ dias: String(d), ...(q ? { q } : {}) })}`} aria-current={d === days ? 'true' : undefined}>{d} días</a>
              ))}
            </div>
          )}
        </div>
      )}
      {q && (
        <p className="results-for">Resultados para «{q}» en los últimos 12 meses · <a href={`${path}?dias=${days}`}>Limpiar búsqueda</a></p>
      )}
    </>
  );
}
