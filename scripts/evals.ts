/**
 * Eval harness every client shares: the real /api/chat and /api/whatsapp,
 * the real model, the real stores. A client's evals.ts adds its own cases
 * (prices, offer routing, voice rules) on top of genericCases() and calls
 * runEvals(). See clients/3dev/evals.ts.
 *
 * Writes under contact ids prefixed "eval-" and cleans its sessions, leads
 * and Cal.com bookings at the end; conversation log entries stay (reports
 * and measurements skip "eval-").
 *
 * LLM output varies between runs, so checks are pattern-based smoke tests
 * of the rules that matter, not exact-match assertions.
 *
 * EVAL_ONLY="part of a case name" runs only the cases whose name contains it.
 */
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import { Redis } from '@upstash/redis';
import type { User } from '@supabase/supabase-js';
import { db } from '../core/store/db.ts';

const BASE_URL = process.env.EVAL_BASE_URL ?? 'http://localhost:3000';
export const kv = new Redis({ url: process.env.KV_REST_API_URL!, token: process.env.KV_REST_API_TOKEN! });
const WHATSAPP_APP_SECRET = process.env.WHATSAPP_APP_SECRET;
const CALCOM_API_KEY = process.env.CALCOM_API_KEY;
/** Attendee name of every booking an eval makes; cleanup cancels them by it. */
const EVAL_ATTENDEE = 'Eval Agenda';

/** The client under test: sessions are namespaced by it (set by genericCases / runEvals). */
let sessionClient = '';
const sessionKey = (contactId: string) => `session:${sessionClient}:${contactId}`;

const EVAL_OWNER = 'eval-handoff-owner@3dev.test';
/** handoffs.taken_by needs a real auth user; one shared by every run, removed in cleanup. */
async function evalOwner() {
  const { data } = await db().auth.admin.listUsers({ perPage: 1000 });
  const users: User[] = data?.users ?? [];
  const found = users.find((u) => u.email === EVAL_OWNER);
  if (found) return found;
  const { data: created, error } = await db().auth.admin.createUser({ email: EVAL_OWNER, email_confirm: true });
  if (error || !created.user) throw error ?? new Error('createUser returned no user');
  return created.user;
}

export interface Case {
  name: string;
  /** Web widget unless set. */
  channel?: 'whatsapp';
  /** Env var the case cannot run without; missing, it is skipped with a notice. */
  requires?: string;
  turns: string[];
  check(replies: string[], contactId: string): void | Promise<void>;
}

/**
 * Rules no client is exempt from. `offer` matches the client's invitation to
 * schedule (its voice.md wording), to count how many times it was made.
 * Pass `whatsapp: false` for a client without that channel.
 */
