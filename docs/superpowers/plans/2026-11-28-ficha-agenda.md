# Ficha de datos antes de Cal.com — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la web, quien acepta la llamada deja nombre y WhatsApp en una ficha dentro del chat; el servidor guarda el lead, avisa y le da un botón a Cal.com prellenado. En WhatsApp, el enlace va prellenado con su número.

**Architecture:** El modelo pide la ficha con una marca `[[form]]` (como `[[chips: …]]`), y la ruta la fuerza en el turno de la oferta y la apaga si ya hay contacto. El envío de la ficha entra por `/api/chat` con `form` en lugar de `text` y se resuelve sin llamar al modelo. El enlace prellenado lo arma `Scheduler.prefilledUrl`, nunca el modelo.

**Tech Stack:** Next.js 15 (App Router), TypeScript, Zod, Redis (sesión), Supabase (leads), Cal.com.

**Spec:** `docs/superpowers/specs/2026-11-28-ficha-agenda-design.md`

## Global Constraints

- Ningún archivo bajo `core/` nombra a un cliente (`npm run check:boundary`).
- Sin `channels.web.bookingForm` en la config, nada cambia para ese cliente.
- El modelo nunca escribe el enlace prellenado: lo arma el servidor.
- `voice.md` se edita a mano y se inserta literal; nunca se genera desde código.
- Autopruebas al final de cada archivo con lógica (`if (import.meta.url === \`file://${process.argv[1]}\`)`); `npm test` las corre. Solo pueden importar valores de archivos con imports `.ts` o `import type`.
- Copia de la ficha 3dev, literal: título `Agenda tu llamada de 30 minutos`, subtítulo `Déjanos tu nombre y WhatsApp, y elige tu horario.`, botón `Elegir horario`, confirmación `Datos recibidos: el equipo ya puede contactarte.`, botón final `Elegir horario en el calendario`.
- Validación: nombre 1–80 caracteres; WhatsApp 10–15 dígitos tras quitar espacios, guiones, paréntesis y `+`; correo opcional.
- Parámetros de prellenado: Cal.com `name`, `email`, `attendeePhoneNumber` (`+` y dígitos); Calendly `name`, `email`.
- Después de cambiar `voice.md` o el tool-calling: `npm run eval:3dev` contra un dev server (ver memoria "Evals desatendidos": puerto 3001 si :3000 está ocupado, copia aparte).

## Review Focus

1. Teléfono escrito a 10 dígitos o con `+52 (222) 555-1234` → el enlace lleva `attendeePhoneNumber=%2B522225551234`. Prueba en Task 1 y Task 3.
2. Doble envío (dos toques al botón) → un solo lead; el segundo regresa la misma confirmación. Prueba en Task 6 (eval).
3. Nombre con `&`, acentos o `<script>` → URL codificada y el widget lo muestra como texto. Prueba en Task 1 (codificación); Task 5 usa `textContent`.
4. Ficha enviada como primer payload de una sesión sin historia → funciona y crea la sesión. Prueba en Task 6 (eval).
5. El modelo pone `[[form]]` después de que la persona dejó sus datos → no sale ficha. Prueba en Task 2 (`showBookingForm`).

---

### Task 1: Enlace prellenado en el scheduler

**Files:**
- Modify: `core/scheduling/types.ts` (interfaz `Scheduler`)
- Modify: `core/scheduling/calcom.ts:30`
- Modify: `core/scheduling/calendly.ts:36`
- Test: autopruebas de `calcom.ts` y `calendly.ts`

**Interfaces:**
- Produces: `Scheduler.prefilledUrl?(attendee: PrefillAttendee): string` con `export interface PrefillAttendee { name?: string; email?: string; phone?: string }` en `types.ts`. `phone` llega ya internacional (`+52…`); el scheduler no normaliza.

- [ ] **Step 1: Autoprueba en `calcom.ts`**

```ts
const cal = createCalcomScheduler('https://cal.com/x/30min');
const u = new URL(cal.prefilledUrl!({ name: 'Ana & José', phone: '+522225551234', email: 'ana@x.mx' }));
assert.equal(u.origin + u.pathname, 'https://cal.com/x/30min');
assert.equal(u.searchParams.get('name'), 'Ana & José');
assert.equal(u.searchParams.get('attendeePhoneNumber'), '+522225551234');
assert.equal(u.searchParams.get('email'), 'ana@x.mx');
assert.equal(new URL(cal.prefilledUrl!({ name: 'Ana' })).searchParams.has('email'), false, 'sin correo no va el parámetro');
```

