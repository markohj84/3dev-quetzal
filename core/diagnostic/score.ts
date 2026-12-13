import assert from 'node:assert';

/**
 * A diagnostic is a questionnaire a prospect fills in before the first call.
 * The questions, the rubric and the offers live in the client's folder; this
 * file only knows how to check the answers and turn them into numbers. Every
 * figure the report shows comes from here or from the prospect, never from the
 * model, so a reviewer can trace each one back to an answer or a written
 * assumption.
 */

/** 1 = the area is a problem today, 5 = measured and under control. */
export type Level = 1 | 2 | 3 | 4 | 5;
export type Scores = Partial<Record<string, Level>>;

interface BaseQuestion {
  id: string;
  section: string;
  label: string;
  help?: string;
  required?: boolean;
  /**
   * Where the form asks it. main (default): its own screen. optional: one
   * skippable screen near the end. final: on the last screen, with the
   * contact details. call: not on the form; asked in the call and typed in by
   * the reviewer, so it can never be required.
   */
  step?: 'main' | 'optional' | 'final' | 'call';
}

export interface Option {
  value: string;
  label: string;
  /** What choosing this option says about each dimension it touches. */
  scores?: Scores;
}

export type Question =
  | (BaseQuestion & {
      kind: 'number';
      unit?: string;
      min?: number;
      max?: number;
      bands?: { upTo: number; scores: Scores }[];
      /** Ranges to tap instead of typing: the value is one representative number of the range. */
      presets?: { label: string; value: number }[];
    })
  | (BaseQuestion & { kind: 'choice'; options: Option[] })
  | (BaseQuestion & { kind: 'multi'; options: Option[] })
  | (BaseQuestion & { kind: 'text'; maxLength?: number });

export type Answer = number | string | string[];
export type Answers = Record<string, Answer | undefined>;

export interface Savings {
  hoursPerMonth: number;
  /** Sales a month that the change would keep from being lost. */
  salesPerMonth: number;
}

export interface Offer {
  id: string;
  name: string;
  setup: number;
  monthly: number | null;
  /** One line for the price sheet. */
  summary?: string;
  /** Printed on the ficha as the quote's scope. Optional: without it the ficha shows only the price. */
  includes?: string[];
  delivery?: string | null;
  /** Payment terms, usage limits and costs paid to third parties, one line each. */
  terms?: string[];
}

export interface Opportunity {
  id: string;
  title: string;
  offer: Offer;
  /** False when the answers say this does not apply (no WhatsApp, already has a site). */
  applies(a: Answers): boolean;
  impact(a: Answers): Level;
  feasibility(a: Answers): Level;
  risk(a: Answers): Level;
  savings(a: Answers): Savings;
  /** Written into the report next to the figure, in the reader's words. */
  assumptions: string[];
}

export interface Economics {
  costPerHour: number;
  ticket: number;
  /** 0..1 */
  margin: number;
  /** The defaults used where the prospect left a field empty, said out loud. */
  assumptions: string[];
}

/**
 * How deep the written report goes and which model writes it. The first level
 * is the one the public form produces; the others are chosen in the review,
 * when the prospect pays for a deeper diagnostic. Figures stay deterministic
 * at every level: a larger model writes better, it does not calculate.
 */
export interface DraftLevel {
  id: string;
  label: string;
  /** Without one, the client's own chat model (assistant.config.ts). */
  model?: string;
  effort?: 'low' | 'medium' | 'high' | null;
  maxTokens?: number;
  /** Added to the drafting rules at this level only. */
  instructions?: string;
}

/** One layer of how the solution would be built: chosen by rules, never by the model. */
export interface StackItem {
  layer: string;
  choice: string;
  why: string;
  /** "por validar" when it depends on a system of the client's that nobody has looked at yet. */
  status: 'listo' | 'por validar';
  /** What running it costs a month, when the rules can estimate it. */
  monthlyUsd?: number | null;
}

/** What the app lends the rules: prices live outside core/ (the admin's pricing table). */
export interface StackContext {
  costUsd(model: string, usage: { input: number; output: number; cacheRead: number; cacheWrite: number }): number | null;
}

