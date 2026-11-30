import assert from 'node:assert/strict';
import { handleReview, sampleSchema, type ReviewStore } from './response-review.ts';
import type { Area } from '../channels/order-pilot.ts';

if (import.meta.url === `file://${process.argv[1]}`) {
  const original = sampleSchema.parse({
    sample_id:'a'.repeat(64), business:'Taller', published:1000, decisions:{},
    cases:Array.from({length:20}, (_, i) => ({
      id:i+1, question:'Consulta ' + i, reference:'Referencia', draft:'Borrador original', sources:[],
    })),
  });
  assert.equal(sampleSchema.safeParse({...original, cases:original.cases.slice(1)}).success, false);
  let sample = {...original, revision:0};
  let retries = 0;
  const store: ReviewStore = {
    read:async () => structuredClone(sample),
    async save(revision, decisions) {
      if (revision !== sample.revision) { retries++; return false; }
      sample = {...sample, decisions, revision:revision + 1};
      return true;
    },
  };
  const url = 'http://localhost/api/piloto/pendientes?vista=respuestas';
  const get = async (area: Area) => (await handleReview(new Request(url), store, area, 'Taller')).json();
  const act = (area: Area, id: number, action: string, extra = {}) => handleReview(new Request(url, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({area, id, action, sampleId:original.sample_id, ...extra}),
  }), store, area, 'Taller');
  assert.equal((await act('ventas',1,'abrir',{area:'logistica'})).status, 403);
  assert.equal((await act('ventas',1,'abrir',{sampleId:'b'.repeat(64)})).status, 409);
  assert.equal((await act('ventas',1,'igual')).status, 409);
  assert.equal((await act('ventas',21,'abrir')).status, 400);
  assert.equal((await act('ventas',1,'abrir')).status, 200);
  assert.deepEqual((await get('logistica')).cases[0], {id:1});
  assert.equal((await act('ventas',1,'devuelta',{note:' '})).status, 400);
  assert.equal((await act('ventas',1,'corregida',{note:'Borrador original'})).status, 400);

  for (let id = 1; id <= 20; id++) {
    await Promise.all([act('ventas',id,'abrir'), act('logistica',id,'abrir')]);
    const results = await Promise.all([
      act('ventas',id,id === 1 ? 'corregida' : 'igual',{note:'Versión de Ventas'}),
      act('logistica',id,id === 2 ? 'devuelta' : 'igual',{note:'Falta la referencia'}),
    ]);
    assert.deepEqual(results.map(r => r.status), [200,200]);
  }
  assert.ok(retries > 0);
  const revision = sample.revision;
  assert.equal((await act('ventas',1,'corregida',{note:'Versión de Ventas'})).status, 200);
  assert.equal((await act('ventas',1,'igual')).status, 409);
  assert.equal(sample.revision, revision);
  const inbox = await get('ventas');
  assert.deepEqual(inbox.stats.map(s => [s.reviewed,s.unchanged,s.corrected,s.returned]), [[20,19,1,0],[20,19,0,1]]);
  assert.equal(inbox.bothReviewed, 20);
  assert.equal(inbox.bothUnchanged, 18);
  assert.equal((await get('logistica')).cases[0].note, '');
  assert.ok(inbox.stats.every(s => s.reviewMs >= 0 && s.waitMs > 0));
  const other = await handleReview(new Request(url), store, 'ventas', 'Otro negocio');
  assert.deepEqual(await other.json(), {area:'ventas', business:'Otro negocio', ready:false});
}
