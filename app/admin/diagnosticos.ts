import assert from 'node:assert';
import type { Answer, DiagnosticDefinition } from '../../core/diagnostic/score.ts';
import type { Draft } from '../../core/diagnostic/draft.ts';
import type { DiagnosticRow } from '../../core/diagnostic/store.ts';

export const STATUS_LABEL = { nuevo: 'Por revisar', revisado: 'Revisado', enviado: 'Enviado' } as const;
export const LIGHT_LABEL = { rojo: 'Urgente', amarillo: 'Mejorable', verde: 'Bajo control' } as const;

export const peso = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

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
  };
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
    if (!(k === 'resumen' || k === 'oportunidad' || k === 'riesgos' || k === 'siguientePaso' || k.startsWith('evidencia.'))) continue;
    const text = String(v).trim().slice(0, 1200);
    if (text) out[k] = text;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const draft = { draft: { resumen: 'A', evidencia: { atencion: 'x', datos: 'y' }, oportunidad: 'B', riesgos: 'C', siguientePaso: 'D' }, unverifiedNumbers: [] };
  assert.deepEqual(reportText({ draft, final: null }), draft.draft);
  assert.deepEqual(reportText({ draft, final: { resumen: 'A2', 'evidencia.datos': 'y2' } }), { ...draft.draft, resumen: 'A2', evidencia: { atencion: 'x', datos: 'y2' } });
  assert.deepEqual(reportText({ draft: null, final: null }).resumen, '');

  const form = new FormData();
  form.set('resumen', '  Hola  ');
  form.set('riesgos', '   ');
  form.set('evidencia.atencion', 'z');
  form.set('status', 'revisado');
  assert.deepEqual(finalFromForm(form), { resumen: 'Hola', 'evidencia.atencion': 'z' });

  assert.equal(peso(5900), '$5,900');
  console.log('admin/diagnosticos.ts self-check passed');
}
