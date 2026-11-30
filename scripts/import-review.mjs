import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { responseInbox, sampleSchema } from '../core/review/response-review.ts';
import { orderSettings, reviewSelectionFor } from '../core/channels/order-pilot.ts';
import { quotePilotFor } from '../core/channels/quote-pilot.ts';

export function readReviewSample(file) {
  const source = new DatabaseSync(file, {readOnly:true});
  try {
    source.exec('BEGIN');
    const batch = source.prepare('SELECT fingerprint AS sample_id, business, published FROM response_batch WHERE id = 1').get();
    if (!batch?.published) throw Error('La muestra local todavía no está publicada.');
    const cases = source.prepare('SELECT id, question, draft, reference, sources FROM response_cases ORDER BY id').all()
      .map(c => ({...c, sources:JSON.parse(c.sources)}));
    const rows = source.prepare('SELECT case_id, area, started, decided, outcome, note FROM response_decisions').all();
    const decisions = Object.fromEntries(rows.map(({area, case_id, ...d}) => [area + ':' + case_id, d]));
    const parsed = sampleSchema.safeParse({...batch, cases, decisions});
    if (!parsed.success) throw Error('La muestra está incompleta o contiene una decisión inválida.');
    return parsed.data;
  } finally { source.close(); }
}

async function run(args) {
  const [file, option, clientId] = args;
  if (!file || !(args.length === 1 || (args.length === 3 && option === '--publicar' && clientId))) {
    throw Error('Uso: node scripts/import-review.mjs <archivo.sqlite> [--publicar <id-del-cliente>]');
  }
  const sample = readReviewSample(file);
  const {stats} = responseInbox(sample, 'ventas');
  console.log(sample.business + ' · ' + sample.cases.length + ' borradores · ' + sample.sample_id);
  for (const s of stats) console.log(s.area + ' · ' + s.reviewed + (s.reviewed === 1 ? ' decisión guardada' : ' decisiones guardadas'));
  if (!option) return;
  const pilot = quotePilotFor(clientId);
  const setup = pilot ? orderSettings(clientId, pilot.digest) : reviewSelectionFor(clientId);
  if (setup?.reviewSample !== sample.sample_id || setup.business !== sample.business) {
    throw Error('La muestra y el negocio deben coincidir con la configuración del cliente de destino.');
  }
  const { db } = await import('../core/store/db.ts');
  const { error } = await db().from('response_review_samples').insert({client_id:clientId, ...sample});
  if (error?.code === '23505') throw Error('La muestra ya existe para este cliente. Se conservaron sus decisiones.');
  if (error) throw Error('Falló la importación en la base de destino (' + error.code + ').');
  console.log('Muestra importada para ' + clientId + '.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
