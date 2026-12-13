# Instrucciones para Claude Code

Este repositorio es una base de asistentes conversacionales vendible a
clientes. Una instancia por cliente, un núcleo compartido.

## La invariante

**Ningún archivo bajo `core/` puede nombrar a un cliente.** Ni "3dev", ni
"Quetzal", ni Las Cholulas, ni Marco.

Verificado con `npm run check:boundary`. Corre ese comando antes de dar
cualquier tarea por terminada. Si falla, la solución nunca es relajar el
check — es mover el código al lugar correcto.

## Dónde va cada cosa

Antes de escribir código nuevo, decide de qué lado cae:

- **Conducta que cambia entre clientes** → `clients/<id>/voice.md` o
  `assistant.config.ts`. Si no se puede expresar ahí, amplía el esquema en
  `core/config/schema.ts`. Nunca lo resuelvas con un condicional.
- **Mecánica que es igual para todos** → `core/`.
- **Particularidad de un canal** (ventana de 24h de WhatsApp, longitud
  máxima, dialecto de formato) → el adaptador de ese canal, nunca el motor.

El motor no debe poder averiguar por qué canal llegó un mensaje.

## Clientes

Producción corre en un solo proyecto de Vercel (`3dev-quetzal`, con
`MULTI_TENANT=1`) que atiende a todos los clientes por su dominio (ver
"Multi-tenant" abajo). En local, y en un cliente que pida su propio proyecto,
la variable `CLIENT` (default `3dev`) elige la carpeta `clients/<cliente>/`
(`app/assistant.ts`). Todo lo del cliente vive en su carpeta: config, voz,
conocimiento, `widget.html`, `home.html` (landing opcional en "/"),
`privacidad.tsx` y `evals.ts`.
`next.config.js` incluye `clients/` en el paquete porque la ruta se decide en
tiempo de ejecución. Para dar de alta uno nuevo: copiar `clients/_plantilla/`
y seguir `docs/nuevo-cliente.md`; `scripts/client-check.ts` revisa que esté
listo (y crea sus plantillas de Meta). Los evals que todo cliente debe pasar
viven en `scripts/evals.ts` (`genericCases`); cada `clients/<cliente>/evals.ts`
agrega los suyos. Las configs importan `schema.ts` con extensión para que
Node las ejecute directo en scripts y evals.

### Multi-tenant (un deploy, muchos clientes)

Con `MULTI_TENANT=1` un solo proyecto de Vercel atiende todas las carpetas de
`clients/` (menos las que empiezan con `_`). **Sin esa variable nada cambia**:
un cliente por proyecto, `CLIENT`, variables sin prefijo. Cada petición se
resuelve por su dominio (`x-forwarded-host`: chat, widget, inicio, privacidad,
panel, Calendly) o, en el webhook de WhatsApp, por el `phone_number_id`; un
host o un número que no es de nadie responde 404 (webhook: 200 sin hacer
nada), nunca cae en otro cliente. Los dominios van en `domains` de
`assistant.config.ts`; dos clientes no pueden reclamar el mismo dominio ni el
mismo número (el registro lo rechaza al arrancar). Los secretos del cliente van
con prefijo —`QUETZAL_3DEV__CALCOM_API_KEY` (id en mayúsculas, no alfanumérico
→ `_`)— y **en este modo no tienen respaldo sin prefijo**: si falta la llave de
Cal.com de un cliente, ese cliente no agenda, nunca usa la de otro. Son de la
plataforma (con respaldo) `ANTHROPIC_API_KEY`, `CRON_SECRET`, Redis, Supabase,
`WHATSAPP_APP_SECRET` y `WHATSAPP_VERIFY_TOKEN` (la app de Meta es de 3dev).
`core/config/env.ts` (`clientEnv`) y `core/tenants.ts` son genéricos; `core/`
no lee variables de un cliente: las credenciales llegan como argumentos
(`sendTemplate(msg, creds)`, `createLeadNotifier(config, secrets)`). La sesión
de Redis lleva el cliente: `session:<clientId>:<contactId>`. El cron de
seguimiento recorre todos los clientes. Prueba: `scripts/check-tenants.mjs`
contra un dev server con `MULTI_TENANT=1` (ver el encabezado del script).

En Vercel las variables *sensitive* no se pueden leer ni renombrar: para dar de
alta o mover una llave hay que tener el valor a la mano (`.env.local`, el
archivo local del cliente o el panel del proveedor). Claude Code bloquea
escribir secretos y mover dominios en Vercel: eso lo hace Marco (consola de
Vercel o un script que él corre).

Después de cada push a `main`: `git fetch && node --env-file=.env.local
scripts/check-prod.mjs` (con `--chat`, además le pregunta algo a cada
asistente y borra lo que guardó). Cada respuesta trae `X-Commit` (de
`VERCEL_GIT_COMMIT_SHA`, `next.config.js`) y el script lo compara con
`origin/main`: un push no siempre dispara el deploy, y `vercel ls --meta
githubCommitSha=` no sirve para confirmarlo porque no filtra. Revisa también
las protecciones: panel sin marcos, webhook con firma falsa 403, cron sin
secreto 403 y un dominio ajeno 404.

