import { z } from 'zod';
import { areas, type Area } from '../channels/order-pilot.ts';

const outcomes = ['igual', 'corregida', 'devuelta'] as const;
const caseId = z.number().int().min(1).max(20);
const timestamp = z.number().int().positive().safe();
const sampleId = z.string().regex(/^[a-f0-9]{64}$/);
const entry = z.object({
  id: caseId, question: z.string().min(1), draft: z.string().min(1), reference: z.string(),
  sources: z.array(z.object({title: z.string(), text: z.string()})),
});
const decision = z.object({
  started: timestamp, decided: timestamp.nullable(), outcome: z.enum(outcomes).nullable(), note: z.string().nullable(),
});
type Decision = z.infer<typeof decision>;
export const sampleSchema = z.object({
  sample_id: sampleId, business: z.string().min(1), published: timestamp,
  cases: z.array(entry).length(20).refine(rows => rows.every((row, i) => row.id === i + 1)),
  decisions: z.record(z.string().regex(/^(ventas|logistica):([1-9]|1[0-9]|20)$/), decision),
}).refine(s => Object.values(s.decisions).every(d => d.started >= s.published &&
  (d.decided === null ? d.outcome === null && d.note === null :
    d.decided >= d.started && d.outcome !== null && (d.outcome === 'igual' || Boolean(d.note?.trim())))));
export type Sample = z.infer<typeof sampleSchema>;
export type StoredSample = Sample & {revision: number};
export const reviewInput = z.object({
  sampleId, area: z.enum(areas), id: caseId, action: z.enum(['abrir', ...outcomes]), note: z.string().max(6000).optional(),
}).strict();
type ReviewInput = z.infer<typeof reviewInput>;

function median(values: number[]) {
  if (!values.length) return null;
  values.sort((a,b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

export function responseInbox(sample: Sample, area: Area) {
  const {cases, decisions, published} = sample;
  const stats = areas.map(role => {
    const done = cases.map(c => decisions[role + ':' + c.id]).filter(d => d?.decided != null);
    return {
      area: role, reviewed: done.length, unchanged: done.filter(d => d.outcome === 'igual').length,
      corrected: done.filter(d => d.outcome === 'corregida').length, returned: done.filter(d => d.outcome === 'devuelta').length,
      waitMs: median(done.map(d => d.started - published)), reviewMs: median(done.map(d => d.decided - d.started)),
    };
  });
  const pairs = cases.map(c => areas.map(role => decisions[role + ':' + c.id]));
  return {
    area, sampleId: sample.sample_id, business: sample.business, published, ready: true, size: cases.length, stats,
    bothReviewed: pairs.filter(pair => pair.every(d => d?.decided != null)).length,
    bothUnchanged: pairs.filter(pair => pair.every(d => d?.outcome === 'igual')).length,
    cases: cases.map(c => {
      const mine = decisions[area + ':' + c.id];
      return mine ? {...c, ...mine} : {id: c.id};
    }),
  };
}

export interface ReviewStore {
  read(): Promise<StoredSample | null>;
  save(revision: number, decisions: Sample['decisions']): Promise<boolean>;
}

export async function handleReview(request: Request, store: ReviewStore, area: Area, business: string) {
  const json = (body: object, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'private, no-store'}});
  let input: ReviewInput;
  if (request.method === 'POST') {
    if (!request.headers.get('content-type')?.startsWith('application/json')) return json({}, 415);
    const parsed = reviewInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({error:'Revisa los datos de la decisión.'}, 400);
    input = parsed.data;
    if (input.area !== area) return json({error:'Vuelve a abrir el acceso de tu área.'}, 403);
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const sample = await store.read();
    if (!sample || sample.business !== business) return request.method === 'GET'
      ? json({area, business, ready:false}) : json({error:'La muestra no está disponible.'}, 404);
    if (!input) return json(responseInbox(sample, area));
    if (sample.sample_id !== input.sampleId) return json({error:'La muestra cambió. Actualiza la bandeja.'}, 409);
    const key = area + ':' + input.id;
    const previous = sample.decisions[key];
    let next: Decision;
    if (input.action === 'abrir') {
      next = previous ?? {started:Math.max(Date.now(), sample.published), decided:null, outcome:null, note:null};
    } else {
      if (!previous) return json({error:'Abre la consulta para iniciar la revisión.'}, 409);
      const note = input.action === 'igual' ? '' : (input.note ?? '').trim();
      if (input.action !== 'igual' && (!note || (input.action === 'corregida' && note === sample.cases[input.id - 1].draft.trim()))) {
        return json({error:'Escribe el texto corregido o el motivo de devolución.'}, 400);
      }
      if (previous.decided !== null && (previous.outcome !== input.action || (previous.note ?? '') !== note)) {
        return json({error:'Tu área ya guardó otra decisión. Actualiza la bandeja.'}, 409);
      }
      next = previous.decided !== null ? previous : {...previous, outcome:input.action, note, decided:Math.max(Date.now(), previous.started)};
    }
    if (next === previous) return json({inbox:responseInbox(sample, area)});
    const decisions = {...sample.decisions, [key]:next};
    if (await store.save(sample.revision, decisions)) return json({inbox:responseInbox({...sample, decisions}, area)});
  }
  return json({error:'La muestra se actualizó durante el guardado. Actualiza y vuelve a intentarlo.'}, 409);
}
