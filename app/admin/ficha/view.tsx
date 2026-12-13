import { LIGHT_LABEL, dolares, peso, reportText } from '../diagnosticos';
import { PrintButton } from './print-button';
import type { DiagnosticRow } from '../../../core/diagnostic/store';
import type { DiagnosticResult } from '../../../core/diagnostic/score';
import './ficha.css';

const fecha = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long' });

export function FichaView({ row, result, org, name, level, fontClass }: { row: DiagnosticRow; result: DiagnosticResult; org: string; name: string; level: string; fontClass: string }) {
  const text = reportText(row);
  const top = result.opportunities.find((o) => o.id === result.recommended);
  const next = result.opportunities.filter((o) => o.id !== result.recommended).slice(0, 2);
  return (
    <main className={`ficha ${fontClass}`}>
      <PrintButton />
      <article className="ficha-page">
        <header>
          <div className="ficha-brand">
            <span aria-hidden="true">{org.trim()[0]?.toUpperCase()}</span>
            <b>{org}</b>
          </div>
          <div className="ficha-meta">
            <small>{name} · {level}</small>
            <h1>{row.contact.negocio}</h1>
            <small>{fecha.format(new Date(row.at))}</small>
          </div>
        </header>

        {text.resumen && <p className="ficha-lead">{text.resumen}</p>}

        <section>
          <h2>Cómo está tu negocio hoy</h2>
          <ul className="ficha-lights">
            {result.dimensions.filter((d) => d.score !== null).map((d) => (
              <li key={d.id} className={`l-${d.light}`}>
                <div><b>{d.label}</b><span>{LIGHT_LABEL[d.light!]}</span></div>
                {text.evidencia[d.id] && <p>{text.evidencia[d.id]}</p>}
              </li>
            ))}
          </ul>
        </section>

        {top && (
          <section>
            <h2>Lo que te recomendamos</h2>
            <p className="ficha-offer"><b>{top.offer.name}</b> · {peso(top.offer.setup)}{top.offer.monthly ? ` + ${peso(top.offer.monthly)} al mes` : ', pago único'}</p>
            {text.oportunidad && <p>{text.oportunidad}</p>}
            <div className="ficha-figures">
              <div><b>{top.roi.hoursPerMonth} h</b><span>de trabajo al mes que te ahorras</span></div>
              <div><b>{peso(top.roi.monthlySavings)}</b><span>de ahorro estimado al mes</span></div>
              <div><b>{top.roi.monthsToRecover === null ? '—' : `${top.roi.monthsToRecover} meses`}</b><span>para recuperar la inversión</span></div>
            </div>
            <p className="ficha-fine">Estimación con tus respuestas y estos supuestos: {top.roi.assumptions.map((a) => a[0].toLowerCase() + a.slice(1)).join('; ')}.</p>
          </section>
        )}

        {result.stack?.length ? (
          <section>
            <h2>Cómo lo construiríamos</h2>
            <table className="ficha-stack">
              <tbody>
                {result.stack.map((s) => (
                  <tr key={s.layer}>
                    <th>{s.layer}</th>
                    <td>
                      {s.choice}
                      {s.monthlyUsd != null ? <span className="ficha-cost"> · IA: {dolares(s.monthlyUsd)} al mes estimado</span> : null}
                      {s.status === 'por validar' ? <span className="ficha-check"> · por validar</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {text.tecnologia && <p className="ficha-tech">{text.tecnologia}</p>}
          </section>
        ) : null}

        {text.riesgos && (
          <section>
            <h2>Reglas y cuidados</h2>
            <p>{text.riesgos}</p>
          </section>
        )}

        {next.length > 0 && (
          <section>
            <h2>Para después</h2>
            <ul>{next.map((o) => <li key={o.id}>{o.title}</li>)}</ul>
          </section>
        )}

        {text.siguientePaso && (
          <section className="ficha-next">
            <h2>Siguiente paso</h2>
            <p>{text.siguientePaso}</p>
          </section>
        )}
      </article>
    </main>
  );
}