## Reglas de producto que no se negocian

1. **El asistente no inventa datos.** Ninguna cifra, duración, nombre o
   resultado que no esté en `clients/<id>/knowledge/`. Si falta, responde
   que no lo tiene y ofrece la conversación con el humano.
2. **La oferta de agendar es una sola vez por conversación.** Se aplica con
   estado (`hasOffered`), no pidiéndoselo al modelo.
3. **`voice.md` se inserta literal en el prompt.** Nunca lo parafrasees,
   resumas ni reescribas desde código.
4. **Los documentos crudos del cliente no entran al conocimiento.**
   Contienen precios internos y criterios de calificación que no pueden
   salir por boca del asistente. El conocimiento se cura a mano.

## De dónde sale la oferta de 3dev

La estrategia y el catálogo de precios **no viven aquí**. Su fuente es el
repositorio del sitio (`markohj84/3dev`):
`docs/strategy/estrategia-marca-v2.md` (el porqué) y
`docs/strategy/oferta.json` (nombres y precios, canónico). Este repo guarda
una copia exacta en `clients/3dev/offer.lock.json`.

- `npm run check:offer` (corre también en `prebuild`) falla si un nombre o
  precio activo del lock no aparece en `clients/3dev/knowledge/` o
  `voice.md`.
- `npm run check:offer -- --remote` además compara el lock con el canónico
  publicado; si difiere, sigue `docs/strategy/propagacion.md` de ese repo:
  copia el canónico, actualiza el conocimiento a mano, ajusta `voice.md`
  si cambió la prioridad comercial, y corre `npm run eval:3dev`.

El lock nunca entra al prompt (el corpus solo carga `.md`), y la regla 4 de
arriba sigue en pie: el conocimiento se escribe a mano, no se genera del
catálogo.

## Stack

Next.js 15 (App Router), TypeScript, SDK de Anthropic, Zod, Vercel.
El sitio de 3dev es un repositorio aparte y solo consume el widget por embed.

Sin framework de pruebas: cada archivo con lógica trae su autoprueba al final
(`node core/tools.ts`) y `npm test` las corre todas, sin red ni llaves. Entra
al `prebuild` con `check:boundary` y `check:offer`: un deploy con una
autoprueba rota no pasa. Lo que necesita servicios reales vive en
`scripts/check-*.mjs` y en los evals.

`npm audit --omit=dev` deja dos avisos a propósito (revisado el 2026-11-12,
con Next 15.5.29): postcss 8.4.31, que Next 15 fija y solo corre en el build
sobre CSS propio, y zod 3, que solo valida las configs de `clients/`. Los dos
piden versión mayor (Next 16, zod 4). Cualquier aviso nuevo de `next` sí se
atiende: el login del panel usa Server Actions sin sesión. Nunca `npm audit
fix --force`: sube versiones mayores.

## Evals de voz y conocimiento

`clients/3dev/evals.ts` corre casos de humo contra `/api/chat` real (no
inventa datos, una sola oferta de agendar, enrutamiento correcto a cada
oferta, nunca nombra al equipo, no promete memoria persistente, captura de
lead). Correr con `npm run dev` en una terminal y `npm run eval:3dev` en
otra, después de cualquier cambio a `voice.md`, `knowledge/`,
`assistant.config.ts` o al tool-calling del motor. Usa Anthropic real
(cuesta unos centavos), necesita `KV_REST_API_URL`/`TOKEN` en el entorno
(las carga `--env-file=.env.local`), y limpia sus propias sesiones y leads
de prueba (prefijo `eval-`) al terminar. La limpieza borra también sus
contactos y mensajes de Postgres; el reporte excluye `eval-*` de todos modos.

Los casos marcados `channel: 'whatsapp'` pasan por `/api/whatsapp` real:
firman el payload con `WHATSAPP_APP_SECRET` y leen la respuesta de la
sesión. En local sirve cualquier valor, siempre que el dev server y el eval
vean el mismo (ponerlo en `.env.local`); sin él, esos casos se saltan con
aviso. `deliver()` sí le pega a Meta, pero el contacto de prueba no tiene
dígitos y Meta lo rechaza (`131009`): no sale ningún mensaje.

## Tool-calling

`core/engine/conversation.ts` corre un loop de tool-calling (tope
`MAX_TOOL_ROUNDS`) alrededor de cada `respond()` — el ir y venir con el
modelo queda dentro de esa llamada, no se persiste en `ConversationState`.
El único tool hoy es `capture_lead` (`core/tools.ts`): el modelo lo llama
en cuanto alguien comparte nombre y contacto, sin importar el motivo.
`respond()` regresa `capturedLead` cuando eso pasa; las rutas lo guardan
en `leads` por 12 meses (`createLeadStore`,
`core/store/db.ts`) y disparan `core/notify.ts` con los datos
estructurados. Nuevos tools van en `core/tools.ts` si son genéricos —
un tool con lógica específica de un cliente no debe vivir en `core/`.