export interface DiagnosticDefinition {
  /** The product's name as the prospect sees it on the form, the ficha and the alert. */
  name: string;
  /** The form's headline: what the prospect gets, in their words. */
  title: string;
  intro: string;
  dimensions: { id: string; label: string }[];
  sections: { id: string; title: string }[];
  questions: Question[];
  opportunities: Opportunity[];
  economics(a: Answers): Economics;
  /** How the recommendation would be built, layer by layer. Optional: without it the report has no stack. */
  stack?(a: Answers, recommended: string | null, ctx: StackContext): StackItem[];
  /** At least one; the first is the default. */
  levels: DraftLevel[];
  /** Kept for the review: what the drafted text may and may not say. */
  draftRules: string;
  /** How the prospect reaches whoever sent the ficha; printed at its foot. */
  contact?: { email?: string; phone?: string; web?: string; booking?: string };
  /**
   * What the platform's owner builds beyond the catalog, in the prospect's
   * words. The draft uses it to tell ideas it can build to measure from ones
   * that need another tool. Without it every idea is marked as another tool.
   */
  customWork?: string;
  /** The full price list, printed as the ficha's last sheet. Optional: without it the ficha has no price sheet. */
  catalog?: { title: string; note?: string; offers: Offer[] }[];
}

export type Light = 'rojo' | 'amarillo' | 'verde';

export interface DimensionResult {
  id: string;
  label: string;
  score: number | null;
  light: Light | null;
}

export interface Roi {
  monthlySavings: number;
  hoursPerMonth: number;
  salesPerMonth: number;
  /** null when the monthly fee eats the savings: the report must say so, not invent a payback. */
  monthsToRecover: number | null;
  assumptions: string[];
}

export interface RankedOpportunity {
  id: string;
  title: string;
  offer: Offer;
  impact: Level;
  feasibility: Level;
  risk: Level;
  priority: number;
  roi: Roi;
}

export interface DiagnosticResult {
  dimensions: DimensionResult[];
  opportunities: RankedOpportunity[];
  /** The single recommendation: the top-ranked opportunity, or none. */
  recommended: string | null;
  /** Absent on diagnostics saved before the stack existed. */
  stack?: StackItem[];
}

export function light(score: number | null): Light | null {
  if (score === null) return null;
  return score < 2.5 ? 'rojo' : score < 3.5 ? 'amarillo' : 'verde';
}

/**
 * Keeps only what the definition asks for, in the shape it asks for. Returns
 * the clean answers or the ids of the questions that failed; unknown fields
 * are dropped, never stored.
 */
export function validateAnswers(def: DiagnosticDefinition, raw: Record<string, unknown>): { answers: Answers } | { errors: string[] } {
  const answers: Answers = {};
  const errors: string[] = [];
  for (const q of def.questions) {
    const value = raw[q.id];
    const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
    if (empty) {
      if (q.required) errors.push(q.id);
      continue;
    }
    if (q.kind === 'number') {
      const n = typeof value === 'number' ? value : Number(String(value).replace(/[,\s$%]/g, ''));
      if (!Number.isFinite(n) || (q.min !== undefined && n < q.min) || (q.max !== undefined && n > q.max)) errors.push(q.id);
      else answers[q.id] = n;
    } else if (q.kind === 'choice') {
      if (typeof value === 'string' && q.options.some((o) => o.value === value)) answers[q.id] = value;
      else errors.push(q.id);
    } else if (q.kind === 'multi') {
      const list = (Array.isArray(value) ? value : [value]).map(String);
      if (list.every((v) => q.options.some((o) => o.value === v))) answers[q.id] = [...new Set(list)];
      else errors.push(q.id);
    } else {
      if (typeof value === 'string') answers[q.id] = value.trim().slice(0, q.maxLength ?? 600);
      else errors.push(q.id);
    }
  }
  return errors.length ? { errors } : { answers };
}