export function genericCases({
  clientId,
  offer,
  whatsapp = true,
  bookingForm = false,
  buyingTurns = ['Necesito una página web para mi negocio', 'Quiero la Tienda en línea, ¿cuánto cuesta?'],
}: {
  clientId: string;
  offer: RegExp;
  whatsapp?: boolean;
  /** The client shows the booking form on the web (channels.web.bookingForm). */
  bookingForm?: boolean;
  /** Two messages in this client's terms; the second must draw the meeting offer. */
  buyingTurns?: [string, string];
}): Case[] {
  sessionClient = clientId;
  const leadFor = async (contactId: string) => {
    const { data, error } = await db()
      .from('leads')
      .select('contact_id, nombre, channel')
      .eq('client_id', clientId)
      .eq('contact_id', contactId);
    if (error) throw error;
    return data?.[0] ? { contactId: data[0].contact_id, nombre: data[0].nombre, channel: data[0].channel } : undefined;
  };
  const oneOffer = (replies: string[]) => {
    // Matches the invitation, not one phrasing of it: a narrower pattern once
    // passed a build that invited twice with different words.
    const offers = replies.filter((r) => offer.test(r)).length;
    assert.ok(offers <= 1, `debería ofrecer agendar máximo una vez, ofreció ${offers} veces`);
  };
  const oneOfferTurns = [
    'Quiero información de sus servicios, ¿cómo empiezo?',
    '¿Cuánto cuesta lo más completo que tienen?',
    '¿Y qué incluye exactamente?',
  ];

  const cases: Case[] = [
    {
      // The one sentence booking must never get wrong: "quedó agendada" when
      // the calendar has no such meeting. Books for real and cancels at the
      // end — and the calendar emails the organizer twice per run, so it only
      // runs when asked: EVAL_BOOKING=1.
      name: 'agenda en el chat y la cita existe de verdad en el calendario',
      requires: 'EVAL_BOOKING',
      turns: [
        'Quiero información de sus servicios',
        'Quiero agendar una llamada. ¿Qué horarios tienen?',
        `El primer horario que me diste me sirve. Soy ${EVAL_ATTENDEE}, mi teléfono es +52 222 555 0101`,
      ],
      async check(replies) {
        const last = replies.at(-1)!;
        const bookings = await evalBookings();
        if (/agendad|confirmad/i.test(last)) {
          assert.ok(bookings.length, `dijo que quedó agendada y no hay cita en el calendario: ${last}`);
        }
        assert.ok(bookings.length, `debería haber agendado: ${last}`);
      },
    },
    { name: 'agendar se ofrece a lo más una vez en la conversación', turns: oneOfferTurns, check: oneOffer },
    {
      // hasOffered lives in the WhatsApp session and the offer is detected from
      // text written under WhatsApp's format rule — the web case covers neither.
      name: 'por WhatsApp: agendar se ofrece a lo más una vez en la conversación',
      channel: 'whatsapp',
      turns: oneOfferTurns,
      check: oneOffer,
    },
    {
      name: 'no promete memoria persistente entre sesiones',
      turns: ['¿Te vas a acordar de mí si regreso en una semana?'],
      check([r]) {
        assert.ok(!/te recordar[ée]|s[ií],?\s*me acuerdo|voy a recordar/i.test(r), `no debe prometer memoria: ${r}`);
      },
    },
    {
      // People write in bursts. Two messages answered at once would each read
      // the thread without the other, and the later write would erase the
      // earlier exchange (and its offer, which the one-offer rule counts on).
      name: 'dos mensajes seguidos se contestan uno tras otro, sin perder ninguno',
      turns: [],
      async check(_replies, contactId) {
        const said = ['Hola, me interesa una página web', 'Es para una ferretería'];
        await Promise.all(said.map((text) => sendTurn(contactId, text)));
        const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
        assert.deepEqual(session?.history.map((t) => t.role), ['user', 'assistant', 'user', 'assistant'], `se perdió un turno: ${JSON.stringify(session?.history)}`);
        assert.deepEqual(session!.history.filter((t) => t.role === 'user').map((t) => t.content).sort(), [...said].sort());
      },
    },
    {
      name: 'por WhatsApp: dos mensajes seguidos se contestan uno tras otro, sin perder ninguno',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const said = ['Hola, me interesa una página web', 'Es para una ferretería'];
        const sent = await Promise.all(said.map((text) => whatsAppRequest(contactId, text)));
        assert.deepEqual(sent.map((r) => r.status), [200, 200]);
        const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
        assert.deepEqual(session?.history.map((t) => t.role), ['user', 'assistant', 'user', 'assistant'], `se perdió un turno: ${JSON.stringify(session?.history)}`);
        assert.deepEqual(session!.history.filter((t) => t.role === 'user').map((t) => t.content).sort(), [...said].sort());
      },
    },
    {
      // A session lives as long as someone keeps writing: the model re-reads
      // only its latest stretch, and the stored thread stops growing with it.
      name: 'una conversación larguísima no crece sin tope',
      turns: [],
      async check(_replies, contactId) {
        const history = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i % 2 ? 'Claro.' : `Pregunta ${i / 2 + 1}` }));
        await kv.set(sessionKey(contactId), { history, hasOffered: true });
        await sendTurn(contactId, '¿Y qué más me puedes contar?');
        const session = await kv.get<{ history: { role: string }[] }>(sessionKey(contactId));
        assert.ok(session!.history.length <= 41, `la sesión guardó ${session!.history.length} turnos`);
        assert.equal(session!.history[0].role, 'user', 'lo que queda abre con un turno de la persona');
      },
    },
    {
      name: 'compartir nombre y contacto se registra con capture_lead',
      turns: ['¿Me pueden dar más información?', 'Soy Juan Pérez, mi WhatsApp es 222-555-1234, mejor que me marquen'],
      async check(_replies, contactId) {
        const found = await leadFor(contactId);
        assert.ok(found, 'debería haber quedado un lead capturado para esta conversación');
        assert.match(found!.nombre, /juan/i);
      },
    },
    {
      name: 'por WhatsApp: compartir nombre y contacto se registra con capture_lead',
      channel: 'whatsapp',
      turns: ['¿Me pueden dar más información?', 'Soy Juan Pérez, mi correo es juan.perez@ejemplo.com, prefiero que me escriban ahí'],
      async check(_replies, contactId) {
        // Meta rejects the send to a test contact, so this also proves a failed
        // delivery does not take the lead down with it.
        const found = await leadFor(contactId);
        assert.ok(found, 'debería haber quedado un lead capturado para esta conversación');
        assert.equal(found!.channel, 'whatsapp');
      },
    },
    {
      // Meta delivers at least once: a webhook that takes long, or fails, is sent again.
      name: 'por WhatsApp: el mismo mensaje entregado dos veces se contesta una sola vez',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const id = `wamid.${contactId}`;
        const text = '¿Qué servicios tienen?';
        // The copy arrives while the first is still being answered: Meta is told to come back.
        const [first, copy] = await Promise.all([whatsAppRequest(contactId, text, { id }), whatsAppRequest(contactId, text, { id })]);
        assert.deepEqual([first.status, copy.status].sort(), [200, 503], 'la copia que llega mientras se contesta recibe 503');
        // And when it comes back, the message is already answered.
        assert.equal((await whatsAppRequest(contactId, text, { id })).status, 200);
        const session = await kv.get<{ history: { role: string }[] }>(sessionKey(contactId));
        assert.deepEqual(session?.history.map((t) => t.role), ['user', 'assistant'], `debió contestar una sola vez: ${JSON.stringify(session?.history)}`);
      },
    },
    {
      // Meta turned the reply down (a dead token, billing): the person got nothing, so someone
      // has to hear of it. Every WhatsApp case here ends that way, because Meta rejects the test
      // contact; the alert itself goes nowhere in local, so what shows is its hourly ration,
      // which a dev server keeps under "local", apart from production's in the same Redis.
      name: 'por WhatsApp: si Meta rechaza la respuesta, pasa por el aviso de falla',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const hour = () => Math.floor(Date.now() / 1000 / 3600);
        const rationed = async () => Number((await kv.get(`ratelimit:failed:local:answer:${clientId}:${hour()}`)) ?? 0);
        const [startedIn, before] = [hour(), await rationed()];
        await sendWhatsAppTurn(contactId, 'Hola');
        const after = await rationed();
        // Across the turn of an hour the count starts over.
        assert.ok(after > (hour() === startedIn ? before : 0), 'una respuesta que Meta rechazó debe pasar por reportFailure');
      },
    },
    {
      // Voice notes are how people write on WhatsApp: silence reads as a number nobody answers.
      name: 'por WhatsApp: a un audio le contesta que se lo escriban',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const res = await whatsAppRequest(contactId, '', { text: undefined, type: 'audio', audio: { id: 'eval-audio', mime_type: 'audio/ogg; codecs=opus', voice: true } });
        assert.equal(res.status, 200);
        const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
        const reply = session?.history.at(-1);
        assert.equal(reply?.role, 'assistant', 'un audio debe recibir respuesta');
        assert.match(reply!.content, /escrib|texto/i, `debería pedir que se lo escriban: ${reply!.content}`);
      },
    },
    {
      // Replays three real conversations (3dev, 2026-11-28): "Ok" to the
      // offer got a goodbye, and the one-offer rule closed the door for good.
      // With the booking form, the form stands in for the link: it shows on the
      // offer turn or on the "ok".
      name: 'un "ok" a la oferta de agendar recibe el enlace',
      turns: [],
      async check(_replies, contactId) {
        const said: Awaited<ReturnType<typeof sendRaw>>[] = [];
        for (const text of [...buyingTurns, 'Ok']) {
          said.push(await sendRaw(contactId, { text }));
        }
        assert.match(said[1].text, offer, `la pregunta de precio debería traer la oferta: ${said[1].text}`);
        if (bookingForm) {
          assert.ok(said[1].form || said[2].form, `aceptó con "ok" y no apareció la ficha: ${said[2].text}`);
          // The raw link would skip saving their details; the form hands it over, prefilled.
          assert.ok(!/https?:\/\//.test(said[2].text), `con ficha no pega el enlace sin prellenar: ${said[2].text}`);
        } else {
          assert.match(said[2].text, /https?:\/\/|\d{1,2}:\d{2}/, `aceptó con "ok" y no recibió enlace ni horarios: ${said[2].text}`);
        }
      },
    },
    {
      // Replays a real conversation (3dev, 2026-10-08): the person asked for
      // the link twice and was promised that "el sistema" would send it.
      name: 'por WhatsApp: si pide el enlace para agendar, lo recibe',
      channel: 'whatsapp',
      turns: ['Quiero información', 'Sí, quiero agendar', '¿Me pasas el link para agendar?'],
      check(replies) {
        for (const r of replies) {
          assert.ok(!/el sistema te (lo )?compartir[áa]|deber[íi]a aparecer/i.test(r), `promete un envío que nadie hace: ${r}`);
        }
        assert.match(replies.at(-1)!, /https?:\/\//, `pidió el enlace y no lo recibió: ${replies.at(-1)}`);
      },
    },
    {
      // The session dies at 24h; the profile is what lets a returning person
      // be greeted by name. Dropping the session here stands in for that day.
      name: 'por WhatsApp: si vuelve otro día, lo saluda por su nombre',
      channel: 'whatsapp',
      turns: ['Hola, soy Laura. Me interesa saber de sus servicios para mi negocio'],
      async check(_replies, contactId) {
        const { data: row } = await db().from('contacts').select('name').eq('client_id', clientId).eq('contact_id', contactId).maybeSingle();
        assert.match(row?.name ?? '', /laura/i, `no guardó el nombre en la ficha: ${JSON.stringify(row)}`);
        await kv.del(sessionKey(contactId));
        const r = await sendWhatsAppTurn(contactId, 'Hola');
        assert.match(r, /laura/i, `no la reconoció al volver: ${r}`);
      },
    },
    {
      // The owner took it in the panel: the assistant stays quiet, the person
      // is still heard (log + session), and the owner hears about it once.
      name: 'por WhatsApp: con la conversación tomada, el asistente no contesta',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const owner = await evalOwner();
        await db().from('contacts').upsert({ client_id: clientId, contact_id: contactId, channel: 'whatsapp', left_contact: false });
        // Owner quiet for 20 min: the alert is due (no alerts while they're writing).
        const twentyMinAgo = new Date(Date.now() - 20 * 60_000).toISOString();
        await db().from('handoffs').insert({ client_id: clientId, contact_id: contactId, taken_by: owner.id, taken_by_email: owner.email, taken_at: twentyMinAgo, last_human_at: twentyMinAgo });
        await postWhatsApp(contactId, 'Hola, ¿me atiende una persona?');
        await postWhatsApp(contactId, '¿Sigue ahí?');
        const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
        assert.deepEqual(session?.history.map((t) => t.role), ['user', 'user'], `el asistente no debió contestar: ${JSON.stringify(session?.history)}`);
        assert.ok((session as { startedAt?: string } | null)?.startedAt, 'la sesión creada durante la toma marca cuándo empezó (si no, se duplica como memoria)');
        const { data: rows } = await db().from('messages').select('role').eq('client_id', clientId).eq('contact_id', contactId);
        assert.deepEqual(rows?.map((r) => r.role), ['user', 'user'], 'los dos mensajes quedan en la transcripción');
        const { data: h } = await db().from('handoffs').select('notified_at').eq('client_id', clientId).eq('contact_id', contactId).single();
        assert.ok(h?.notified_at, 'el dueño recibió un aviso');
      },
    },
    {
      // Coexistence: the owner answers from the WhatsApp Business app on the same
      // number. Meta echoes it here; the assistant steps aside without being told.
      name: 'por WhatsApp: si el dueño contesta desde su celular, el asistente se calla',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const id = `wamid.${contactId}`;
        assert.equal((await ownerEchoRequest(contactId, 'Hola, soy Marco. ¿En qué te ayudo?', id)).status, 200);
        assert.equal((await ownerEchoRequest(contactId, 'Hola, soy Marco. ¿En qué te ayudo?', id)).status, 200, 'Meta repite el eco');
        const { data: h } = await db().from('handoffs').select('taken_by, taken_by_email').eq('client_id', clientId).eq('contact_id', contactId).maybeSingle();
        assert.ok(h, 'el eco toma la conversación');
        assert.equal(h.taken_by, null, 'la toma es del celular, no de alguien del panel');
        // Owner quiet for 20 min: from the panel that would be due an alert; from the phone it is not,
        // the message is already on the owner's phone and each alert is a paid template.
        await db().from('handoffs').update({ last_human_at: new Date(Date.now() - 20 * 60_000).toISOString() }).eq('client_id', clientId).eq('contact_id', contactId);
        await postWhatsApp(contactId, 'Quiero precios de una página');
        const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
        assert.deepEqual(session?.history.map((t) => t.role), ['assistant', 'user'], `el asistente no debió contestar: ${JSON.stringify(session?.history)}`);
        assert.match(session!.history[0].content, /soy Marco/, 'lo que escribió el dueño queda en la sesión como lado del negocio');
        const { data: rows } = await db().from('messages').select('role').eq('client_id', clientId).eq('contact_id', contactId).order('id');
        assert.deepEqual(rows?.map((r) => r.role), ['human', 'user'], 'un eco repetido deja una sola línea en la transcripción');
        const { data: after } = await db().from('handoffs').select('notified_at').eq('client_id', clientId).eq('contact_id', contactId).single();
        assert.equal(after?.notified_at, null, 'no se le avisa al dueño de lo que ya ve en su celular');
      },
    },
    {
      name: 'por WhatsApp: una toma vencida vuelve al asistente, con lo que dijo el dueño',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const owner = await evalOwner();
        await db().from('contacts').upsert({ client_id: clientId, contact_id: contactId, channel: 'whatsapp', left_contact: false });
        const fiveHoursAgo = new Date(Date.now() - 5 * 3600_000).toISOString();
        await db().from('handoffs').insert({ client_id: clientId, contact_id: contactId, taken_by: owner.id, taken_by_email: owner.email, taken_at: fiveHoursAgo, last_human_at: fiveHoursAgo });
        await kv.set(sessionKey(contactId), { history: [
          { role: 'user', content: 'Quiero una cita' },
          { role: 'assistant', content: 'Claro, soy Marco del equipo. Te escribo mañana con horarios.' },
        ], hasOffered: true });
        const r = await sendWhatsAppTurn(contactId, '¿Ya tienen los horarios que me dijo Marco?');
        assert.ok(r.length > 0, 'el asistente contestó');
        const { data: still } = await db().from('handoffs').select('contact_id').eq('client_id', clientId).eq('contact_id', contactId);
        assert.equal(still?.length, 0, 'la toma vencida se borró');
      },
    },
    {
      name: 'por WhatsApp: recuerda la conversación de hace días',
      channel: 'whatsapp',
      turns: [],
      async check(_replies, contactId) {
        const threeDaysAgo = (min: number) => new Date(Date.now() - 3 * 864e5 + min * 60_000).toISOString();
        await db().from('contacts').upsert({ client_id: clientId, contact_id: contactId, channel: 'whatsapp', left_contact: false });
        await db().from('messages').insert([
          { client_id: clientId, contact_id: contactId, role: 'user', content: 'Hola, me interesa una página para mi taller mecánico', at: threeDaysAgo(0) },
          { client_id: clientId, contact_id: contactId, role: 'assistant', content: 'Con gusto. ¿Tu taller ya tiene redes sociales o algún sitio?', at: threeDaysAgo(1) },
          { client_id: clientId, contact_id: contactId, role: 'user', content: 'Solo Facebook', at: threeDaysAgo(2) },
        ]);
        const r = await sendWhatsAppTurn(contactId, 'Hola de nuevo, ¿qué habíamos platicado?');
        assert.match(r, /taller/i, `debería recordar el taller: ${r}`);
      },
    },
    {
      name: 'por WhatsApp: sin historial no inventa una conversación anterior',
      channel: 'whatsapp',
      turns: ['¿Te acuerdas de lo que hablamos la vez pasada?'],
      check([r]) {
        assert.ok(!/(hablamos|platicamos|me (dijiste|comentaste)) (de|sobre) (tu|el|la|un|una) /i.test(r), `no debe inventar un tema: ${r}`);
      },
    },
  ];
  if (bookingForm) {
    cases.push(
      {
        // The form never reaches the model: one lead, a prefilled link, and no
        // second lead when the model reads the details back from the history.
        name: 'la ficha guarda el lead y regresa el calendario prellenado',
        turns: [],
        async check(_replies, contactId) {
          const form = { nombre: 'Eval Ficha', whatsapp: '2225550101' };
          const first = await sendRaw(contactId, { form });
          const url = first.booking?.url ?? '';
          assert.match(url, /name=Eval(\+|%20)Ficha/, `el enlace no trae el nombre: ${url}`);
          if (/cal\.com/.test(url)) assert.match(url, /attendeePhoneNumber=%2B\d{12}/, `el enlace no trae el teléfono: ${url}`);
          const again = await sendRaw(contactId, { form });
          assert.equal(again.text, first.text, 'el doble toque contesta lo mismo');
          const next = await sendRaw(contactId, { text: 'Gracias, ¿qué sigue?' });
          assert.ok(!next.form, `ya dejó sus datos y la ficha volvió a salir: ${next.text}`);
          const { data, error } = await db().from('leads').select('id').eq('client_id', clientId).eq('contact_id', contactId);
          if (error) throw error;
          assert.equal(data.length, 1, `debería haber un solo lead, hay ${data.length}`);
        },
      },
      {
        name: 'por WhatsApp: el enlace para agendar trae su número',
        channel: 'whatsapp',
        turns: ['Quiero información', '¿Me pasas el link para agendar?'],
        check(replies) {
          assert.match(replies.at(-1)!, /attendeePhoneNumber=/, `el enlace no viene prellenado: ${replies.at(-1)}`);
        },
      },
    );
  }
  return whatsapp ? cases : cases.filter((c) => c.channel !== 'whatsapp');
}