`check_availability` consulta horarios reales del calendario (solo si hay
llave). `book_meeting` agenda la cita dentro del chat: solo existe si el
scheduler implementa `book()` — hoy Cal.com (`core/scheduling/calcom.ts`);
la API de Calendly no puede crear citas. Recibe día, mes y hora en la zona
del negocio, nunca un ISO, y el scheduler vuelve a consultar los horarios
libres antes de reservar. El modelo solo puede decir "quedó agendada" si el
tool lo confirmó; el eval de agenda lo verifica contra Cal.com y cancela la
cita al terminar. Corre solo con `EVAL_BOOKING=1`: cada corrida le manda
a Marco dos correos de Cal.com (cita creada y cancelada). Cal.com exige correo o teléfono (en 3dev el teléfono es
obligatorio): en WhatsApp sale solo del remitente (`KnownContact.phone`).
`remember_contact` guarda nombre e interés en la ficha de contacto (ver
abajo) y solo se ofrece en canales con `stableContactId: true`; va antes de
los tools de agenda en la lista, porque detrás de `book_meeting` el modelo
dejaba de llamarlo.

`lookup_catalog` (`core/catalog.ts`) lee una Google Sheet publicada como CSV
— promociones, productos, existencias: lo que cambia demasiado para
`knowledge/`. Solo existe si la config trae `catalog`; `catalog.description`
entra a la descripción del tool, y es lo que hace que el modelo lo llame.
Regresa la hoja completa (tope `maxRows`) con la fecha de hoy, para que
una vigencia vencida se note, y marca `(agotado)` un 0 en una columna de
existencias: con la regla solo en el prompt, el modelo seguía ofreciendo el
agotado como alternativa. Caché de 5 min por instancia; si Google falla,
sirve la última copia buena (hasta 1 h), y sin copia el modelo dice que no
lo puede confirmar. Solo datos públicos: la hoja publicada la lee cualquiera.

## Ficha de contacto

La sesión sigue muriendo a las 24h. Lo que sobrevive es una ficha corta por
contacto en `contacts` (`createProfileStore`, `core/store/db.ts`): nombre,
interés, si ya dejó datos y `lastSeenAt`, con 90 días de vida desde el último
mensaje (`purge_expired()` la vacía). Solo existe en canales cuyo `contactId` es estable entre
conversaciones (`ChannelCapabilities.stableContactId`): WhatsApp sí, la web
no (el widget estrena id por carga de página). La ruta de WhatsApp la lee
antes de `respond()` y la escribe con lo que regresó `remembered` o
`capturedLead`. El nombre de perfil de WhatsApp (`displayName`) entra solo
como pista, nunca se guarda. La ficha va en un segundo bloque de sistema,
después del breakpoint de caché, para no romper el caché compartido.


Además, en WhatsApp la ruta carga hasta 30 mensajes de los últimos 90 días
anteriores a la conversación actual (`ConversationLog.earlier`, separados por
`ConversationState.startedAt`) y los pasa en la nota de contacto como
"Earlier conversations": son los mensajes reales, no un resumen, y el
asistente puede decir que los recuerda. La web no recuerda.
## Notificación de leads

Se dispara en dos momentos distintos, que pueden no coincidir: (1) cuando
`hasOffered` pasa de `false` a `true` (alguien mostró interés real, aunque
no haya dejado contacto) y (2) cuando el modelo llama `capture_lead` (ver
"Tool-calling" arriba). Ambos usan `core/notify.ts` — un correo con la
transcripción vía la API de Resend. Configurado por cliente en
`assistant.config.ts` (`notify.email`, `notify.fromEmail`); sin
`RESEND_API_KEY` en el entorno, no truena — solo avisa por log y sigue
respondiendo normal. Requiere que el dominio del `fromEmail` esté verificado
en la cuenta de Resend.

El mismo aviso sale también por WhatsApp desde el número del cliente si
`notify.whatsapp.to` tiene valor (en 3dev viene de `NOTIFY_WHATSAPP_TO`,
solo en Vercel: el repo es público). Como el asistente escribe primero, va
como plantilla aprobada por Meta (`aviso_lead`, cuatro variables: tipo de
aviso, nombre, contacto, detalle). Cada canal falla por su cuenta: si Meta
rechaza el envío, el correo sale igual. No poner `NOTIFY_WHATSAPP_TO` en
`.env.local`, o cada eval que capture un lead mandará un WhatsApp real.

