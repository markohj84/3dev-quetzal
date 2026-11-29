import assert from 'node:assert';
import type { BookingForm, ChannelAdapter, InboundMessage } from './types';

/**
 * More than anyone types by hand. The endpoint is public, and an uncapped
 * message is paid for in tokens on that turn and on every one after it.
 */
const MAX_TEXT = 4000;

/** A cut between the two halves of an emoji would leave a lone surrogate the model API may reject. */
function clip(text: string): string {
  const cut = text.slice(0, MAX_TEXT);
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * The embedded widget. Richer formatting, chips render
 * as inline pills. Delivery is a no-op because the HTTP response is the
 * transport — the route returns the reply directly.
 */
export function createWebAdapter(opts: { bookingForm?: boolean } = {}): ChannelAdapter {
  return {
    name: 'web',

    capabilities: {
      maxLength: 4000,
      maxChips: 4,
      markup: 'html',
      stableContactId: false,
      bookingForm: Boolean(opts.bookingForm),
    },

    parse(payload: unknown): InboundMessage | null {
      const { sessionId, text, form } = (payload ?? {}) as Record<string, unknown>;
      if (typeof sessionId !== 'string') return null;
      // WhatsApp contact ids are phone numbers and share the session and the log:
      // a web id that is one would read, and write into, that person's thread.
      if (!sessionId || sessionId.length > 100 || /^\+?\d+$/.test(sessionId)) return null;
      if (form !== undefined) {
        const data = parseBookingForm(form);
        if (!data) return null;
        const said = `Mis datos para agendar: ${data.nombre}, WhatsApp ${data.whatsapp}${data.email ? `, correo ${data.email}` : ''}`;
        return { contactId: sessionId, text: said, receivedAt: new Date(), form: data };
      }
      if (typeof text !== 'string' || !text.trim()) return null;
      return { contactId: sessionId, text: clip(text.trim()), receivedAt: new Date() };
    },

    async deliver() {
      /* the route returns the reply in its response */
    },
  };
}

/** The endpoint is public: the form is checked here, not trusted from the widget. */
function parseBookingForm(raw: unknown): BookingForm | null {
  if (!raw || typeof raw !== 'object') return null;
  const { nombre, whatsapp, email } = raw as Record<string, unknown>;
  if (typeof nombre !== 'string' || typeof whatsapp !== 'string') return null;
  const name = nombre.trim();
  if (!name || name.length > 80) return null;
  if (!/^[\d\s()+-]+$/.test(whatsapp)) return null;
  const digits = whatsapp.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  if (email === undefined || email === null || (typeof email === 'string' && !email.trim())) return { nombre: name, whatsapp: digits };
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return null;
  return { nombre: name, whatsapp: digits, email: email.trim() };
}

/**
 * Whether the booking form goes under this reply: when the model asked for it
 * or the offer was just made (in case the model forgot the marker), and never
 * once the person has left their details.
 */
export function showBookingForm(s: { enabled: boolean; modelAsked: boolean; offerJustMade: boolean; contactLeft: boolean }): boolean {
  return s.enabled && !s.contactLeft && (s.modelAsked || s.offerJustMade);
}

// Self-check: `node core/channels/web.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  const web = createWebAdapter();
  assert.equal(web.parse({ sessionId: crypto.randomUUID(), text: 'hola' })?.text, 'hola');
  assert.equal(web.parse({ sessionId: 'eval-3-1792509490', text: 'hola' })?.contactId, 'eval-3-1792509490');
  // WhatsApp contact ids are phone numbers: a web id that looks like one would read that person's thread.
  assert.equal(web.parse({ sessionId: '5212225551234', text: 'hola' }), null, 'un id de puros dígitos es de WhatsApp');
  assert.equal(web.parse({ sessionId: '+5212225551234', text: 'hola' }), null);
  assert.equal(web.parse({ sessionId: 'x'.repeat(200), text: 'hola' }), null, 'un id larguísimo no es de un widget');
  assert.equal(web.parse({ sessionId: '', text: 'hola' }), null);
  // Anyone can post to the chat: what nobody types by hand is cut before it is paid for in tokens.
  assert.equal(web.parse({ sessionId: 'x1', text: 'a'.repeat(10_000) })?.text.length, 4000, 'un mensaje larguísimo se recorta');
  assert.equal(web.parse({ sessionId: 'x1', text: 'a'.repeat(3999) + '😀' })?.text, 'a'.repeat(3999), 'el corte no deja medio emoji');
  assert.equal(web.parse({ sessionId: 'x1', text: 'a'.repeat(3998) + '😀' })?.text, 'a'.repeat(3998) + '😀', 'un emoji que cabe entero se queda');
  const ok = web.parse({ sessionId: 'x1', form: { nombre: ' Ana ', whatsapp: '+52 (222) 555-1234' } });
  assert.deepEqual(ok?.form, { nombre: 'Ana', whatsapp: '522225551234' });
  assert.match(ok!.text, /^Mis datos para agendar: Ana, WhatsApp 522225551234$/);
  assert.match(web.parse({ sessionId: 'x1', form: { nombre: 'Ana', whatsapp: '2225551234', email: ' ana@x.mx ' } })!.text, /, correo ana@x\.mx$/);
  assert.equal(web.parse({ sessionId: 'x1', form: { nombre: '', whatsapp: '2225551234' } }), null, 'sin nombre');
  assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'Ana', whatsapp: '12345' } }), null, 'teléfono corto');
  assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'Ana', whatsapp: '2225551234', email: 'no-es-correo' } }), null);
  assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'a'.repeat(81), whatsapp: '2225551234' } }), null);
  assert.equal(web.parse({ sessionId: '5212225551234', form: { nombre: 'Ana', whatsapp: '2225551234' } }), null, 'el id sigue validándose');
  assert.equal(web.parse({ sessionId: 'x1', form: 'Ana' }), null, 'una ficha que no es objeto');
  assert.equal(createWebAdapter().capabilities.bookingForm, false, 'sin ficha por omisión');
  assert.equal(createWebAdapter({ bookingForm: true }).capabilities.bookingForm, true);
  const base = { enabled: true, modelAsked: false, offerJustMade: false, contactLeft: false };
  assert.equal(showBookingForm({ ...base, modelAsked: true }), true, 'el modelo la pidió');
  assert.equal(showBookingForm({ ...base, offerJustMade: true }), true, 'el turno de la oferta');
  assert.equal(showBookingForm(base), false, 'nadie la pidió');
  assert.equal(showBookingForm({ ...base, modelAsked: true, contactLeft: true }), false, 'ya dejó sus datos');
  assert.equal(showBookingForm({ ...base, modelAsked: true, enabled: false }), false, 'el cliente no tiene ficha');
  console.log('web.ts self-check passed');
}