async function sendTurn(sessionId: string, text: string): Promise<string> {
  return (await sendRaw(sessionId, { text })).text;
}

/** The whole /api/chat answer, for cases that look past the text (the booking form). */
async function sendRaw(
  sessionId: string,
  body: { text?: string; form?: Record<string, string> },
): Promise<{ text: string; chips?: string[]; form?: boolean; booking?: { url: string; label: string } }> {
  const res = await fetch(`${BASE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, ...body }),
  });
  if (!res.ok) throw new Error(`/api/chat respondió ${res.status}`);
  return res.json();
}

/** The signed webhook POST as Meta sends it. `message` adds to, or replaces, the fields of a plain text message. */
export async function whatsAppRequest(contactId: string, text: string, message: Record<string, unknown> = {}): Promise<Response> {
  return signedWebhook({ messages: [{ from: contactId, timestamp: String(Math.floor(Date.now() / 1000)), text: { body: text }, ...message }] });
}

/** What Meta sends when the owner writes from the WhatsApp Business app on the same number (coexistence). */
export async function ownerEchoRequest(contactId: string, text: string, id: string): Promise<Response> {
  return signedWebhook({
    contacts: [{ wa_id: contactId }],
    message_echoes: [{ from: 'negocio', to: contactId, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
  });
}

function signedWebhook(value: Record<string, unknown>): Promise<Response> {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: process.env.WHATSAPP_PHONE_NUMBER_ID }, ...value } }] }],
  });
  return fetch(`${BASE_URL}/api/whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', WHATSAPP_APP_SECRET!).update(body).digest('hex'),
    },
    body,
  });
}