El tercer canal es un webhook (`sendWebhook`, pensado para n8n): con
`<PREFIJO>__NOTIFY_WEBHOOK_URL`, cada aviso sale también como `POST` JSON con
`event` (`failure` > `inbound` > `booking` > `lead` > `interest`, la misma
precedencia del asunto del correo), `clientId`, `channel`, `contactId`, `at`,
`lead`, `booking`, `inbound`, `failure`, `reachAt`, `panelUrl` y la transcripción (lo ausente va
`null`; ejemplo en `docs/superpowers/specs/2026-10-23-eventos-n8n-design.md`).
La URL es secreta: quien la tenga puede escribirle al flujo, por eso nunca va
en la config. Con `<PREFIJO>__NOTIFY_WEBHOOK_SECRET` lleva
`x-signature-256: sha256=<HMAC-SHA256 hex del cuerpo>`. Tope de 5 s y sin
reintentos: con n8n caído, ese evento se pierde. Las rutas mandan todos los
avisos (correo, WhatsApp y webhook) con `after()`, después de responder: un
canal lento no retrasa al asistente. Las automatizaciones a la
medida del Agente con automatización se arman en n8n sobre estos eventos, sin tocar este repo.

## Alerta de falla

Cuando el asistente no puede contestar (`respond()` truena: modelo caído o
saldo agotado; o la sesión no se pudo guardar), la ruta ya no se queda solo
con un log. Guarda el
mensaje de la persona sin respuesta (`appendInbound`; en WhatsApp también en
la sesión, como en una conversación tomada) y avisa con `reportFailure`
(`app/failure.ts`): evento `failure` con el mensaje y el error. La web sigue
contestando 502 y por WhatsApp la persona sigue sin recibir respuesta: el
aviso es para que alguien la conteste a mano y arregle la causa.

En WhatsApp avisan también dos fallas de Meta: que rechace la respuesta al
enviarla (token vencido, pago; mismo aviso, con el mensaje de la persona) y
que acepte un envío y después reporte en un acuse que no llegó
(`failedDeliveries`; el aviso no trae mensaje que citar, solo a quién y el
código de error de Meta). Los acuses fallidos cubren cualquier envío del
número: respuestas, plantillas de aviso y de seguimiento, y lo que el dueño
contesta desde el panel.

Sale **uno por cliente, tipo y hora**. Los tipos son "no pudo contestar" y "no
se entregó", para que un modelo caído no calle a una cuenta de Meta sin pago.
El conteo va aparte por entorno (`VERCEL_ENV`; en local, `local`): el dev
server usa el Redis de producción y cada eval de WhatsApp termina en un envío
que Meta rechaza.

Sale por los canales de `notify` del cliente que falló; con `ALERT_EMAIL`
(variable de la plataforma, sin prefijo) sale solo por correo a esa
dirección, con la llave de Resend y el remitente de ese cliente. **Poner
`ALERT_EMAIL` antes de dar de alta un cliente que no sea de 3dev**, o el aviso
de falla le llega a su dueño y no a quien opera. Prueba:
`scripts/check-failure.mjs` contra un dev server sin modelo (ver su encabezado).

## Entregas repetidas de WhatsApp

Meta entrega cada mensaje al menos una vez y lo reenvía cuando el webhook
tarda o falla. La ruta marca el id del mensaje en Redis (`claimMessage`,
`core/store/session-store.ts`): la copia de uno ya atendido se descarta con
200; la de uno que se sigue atendiendo recibe **503**, para que Meta vuelva
más tarde y lo encuentre atendido, o lo atienda si aquella entrega murió (la
marca "en curso" vence a los 5 min; la de "atendido", a las 24 h). Sin esto,
una respuesta lenta salía dos veces, con su lead y su aviso duplicados.

## Un turno a la vez

La gente escribe en ráfagas. Dos mensajes contestados a la vez leían la sesión
cada uno sin el otro: el segundo se contestaba sin saber del primero, el
último en guardar borraba el intercambio anterior y la regla de una sola
oferta se revisaba contra un estado viejo. `withTurn`
(`core/store/session-store.ts`) toma un candado por conversación en Redis
alrededor de leer la sesión, contestar y guardarla, en web y en WhatsApp: el
segundo mensaje espera al primero. Espera hasta 30 s; si el primero murió o
Redis no responde, sigue sin candado, porque una respuesta fuera de turno es
mejor que ninguna. El cron de seguimiento y las acciones del panel escriben la
sesión sin candado.

## Audios y fotos por WhatsApp

El asistente solo lee texto. Un audio, imagen, video, documento, ubicación o
contacto llega al motor como un turno que dice qué se envió (`mediaNote`,
`core/channels/whatsapp.ts`; el pie de una foto va como texto de la persona),
y el asistente contesta, en su voz, que se lo escriban. Esa misma línea es la
que el dueño lee en la transcripción. Stickers y reacciones se ignoran: son un
gesto, no una pregunta. No hay transcripción de audio ni lectura de imágenes:
no venderlo.

