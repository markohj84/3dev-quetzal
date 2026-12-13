import { LIGHT_LABEL, peso, reportText, reviewIdeas } from '../diagnosticos';
import { PrintButton } from './print-button';
import type { DiagnosticRow } from '../../../core/diagnostic/store';
import type { DiagnosticDefinition, DiagnosticResult, Offer } from '../../../core/diagnostic/score';
import './ficha.css';

const fecha = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long' });
const uno = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });

function Meter({ score, light }: { score: number; light: string }) {
  const on = Math.max(1, Math.min(5, Math.round(score)));
  return (
    <span className={`fx-meter l-${light}`} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= on ? 'on' : undefined} />)}
    </span>
  );
}

function Tick() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  );
}

const price = (o: Offer) => (o.monthly ? `${peso(o.setup)} + ${peso(o.monthly)}/mes` : peso(o.setup));
const paras = (t: string) => t.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>);

/**
 * The sheets that leave, as one PDF: 1 the diagnosis, 2 the proposal with its
 * price, 3 approved ideas, the next offer and how the savings were figured,
 * 4 the price list (can be left out when printing, and reads on its own). Everything printed
 * is reviewed text, a computed figure or a line of the offer catalog. Each
 * sheet carries one idea; detail that only backs a figure goes to the last one.
 */
