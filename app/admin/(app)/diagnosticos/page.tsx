import { requireAdmin } from '../../access';
import { STATUS_LABEL, peso } from '../../diagnosticos';
import type { DiagnosticRow } from '../../../../core/diagnostic/store';

type ListRow = Pick<DiagnosticRow, 'id' | 'client_id' | 'at' | 'contact' | 'result' | 'status' | 'draft_error' | 'recommended_override'> & { has_draft: boolean };

const fecha = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default async function DiagnosticosPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const sb = await requireAdmin();
  let query = sb
    .from('diagnostics')
    .select('id, client_id, at, contact, result, status, draft_error, recommended_override, has_draft:draft->unverifiedNumbers')
    .order('at', { ascending: false })
    .limit(200);
  if (estado === 'nuevo' || estado === 'revisado' || estado === 'enviado') query = query.eq('status', estado);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []).map((r) => ({ ...r, has_draft: r.has_draft !== null })) as ListRow[];

  return (
    <>
      <div className="toolbar">
        <div className="segmented">
          <a href="/admin/diagnosticos" aria-current={!estado ? 'true' : undefined}>Todos</a>
          {(['nuevo', 'revisado', 'enviado'] as const).map((s) => (
            <a key={s} href={`/admin/diagnosticos?estado=${s}`} aria-current={estado === s ? 'true' : undefined}>{STATUS_LABEL[s]}</a>
          ))}
        </div>
        <a className="btn secondary" href="/diagnostico" target="_blank" rel="noopener">Abrir el formulario</a>
      </div>
      {rows.length ? (
        <ul className="list">
          {rows.map((r) => {
            const top = r.result.opportunities.find((o) => o.id === (r.recommended_override ?? r.result.recommended));
            return (
              <li key={r.id} className="item">
                <div className="row-top">
                  <a href={`/admin/diagnosticos/${r.id}`}><b>{r.contact.negocio}</b></a>
                  <span className="when">{fecha.format(new Date(r.at))}</span>
                </div>
                <div className="preview">
                  {r.contact.nombre}
                  {r.contact.giro ? ` · ${r.contact.giro}` : ''} · {r.client_id}
                  {top ? ` · sugiere ${top.offer.name} (ahorro estimado ${peso(top.roi.monthlySavings)}/mes)` : ' · sin oportunidad clara'}
                </div>
                <div className="preview">
                  <span className={r.status === 'nuevo' ? 'on' : undefined}>{STATUS_LABEL[r.status]}</span>
                  {r.draft_error ? ' · el borrador falló' : r.has_draft ? '' : ' · redactando borrador…'}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty">
          <b>Todavía no hay diagnósticos{estado ? ' en este estado' : ''}</b>
          <span>Comparte el formulario: <a href="/diagnostico">/diagnostico</a></span>
        </div>
      )}
    </>
  );
}
