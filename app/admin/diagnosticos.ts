import assert from 'node:assert';
import type { Answer, DiagnosticDefinition } from '../../core/diagnostic/score.ts';
import type { Draft, Idea } from '../../core/diagnostic/draft.ts';
import type { DiagnosticRow } from '../../core/diagnostic/store.ts';

export const STATUS_LABEL = { nuevo: 'Por revisar', revisado: 'Revisado', enviado: 'Enviado' } as const;
export const IDEA_LABEL = { 'a-la-medida': 'La hacemos a la medida', 'otra-herramienta': 'Otra herramienta' } as const;
export const LIGHT_LABEL = { rojo: 'Urgente', amarillo: 'Mejorable', verde: 'Bajo control' } as const;

export const dolares = (n: number) => `US$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;

export const peso = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** claude-opus-5-5 → Claude Opus 5.5; anything else as it came. */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : id;
}

/** What the review shows and the ficha prints: the person's edits win over the model's draft, field by field. */
export function reportText(row: Pick<DiagnosticRow, 'draft' | 'final'>): Draft {
  const draft = row.draft?.draft;
  const f = row.final ?? {};
  const evidencia: Record<string, string> = { ...(draft?.evidencia ?? {}) };
  for (const [k, value] of Object.entries(f)) if (k.startsWith('evidencia.')) evidencia[k.slice('evidencia.'.length)] = value;
  return {
    resumen: f.resumen ?? draft?.resumen ?? '',
    evidencia,
    oportunidad: f.oportunidad ?? draft?.oportunidad ?? '',
    riesgos: f.riesgos ?? draft?.riesgos ?? '',
    siguientePaso: f.siguientePaso ?? draft?.siguientePaso ?? '',
    tecnologia: f.tecnologia ?? draft?.tecnologia ?? '',
  };
}

export interface ReviewIdea extends Idea {
  /** Ticked by the reviewer: only these print on the ficha. */
  incluir: boolean;
}

/**
 * The draft's ideas with the reviewer's edits. An edit is tied to the title the
 * model wrote (`idea.N.de`), so a redraft with other ideas doesn't inherit it.
 */
export function reviewIdeas(row: Pick<DiagnosticRow, 'draft' | 'final'>): ReviewIdea[] {
  const f = row.final ?? {};
  return (row.draft?.draft.ideas ?? []).map((idea, i) => {
    const mine = f[`idea.${i}.de`] === idea.titulo;
    return {
      ...idea,
      titulo: (mine && f[`idea.${i}.titulo`]) || idea.titulo,
      como: (mine && f[`idea.${i}.como`]) || idea.como,
      incluir: mine && f[`idea.${i}.incluir`] === 'si',
    };
  });
}

/** Answers in the words the prospect saw, for the review. */
export function answerRows(def: DiagnosticDefinition | null, answers: Record<string, Answer | undefined>): { label: string; value: string }[] {
  if (!def) return Object.entries(answers).map(([label, v]) => ({ label, value: Array.isArray(v) ? v.join(', ') : String(v) }));
  return def.questions
    .filter((q) => answers[q.id] !== undefined)
    .map((q) => {
      const a = answers[q.id]!;
      const value =
        q.kind === 'choice'
          ? (q.options.find((o) => o.value === a)?.label ?? String(a))
          : q.kind === 'multi'
            ? (a as string[]).map((x) => q.options.find((o) => o.value === x)?.label ?? x).join(', ')
            : q.kind === 'number'
              ? `${(a as number).toLocaleString('en-US')}${q.unit ? ` ${q.unit}` : ''}`
              : String(a);
      return { label: q.label, value };
    });
}

/** The review form's fields into the `final` column: blanks are dropped, so a cleared field falls back to the draft. */
export function finalFromForm(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    const known = k === 'resumen' || k === 'oportunidad' || k === 'riesgos' || k === 'siguientePaso' || k === 'tecnologia' || k.startsWith('evidencia.');
    if (!known && !/^idea\.[0-2]\.(de|titulo|como|incluir)$/.test(k)) continue;
    const text = String(v).trim().slice(0, 1200);
    if (text) out[k] = text;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const draft = { draft: { resumen: 'A', evidencia: { atencion: 'x', datos: 'y' }, oportunidad: 'B', riesgos: 'C', siguientePaso: 'D' }, unverifiedNumbers: [] };
  assert.deepEqual(reportText({ draft, final: null }), { ...draft.draft, tecnologia: '' });
  assert.deepEqual(reportText({ draft, final: { resumen: 'A2', 'evidencia.datos': 'y2', tecnologia: 'T' } }), { ...draft.draft, resumen: 'A2', evidencia: { atencion: 'x', datos: 'y2' }, tecnologia: 'T' });
  assert.deepEqual(reportText({ draft: null, final: null }).resumen, '');

  const form = new FormData();
  form.set('resumen', '  Hola  ');
  form.set('riesgos', '   ');
  form.set('evidencia.atencion', 'z');
  form.set('status', 'revisado');
  assert.deepEqual(finalFromForm(form), { resumen: 'Hola', 'evidencia.atencion': 'z' });

  const withIdeas = { draft: { ...draft.draft, ideas: [{ titulo: 'Cotizaciones', tarea: 't', como: 'c', tipo: 'a-la-medida' as const }] }, unverifiedNumbers: [] };
  assert.equal(reviewIdeas({ draft: withIdeas, final: null })[0].incluir, false, 'nada sale sin palomita');
  const kept = reviewIdeas({ draft: withIdeas, final: { 'idea.0.de': 'Cotizaciones', 'idea.0.incluir': 'si', 'idea.0.como': 'c2' } })[0];
  assert.deepEqual([kept.incluir, kept.como, kept.titulo], [true, 'c2', 'Cotizaciones']);
  assert.equal(reviewIdeas({ draft: withIdeas, final: { 'idea.0.de': 'Otra', 'idea.0.incluir': 'si' } })[0].incluir, false, 'la palomita era de otra idea');
  const ideaForm = new FormData();
  ideaForm.set('idea.0.de', 'Cotizaciones');
  ideaForm.set('idea.0.incluir', 'si');
  ideaForm.set('idea.7.incluir', 'si');
  assert.deepEqual(finalFromForm(ideaForm), { 'idea.0.de': 'Cotizaciones', 'idea.0.incluir': 'si' });

  assert.equal(peso(5900), '$5,900');
  assert.equal(modelLabel('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(modelLabel('claude-haiku-4-5-20251001'), 'Claude Haiku 4.5');
  assert.equal(modelLabel('otro'), 'otro');
  console.log('admin/diagnosticos.ts self-check passed');
}