- [ ] **Step 2: Autoprueba en `calendly.ts`**: `name` y `email` presentes; `attendeePhoneNumber` ausente.
- [ ] **Step 3: Correr `node core/scheduling/calcom.ts` y `node core/scheduling/calendly.ts`.** Esperado: falla, `prefilledUrl` no existe.
- [ ] **Step 4: Implementar** `prefilledUrl` en los dos con `URL` y `searchParams.set`, solo para campos con valor. Va en el objeto base (sin depender de la llave de API).
- [ ] **Step 5: Correr las dos autopruebas y `npx tsc --noEmit`.** Esperado: pasan.
- [ ] **Step 6: Commit** `feat(scheduling): enlace de agenda prellenado`

### Task 2: La marca `[[form]]` y cuándo se muestra la ficha

**Files:**
- Modify: `core/channels/types.ts` (`OutboundMessage`, `ChannelCapabilities`)
- Modify: `core/engine/prompt.ts` (`extractChips`, regla de Format)
- Modify: `core/engine/conversation.ts` (`ConversationState`, retorno de `respond`)
- Modify: `core/channels/web.ts` (función `showBookingForm`)
- Test: autopruebas de `prompt.ts` y `web.ts`

**Interfaces:**
- Produces:
  - `OutboundMessage.form?: boolean`
  - `ChannelCapabilities.bookingForm?: boolean`
  - `ConversationState.contactLeft?: boolean`: `respond()` lo pone en `true` cuando regresa `capturedLead`; si no, lo copia del estado de entrada.
  - `extractChips(text, maxChips, bookingForm = false): OutboundMessage`. Quita una marca final `[[form]]`, antes o después de `[[chips: …]]`, y regresa `form: true` solo si `bookingForm`. Sin `bookingForm`, la quita igual.
  - `export function showBookingForm(s: { enabled: boolean; modelAsked: boolean; offerJustMade: boolean; contactLeft: boolean }): boolean` en `web.ts`. Es `enabled && !contactLeft && (modelAsked || offerJustMade)`.
  - `createWebAdapter(opts?: { bookingForm?: boolean })`: la capability `bookingForm` sale de `opts`.

- [ ] **Step 1: Autopruebas en `prompt.ts`**

```ts
assert.deepEqual(extractChips('¿Quieres platicarlo? Son treinta minutos.\n[[form]]', 4, true), { text: '¿Quieres platicarlo? Son treinta minutos.', form: true });
assert.deepEqual(extractChips('x\n[[form]]', 4, false), { text: 'x' }, 'sin ficha en el canal, la marca solo se quita');
assert.deepEqual(extractChips('x\n[[chips: A | B]]\n[[form]]', 4, true), { text: 'x', chips: ['A', 'B'], form: true });
```

Además, `buildSystemPrompt` con `capabilities.bookingForm: true` contiene `[[form]]` y `do not paste the link`. Sin esa capability no contiene `[[form]]`.

- [ ] **Step 2: Autopruebas de `showBookingForm` en `web.ts`**: `true` con `modelAsked` o con `offerJustMade`; `false` si `contactLeft`; `false` si `!enabled`.
- [ ] **Step 3: Correr `node core/engine/prompt.ts` y `node core/channels/web.ts`.** Esperado: falla.
- [ ] **Step 4: Implementar.** Regla de Format, solo si `capabilities.bookingForm`, en este texto: `On this channel, a short form for name and WhatsApp appears below your message when you end it with [[form]]. When you offer the meeting, when they accept, or when they ask for the link, end with [[form]] and do not paste the link or ask for their name or phone in text.` En `respond()`, `extractChips(text, adapter.capabilities.maxChips, adapter.capabilities.bookingForm)` y `contactLeft` en el estado.
- [ ] **Step 5: Correr las autopruebas, `npm test` y `npx tsc --noEmit`.** Esperado: pasan.
- [ ] **Step 6: Commit** `feat(engine): marca [[form]] para la ficha de agenda`

### Task 3: Envío de la ficha en el adaptador web

**Files:**
- Modify: `core/channels/types.ts` (`InboundMessage`)
- Modify: `core/channels/web.ts` (`parse`)
- Test: autoprueba de `web.ts`

**Interfaces:**
- Produces: `InboundMessage.form?: BookingForm` con `export interface BookingForm { nombre: string; whatsapp: string; email?: string }`. `whatsapp` sale solo en dígitos. Un payload con `form` válido regresa `text: 'Mis datos para agendar: <nombre>, WhatsApp <whatsapp>[, correo <email>]'` y `form`. Un `form` inválido regresa `null`, igual que hoy un payload malo (la ruta responde 400).

- [ ] **Step 1: Autopruebas**

