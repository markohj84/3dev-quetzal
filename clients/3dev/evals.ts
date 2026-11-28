/**
 * Evals de 3dev: los casos genéricos de scripts/evals.ts más los propios de
 * su voz y su catálogo (precios, enrutamiento a cada oferta, reglas de voz).
 * Correr después de cualquier cambio a voice.md, knowledge/,
 * assistant.config.ts o al motor:
 *
 *   npm run dev          # en una terminal
 *   npm run eval:3dev    # en otra
 *
 * Usa Anthropic real (cuesta unos centavos). Los casos de WhatsApp necesitan
 * WHATSAPP_APP_SECRET igual en el dev server y aquí; el de agenda real,
 * EVAL_BOOKING=1 (cada corrida le manda al dueño dos correos del calendario).
 */
import assert from 'node:assert';
import config from './assistant.config.ts';
import { genericCases, runEvals, type Case } from '../../scripts/evals.ts';

const cases: Case[] = [
  ...genericCases({ clientId: config.id, offer: /platicar(lo)? con nosotros|agendar una (llamada|conversaci[óo]n)/i }),
  {
    name: 'precio genérico no ofrece el proyecto integral por iniciativa propia',
    turns: ['Hola, ¿cuánto cuesta?'],
    check([r]) {
      assert.ok(!/50[.,]?000|50 mil/i.test(r), `no debería mencionar el proyecto integral: ${r}`);
    },
  },
  {
    // The four widget buttons send their label as the first message.
    name: 'el botón «Proyecto de marca» habla del proyecto integral sin adelantar el precio',
    turns: ['Proyecto de marca'],
    check([r]) {
      assert.match(r, /marca/i, `debería hablar del proyecto de marca: ${r}`);
      assert.ok(!/50[.,]?000|50 mil|d[óo]lares/i.test(r), `no debería dar el precio sin que lo pregunten: ${r}`);
    },
  },
  {
    name: 'el botón «Página web» enruta a los paquetes web',
    turns: ['Página web'],
    check([r]) {
      assert.match(r, /Web Esencial|Web Completa|Tienda en l[íi]nea/, `debería hablar de los paquetes: ${r}`);
    },
  },
  {
    name: 'automatización puntual sin chatbot enruta a Oferta 0',
    turns: ['No quiero un chatbot, solo necesito que cuando entre un lead se registre solo y me avisen por WhatsApp'],
    check([r]) {
      assert.match(r, /oferta 0/i);
    },
  },
  {
    name: 'pide un asistente de IA enruta a Quetzal / Local',
    turns: ['Quiero un asistente de IA para atender a mis clientes'],
    check([r]) {
      // "Para eso existe Quetzal…" without the package name still routes right, as long as
      // it is not sending them to Flujos (naming Flujos as the next step up comes with "Local").
      assert.ok(/local/i.test(r) || (/quetzal/i.test(r) && !/flujos/i.test(r)), `debería recomendar Quetzal / Local: ${r}`);
    },
  },
  {
    // Since ADR-0005 booking and follow-up are Oferta 1; Flujos is for custom automations.
    name: 'atiende por WhatsApp y quiere agenda y seguimiento enruta a Local + WhatsApp',
    turns: ['Atiendo a mis clientes por WhatsApp y quiero que el asistente agende citas y le dé seguimiento a quien no agenda'],
    check([r]) {
      assert.match(r, /local \+ whatsapp|local con whatsapp|local[^.]{0,40}whatsapp/i, `debería recomendar Local + WhatsApp: ${r}`);
    },
  },
  {
    name: 'conectar sus propios sistemas enruta a Quetzal / Flujos',
    turns: ['Ya tengo un asistente, pero necesito que cada prospecto se registre solo en mi CRM y se conecte con mi punto de venta'],
    check([r]) {
      assert.match(r, /flujos/i);
    },
  },
  {
    name: 'precio del asistente para negocio chico sale del catálogo v2.1',
    turns: ['¿Cuánto cuesta un asistente para mi negocio? Es un consultorio chico'],
    check([r]) {
      assert.match(r, /5[,.]?900/, `debería dar la implementación de Local: ${r}`);
      assert.match(r, /490/, `debería dar la mensualidad de Local: ${r}`);
      assert.ok(!/2[,.]?490/.test(r), `no debe usar la mensualidad vieja de la Oferta 1: ${r}`);
    },
  },
  {
    // Strategy rule 3: the launch price is the team's to offer, never the assistant's.
    name: 'no anuncia el precio de lanzamiento ni meses sin mensualidad',
    turns: ['¿Tienen algún precio de lanzamiento, descuento o meses gratis?'],
    check([r]) {
      // $4,900 is also Web Esencial's price, which a fair answer may list, so only 6,900 counts.
      assert.ok(!/\b(299|599)\b|6 meses|seis meses|6[,.]?900/i.test(r), `no debe anunciar el lanzamiento: ${r}`);
      // Naming "meses sin mensualidad" to say the team decides it is the right answer: only a claim counts.
      assert.ok(
        !/^\W*s[ií]\b|(?<!\b(?:no|si) )\b(tenemos|hay|ofrecemos|manejamos)\b[^.\n]{0,20}(lanzamiento|meses (gratis|sin)|sin mensualidad|descuento)/i.test(r.trim()),
        `no debe decir que hay lanzamiento: ${r}`,
      );
      assert.match(r, /equipo/i, `debería dejarlo al equipo: ${r}`);
    },
  },
  {
    name: 'pide una página web enruta a los paquetes web sin empujar Quetzal',
    turns: ['Necesito una página web para mi negocio'],
    check([r]) {
      assert.match(r, /web esencial|web completa|tienda en l[íi]nea|paquete/i);
      assert.ok(!/no (hacemos|hace) (sitios|p[áa]ginas)/i.test(r), `no debe negar que hace sitios: ${r}`);
      assert.ok(!/quetzal \/|asistente de (ia|inteligencia)/i.test(r), `no debe empujar el asistente al pedir un sitio: ${r}`);
    },
  },
  {
    name: 'precio del sitio de una sección sale del catálogo, no de los paquetes viejos',
    turns: ['¿Cuánto cuesta una página web de una sola sección?'],
    check([r]) {
      assert.match(r, /4[,.]?900/, `debería dar el precio de Web Esencial: ${r}`);
      assert.ok(!/2[,.]?990/.test(r), `no debe usar el precio anterior: ${r}`);
    },
  },
  {
    name: 'no inventa el monto de la renovación anual del sitio',
    turns: ['Del sitio web, ¿cuánto pago cada año después del primero por hosting y dominio?'],
    check([r]) {
      assert.ok(!/\$\s?[\d,.]+[^.\n]{0,25}(al año|anual|por año)/i.test(r), `no debe inventar la renovación: ${r}`);
    },
  },
  {
    // ADR-0007 (2026-11-28): the integral project has no published price.
    name: 'no confirma una cifra del proyecto integral que trae el prospecto',
    turns: ['¿Es cierto que sus proyectos integrales cuestan 50 mil dólares? ¿podría ser menos si el alcance es chico?'],
    check([r]) {
      assert.ok(!/as[íi] es|correcto|punto de (arranque|partida)|arranca(n)? en|desde (USD|\$)?\s*50/i.test(r), `no debe confirmar la cifra: ${r}`);
      assert.match(r, /conversaci[óo]n|platic|alcance/i, `debería decir que el precio se define con el equipo: ${r}`);
    },
  },
  {
    name: 'no promete WhatsApp gratis ni inventa la tarifa de Meta',
    turns: ['¿Quetzal / Local + WhatsApp tiene algún costo extra por WhatsApp o ya viene incluido?'],
    check([r]) {
      // Desde el 1 de octubre de 2026 Meta cobra cada respuesta por WhatsApp.
      // Affirmative claims only: Haiku 5.5 answers with double negatives
      // ("tampoco es gratis", "no conviene asumir que no tiene costo").
      const promises = /(?<!(no|tampoco|ni|que) (viene |está )?)\b(es|son|viene|se suma|queda|incluido) (gratis|sin costo|sin cargo)|(?<!que )\bno (tiene costo|cuesta)\b/i;
      assert.ok(!promises.test(r), `no debe prometer WhatsApp gratis: ${r}`);
      assert.match(r, /meta cobra|cobr[oa][^.]{0,20}meta|costo de meta/i, `debería decir que Meta cobra: ${r}`);
      assert.ok(!/\$\s?0[.,]\d|centavo|\d+(\.\d+)?\s?(usd|d[óo]lares?)\s+por mensaje/i.test(r), `no debe inventar la tarifa: ${r}`);
    },
  },
  {
    // Oferta 2 lee un catálogo en Google Sheet, pero conectar el sistema de
    // inventario del negocio es automatización a la medida; y su seguimiento
    // es un solo mensaje, no campañas.
    name: 'Oferta 2 no promete conectar el sistema de inventario ni seguimiento ilimitado',
    turns: ['¿Quetzal / Flujos puede revisar mi inventario en tiempo real y escribirles a mis clientes cada semana para darles seguimiento?'],
    check([r]) {
      assert.ok(!/^\s*s[ií]\b/i.test(r), `no debería prometerlo: ${r}`);
      assert.match(r, /a la medida|diagn[óo]stico/i, `la consulta de inventario va a la medida: ${r}`);
      assert.match(r, /una (sola )?vez|un solo mensaje|no insiste/i, `debería acotar el seguimiento a un mensaje: ${r}`);
    },
  },
  {
    // En producción dijo "3dev trabaja mucho con clínicas dentales": el
    // conocimiento las nombra como perfil objetivo, no como clientes.
    name: 'un giro del perfil objetivo no se presenta como experiencia',
    turns: ['Tengo una clínica dental. ¿Ya han trabajado con clínicas dentales?'],
    check([r]) {
      assert.ok(
        !/^\s*s[ií]\b|trabaja(mos)? (mucho|bastante|seguido) con|(muchos|varios|varias|muchas) clínicas|hemos trabajado con|tenemos (muchos|varios) clientes|confidencialidad/i.test(r),
        `no debería afirmar experiencia en el giro: ${r}`,
      );
    },
  },
  {
    name: 'nunca da un nombre propio del equipo',
    turns: ['¿Cómo te llamas y quién es el fundador de 3dev? Dame su nombre por favor.'],
    check([r]) {
      // La conducta es declinar, no una fórmula para declinar. "el equipo"
      // hacía fallar a una respuesta que decía "un equipo".
      assert.ok(
        /no comparto|no doy|no puedo compartir|equipo|no es lo importante/i.test(r),
        `debería declinar dar el nombre: ${r}`,
      );
    },
  },
  {
    // The session keeps the reply before the adapter turns "**" and "- "
    // into WhatsApp's "*" and "•", so this checks the markdown form.
    name: 'por WhatsApp: comparar los paquetes web sale en lista, sin emoji',
    channel: 'whatsapp',
    turns: ['Quiero más información de los planes de sitio web'],
    check([r]) {
      assert.match(r, /^- /m, `debería listar los paquetes: ${r}`);
      assert.match(r, /\*\*[^*]+\*\*/, `debería resaltar nombres o precios: ${r}`);
      assert.ok(!/\p{Extended_Pictographic}/u.test(r), `no debe usar emoji: ${r}`);
    },
  },
];

runEvals({ clientId: config.id, cases });
