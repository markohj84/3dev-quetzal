import { notFound, redirect } from 'next/navigation';
import { requireAdmin } from '../../../access';
import { IDEA_LABEL, LIGHT_LABEL, STATUS_LABEL, answerRows, dolares, finalFromForm, modelLabel, peso, reportText, reviewIdeas } from '../../../diagnosticos';
import { assistantFor, listTenants } from '../../../../assistant';
import { loadDefinition } from '../../../../diagnostico/definition';
import { draftDiagnostic } from '../../../../diagnostico/process';
import { effectiveResult } from '../../../../diagnostico/effective';
import { Submit } from '../../../../panel/submit';
import type { DiagnosticRow, DiagnosticStatus } from '../../../../../core/diagnostic/store';

// A deeper level drafts with a larger model and can take minutes; the reviewer waits on the page.
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fecha = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long', timeStyle: 'short' });

async function load(id: string) {
  if (!UUID.test(id)) notFound();
  const sb = await requireAdmin();
  const { data, error } = await sb.from('diagnostics').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  return { sb, row: data as DiagnosticRow };
}

async function entryFor(clientId: string) {
  return (await listTenants()).find((e) => e.config.id === clientId) ?? null;
}

async function saveReview(form: FormData) {
  'use server';
  const id = String(form.get('id'));
  const { sb } = await load(id);
  const raw = String(form.get('status'));
  const status: DiagnosticStatus = raw === 'enviado' || raw === 'nuevo' ? raw : 'revisado';
  const { error } = await sb
    .from('diagnostics')
    .update({ final: finalFromForm(form), status, reviewed_at: status === 'nuevo' ? null : new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
  redirect(`/admin/diagnosticos/${id}?guardado=1`);
}

async function redraft(form: FormData) {
  'use server';
  const id = String(form.get('id'));
  const { row } = await load(id);
  const entry = await entryFor(row.client_id);
  const def = entry && (await loadDefinition(entry.folder));
  if (!entry || !def) throw new Error(`diagnóstico: el cliente ${row.client_id} no tiene diagnóstico en este deploy`);
  // Waits for it on purpose: the reviewer asked and is looking at the page.
  await draftDiagnostic(await assistantFor(entry), def, row);
  redirect(`/admin/diagnosticos/${id}`);
}

async function deepen(form: FormData) {
  'use server';
  const id = String(form.get('id'));
  const { sb, row } = await load(id);
  const entry = await entryFor(row.client_id);
  const def = entry && (await loadDefinition(entry.folder));
  if (!entry || !def) throw new Error(`diagnóstico: el cliente ${row.client_id} no tiene diagnóstico en este deploy`);
  const level = def.levels.find((l) => l.id === String(form.get('level')))?.id ?? def.levels[0].id;
  const notes = String(form.get('notes') ?? '').trim().slice(0, 8000) || null;
  const { error } = await sb.from('diagnostics').update({ level, notes }).eq('id', id);
  if (error) throw error;
  await draftDiagnostic(await assistantFor(entry), def, { ...row, level, notes });
  redirect(`/admin/diagnosticos/${id}`);
}

async function chooseRecommendation(form: FormData) {
  'use server';
  const id = String(form.get('id'));
  const { sb, row } = await load(id);
  const pick = String(form.get('pick') ?? '');
  // Only an option that applied; an empty pick goes back to the rules' choice.
  const override = row.result.opportunities.some((o) => o.id === pick) && pick !== row.result.recommended ? pick : null;
  const { error } = await sb.from('diagnostics').update({ recommended_override: override }).eq('id', id);
  if (error) throw error;
  redirect(`/admin/diagnosticos/${id}?recomendacion=1`);
}

export default async function DiagnosticoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ guardado?: string; recomendacion?: string }> }) {
  const { id } = await params;
  const { guardado, recomendacion } = await searchParams;
  const { row } = await load(id);
  const entry = await entryFor(row.client_id);
  const def = entry ? await loadDefinition(entry.folder) : null;
  const text = reportText(row);
  const { contact } = row;
  const result = effectiveResult(def, row);
  const overridden = result.recommended !== row.result.recommended;
  const rulesPick = row.result.opportunities.find((o) => o.id === row.result.recommended);
  const comments = (def?.questions ?? []).filter((q) => q.step === 'final' && typeof row.answers[q.id] === 'string' && row.answers[q.id]);
  const analysis = row.draft?.draft.analisis;
  const suggested = analysis?.sugerencia ? result.opportunities.find((o) => o.id === analysis.sugerencia) : undefined;
  const top = result.opportunities.find((o) => o.id === result.recommended);
  const others = result.opportunities.filter((o) => o.id !== result.recommended);
  const unverified = row.draft?.unverifiedNumbers ?? [];
  const ideas = reviewIdeas(row);
  const levels = def?.levels ?? [];
  const chatModel = entry?.config.model.model ?? '';
  const levelOf = (id?: string) => levels.find((l) => l.id === id);
  const current = levelOf(row.level) ?? levels[0];

  return (
    <div className="diag-review">
      <p><a href="/admin/diagnosticos">← Diagnósticos</a></p>
      <div className="row-top">
        <h2>{contact.negocio}</h2>
        <span className="badge">{STATUS_LABEL[row.status]}</span>
      </div>
      <p className="sub">
        {contact.nombre}
        {contact.giro ? ` · ${contact.giro}` : ''}
        {contact.whatsapp ? <> · <a href={`https://wa.me/${contact.whatsapp.length === 10 ? `52${contact.whatsapp}` : contact.whatsapp}`}>WhatsApp {contact.whatsapp}</a></> : null}
        {contact.correo ? <> · <a href={`mailto:${contact.correo}`}>{contact.correo}</a></> : null}
        {' · '}
        {fecha.format(new Date(row.at))}
      </p>
      {guardado && <p className="notice">Cambios guardados.</p>}
      {recomendacion && <p className="notice">Recomendación actualizada. Vuelve a redactar para que el texto la siga.</p>}

      {(comments.length > 0 || analysis) && (
        <section className="card">
          <h3>Comentario del cliente</h3>
          {comments.map((q) => (
            <blockquote key={q.id} className="client-note">{String(row.answers[q.id])}</blockquote>
          ))}
          {analysis ? (
            <>
              <p><b>Lectura de la IA:</b> {analysis.lectura}</p>
              {suggested && suggested.id !== result.recommended ? (
                <div className="suggestion">
                  <p>
                    <b>Sugiere considerar:</b> {suggested.title} → {suggested.offer.name}. {analysis.porque}
                  </p>
                  <form action={chooseRecommendation}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="pick" value={suggested.id} />
                    <Submit pending="Cambiando…">Usar como recomendación</Submit>
                  </form>
                </div>
              ) : (
                <p className="sub">{analysis.porque || 'La recomendación sigue siendo la mejor con lo que escribió.'}</p>
              )}
            </>
          ) : (
            <p className="sub">El análisis aparece cuando se redacta el borrador.</p>
          )}
        </section>
      )}

      <section className="card">
        <h3>Semáforo</h3>
        <ul className="lights">
          {result.dimensions.map((d) => (
            <li key={d.id} className={`light-${d.light ?? 'none'}`}>
              <b>{d.label}</b>
              <span>{d.score === null ? 'Sin datos' : `${d.score} / 5 · ${LIGHT_LABEL[d.light!]}`}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <div className="row-top">
          <h3>Recomendación</h3>
          {overridden && (
            <form action={chooseRecommendation}>
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="pick" value="" />
              <Submit className="secondary" pending="Cambiando…">Volver a la del sistema</Submit>
            </form>
          )}
        </div>
        {overridden && rulesPick && <p className="notice warn">Elegida por ti en lugar de la del sistema ({rulesPick.title}).</p>}
        {top ? (
          <>
            <p><b>{top.title}</b> → {top.offer.name}: {peso(top.offer.setup)}{top.offer.monthly ? ` + ${peso(top.offer.monthly)}/mes` : ' pago único'}</p>
            <div className="figures">
              <div><b>{top.roi.hoursPerMonth}</b><span>horas al mes</span></div>
              <div><b>{top.roi.salesPerMonth}</b><span>ventas recuperadas al mes</span></div>
              <div><b>{peso(top.roi.monthlySavings)}</b><span>ahorro estimado al mes</span></div>
              <div><b>{top.roi.monthsToRecover ?? '—'}</b><span>{top.roi.monthsToRecover === null ? 'sin recuperación estimada' : 'meses para recuperar'}</span></div>
            </div>
            <p className="sub">Impacto {top.impact} · factibilidad {top.feasibility} · riesgo {top.risk} → prioridad {top.priority}</p>
            <details>
              <summary>Supuestos del cálculo (revísalos antes de enviar)</summary>
              <ul>{top.roi.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
            </details>
          </>
        ) : (
          <p>Ninguna oportunidad aplica con estas respuestas. Revisa las respuestas y habla con la persona antes de recomendar algo.</p>
        )}
        {others.length > 0 && (
          <p className="sub">También aplican: {others.map((o) => `${o.title} (prioridad ${o.priority})`).join(' · ')}</p>
        )}
      </section>

      <section className="card">
        <h3>Tecnología recomendada</h3>
        {result.stack?.length ? (
          <ul className="stack">
            {result.stack.map((s) => (
              <li key={s.layer}>
                <div className="row-top">
                  <b>{s.layer}</b>
                  <span className={s.status === 'por validar' ? 'pill warn' : 'pill'}>{s.status}</span>
                </div>
                <span>{s.choice}{s.monthlyUsd != null ? ` · ${dolares(s.monthlyUsd)}/mes estimado` : ''}</span>
                <small>{s.why}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sub">Este diagnóstico se guardó antes de que existiera la recomendación de tecnología.</p>
        )}
      </section>

      {levels.length > 1 && (
        <section className="card">
          <h3>Nivel del diagnóstico</h3>
          <p className="sub">
            Si el cliente contrata un diagnóstico más profundo, elige el nivel y agrega lo que aprendiste en la entrevista. Se vuelve
            a redactar con el modelo de ese nivel; las cifras y la recomendación no cambian.
          </p>
          <form action={deepen} className="review-form">
            <input type="hidden" name="id" value={row.id} />
            <label htmlFor="level">Nivel</label>
            <select id="level" name="level" defaultValue={current?.id}>
              {levels.map((l) => (
                <option key={l.id} value={l.id}>{l.label} · {modelLabel(l.model ?? chatModel)}</option>
              ))}
            </select>
            <label htmlFor="notes">Notas de la entrevista</label>
            <textarea
              id="notes"
              name="notes"
              rows={6}
              maxLength={8000}
              defaultValue={row.notes ?? ''}
              placeholder="Lo que viste en la sesión: volumen real de mensajes, capturas, procesos, quién decide, objeciones…"
            />
            <div className="actions">
              <Submit pending="Redactando, puede tardar un par de minutos…">Guardar y volver a redactar</Submit>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <div className="row-top">
          <h3>Texto del diagnóstico</h3>
          <form action={redraft}>
            <input type="hidden" name="id" value={row.id} />
            <Submit className="secondary" pending="Redactando…">{row.draft ? 'Volver a redactar' : 'Redactar borrador'}</Submit>
          </form>
        </div>
        {row.draft?.model && (
          <p className="sub">
            Borrador {levelOf(row.draft.level)?.label ?? ''} redactado con {modelLabel(row.draft.model)}
            {row.draft.level && row.draft.level !== row.level ? ' — es de otro nivel: vuelve a redactar' : ''}
          </p>
        )}
        {row.draft_error && <p className="notice danger">El borrador falló: {row.draft_error}. Puedes escribirlo a mano o volver a intentarlo.</p>}
        {!row.draft && !row.draft_error && <p className="notice">El borrador se está redactando. Recarga en un minuto.</p>}
        {unverified.length > 0 && (
          <p className="notice warn">El borrador trae cifras que no salen de las respuestas: {unverified.join(', ')}. Corrígelas o bórralas antes de enviar.</p>
        )}
        <form action={saveReview} className="review-form">
          <input type="hidden" name="id" value={row.id} />
          <label htmlFor="resumen">Resumen en una frase</label>
          <textarea id="resumen" name="resumen" rows={2} defaultValue={text.resumen} />
          {result.dimensions.filter((d) => d.score !== null).map((d) => (
            <div key={d.id} className="review-field">
              <label htmlFor={`ev-${d.id}`}>Evidencia · {d.label}</label>
              <textarea id={`ev-${d.id}`} name={`evidencia.${d.id}`} rows={2} defaultValue={text.evidencia[d.id] ?? ''} />
            </div>
          ))}
          <label htmlFor="oportunidad">La oportunidad principal</label>
          <textarea id="oportunidad" name="oportunidad" rows={5} defaultValue={text.oportunidad} />
          <label htmlFor="riesgos">Riesgos y reglas</label>
          <textarea id="riesgos" name="riesgos" rows={3} defaultValue={text.riesgos} />
          <label htmlFor="tecnologia">Evaluación técnica (opcional; la redactan los niveles profundos)</label>
          <textarea id="tecnologia" name="tecnologia" rows={4} defaultValue={text.tecnologia ?? ''} />
          <label htmlFor="siguientePaso">Siguiente paso</label>
          <textarea id="siguientePaso" name="siguientePaso" rows={2} defaultValue={text.siguientePaso} />
          {ideas.length > 0 && (
            <fieldset className="ideas">
              <legend>Otras ideas para su negocio</legend>
              <p className="sub">Tareas que la IA vio fuera del catálogo. Solo salen en la ficha las que marques, sin precio: se cotizan aparte.</p>
              {ideas.map((idea, i) => (
                <div key={i} className="idea">
                  <input type="hidden" name={`idea.${i}.de`} value={row.draft!.draft.ideas![i].titulo} />
                  <label className="check">
                    <input type="checkbox" name={`idea.${i}.incluir`} value="si" defaultChecked={idea.incluir} />
                    Incluir en la ficha · <span className={idea.tipo === 'a-la-medida' ? 'pill' : 'pill warn'}>{IDEA_LABEL[idea.tipo]}</span>
                  </label>
                  <small>Hoy: {idea.tarea}</small>
                  <label htmlFor={`idea-${i}-t`}>Título</label>
                  <input id={`idea-${i}-t`} name={`idea.${i}.titulo`} defaultValue={idea.titulo} maxLength={120} />
                  <label htmlFor={`idea-${i}-c`}>Cómo se resolvería</label>
                  <textarea id={`idea-${i}-c`} name={`idea.${i}.como`} rows={2} defaultValue={idea.como} />
                </div>
              ))}
            </fieldset>
          )}
          <label htmlFor="status">Estado</label>
          <select id="status" name="status" defaultValue={row.status === 'nuevo' ? 'revisado' : row.status}>
            <option value="nuevo">{STATUS_LABEL.nuevo}</option>
            <option value="revisado">{STATUS_LABEL.revisado}</option>
            <option value="enviado">{STATUS_LABEL.enviado}</option>
          </select>
          <div className="actions">
            <Submit pending="Guardando…">Guardar</Submit>
            <a className="btn secondary" href={`/admin/ficha/${row.id}`} target="_blank" rel="noopener">Ver ficha para enviar</a>
          </div>
        </form>
      </section>

      <section className="card">
        <h3>Respuestas</h3>
        <dl className="answers">
          {answerRows(def, row.answers).map((a) => (
            <div key={a.label}><dt>{a.label}</dt><dd>{a.value}</dd></div>
          ))}
        </dl>
      </section>
    </div>
  );
}