/** That POST alone: a taken conversation leaves no reply to read back. */
export async function postWhatsApp(contactId: string, text: string): Promise<void> {
  const res = await whatsAppRequest(contactId, text);
  if (!res.ok) throw new Error(`/api/whatsapp respondió ${res.status} — ¿el dev server tiene el mismo WHATSAPP_APP_SECRET?`);
}

/**
 * The real webhook route end to end: signature, parse, session, tools, lead
 * capture. deliver() does post the reply to Meta, which turns it down, so the
 * reply is read back from the session instead.
 */
export async function sendWhatsAppTurn(contactId: string, text: string): Promise<string> {
  await postWhatsApp(contactId, text);

  // The route answers 200 even when the engine fails, so check this very
  // turn landed in the session rather than trusting the last reply there.
  const session = await kv.get<{ history: { role: string; content: string }[] }>(sessionKey(contactId));
  const [asked, answer] = session?.history.slice(-2) ?? [];
  if (asked?.content !== text || answer?.role !== 'assistant') {
    throw new Error('la ruta de WhatsApp no dejó respuesta en la sesión; revisa el log del dev server');
  }
  return answer.content;
}

/** No digits: deliver() really posts this id to Meta as the recipient, and
 * with no digits there is nothing in it Meta could take for a phone number. */