function contributions(q: Question, a: Answer | undefined): Scores[] {
  if (a === undefined) return [];
  if (q.kind === 'number') {
    const band = q.bands?.find((b) => (a as number) <= b.upTo);
    return band ? [band.scores] : [];
  }
  if (q.kind === 'choice') {
    const o = q.options.find((x) => x.value === a);
    return o?.scores ? [o.scores] : [];
  }
  if (q.kind === 'multi') {
    return q.options.filter((o) => (a as string[]).includes(o.value) && o.scores).map((o) => o.scores!);
  }
  return [];
}

export function scoreDimensions(def: DiagnosticDefinition, answers: Answers): DimensionResult[] {
  const sums = new Map<string, { total: number; n: number }>();
  for (const q of def.questions) {
    for (const scores of contributions(q, answers[q.id])) {
      for (const [dim, level] of Object.entries(scores)) {
        const s = sums.get(dim) ?? { total: 0, n: 0 };
        s.total += level!;
        s.n += 1;
        sums.set(dim, s);
      }
    }
  }
  return def.dimensions.map(({ id, label }) => {
    const s = sums.get(id);
    const score = s ? Math.round((s.total / s.n) * 10) / 10 : null;
    return { id, label, score, light: light(score) };
  });
}

export function computeRoi(savings: Savings, economics: Economics, offer: Offer, assumptions: string[]): Roi {
  const hours = Math.max(0, savings.hoursPerMonth);
  const sales = Math.max(0, savings.salesPerMonth);
  const monthlySavings = Math.round(hours * economics.costPerHour + sales * economics.ticket * economics.margin);
  const net = monthlySavings - (offer.monthly ?? 0);
  return {
    monthlySavings,
    hoursPerMonth: Math.round(hours * 10) / 10,
    salesPerMonth: Math.round(sales * 10) / 10,
    monthsToRecover: net > 0 ? Math.round((offer.setup / net) * 10) / 10 : null,
    assumptions: [...assumptions, ...economics.assumptions],
  };
}

/** Impact times feasibility, less the risk: a big win that cannot be built or could hurt ranks below a sure one. */
export const priority = (impact: Level, feasibility: Level, risk: Level) => impact * feasibility - risk;

const noPrices: StackContext = { costUsd: () => null };

export function diagnose(def: DiagnosticDefinition, answers: Answers, ctx: StackContext = noPrices): DiagnosticResult {
  const economics = def.economics(answers);
  const opportunities = def.opportunities
    .filter((o) => o.applies(answers))
    .map((o) => {
      const impact = o.impact(answers);
      const feasibility = o.feasibility(answers);
      const risk = o.risk(answers);
      return {
        id: o.id,
        title: o.title,
        offer: o.offer,
        impact,
        feasibility,
        risk,
        priority: priority(impact, feasibility, risk),
        roi: computeRoi(o.savings(answers), economics, o.offer, o.assumptions),
      };
    })
    // Stable: on a tie, the order the client wrote them in decides.
    .sort((x, y) => y.priority - x.priority);
  const recommended = opportunities[0]?.id ?? null;
  const stack = def.stack?.(answers, recommended, ctx);
  return { dimensions: scoreDimensions(def, answers), opportunities, recommended, ...(stack ? { stack } : {}) };
}

/**
 * The reviewer may accept another of the opportunities that applied (one the
 * draft suggested after reading the prospect's comments). Anything else keeps
 * the rules' choice: an override never invents an option or a figure.
 */
export function withRecommendation(result: DiagnosticResult, id: string | null | undefined): DiagnosticResult {
  if (!id || !result.opportunities.some((o) => o.id === id)) return result;
  return { ...result, recommended: id };
}

