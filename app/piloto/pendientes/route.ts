import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clientDir, getAssistantOrNull } from '../../assistant';
import { quotePilotFor } from '../../../core/channels/quote-pilot';
import { orderSettings } from '../../../core/channels/order-pilot';

export async function GET(request: Request) {
  const client = await getAssistantOrNull();
  const pilot = client && quotePilotFor(client.config.id);
  const setup = pilot && orderSettings(client.config.id,pilot.digest);
  if (!setup || Date.now() >= pilot.expiresAt * 1000) return new Response(null,{status:404});
  const review = new URL(request.url).searchParams.get('vista') === 'respuestas';
  if (review && !setup.reviewSample) return new Response(null,{status:404});
  const page = review ? join(clientDir('_plantilla'), 'revision-respuestas.html') : join(client.dir, 'piloto-pendientes.html');
  return new Response(await readFile(page), {headers:{
    'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }});
}