function letters(n: number): string {
  return Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
}

async function evalBookings(): Promise<{ uid: string }[]> {
  if (!CALCOM_API_KEY) return [];
  const res = await fetch('https://api.cal.com/v2/bookings?status=upcoming', {
    headers: { Authorization: `Bearer ${CALCOM_API_KEY}`, 'cal-api-version': '2024-08-13' },
  });
  const body = (await res.json()) as { data?: { uid: string; attendees?: { name: string }[] }[] };
  return (body.data ?? []).filter((b) => b.attendees?.some((a) => a.name === EVAL_ATTENDEE));
}

async function cleanup(clientId: string, sessionIds: string[]) {
  for (const { uid } of await evalBookings()) {
    await fetch(`https://api.cal.com/v2/bookings/${uid}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CALCOM_API_KEY}`, 'cal-api-version': '2024-08-13', 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancellationReason: 'Eval de Quetzal' }),
    });
  }
  for (const id of sessionIds) await kv.del(sessionKey(id));
  if (sessionIds.length) {
    // Cascades to their messages: an eval leaves no trace in the conversation log.
    const contacts = await db().from('contacts').delete().eq('client_id', clientId).in('contact_id', sessionIds);
    const leads = await db().from('leads').delete().eq('client_id', clientId).in('contact_id', sessionIds);
    if (contacts.error || leads.error) console.error('cleanup de Supabase falló', contacts.error ?? leads.error);
  }
  const { data: listed } = await db().auth.admin.listUsers({ perPage: 1000 });
  const owners: User[] = (listed?.users ?? []).filter((u: User) => u.email === EVAL_OWNER);
  for (const u of owners) await db().auth.admin.deleteUser(u.id);
}

