import assert from 'node:assert';
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkDefinition, diagnose, type DiagnosticDefinition } from '../../core/diagnostic/score.ts';
import { costUsd } from '../admin/pricing.ts';

/** A client offers the diagnostic by shipping clients/<folder>/diagnostic.ts; without it, /diagnostico is a 404. */
export async function loadDefinition(folder: string): Promise<DiagnosticDefinition | null> {
  try {
    await access(join(process.cwd(), 'clients', folder, 'diagnostic.ts'));
  } catch {
    return null;
  }
  const mod = (await import(`../../clients/${folder}/diagnostic.ts`)) as { default: DiagnosticDefinition };
  return mod.default;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const folders = (await readdir(join(process.cwd(), 'clients'), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  let checked = 0;
  for (const folder of folders) {
    const def = await loadDefinition(folder);
    if (!def) continue;
    assert.deepEqual(checkDefinition(def), [], `clients/${folder}/diagnostic.ts`);
    // Every opportunity can be scored on an empty form without throwing, and stays in range.
    for (const o of def.opportunities) {
      for (const level of [o.impact({}), o.feasibility({}), o.risk({})]) assert.ok(level >= 1 && level <= 5, `${folder}/${o.id}`);
      assert.ok(o.offer.setup > 0, `${folder}/${o.id}: oferta sin precio`);
    }
    // A deeper level's model needs a price, or /admin shows its cost as "sin precio".
    for (const l of def.levels) {
      if (l.model) assert.notEqual(costUsd(l.model, { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }), null, `${folder}/${l.id}: ${l.model} sin precio en app/admin/pricing.ts`);
    }
    checked++;
  }
  assert.equal(await loadDefinition('no-existe'), null);

  const def = await loadDefinition('3dev');
  if (def) {
    // A clinic flooded on WhatsApp that goes quiet at night: the assistant wins, with figures traceable to the answers.
    const prices = { costUsd };
    const result = diagnose(def, {
      ticket: 1500,
      ventas_mes: 40,
      canales: ['whatsapp', 'instagram', 'web'],
      mensajes_dia: 50,
      respuesta_horario: 'horas',
      respuesta_fuera: 'no_contesta',
      info_escrita: 'parcial',
      datos_sensibles: 'algunos',
      seguimiento: 'manual',
    }, prices);
    assert.equal(result.recommended, 'asistente-whatsapp');
    // The stack: WhatsApp channel, the fast model with a cost, knowledge still to write.
    const layer = (name: string) => result.stack?.find((s) => s.layer === name);
    assert.match(layer('Canal')!.choice, /WhatsApp/);
    assert.equal(layer('Modelo de IA')!.choice, 'Claude Haiku 5.5');
    assert.ok((layer('Modelo de IA')!.monthlyUsd ?? 0) > 0, 'el modelo trae costo mensual');
    assert.equal(layer('Conocimiento del negocio')!.status, 'por validar');
    assert.equal(layer('Integraciones'), undefined, 'sin automatización no hay integraciones');
    const top = result.opportunities[0];
    // 50 × 30 × 0.6 × 2 / 60 = 30 h × $50 + 40 × 0.1 × 1,500 × 0.3 = 1,500 + 1,800.
    assert.equal(top.roi.hoursPerMonth, 30);
    assert.equal(top.roi.monthlySavings, 3300);
    assert.equal(result.dimensions.find((d) => d.id === 'atencion')?.light, 'rojo');

    // No site and drowning in manual work: the agent can outrank the assistant.
    const busy = diagnose(def, {
      ticket: 20000,
      ventas_mes: 30,
      canales: ['telefono'],
      mensajes_dia: 5,
      respuesta_horario: 'hora',
      respuesta_fuera: 'contesto',
      info_escrita: 'completa',
      datos_sensibles: 'no',
      captura_manual: 'mucho',
      cotizacion_min: 90,
      seguimiento: 'no',
      integrados: 'si',
      sistemas: ['pos', 'excel'],
      sistemas_nombres: 'Contpaqi',
    }, { costUsd });
    assert.equal(busy.recommended, 'agente');
    // High tickets and long quotes: the careful model, n8n, and the client's systems to validate.
    assert.equal(busy.stack?.find((s) => s.layer === 'Modelo de IA')?.choice, 'Claude Sonnet 5.5');
    assert.match(busy.stack?.find((s) => s.layer === 'Automatización')?.choice ?? '', /n8n/);
    const integ = busy.stack?.find((s) => s.layer === 'Integraciones');
    assert.equal(integ?.status, 'por validar');
    assert.match(integ?.choice ?? '', /punto de venta.*Contpaqi/);
  }

  console.log(`diagnostico/definition.ts self-check passed (${checked} cliente(s) con diagnóstico)`);
}