## Seguimiento automático

Un cron diario (`vercel.json`, 16:00 UTC = 10:00 en México) llama
`/api/cron/follow-up`, firmado por Vercel con `CRON_SECRET` (sin él, 403).
Le manda **un solo** WhatsApp a cada lead que dejó teléfono hace entre
`followUp.afterHours` y +48 h y no agendó: plantilla aprobada por Meta
(`seguimiento_lead`), porque el negocio escribe primero. La marca en
`follow_ups` (90 días) se pone **antes** de enviar — una
caída cuesta un mensaje, nunca manda dos — y también cuando alguien agenda
en el chat. El texto se escribe en la sesión para que un "sí" tenga
contexto. Los leads con contactId `eval-` se ignoran siempre. Configurado en
`assistant.config.ts` (`followUp`); sin esa sección, el cron no hace nada.
Antes de enviar, el cron le pregunta a Cal.com quién agendó desde el lead más
viejo de la ventana (`Scheduler.bookedPhones`), así que tampoco le escribe a
quien agendó por el enlace. Si Cal.com no responde, ese día no sale ningún
seguimiento (503): la ventana abarca dos corridas y el siguiente día los alcanza.

## Registro de conversaciones

Cada turno se guarda en Postgres (Supabase; `core/store/db.ts`,
`createConversationLog`): un contacto en `contacts` y dos filas en
`messages` (`user`, `assistant`), con `client_id` = el `id` de la config.
Una sola base para todos los clientes. Los plazos del aviso de privacidad
los aplica la base: `purge_expired()` corre cada noche con `pg_cron`
(mensajes, leads y uso 12 meses, contactos 12 meses sin escribir, ficha —nombre, interés y
`left_contact`— 90 días, marcas de seguimiento 90 días). El esquema vive en `supabase/migrations/` y se aplica
con `npx supabase db push --db-url` (la conexión directa está en
`POSTGRES_URL_NON_POOLING`, en Vercel). Redis solo guarda la sesión de 24 h
y el límite de mensajes. La sesión tiene tope: el chat web recorta cada
mensaje a 4,000 caracteres (`core/channels/web.ts`; el endpoint es público) y
el motor relee y guarda solo los últimos 40 turnos (`recentTurns`,
`core/engine/prompt.ts`), para que el costo de una respuesta no crezca con
cada turno anterior. Cada llamada a la base tiene timeout de 3 s y sin
reintentos, y las rutas tratan sus fallas como no fatales: una base caída
cuesta una línea de log, nunca la respuesta ni el aviso. Pruebas contra la base real:
`scripts/check-purge.mjs` y `scripts/check-db.mjs`.

Cuando alguien pide que se borren sus datos (el aviso de privacidad lo
promete): `node --env-file=.env.local scripts/forget-contact.mjs <clientId>
<contactId>` cuenta lo que hay de esa persona en ese cliente y, con `--borrar`,
lo borra: contacto, mensajes, leads, uso, marcas de seguimiento, diagnósticos y la sesión.
No alcanza su cita en Cal.com, los correos de aviso ya enviados ni lo que un
flujo de n8n haya copiado. Prueba: `scripts/check-forget.mjs`.

`npm run report:3dev -- [días]` (default 7) resume el uso real: personas,
mensajes, leads, citas (de Cal.com), seguimientos. Excluye `eval-*` y los
números de `REPORT_EXCLUDE` en `.env.local` (el del dueño).


## Panel del cliente

`/panel` en el dominio de cada cliente (`app/panel/`): el dueño entra con
un código de 6 dígitos por correo (Supabase Auth, `shouldCreateUser:
false`) y ve Resumen, Conversaciones, Citas y Leads de su negocio, en solo
lectura salvo el handoff (ver abajo). Las páginas leen con la sesión del usuario (`@supabase/ssr`,
llave pública) y RLS decide qué filas ve: solo los `client_id` que tiene
en `dashboard_users`; ninguna política permite escribir. El panel nunca
usa `service_role`. `middleware.ts` solo corre en `/panel/*`. Accesos:
`node --env-file=.env.local scripts/panel-user.mjs add|remove <correo>
<clientId>` y `list <clientId>`. Los códigos salen por el SMTP de Resend
configurado en Supabase. Pruebas: `scripts/check-panel-rls.mjs` (base
real) y `scripts/check-panel-pages.mjs <clientId>` (contra el dev server,
con sesión real y sin mandar correos). Las citas del resumen y la
etiqueta "agendó" salen de Cal.com (`scheduler.bookedPhones`). La pestaña Citas
lista las próximas (`scheduler.upcoming`, con la llave del cliente) y liga cada
una a su conversación por teléfono o correo; es solo lectura: reagendar y
cancelar se hace en Cal.com, con el enlace de cada cita.


## Handoff en vivo