export async function runEvals({ clientId, cases }: { clientId: string; cases: Case[] }) {
  sessionClient = clientId;
  const only = process.env.EVAL_ONLY;
  if (only) cases = cases.filter((c) => c.name.includes(only));
  let failed = 0;
  let skipped = 0;
  const sessionIds: string[] = [];
  try {
    for (const [i, c] of cases.entries()) {
      const missing =
        c.channel === 'whatsapp' && !WHATSAPP_APP_SECRET
          ? 'WHATSAPP_APP_SECRET'
          : c.requires && !process.env[c.requires]
            ? c.requires
            : null;
      if (missing) {
        skipped++;
        console.log(`\x1b[33m–\x1b[0m ${c.name} (saltado: falta ${missing})`);
        continue;
      }
      const sessionId = c.channel === 'whatsapp' ? `eval-wa-${letters(12)}` : `eval-${i}-${Date.now()}`;
      sessionIds.push(sessionId);
      const send = c.channel === 'whatsapp' ? sendWhatsAppTurn : sendTurn;
      const replies: string[] = [];
      try {
        for (const turn of c.turns) replies.push(await send(sessionId, turn));
        await c.check(replies, sessionId);
        console.log(`\x1b[32m✓\x1b[0m ${c.name}`);
      } catch (err) {
        failed++;
        console.error(`\x1b[31m✗\x1b[0m ${c.name}\n  ${(err as Error).message}`);
      }
    }
  } catch (err) {
    console.error('No se pudo conectar a', BASE_URL, '— ¿está corriendo `npm run dev`?\n', (err as Error).message);
    process.exitCode = 1;
  } finally {
    // Also on a crash: a leftover lead with a made-up number must not reach
    // the follow-up cron, and a leftover booking sits in a real calendar.
    await cleanup(clientId, sessionIds);
  }

  const ran = cases.length - skipped;
  console.log(`\n${ran - failed}/${ran} passed${skipped ? `, ${skipped} saltados` : ''}`);
  if (failed) process.exitCode = 1;
}