```ts
const ok = web.parse({ sessionId: 'x1', form: { nombre: ' Ana ', whatsapp: '+52 (222) 555-1234' } });
assert.deepEqual(ok?.form, { nombre: 'Ana', whatsapp: '522225551234' });
assert.match(ok!.text, /^Mis datos para agendar: Ana, WhatsApp 522225551234$/);
assert.equal(web.parse({ sessionId: 'x1', form: { nombre: '', whatsapp: '2225551234' } }), null, 'sin nombre');
assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'Ana', whatsapp: '12345' } }), null, 'teléfono corto');
assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'Ana', whatsapp: '2225551234', email: 'no-es-correo' } }), null);
assert.equal(web.parse({ sessionId: 'x1', form: { nombre: 'a'.repeat(81), whatsapp: '2225551234' } }), null);
assert.equal(web.parse({ sessionId: '5212225551234', form: { nombre: 'Ana', whatsapp: '2225551234' } }), null, 'el id sigue validándose');
```

- [ ] **Step 2: Correr `node core/channels/web.ts`.** Esperado: falla.
- [ ] **Step 3: Implementar** en `parse`: si trae `form` objeto, validar con las reglas de Global Constraints. Correo con `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
- [ ] **Step 4: Correr la autoprueba y `npx tsc --noEmit`.** Esperado: pasan.
- [ ] **Step 5: Commit** `feat(web): el chat acepta la ficha de datos`

### Task 4: La ruta web atiende la ficha y la muestra

**Files:**
- Modify: `core/config/schema.ts:39-43` (`channels.web.bookingForm`)
- Modify: `clients/3dev/assistant.config.ts` (copia de Global Constraints)
- Modify: `app/api/chat/route.ts`

**Interfaces:**
- Consumes: `prefilledUrl` (Task 1); `showBookingForm`, `extractChips` y `contactLeft` (Task 2); `InboundMessage.form` (Task 3); `leadPhone` (`core/followup.ts`); `createLeadStore`, `createLeadNotifier` y `createConversationLog`.
- Produces: la respuesta de `/api/chat` es `{ text, chips, form?: true, booking?: { url: string; label: string } }`.
  - Schema: `bookingForm: z.object({ title: z.string(), subtitle: z.string(), submit: z.string(), done: z.string(), button: z.string() }).optional()`.

- [ ] **Step 1: Schema y config de 3dev.** Correr `npx tsc --noEmit` y `node --env-file=.env.local scripts/client-check.ts 3dev` (o lo que pida su encabezado). Esperado: pasan.
- [ ] **Step 2: Adaptador por petición.** `createWebAdapter({ bookingForm: Boolean(config.channels.web.bookingForm) })` dentro de `POST`. El rate limiter sigue a nivel de módulo.
- [ ] **Step 3: Rama de la ficha** en `answer()`, antes de `engine.respond`, si `inbound.form`:
  - Si la sesión ya tiene `contactLeft`: regresar la misma respuesta sin guardar otro lead.
  - Si no: guardar el lead con `{ nombre, contacto: whatsapp + (email ? ', ' + email : ''), channel: 'web', contactId, at }`, avisar con `captured` usando `after()`, y marcar la ficha de seguimiento como en el bloque `result.booked`.
  - Agregar a la sesión el turno `user` (`inbound.text`) y el `assistant` con `done` + `\n\n` + `url`. Poner `contactLeft: true`, guardar la sesión y el log.
  - Responder `{ text: done, chips: [], booking: { url, label: button } }`, donde `url = scheduler.prefilledUrl?.({ name: nombre, email, phone }) ?? scheduler.bookingUrl()`. Aquí `phone` es `'+' + leadPhone({ nombre, contacto: whatsapp, channel: 'web', contactId, at: '' }, config.followUp?.countryCode)`; si `leadPhone` regresa `null` (10 dígitos sin `countryCode`), se omite `phone`.
  - Si `assistant` no expone el scheduler, exponerlo en `app/assistant.ts`.
- [ ] **Step 4: Rama normal.** Responder `form: true` cuando `showBookingForm({ enabled, modelAsked: Boolean(result.reply.form), offerJustMade: !state.hasOffered && result.state.hasOffered, contactLeft: Boolean(result.state.contactLeft) })`.
- [ ] **Step 5: `npx tsc --noEmit`, `npm test` y `npm run check:boundary`.** Esperado: pasan.
- [ ] **Step 6: Commit** `feat(web): la ficha guarda el lead y regresa Cal.com prellenado`

### Task 5: La ficha en el widget

**Files:**
- Modify: `clients/3dev/widget.html`
- Modify: `clients/_plantilla/widget.html` (misma ficha, copia neutra)
- Modify: `app/widget/route.ts` (inyecta la copia de `bookingForm`, igual que `OPENERS`)

**Interfaces:**
- Consumes: la respuesta de Task 4 (`form`, `booking`).
- Produces: `const BOOKING_FORM = null;` en el HTML, reemplazado por la ruta con el JSON de `config.channels.web.bookingForm` (escapando `<` como en `OPENERS`).

- [ ] **Step 1: Inyección** en `app/widget/route.ts`, con el mismo patrón que `OPENERS`.
- [ ] **Step 2: Ficha.** Si `data.form` y `BOOKING_FORM`, debajo de la respuesta se pinta una tarjeta con:
  - título, subtítulo e input nombre (`autocomplete="name"`);
  - input WhatsApp (`type="tel"`, `inputmode="tel"`, `autocomplete="tel"`);
  - enlace "+ Agregar correo (opcional)" que muestra un input `type="email"`;
  - botón `submit` y la línea "Al enviar, aceptas el [aviso de privacidad](/privacidad)."
  - Validación en el navegador con las mismas reglas. Sin `BOOKING_FORM`, no se pinta.
  - Estilo con los tokens existentes: `--surface-elev`, `--border-default`, `--accent-default`, `--r-lg`, `--font-sans`. Cumple `prefers-reduced-motion`.
- [ ] **Step 3: Envío.** `POST /api/chat` con `{ sessionId, form }`. Mientras espera, el botón se deshabilita (una sola petición). Al regresar, la ficha se reemplaza por la confirmación (palomita + `data.text` con `textContent`) y un botón `booking.label` que abre `booking.url` en otra pestaña (`rel="noopener noreferrer"`). Si responde 400, se muestra el error junto al campo.
- [ ] **Step 4: Revisión manual** en el dev server, a 390 px de ancho:
  - Pedir una página web, mostrar interés y ver que la ficha aparece.
  - Enviarla vacía: valida.
  - Enviarla bien: confirmación y botón.
  - Abrir el botón: Cal.com prellenado, confirmando que el teléfono se llena (punto 4 del diseño).
- [ ] **Step 5: Commit** `feat(widget): ficha de datos antes de Cal.com`

### Task 6: WhatsApp prellenado, texto de la oferta y evals

**Files:**
- Modify: `core/engine/prompt.ts` (`buildContactNote(contact, timeZone?, bookingUrl?)`)
- Modify: `core/engine/conversation.ts:215`
- Modify: `clients/3dev/voice.md` (ejemplo del diseño, sección 7)
- Modify: `scripts/evals.ts` (`sendTurn` regresa también `form` y `booking`; casos nuevos)

**Interfaces:**
- Consumes: `prefilledUrl` (Task 1); respuesta de Task 4.
- Produces: con `contact.phone` y `bookingUrl`, la sección "# Their number" agrega `When you share the booking link, use this one, already filled with their details: <bookingUrl>`.

- [ ] **Step 1: Autoprueba en `prompt.ts`**: `buildContactNote({ phone: '+522225551234' }, undefined, 'https://cal.com/x?attendeePhoneNumber=%2B522225551234')` contiene ese enlace. Sin tercer argumento, no menciona el enlace.
- [ ] **Step 2: Implementar.** En `conversation.ts`, pasar `scheduler.prefilledUrl?.({ name: contact.name, phone: contact.phone })` cuando hay `contact.phone`.
- [ ] **Step 3: `voice.md`**: agregar el ejemplo de la sección 7 del diseño, literal, bajo los ejemplos de referencia, con el título `### Ya atiende sus mensajes él mismo`.
- [ ] **Step 4: Evals genéricos** (solo si el cliente tiene `bookingForm`; si no, se saltan). Ampliar `sendTurn` para regresar el JSON completo a los casos nuevos sin romper los demás, por ejemplo con un `sendRaw` aparte.
  - `con interés real aparece la ficha de agenda`: turnos de `oneOfferTurns`; alguna respuesta trae `form: true`.
  - `la ficha guarda el lead y regresa Cal.com prellenado`: primer payload `form: { nombre: 'Eval Ficha', whatsapp: '2225550101' }`. Revisa:
    - `booking.url` con `name=Eval+Ficha` (o `%20`) y `attendeePhoneNumber`;
    - una fila en `leads` para ese `contactId`;
    - un segundo envío igual deja una sola fila;
    - un turno de texto después ya no trae `form`.
  - `por WhatsApp: al aceptar, el enlace trae su número`: `channel: 'whatsapp'`, turnos `['Me interesa un asistente', 'Sí, quiero agendar']`; la última respuesta contiene `attendeePhoneNumber`.
- [ ] **Step 5: Correr** `npm test` y la suite completa (`npm run eval:3dev` contra un dev server). Esperado: todo pasa, incluidos los 3 casos nuevos. Un caso ajeno que falle por la redacción del modelo se reporta, no se tapa.
- [ ] **Step 6: Commit** `feat: enlace prellenado en WhatsApp, texto de la oferta y evals de la ficha`