export function FichaView({
  row, result, org, name, level, fontClass, offers, contact, catalog,
}: {
  row: DiagnosticRow;
  result: DiagnosticResult;
  org: string;
  name: string;
  level: string;
  fontClass: string;
  /** The current catalog's version of each offer: rows saved before the scope existed still print it. */
  offers: Record<string, Offer>;
  contact?: DiagnosticDefinition['contact'];
  catalog?: DiagnosticDefinition['catalog'];
}) {
  const text = reportText(row);
  const top = result.opportunities.find((o) => o.id === result.recommended);
  const offer = top ? { ...top.offer, ...offers[top.id], setup: top.offer.setup, monthly: top.offer.monthly } : null;
  const later = result.opportunities.find((o) => o.id !== result.recommended);
  const dims = result.dimensions.filter((d) => d.score !== null);
  const free = level === 'Express';
  const reach = [contact?.booking, contact?.phone, contact?.email].filter(Boolean) as string[];
  const notes = top?.roi.assumptions ?? [];
  const ideas = reviewIdeas(row).filter((i) => i.incluir);

  const foot = (n: number) => (
    <footer className="fx-foot">
      <span>{org}{contact?.web ? ` · ${contact.web}` : ''}</span>
      <span className="fx-mono">{n}</span>
    </footer>
  );

  return (
    <main className={`fx ${fontClass}`}>
      {catalog?.length ? <input id="fx-svc" className="fx-svc-toggle" type="checkbox" defaultChecked /> : null}
      <div className="fx-bar">
        <span>Tamaño carta. En Chrome: Destino › Guardar como PDF.</span>
        {catalog?.length ? <label htmlFor="fx-svc" className="fx-bar-opt">Incluir servicios y precios</label> : null}
        <PrintButton />
      </div>

      {/* Hoja 1: el diagnóstico, y qué hacer si solo lee esta hoja */}
      <article className="fx-sheet">
        <header className="fx-cover">
          <div className="fx-cover-top">
            <b className="fx-mark">{org}</b>
            <span className="fx-mono">{name} · {level}</span>
          </div>
          <h1>{row.contact.negocio}</h1>
          <p className="fx-who">{[row.contact.nombre, fecha.format(new Date(row.at))].filter(Boolean).join(' · ')}</p>
        </header>

        {text.resumen && <p className="fx-lead">{text.resumen}</p>}

        <section className="fx-block">
          <h2>Cómo está tu negocio hoy</h2>
          <ol className="fx-dims">
            {dims.map((d) => (
              <li key={d.id}>
                <div className="fx-dim-head">
                  <b>{d.label}</b>
                  <span className={`fx-verdict l-${d.light}`}><Meter score={d.score!} light={d.light!} />{LIGHT_LABEL[d.light!]}</span>
                </div>
                {text.evidencia[d.id] && <p>{text.evidencia[d.id]}</p>}
              </li>
            ))}
          </ol>
        </section>

        <section className="fx-close">
          {top && offer && (
            <div className="fx-close-rec">
              <p className="fx-label">Te recomendamos</p>
              <b>{offer.name}</b>
              <span className="fx-mono">{price(offer)}</span>
            </div>
          )}
          <div className="fx-close-next">
            <p className="fx-label">Siguiente paso</p>
            <p>{text.siguientePaso || 'Agenda una llamada de 30 minutos para revisar la propuesta.'}</p>
            {reach.length > 0 && <p className="fx-reach fx-mono">{reach.join('  ·  ')}</p>}
          </div>
        </section>
        {free && <p className="fx-free">Este diagnóstico no tiene costo ni te compromete a contratar.</p>}

        {foot(1)}
      </article>

      {/* Hoja 2: la propuesta y su precio */}
      {top && offer && (
        <article className="fx-sheet">
          <header className="fx-strip">
            <b className="fx-mark">{org}</b>
            <span className="fx-mono">Propuesta para {row.contact.negocio}</span>
          </header>

          <section className="fx-offer">
            <div>
              <p className="fx-label">Te recomendamos</p>
              <h2>{offer.name}</h2>
              {offer.delivery && <p className="fx-offer-meta">Entrega en {offer.delivery}</p>}
            </div>
            <div className="fx-price">
              <b className="fx-mono">{peso(offer.setup)}</b>
              <span>{offer.monthly ? `MXN + ${peso(offer.monthly)} al mes` : 'MXN · pago único'}</span>
            </div>
          </section>

          {text.oportunidad && <div className="fx-prose">{paras(text.oportunidad)}</div>}

          <div className="fx-cols">
            {offer.includes?.length ? (
              <section>
                <h3>Qué incluye</h3>
                <ul className="fx-checks">{offer.includes.map((x) => <li key={x}><Tick />{x}</li>)}</ul>
              </section>
            ) : null}
            <section>
              <h3>Lo que ganas al mes</h3>
              <dl className="fx-gains">
                <div><dt>Horas libres</dt><dd className="fx-mono">{top.roi.hoursPerMonth} h</dd></div>
                <div><dt>Ahorro</dt><dd className="fx-mono">{peso(top.roi.monthlySavings)}</dd></div>
                <div>
                  <dt>Recuperas tu inversión en</dt>
                  <dd className="fx-mono">{top.roi.monthsToRecover === null ? 'no aplica' : `${uno.format(top.roi.monthsToRecover)} meses`}</dd>
                </div>
              </dl>
              <p className="fx-fine">Estimado con tus respuestas.{notes.length ? ' Cómo lo calculamos, en la hoja 3.' : ''}</p>
            </section>
          </div>

          {!free && result.stack?.length ? (
            <section>
              <h3>Con qué lo hacemos</h3>
              <dl className="fx-stack">
                {result.stack.map((s) => (
                  <div key={s.layer}>
                    <dt>{s.layer}</dt>
                    <dd>{s.choice}{s.status === 'por validar' ? <em> · lo validamos contigo</em> : null}</dd>
                  </div>
                ))}
              </dl>
              {text.tecnologia && <div className="fx-prose fx-small">{paras(text.tecnologia)}</div>}
            </section>
          ) : null}

          <div className="fx-cols fx-quiet">
            {offer.terms?.length ? (
              <section>
                <h3>Condiciones</h3>
                <ul className="fx-dots">{offer.terms.map((t) => <li key={t}>{t}</li>)}</ul>
              </section>
            ) : null}
            {text.riesgos && (
              <section>
                <h3>Cuidados</h3>
                <p>{text.riesgos}</p>
              </section>
            )}
          </div>

          {foot(2)}
        </article>
      )}

      {/* Hoja 3: lo que no cabe en la propuesta sin saturarla: otras ideas, lo que sigue y cómo se calculó */}
      {top && (ideas.length > 0 || later || notes.length > 0) && (
        <article className="fx-sheet">
          <header className="fx-strip">
            <b className="fx-mark">{org}</b>
            <span className="fx-mono">Para {row.contact.negocio}</span>
          </header>
          <h2 className="fx-title">Más allá de esta propuesta</h2>

          {ideas.length > 0 && (
            <section className="fx-block">
              <h3>Otras ideas para tu negocio</h3>
              <ul className="fx-ideas">
                {ideas.map((i) => (
                  <li key={i.titulo}>
                    <span className={`fx-idea-tag${i.tipo === 'a-la-medida' ? ' is-ours' : ''}`}>
                      {i.tipo === 'a-la-medida' ? 'Lo hacemos a la medida' : 'Con otra herramienta'}
                    </span>
                    <b>{i.titulo}</b>
                    <p>{i.como}</p>
                  </li>
                ))}
              </ul>
              {ideas.some((i) => i.tipo === 'a-la-medida') && <p className="fx-fine">Lo que hacemos a la medida se cotiza aparte, después de una llamada.</p>}
            </section>
          )}

          {later && (
            <section className="fx-block">
              <h3>Cuando estés listo para el siguiente paso</h3>
              <div className="fx-next-offer">
                <div>
                  <b>{offers[later.id]?.name ?? later.offer.name}</b>
                  <p>{later.title}</p>
                </div>
                <span className="fx-mono">{price(later.offer)}</span>
              </div>
            </section>
          )}

          {notes.length > 0 && (
            <section className="fx-notes">
              <h3>Cómo calculamos tu ahorro</h3>
              <ul className="fx-dots">{notes.map((a) => <li key={a}>{a}</li>)}</ul>
            </section>
          )}

          {foot(3)}
        </article>
      )}

      {/* Hoja 4: la lista de precios, que también sirve sola; se puede quitar al imprimir */}
      {catalog?.length ? (
        <article className="fx-sheet fx-svc-sheet">
          <header className="fx-cover fx-cover-price">
            <div className="fx-cover-top">
              <b className="fx-mark">{org}</b>
              <span className="fx-mono">Precios en MXN</span>
            </div>
            <h1>Servicios y precios</h1>
            <p className="fx-who">Pago único, sin mensualidad, salvo el Agente.</p>
          </header>

          {catalog.map((g) => (
            <section key={g.title} className="fx-block">
              <div className="fx-group">
                <h3>{g.title}</h3>
                {g.note && <span>{g.note}</span>}
              </div>
              <ul className="fx-tiers">
                {g.offers.map((o) => {
                  const rec = o.id === result.recommended;
                  return (
                    <li key={o.id} className={rec ? 'fx-tier is-rec' : 'fx-tier'}>
                      {rec && <span className="fx-tag">Para ti</span>}
                      <b className="fx-tier-name">{o.name}</b>
                      <span className="fx-tier-price fx-mono">{peso(o.setup)}</span>
                      {o.monthly ? <span className="fx-tier-month fx-mono">+ {peso(o.monthly)} al mes</span> : null}
                      {o.summary && <p>{o.summary}</p>}
                      {o.delivery && <span className="fx-tier-meta">Entrega en {o.delivery}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {reach.length > 0 && <p className="fx-price-cta"><span className="fx-label">¿Platicamos?</span><span className="fx-mono">{reach.join('  ·  ')}</span></p>}

          {foot(top ? 4 : 2)}
        </article>
      ) : null}
    </main>
  );
}