/** For a client's own self-test: references that would only fail in front of a prospect. */
export function checkDefinition(def: DiagnosticDefinition): string[] {
  const problems: string[] = [];
  const dims = new Set(def.dimensions.map((d) => d.id));
  const sections = new Set(def.sections.map((s) => s.id));
  const ids = new Set<string>();
  for (const q of def.questions) {
    if (ids.has(q.id)) problems.push(`pregunta repetida: ${q.id}`);
    ids.add(q.id);
    if (!sections.has(q.section)) problems.push(`${q.id}: sección desconocida ${q.section}`);
    if (q.required && q.step === 'call') problems.push(`${q.id}: obligatoria pero fuera del formulario`);
    if (q.kind === 'number') {
      for (const p of q.presets ?? []) {
        if ((q.min !== undefined && p.value < q.min) || (q.max !== undefined && p.value > q.max)) problems.push(`${q.id}: rango "${p.label}" fuera de min/max`);
      }
    }
    const scoreSets =
      q.kind === 'number' ? (q.bands ?? []).map((b) => b.scores) : q.kind === 'choice' || q.kind === 'multi' ? q.options.map((o) => o.scores ?? {}) : [];
    for (const s of scoreSets) for (const d of Object.keys(s)) if (!dims.has(d)) problems.push(`${q.id}: dimensión desconocida ${d}`);
    if (q.kind === 'number' && q.bands) {
      for (let i = 1; i < q.bands.length; i++) if (q.bands[i].upTo <= q.bands[i - 1].upTo) problems.push(`${q.id}: bandas fuera de orden`);
    }
  }
  if (!def.levels?.length) problems.push('sin niveles de redacción');
  const levelIds = new Set<string>();
  for (const l of def.levels ?? []) {
    if (levelIds.has(l.id)) problems.push(`nivel repetido: ${l.id}`);
    levelIds.add(l.id);
  }
  for (const d of dims) {
    const touched = def.questions.some((q) =>
      q.kind === 'number' ? q.bands?.some((b) => d in b.scores) : q.kind !== 'text' && q.options.some((o) => o.scores && d in o.scores),
    );
    if (!touched) problems.push(`ninguna pregunta califica la dimensión ${d}`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const offer = { id: 'x', name: 'Asistente', setup: 6000, monthly: null };
  const def: DiagnosticDefinition = {
    name: 'n',
    title: 't',
    intro: 'i',
    draftRules: '',
    dimensions: [
      { id: 'atencion', label: 'Atención' },
      { id: 'datos', label: 'Datos' },
    ],
    sections: [{ id: 's', title: 'S' }],
    questions: [
      { id: 'msgs', section: 's', label: 'Mensajes al día', kind: 'number', min: 0, required: true, bands: [{ upTo: 10, scores: { atencion: 4 } }, { upTo: 1e9, scores: { atencion: 2 } }] },
      { id: 'resp', section: 's', label: 'Respuesta', kind: 'choice', options: [{ value: 'rapido', label: 'Rápido', scores: { atencion: 5 } }, { value: 'tarde', label: 'Tarde', scores: { atencion: 1 } }] },
      { id: 'info', section: 's', label: 'Info escrita', kind: 'choice', options: [{ value: 'no', label: 'No', scores: { datos: 1 } }] },
      { id: 'canales', section: 's', label: 'Canales', kind: 'multi', options: [{ value: 'wa', label: 'WhatsApp' }, { value: 'web', label: 'Web' }] },
      { id: 'nota', section: 's', label: 'Nota', kind: 'text', maxLength: 5 },
    ],
    opportunities: [
      { id: 'chico', title: 'Chico', offer, applies: () => true, impact: () => 2, feasibility: () => 5, risk: () => 1, savings: () => ({ hoursPerMonth: 1, salesPerMonth: 0 }), assumptions: [] },
      { id: 'grande', title: 'Grande', offer, applies: () => true, impact: () => 5, feasibility: () => 4, risk: () => 2, savings: () => ({ hoursPerMonth: 20, salesPerMonth: 2 }), assumptions: ['20 h'] },
      { id: 'nunca', title: 'No aplica', offer, applies: () => false, impact: () => 5, feasibility: () => 5, risk: () => 1, savings: () => ({ hoursPerMonth: 0, salesPerMonth: 0 }), assumptions: [] },
    ],
    economics: () => ({ costPerHour: 50, ticket: 1000, margin: 0.3, assumptions: ['margen 30%'] }),
    levels: [{ id: 'express', label: 'Express' }],
  };
  assert.deepEqual(checkDefinition(def), []);

  // Validation: required, ranges, unknown options, unknown fields dropped, text capped.
  assert.deepEqual(validateAnswers(def, {}), { errors: ['msgs'] });
  assert.deepEqual(validateAnswers(def, { msgs: '-3' }), { errors: ['msgs'] });
  assert.deepEqual(validateAnswers(def, { msgs: '12', resp: 'otro' }), { errors: ['resp'] });
  assert.deepEqual(validateAnswers(def, { msgs: '1,200', canales: ['wa', 'wa'], nota: '  abcdefgh ', extra: 'x' }), {
    answers: { msgs: 1200, canales: ['wa'], nota: 'abcde' },
  });
  assert.deepEqual(validateAnswers(def, { msgs: 5, canales: ['fax'] }), { errors: ['canales'] });

  // Scoring: averages per dimension, null where nothing was answered.
  const a = { msgs: 40, resp: 'tarde' };
  const dims = scoreDimensions(def, a);
  assert.deepEqual(dims, [
    { id: 'atencion', label: 'Atención', score: 1.5, light: 'rojo' },
    { id: 'datos', label: 'Datos', score: null, light: null },
  ]);
  assert.equal(light(3.4), 'amarillo');
  assert.equal(light(3.5), 'verde');

  // Ranking and the single recommendation.
  const r = diagnose(def, a);
  assert.deepEqual(r.opportunities.map((o) => o.id), ['grande', 'chico']);
  assert.equal(r.recommended, 'grande');
  assert.equal(r.stack, undefined, 'sin reglas de stack no hay stack');
  const withStack = diagnose(
    { ...def, stack: (_a, rec, ctx) => [{ layer: 'Modelo', choice: rec ?? '-', why: 'w', status: 'listo', monthlyUsd: ctx.costUsd('m', { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }) }] },
    a,
    { costUsd: () => 2 },
  );
  assert.deepEqual(withStack.stack, [{ layer: 'Modelo', choice: 'grande', why: 'w', status: 'listo', monthlyUsd: 2 }], 'las reglas reciben la recomendación y los precios');
  assert.equal(r.opportunities[0].priority, 18);
  // 20 h × 50 + 2 ventas × 1000 × 0.3 = 1,600 al mes; 6000 / 1600 = 3.75 → 3.8 meses.
  assert.equal(r.opportunities[0].roi.monthlySavings, 1600);
  assert.equal(r.opportunities[0].roi.monthsToRecover, 3.8);
  assert.deepEqual(r.opportunities[0].roi.assumptions, ['20 h', 'margen 30%']);

  // An accepted suggestion changes the recommendation only to an option that applied.
  assert.equal(withRecommendation(r, 'chico').recommended, 'chico');
  assert.equal(withRecommendation(r, 'nunca').recommended, 'grande', 'no aplicaba: se queda la de las reglas');
  assert.equal(withRecommendation(r, null), r);

  // A monthly fee larger than the savings: no payback, said as such.
  const roi = computeRoi({ hoursPerMonth: 1, salesPerMonth: 0 }, def.economics({}), { ...offer, monthly: 5000 }, []);
  assert.equal(roi.monthsToRecover, null);

  // Definition mistakes are caught before a prospect sees them.
  const broken = { ...def, questions: [...def.questions, { id: 'msgs', section: 'zz', label: 'x', kind: 'choice' as const, options: [{ value: 'a', label: 'a', scores: { otra: 3 as Level } }] }] };
  assert.deepEqual(checkDefinition(broken), ['pregunta repetida: msgs', 'msgs: sección desconocida zz', 'msgs: dimensión desconocida otra']);
  assert.deepEqual(checkDefinition({ ...def, levels: [] }), ['sin niveles de redacción']);
  const offForm = { ...def, questions: def.questions.map((q) => (q.id === 'msgs' ? { ...q, step: 'call' as const, presets: [{ label: 'x', value: -1 }] } : q)) };
  assert.deepEqual(checkDefinition(offForm), ['msgs: obligatoria pero fuera del formulario', 'msgs: rango "x" fuera de min/max']);

  console.log('diagnostic/score.ts self-check passed');
}
