# Ficha de datos antes de Cal.com

Fecha: 2026-11-28 · Estado: aprobado por Marco (2026-11-28).

## Por qué

Quetzal ofrece la llamada de 30 minutos y manda a Cal.com, pero mucha gente
abre Cal.com y no termina: se pierde sin dejar nombre ni WhatsApp. El dato se
tiene que guardar **antes** de Cal.com, y Cal.com tiene que abrir ya
prellenado para que agendar sea un paso, no un formulario más.

En WhatsApp no hace falta la ficha: ya tenemos el número.

## Objetivos

- En la web, quien acepta la llamada deja nombre y WhatsApp (correo opcional)
  en una ficha dentro del chat, sin escribirlos a mano en la conversación.
- El dato se guarda como lead y avisa al equipo en el momento, aunque la
  persona nunca termine en Cal.com. El seguimiento automático
  (`/api/cron/follow-up`) ya le escribe por WhatsApp a quien dejó teléfono y no
  agendó: esta ficha le da ese teléfono.
- Después de la ficha, un botón abre Cal.com con nombre, teléfono y correo
  prellenados.
- En WhatsApp, el enlace que comparte el asistente ya va prellenado con el
  número (y el nombre, si se sabe).
- Texto de la oferta más corto (el caso que se veía mal: "Para saber si encaja
  con tu caso, lo mejor es platicarlo con nosotros…", sin pregunta).

## No objetivos

- Formularios dentro de WhatsApp (Meta Flows).
- Cambiar la agenda dentro del chat (`check_availability` / `book_meeting`):
  sigue igual para quien pide horarios en la conversación.
- Abrir Cal.com solo, sin un clic (los navegadores bloquean la ventana que se
  abre después de una respuesta del servidor).
- Clientes sin la sección nueva en su config: para ellos no cambia nada.

## Antiobjetivos (fallaría aunque funcione)

- Pedir los mismos datos dos veces (ficha y luego el asistente por texto).
- Que la ficha vuelva a salir después de que la persona ya dejó sus datos.
- Que el modelo escriba el enlace prellenado: lo arma el servidor.
- Perder el lead si la base falla: el aviso sale igual, como hoy con
  `capture_lead`.

## Enfoques considerados

- **A. Ficha en el chat (elegido).** Al ofrecer o aceptar, aparece una ficha;
  al enviarla, el servidor guarda el lead, avisa y regresa la confirmación con
  el botón a Cal.com prellenado. Guarda el dato antes del paso donde la gente
  se cae.
- **B. Botones y datos escritos.** Más barato, pero escribir nombre y teléfono
  en el chat es justo donde se cae la gente, y el modelo puede leer mal un
  número.
- **C. Solo prellenar el enlace.** Descartado: antes de Cal.com no sabemos
  nada de la persona.

## Diseño

### 1. Config (por cliente)

`channels.web.bookingForm` (opcional, `core/config/schema.ts`) con los textos
de la ficha. Sin esta sección, no hay ficha. Para 3dev:

```ts
bookingForm: {
  title: '¿Te contactamos?',
  subtitle: 'Déjanos tu nombre y WhatsApp y el equipo te escribe.',
  submit: 'Quiero que me contacten',
  done: 'Datos recibidos: el equipo te escribe por WhatsApp.',
  button: 'Prefiero agendar ahora',
},
```

### 2. Cuándo aparece la ficha (web)

El modelo la pide con una marca final `[[form]]`, igual que los chips
(`extractChips` en `core/engine/prompt.ts` se amplía para leerla y quitarla
del texto). La regla de formato del prompt, solo si el canal tiene ficha, le
dice: al ofrecer la llamada, cuando acepten o cuando pidan el enlace, termina
con `[[form]]` en lugar de pegar el enlace, y no pidas nombre ni teléfono por
texto.

Además, la ruta la pone sola en el turno en que `hasOffered` pasa a `true`,
por si el modelo olvidó la marca. Y la quita siempre que la sesión ya tenga
`contactLeft: true` (campo nuevo en `ConversationState`). Lo pone la ruta al
recibir la ficha, y el motor en `respond()` cuando regresa `capturedLead`
(decisión de diseño: el estado de la conversación vive en el motor).

La respuesta de `/api/chat` agrega `form: true` cuando toca.

### 3. Envío de la ficha

El widget manda `POST /api/chat` con
`{ sessionId, form: { nombre, whatsapp, email? } }`. Mismo tenant, mismo
límite por IP y mismo `withTurn` que un mensaje normal. Como el payload no
trae `text`, `adapter.parse` hoy lo rechazaría: el adaptador web se amplía
para aceptar `form` en lugar de `text`, con la misma validación de
`sessionId` (decisión de diseño).

En el servidor, **sin llamar al modelo**:

1. Valida (frontera pública): nombre 1–80 caracteres; WhatsApp de 10 a 15
   dígitos después de quitar espacios, guiones y paréntesis; correo opcional
   con forma de correo. Si no pasa, 400 con qué campo falló.
2. Guarda el lead (`createLeadStore.save`, `channel: 'web'`) y avisa
   (`createLeadNotifier` con `captured`, con `after()`), igual que hoy con
   `capture_lead`.
3. Agrega a la sesión un turno de la persona ("Mis datos para agendar: …") y
   uno del asistente con el texto de confirmación y el enlace prellenado, para
   que el modelo tenga contexto si la persona sigue escribiendo. Marca
   `contactLeft: true`. Lo registra en el log de conversación.
4. Responde `{ text: done, booking: { url, label: button } }`.

### 4. Enlace prellenado

`Scheduler.prefilledUrl?(attendee: { name?, phone?, email? }): string`
(opcional en `core/scheduling/types.ts`):

- Cal.com: `?name=…&email=…&attendeePhoneNumber=+52…` sobre la `url` del
  cliente. El identificador del teléfono sale del error que ya maneja
  `missingField` (`attendeePhoneNumber`); **verificar con un enlace real** que
  Cal.com lo prellena.
- Calendly: `?name=…&email=…`.
- El teléfono se normaliza con `leadPhone` y `followUp.countryCode`.

### 5. Widget (`clients/3dev/widget.html`)

- Ficha: título, subtítulo, campo nombre, campo WhatsApp (`type="tel"`,
  `autocomplete`), "+ Agregar correo (opcional)", botón principal, y "Al
  enviar, aceptas el aviso de privacidad" con enlace a `/privacidad`.
  Validación en el navegador además de la del servidor.
- Al enviar: la ficha se reemplaza por la confirmación (palomita y `done`) y
  un botón secundario, de contorno, que abre `booking.url` en otra pestaña.
  Dejar los datos es la acción principal y agendar es opcional (2026-11-28,
  decisión de Marco: pide menos compromiso que elegir horario, así que más
  gente deja sus datos; una versión que abría Cal.com en el mismo toque sacaba
  a la persona del chat y se descartó).
- Estilo con los tokens que ya usa el widget. Copiar también a
  `clients/_plantilla/widget.html` para clientes nuevos.

### 6. WhatsApp

La nota de contacto (`buildContactNote`, después del breakpoint de caché) ya
tiene el número. Agrega el enlace prellenado con ese número (y el nombre, si se
sabe), y el bloque de agenda del prompt dice que use ese enlace. El enlace base
sigue en el prompt cacheado.

### 7. Texto de la oferta

`voice.md` gana un ejemplo corto para "ya atiendo yo mismo los mensajes":

> Entendido, tú atiendes los mensajes. El asistente puede contestar solo las
> preguntas repetitivas y los horarios, y tú tomas la conversación cuando
> quieras.
>
> ¿Quieres platicarlo con nosotros? Son treinta minutos.

En la web, debajo sale la ficha.

## Pruebas

- Autopruebas (sin red): `extractChips` con `[[form]]`, validación de la
  ficha y `prefilledUrl` de Cal.com y Calendly.
- Eval web: un turno con interés real regresa `form: true`; un envío de ficha
  con `contactId` `eval-…` regresa la confirmación y un enlace con `name=` y
  `attendeePhoneNumber=`, deja la fila en `leads`, y el siguiente turno ya no
  trae ficha. La limpieza de evals ya borra leads `eval-`.
- Eval WhatsApp: al aceptar, el enlace trae el número del remitente.
- Revisión manual en celular: la ficha se ve y se envía bien, y Cal.com abre
  prellenado.

## Lo que queda a quien construya

- Forma exacta de la ficha dentro del widget actual (espaciado, foco, teclado
  en móvil), siguiendo el estilo existente.
- Mensajes de error de validación, en el tono de `voice.md`.
- Si `extractChips` se renombra al leer también `[[form]]`.