Solo WhatsApp. En `/panel/conversaciones/<id>` el dueño toma la
conversación, contesta (sale por el número del negocio con `deliver()`,
desde una server action) y la devuelve; si no escribe en 4 h, vuelve sola
(`core/handoff.ts`). Mientras está tomada, la ruta de WhatsApp no llama al
motor: guarda el mensaje (`appendInbound`) y lo agrega a la sesión, y le
avisa al dueño por los canales de `notify` como máximo cada 15 min. Lo que
escribe el dueño queda en `messages` con `role = 'human'` (solo si Meta
aceptó el envío) y en la sesión como turno del asistente, para que al
retomarla tenga el contexto. RLS: el dueño solo inserta mensajes `human` y
toma o devuelve en su cliente. Los avisos de lead e interés traen el enlace
al panel (`app/panel/links.ts`, `VERCEL_PROJECT_PRODUCTION_URL`). Carrera
conocida: si toma la conversación mientras el asistente ya está
contestando, esa respuesta sale una vez.

**Coexistencia** (el cliente conserva su app WhatsApp Business en el mismo
número): lo que el dueño manda desde la app llega como eco
(`smb_message_echoes`, `ownerEchoes` en `core/channels/whatsapp.ts`) y toma la
conversación igual que el panel, con `taken_by` en null (el panel dice "La
atiende el negocio desde su WhatsApp"). Queda en `messages` como `human` y en
la sesión como turno del asistente; vuelve sola a las 4 h. Sin aviso al dueño
de lo que escriba la persona: ya lo ve en su celular. Prueba: eval "si el
dueño contesta desde su celular". **Falta para usarlo:** que 3dev sea Tech
Provider (verificación del negocio en Meta) y el alta del número por Embedded
Signup; la app de Meta ya recibe `smb_message_echoes`. No se
sincroniza el historial previo (`history`) ni los contactos
(`smb_app_state_sync`).


## Administración de 3dev

`/admin` (`app/admin/`): tabla con todos los clientes y su uso del periodo (7, 30
o 90 días): personas, mensajes recibidos, leads, seguimientos enviados, último
mensaje y conversaciones tomadas ahora. **Solo agregados**: no lee
conversaciones ni datos de contacto. Acceso: `platform_admins` (mismo login por
código) y la función `admin_usage(days)` (`security definer`: responde solo si
`auth.uid()` está ahí; las tablas de los clientes no ganan políticas). La lista
de clientes sale de `contacts`, no del código; se excluyen contactos `eval*`.
Alta: `node --env-file=.env.local scripts/panel-user.mjs admin add <correo>`
(`remove`, `list`). Cada lectura revisa el acceso por sí misma (`requireAdmin`):
una petición RSC puede saltarse el layout. Pruebas: `scripts/check-admin.mjs`
(base real) y `scripts/check-admin-pages.mjs` (dev server). **Costos**: cada
respuesta guarda en `usage` la suma de sus llamadas al modelo (`respond()`
regresa `usage`; las rutas lo registran con `createUsageLog`; una falla solo deja una
línea de log), `admin_tokens(days)` la agrega por cliente y modelo (solo
`platform_admins`) y `app/admin/pricing.ts` la convierte a dólares: **agregar
ahí el precio de cada modelo nuevo**, o el panel muestra tokens "sin precio".
El costo existe desde el día del deploy y es solo el de Anthropic (sin
plantillas de WhatsApp, Supabase ni Vercel). **Plan por mes**: la oferta se
vende por personas al mes y el excedente por bloques, y el periodo de arriba
es una ventana móvil. `admin_people_month(months_ago)` cuenta las personas
distintas que escribieron en un mes calendario (hora de México; solo
`platform_admins`) y `/admin` muestra este mes y el pasado contra
`plan.conversationsPerMonth` de la config del cliente, con los bloques extra
(`monthUsage`, `app/admin/shape.ts`); un cliente sin `plan` muestra solo la
cuenta. Nunca corta el servicio: pasado el plan el asistente sigue contestando
y el excedente se cobra a mano. Fuera de la v1: citas (viven en
Cal.com con la llave de cada cliente) y detalle por cliente.

## Diagnóstico 3dev

Nombre descriptivo a propósito (`name` en la definición): sin una marca nueva
junto a 3dev y Quetzal. Niveles: Express, Operación y Hoja de ruta.

`/diagnostico` en el dominio de un cliente que tenga `clients/<id>/diagnostic.ts`
(hoy solo 3dev; sin ese archivo, 404). Es un formulario público: el prospecto
contesta unas 25 preguntas y deja nombre, negocio y correo o WhatsApp. Lo
revisa quien opera en `/admin/diagnosticos`, nunca el dueño del cliente.

- **Las cifras no las pone el modelo.** `core/diagnostic/score.ts` valida las
  respuestas contra la definición, califica 6 dimensiones (1 = problema, 5 =
  bajo control; semáforo rojo < 2.5 ≤ amarillo < 3.5 ≤ verde), ordena las
  oportunidades por `impacto × factibilidad − riesgo` y calcula el ahorro y
  los meses para recuperar. Una sola recomendación: la primera del orden.
- **El modelo solo redacta** (`core/diagnostic/draft.ts`): recibe los hechos en
  JSON y devuelve resumen, evidencia por dimensión, oportunidad, riesgos y
  siguiente paso. Cada número del texto que no aparezca en los hechos queda en
  `unverifiedNumbers` y la revisión lo marca. Corre con `after()`, después de
  contestarle al prospecto; si falla, queda `draft_error` y la revisión deja
  reintentar o escribir a mano. Su costo se registra en `usage` como
  `diagnostico-<id>`.
- **La definición del cliente** (`clients/3dev/diagnostic.ts`): preguntas,
  rúbrica, oportunidades y supuestos de ahorro, que se imprimen en la ficha.
  Los precios salen de `offer.lock.json` por id; no se escriben ahí. La
  autoprueba de `app/diagnostico/definition.ts` revisa cada definición.
- **Guardado** en `diagnostics` (Supabase, migración `20261212000000`): lo
  escribe el servidor con `service_role`; RLS deja leer y actualizar solo a
  `platform_admins`, y solo las columnas `final`, `status` y `reviewed_at`.
  Se purga a los 12 meses con lo demás. No entra a `leads`, para que el cron de
  seguimiento no le escriba al prospecto mientras se revisa.
- **Aviso:** al llegar uno sale por los canales de `notify` del cliente como
  lead, con el enlace a la revisión.
- **Revisión** (`/admin/diagnosticos/<id>`): semáforo, recomendación con sus
  supuestos, respuestas y el texto editable; lo editado se guarda en `final`
  campo por campo y gana sobre el borrador. `/admin/ficha/<id>` son las hojas
  carta que se imprimen a un PDF y se envían, una idea por hoja: la 1 es el
  diagnóstico (semáforo y un cierre con la recomendación, su precio y el
  siguiente paso, para quien solo lee esa hoja), la 2 la cotización (precio,
  qué incluye, ahorro, condiciones y cuidados; "con qué lo hacemos" solo en
  los niveles profundos), la 3 lo que va más allá (otras ideas aprobadas, la
  siguiente oferta y cómo se calculó el ahorro) y la 4 la lista de precios
  (`catalog` en la definición), que se puede quitar al imprimir y se lee sola. Alcance y condiciones salen de
  `offer.lock.json` como el precio; las frases cortas para el cliente
  (`summary`, condiciones) se escriben en la definición. El contacto sale de
  `contact`. El Express es gratis para el prospecto y la ficha lo dice; los
  niveles profundos no.
- **Niveles** (`levels` en la definición; migración `20261212000001`): el
  formulario siempre produce el primero (Express, con el modelo del chat). Si
  el prospecto contrata algo más profundo, en la revisión se elige otro nivel
  —en 3dev, Operación con Sonnet 5.5 y Hoja de ruta con Opus 5.5— y se agregan
  las notas de la entrevista; se vuelve a redactar con el modelo, el esfuerzo y
  las instrucciones de ese nivel. Las notas entran como hechos (sus cifras
  pasan el chequeo). Las cifras y la recomendación no cambian de nivel: un
  modelo más grande escribe mejor, no calcula. Cada modelo de un nivel necesita
  precio en `app/admin/pricing.ts` (lo revisa la autoprueba). La revisión
  espera la redacción: `maxDuration = 300` en esa página.
- **Formulario:** asistente paso a paso (`app/diagnostico/form.tsx`): una
  pregunta por pantalla, avance automático al tocar, datos de contacto al
  final. Cada pregunta dice dónde va con `step`: `main` (su pantalla),
  `optional` (una pantalla que se puede omitir) o `call` (no sale en el
  formulario; se pregunta en la llamada, nunca obligatoria). Las numéricas
  pueden traer `presets` (rangos para tocar; guardan un valor del rango, y
  el cálculo lo dice en sus supuestos). Todas las respuestas viven en un solo
  `<form>`: las pantallas ocultas siguen enviándose. Se envía con
  `startTransition`, no con la prop `action`, para no borrar el formulario si
  el servidor devuelve un error.
- **Comentario libre** (`step: 'final'`, en 3dev "¿Algo más que debamos
  saber?"): va en la última pantalla. El borrador lo recibe aparte de las
  respuestas (`comentariosDelCliente`), marcado como texto del prospecto y
  nunca como instrucciones, y devuelve `analisis`: lo que cambia y, si
  aplica, la sugerencia de OTRA opción de las que aplicaban (`checkDraft`
  descarta cualquier otra cosa). La sugerencia no cambia nada sola: en la
  revisión, "Usar como recomendación" guarda `recommended_override`
  (migración `20261213000000`); `effectiveResult` (`app/diagnostico/`) la
  aplica y rehace el stack para la revisión, la ficha y la redacción. La
  puntuación original queda en `result`.
- **Otras ideas** (fuera del catálogo): el borrador devuelve de 0 a 3 `ideas`,
  tareas que vale la pena automatizar y que ninguna opción cubre, sacadas de
  las respuestas y de los comentarios (incluida "¿qué tarea te quitarías?",
  `step: 'final'`). Cada una dice si cabe en `customWork` de la definición (lo
  que se construye a la medida) u "otra herramienta", nombrada por su tipo,
  nunca por marca. Sin precio ni ahorro: las cifras solo salen del cálculo, y
  un número en una idea cae en `unverifiedNumbers`. Ninguna sale en la ficha
  hasta que la revisión la marca (`idea.N.incluir` en `final`, atado al título
  original con `idea.N.de` para que un borrador nuevo no herede la marca).
- Límite: 5 envíos por hora por IP, y un campo trampa para bots.
- **Tecnología** (`stack` en la definición): reglas que eligen, capa por capa,
  con qué se construiría la recomendación (canal, modelo de IA, conocimiento,
  agenda, automatización, integraciones, privacidad). Solo recomiendan lo que
  el cliente de la plataforma sabe construir; lo que depende de un sistema del
  prospecto queda "por validar". El costo mensual del modelo sale de
  `app/admin/pricing.ts` (se presta a la regla como `StackContext`, porque
  `core/` no lee precios) y de supuestos de tokens por conversación que viven
  en la definición: reemplazarlos por el costo real por persona de `/admin`
  cuando haya datos. Se guarda en `result.stack` al enviar el formulario; los
  diagnósticos anteriores no lo traen. Los niveles profundos piden además una
  evaluación técnica redactada (`tecnologia`) con el mismo chequeo de cifras.
- **Borrado:** `scripts/forget-contact.mjs` también alcanza los diagnósticos.
  No tienen `contact_id`: los encuentra por el teléfono o correo que dejó la
  persona (los suyos de WhatsApp o los que escribió en el chat), y además
  acepta el correo o `diagnostico-<id>` (el del aviso) para quien solo llenó
  el formulario. Borra también el costo de su borrador en `usage`.

## Hoja de ruta (visión del modelo de negocio, no estado actual)

La oferta activa de 3dev (catálogo v3.0.0 en `clients/3dev/offer.lock.json`)
son dos cosas que se combinan: paquetes de sitio web (Web Esencial, Web
Completa, Tienda en línea — `knowledge/sitios-web.md`) y asistentes de IA. Los
paquetes web son solo conocimiento: Quetzal los explica, no construye sitios,
pero cada paquete incluye un asistente. Los asistentes son el Asistente web
(Chatbot Quetzal: responde, agenda y avisa), el Asistente WhatsApp (lo mismo
más WhatsApp) y el Agente con automatización (un agente que además actúa, con
una automatización conectada) — reflejados en `clients/3dev/knowledge/` y
`voice.md`. Todo es pago único salvo el Agente, que lleva mensualidad. Los
nombres anteriores (Oferta 0 "el primer flujo", Quetzal / Local, Local +
WhatsApp, Quetzal / Flujos) ya no son oferta; los clientes que los contrataron
los conservan en su carpeta. Regla clave de cara al cliente: el asistente
contesta, el agente contesta y actúa (ver `knowledge/ofertas.md`).

**El Agente con automatización ("que actúe") está completo:** captura leads, agenda dentro del
chat (Cal.com), avisa por correo y WhatsApp, da seguimiento automático y
consulta un catálogo en vivo (Google Sheet). Conectar sistemas propios del
cliente (POS, expedientes, saldos) sigue siendo automatización a la medida:
no hay tool genérico, y las consultas de datos personales necesitan
verificar identidad antes de existir.

El documento de estrategia que definió esta escalera también da por hechas
otras piezas de ingeniería que **no existen todavía**. No meterlas en el
prompt del asistente hasta que estén construidas — prometer una capacidad
que no existe es peor que no tener el dato:

- **Memoria en la web**. En WhatsApp ya hay memoria de conversaciones (90
  días, ver "Ficha de contacto"); la web no recuerda. No vender más que eso.
- **Postgres/Supabase** ya guarda conversaciones, leads, fichas y
  seguimientos (ver "Registro de conversaciones"). Falta pgvector para RAG.
- **Capa model-agnostic** para intercambiar de proveedor de IA sin reescribir.
  Hoy `core/engine/conversation.ts` llama directo al SDK de Anthropic.
- Acciones del asistente hacia n8n durante la charla (consultar o registrar
  algo en un sistema del cliente). Los eventos salientes sí existen — ver
  "Notificación de leads".

## Estilo

Comentarios solo donde expliquen *por qué*, no *qué*. Nombres en inglés en
el código; el contenido de cara al usuario en español.
