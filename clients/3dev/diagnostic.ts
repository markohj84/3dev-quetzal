import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Answers, DiagnosticDefinition, Level, Offer, Savings, StackContext, StackItem } from '../../core/diagnostic/score.ts';

/**
 * Diagnóstico 3dev (niveles Express, Operación y Hoja de ruta): lo llena el prospecto en /diagnostico y
 * Marco lo revisa en /admin/diagnosticos antes de enviarlo.
 *
 * Los precios salen del lock de la oferta (offer.lock.json), nunca se escriben
 * aquí: si cambia el catálogo, el diagnóstico cambia con él. Los coeficientes
 * de ahorro son supuestos conservadores y van escritos en el reporte, para que
 * quien lo revise los ajuste en lugar de presentarlos como hechos.
 */

interface LockItem {
  id: string;
  name: string;
  setup?: number | null;
  monthly?: number | null;
  includes?: string[];
  delivery?: string | null;
  requires?: string;
  limits?: { conversationsPerMonth?: number | string; extraBlock?: { conversations: number; price: number }; metaCost?: string; onlinePayment?: string };
}
const lock = JSON.parse(readFileSync(join(process.cwd(), 'clients', '3dev', 'offer.lock.json'), 'utf8')) as {
  lines: { id: string; status?: string; currency?: string; payment?: string; items: LockItem[] }[];
};
const mx = new Intl.NumberFormat('es-MX');

// Una línea por servicio, en palabras del dueño, para la hoja de servicios. El
// catálogo trae notas internas ("fuera de la escalera") que no van al cliente.
const SUMMARY: Record<string, string> = {
  'web-esencial': 'Sitio de una sección con asistente web incluido. Hospedaje y dominio el primer año.',
  'web-completa': 'Sitio de hasta 10 secciones con asistente en web y WhatsApp incluido.',
  'tienda-en-linea': 'Sitio con catálogo de productos y asistente en web y WhatsApp. El cobro en línea se cotiza aparte.',
  'asistente-web': 'Chat con IA en tu sitio o por enlace: contesta, agenda y te avisa de cada prospecto.',
  'asistente-whatsapp': 'Todo lo del Asistente web, también en WhatsApp, con memoria de 90 días y seguimiento.',
  agente: 'Asistente en web y WhatsApp más una automatización conectada a tu negocio.',
};

/** Condiciones cortas: el catálogo las escribe para el equipo, la ficha para el dueño. */
function terms(id: string, line: { payment?: string }, item: LockItem): string[] {
  const out: string[] = [];
  if (line.payment) {
    // La línea de asistentes trae el pago del Agente en la misma frase; cada oferta lleva solo la suya.
    const [base, agent] = line.payment.split('; en el Agente, ');
    out.push(agent && id === 'agente' ? agent[0].toUpperCase() + agent.slice(1) : base);
  }
  const l = item.limits;
  if (typeof l?.conversationsPerMonth === 'number') {
    out.push(`${mx.format(l.conversationsPerMonth)} conversaciones al mes incluidas${l.extraBlock ? ` (${mx.format(l.extraBlock.conversations)} más: $${mx.format(l.extraBlock.price)})` : ''}`);
  } else if (l?.conversationsPerMonth) out.push(`Conversaciones al mes: ${l.conversationsPerMonth}`);
  if (l?.metaCost) out.push('Los mensajes de WhatsApp los cobra Meta aparte, a costo');
  if (item.requires) out.push('Necesitas un número que no use la app WhatsApp Business');
  return out;
}

// El alcance y las condiciones de la cotización salen del mismo lock que el
// precio: la ficha nunca promete algo que el catálogo no diga.
function offer(id: string): Offer {
  const line = lock.lines.find((l) => l.items.some((i) => i.id === id));
  const item = line?.items.find((i) => i.id === id);
  if (!line || !item || typeof item.setup !== 'number') throw new Error(`diagnóstico 3dev: la oferta ${id} no está en offer.lock.json`);
  return {
    id: item.id, name: item.name, setup: item.setup, monthly: item.monthly ?? null,
    summary: SUMMARY[id], includes: item.includes, delivery: item.delivery ?? null, terms: terms(id, line, item),
  };
}

const num = (a: Answers, id: string) => (typeof a[id] === 'number' ? (a[id] as number) : 0);
const has = (a: Answers, id: string, value: string) => (Array.isArray(a[id]) ? (a[id] as string[]).includes(value) : a[id] === value);
const clamp = (n: number): Level => Math.min(5, Math.max(1, Math.round(n))) as Level;

/** Horas al mes en la escala de impacto: 3 h casi no se notan, 40 h son media persona. */
function hoursImpact(hours: number): number {
  return hours >= 40 ? 5 : hours >= 20 ? 4 : hours >= 8 ? 3 : hours >= 3 ? 2 : 1;
}

const REPEATED_SHARE = 0.6;
const MINUTES_PER_MESSAGE = 2;
const AFTER_HOURS_RECOVERY = 0.1;
const FOLLOW_UP_RECOVERY = 0.05;

const lateAfterHours = (a: Answers) => has(a, 'respuesta_fuera', 'siguiente_dia') || has(a, 'respuesta_fuera', 'no_contesta');

function assistantSavings(a: Answers): Savings {
  return {
    hoursPerMonth: (num(a, 'mensajes_dia') * 30 * REPEATED_SHARE * MINUTES_PER_MESSAGE) / 60,
    salesPerMonth: lateAfterHours(a) ? num(a, 'ventas_mes') * AFTER_HOURS_RECOVERY : 0,
  };
}
const assistantImpact = (a: Answers) => clamp(hoursImpact(assistantSavings(a).hoursPerMonth) + (lateAfterHours(a) ? 1 : 0));
const assistantFeasibility = (a: Answers) => clamp(has(a, 'info_escrita', 'completa') ? 5 : has(a, 'info_escrita', 'parcial') ? 4 : 3);
const assistantRisk = (a: Answers) => clamp(has(a, 'datos_sensibles', 'salud_finanzas') ? 4 : has(a, 'datos_sensibles', 'algunos') ? 2 : 1);

const assistantAssumptions = [
  '6 de cada 10 mensajes son preguntas repetidas que el asistente puede contestar',
  'Cada mensaje contestado a mano toma unos 2 minutos',
  'Si hoy no contestas fuera de horario, el asistente recupera 1 de cada 10 de tus ventas del mes',
];

function agentSavings(a: Answers): Savings {
  const quotes = num(a, 'ventas_mes') * num(a, 'cotizacion_min') * 0.5;
  const capture = has(a, 'captura_manual', 'mucho') ? 10 * 60 : has(a, 'captura_manual', 'poco') ? 3 * 60 : 0;
  return {
    hoursPerMonth: (quotes + capture) / 60,
    salesPerMonth: has(a, 'seguimiento', 'no') ? num(a, 'ventas_mes') * FOLLOW_UP_RECOVERY : 0,
  };
}

const wantsAgent = (a: Answers) =>
  has(a, 'captura_manual', 'mucho') || has(a, 'seguimiento', 'no') || num(a, 'cotizacion_min') >= 30 || has(a, 'agenda', 'cuaderno');

/**
 * Costo del modelo: supuestos por conversación, para estimar, no para cobrar.
 * Reemplázalos con el costo real por persona que muestra /admin cuando haya datos.
 */
const TURNS_PER_CONVERSATION = 4;
const MESSAGES_PER_CONVERSATION = 4;
const TOKENS_PER_TURN = { input: 1_500, output: 300, cacheRead: 8_000, cacheWrite: 0 };

function conversationsPerMonth(a: Answers): number {
  return Math.round((num(a, 'mensajes_dia') * 30) / MESSAGES_PER_CONVERSATION);
}

function modelCost(ctx: StackContext, model: string, conversations: number): number | null {
  const perTurn = ctx.costUsd(model, TOKENS_PER_TURN);
  return perTurn === null ? null : Math.round(perTurn * TURNS_PER_CONVERSATION * conversations * 100) / 100;
}

const SYSTEMS: Record<string, string> = {
  pos: 'tu punto de venta',
  crm: 'tu CRM',
  facturacion: 'tu sistema de facturación',
  excel: 'tus hojas de Excel o Google Sheets',
};

/**
 * Lo que 3dev implementa hoy, capa por capa. Solo se recomienda lo que 3dev
 * sabe construir; lo que depende de un sistema del cliente queda "por validar".
 */
function stack(a: Answers, recommended: string | null, ctx: StackContext): StackItem[] {
  if (!recommended) return [];
  const items: StackItem[] = [];
  const wantsWhatsApp = recommended !== 'asistente-web' && has(a, 'canales', 'whatsapp');

  items.push({
    layer: 'Canal',
    choice: wantsWhatsApp ? 'WhatsApp Business Platform (API de Meta) + chat en tu sitio' : 'Chat en tu sitio web o por enlace',
    why: wantsWhatsApp
      ? 'Ahí te escriben tus clientes. Requiere un número que no esté dado de alta en la app WhatsApp Business; Meta cobra por mensaje, aparte.'
      : 'Contesta donde ya te buscan, sin depender de WhatsApp.',
    status: wantsWhatsApp && has(a, 'sistemas', 'whatsapp_business') ? 'por validar' : 'listo',
  });

  // Más cuidado cuando un error cuesta: datos sensibles, cotizaciones largas o tickets altos.
  const careful = has(a, 'datos_sensibles', 'salud_finanzas') || num(a, 'cotizacion_min') >= 30 || num(a, 'ticket') >= 20_000;
  const model = careful ? 'claude-sonnet-5-5' : 'claude-haiku-5-5';
  const conversations = conversationsPerMonth(a);
  items.push({
    layer: 'Modelo de IA',
    choice: careful ? 'Claude Sonnet 5.5' : 'Claude Haiku 5.5',
    why:
      (careful
        ? 'Tus respuestas tienen más en juego (datos sensibles, cotizaciones largas o tickets altos): conviene el modelo más cuidadoso.'
        : 'Para preguntas frecuentes, agenda y avisos, el modelo rápido contesta igual de bien a una fracción del costo.') +
      ` Estimado con unas ${conversations.toLocaleString('en-US')} conversaciones al mes.`,
    status: 'listo',
    monthlyUsd: modelCost(ctx, model, conversations),
  });

  items.push({
    layer: 'Conocimiento del negocio',
    choice: has(a, 'info_escrita', 'completa') ? 'Tu información escrita, revisada a mano' : 'Escribir juntos tus precios, políticas y respuestas frecuentes',
    why: 'El asistente solo afirma lo que está escrito ahí; lo que no sabe, lo pasa a una persona.',
    status: has(a, 'info_escrita', 'completa') ? 'listo' : 'por validar',
  });

  if (!has(a, 'agenda', 'no_aplica') && a.agenda !== undefined) {
    items.push({
      layer: 'Agenda',
      choice: has(a, 'agenda', 'sistema') ? 'Conectar tu agenda en línea actual' : 'Cal.com, conectado a tu calendario de Google u Outlook',
      why: 'El asistente agenda dentro de la conversación con horarios reales.',
      status: has(a, 'agenda', 'sistema') ? 'por validar' : 'listo',
    });
  }

  const automation = recommended === 'agente';
  items.push({
    layer: 'Automatización',
    choice: automation ? 'n8n, con aprobación humana en lo sensible' : 'No hace falta todavía',
    why: automation
      ? 'Cotizaciones, captura de datos y seguimiento corren solos; lo delicado espera tu visto bueno.'
      : 'Primero que el asistente conteste y agende; la automatización entra cuando haya volumen para justificarla.',
    status: 'listo',
  });

  const systems = Array.isArray(a.sistemas) ? (a.sistemas as string[]).filter((x) => SYSTEMS[x]) : [];
  if (automation && systems.length) {
    const named = typeof a.sistemas_nombres === 'string' && a.sistemas_nombres ? ` (nos dijiste: ${a.sistemas_nombres})` : '';
    items.push({
      layer: 'Integraciones',
      choice: `Conectar ${systems.map((x) => SYSTEMS[x]).join(', ')}${named}`,
      why: 'Para que los datos no se copien a mano. Depende de que cada sistema permita conectarse (API o exportación).',
      status: 'por validar',
    });
  }

  items.push({
    layer: 'Datos y privacidad',
    choice: has(a, 'datos_sensibles', 'salud_finanzas')
      ? 'Aviso de privacidad (LFPDPPP), sin datos de salud o finanzas en el asistente y aprobación humana'
      : 'Aviso de privacidad (LFPDPPP) y conversaciones guardadas 12 meses',
    why: 'Los datos de tus clientes son tuyos y se pueden exportar.',
    status: 'listo',
  });
  return items;
}

const definition: DiagnosticDefinition = {
  // Nombre descriptivo a propósito: sin marca nueva junto a 3dev y Quetzal (decidido el 2026-12-11).
  name: 'Diagnóstico 3dev',
  title: 'Descubre qué puede hacer la IA por tu negocio',
  intro:
    'Doce preguntas, unos 3 minutos. Con tus respuestas preparamos tu diagnóstico: dónde pierde tiempo o clientes tu negocio, qué solución de IA lo resuelve, con qué tecnología se construiría y cuánto ahorrarías. Lo revisa una persona antes de enviártelo.',
  dimensions: [
    { id: 'atencion', label: 'Atención y ventas' },
    { id: 'operacion', label: 'Operación' },
    { id: 'datos', label: 'Información del negocio' },
    { id: 'herramientas', label: 'Herramientas' },
    { id: 'personas', label: 'Personas y adopción' },
    { id: 'riesgo', label: 'Riesgo y datos sensibles' },
  ],
  sections: [
    { id: 'negocio', title: 'Tu negocio' },
    { id: 'atencion', title: 'Cómo te contactan' },
    { id: 'operacion', title: 'Cómo operas' },
    { id: 'herramientas', title: 'Herramientas y equipo' },
    { id: 'decision', title: 'Reglas y decisión' },
  ],
  questions: [
    {
      id: 'tarea_quitar',
      section: 'negocio',
      kind: 'text',
      step: 'final',
      label: 'Si pudieras quitarte una tarea mañana, ¿cuál sería? (opcional)',
      help: 'Por ejemplo: pasar pedidos a Excel, mandar cotizaciones, confirmar citas, perseguir pagos.',
      maxLength: 400,
    },
    {
      id: 'notas',
      section: 'decision',
      kind: 'text',
      step: 'final',
      label: '¿Algo más que debamos saber? (opcional)',
      help: 'Por ejemplo: tenemos dos sucursales, ya probamos un bot y no funcionó, queremos empezar antes de marzo.',
      maxLength: 600,
    },
    // Orden del asistente: primero lo fácil (cómo te contactan), el dinero al final,
    // los datos de contacto después de todo. 'call' = se pregunta en la llamada.
    {
      id: 'canales',
      section: 'atencion',
      kind: 'multi',
      label: '¿Por dónde te contactan tus clientes?',
      required: true,
      options: [
        { value: 'whatsapp', label: 'WhatsApp' },
        { value: 'instagram', label: 'Instagram' },
        { value: 'facebook', label: 'Facebook' },
        { value: 'telefono', label: 'Llamadas' },
        { value: 'web', label: 'Mi sitio web' },
        { value: 'correo', label: 'Correo' },
      ],
    },
    {
      id: 'mensajes_dia', presets: [{ label: 'Menos de 10', value: 5 }, { label: '10 a 30', value: 20 }, { label: '30 a 60', value: 45 }, { label: 'Más de 60', value: 80 }],
      section: 'atencion',
      kind: 'number',
      label: '¿Cuántos mensajes o llamadas recibes al día?',
      min: 0,
      max: 100_000,
      required: true,
      bands: [
        { upTo: 5, scores: { atencion: 4 } },
        { upTo: 20, scores: { atencion: 3 } },
        { upTo: 60, scores: { atencion: 2 } },
        { upTo: 100_000, scores: { atencion: 1 } },
      ],
    },
    {
      id: 'respuesta_horario',
      section: 'atencion',
      kind: 'choice',
      label: 'En horario de trabajo, ¿cuánto tardas en responder?',
      required: true,
      options: [
        { value: 'minutos', label: 'Menos de 15 minutos', scores: { atencion: 5 } },
        { value: 'hora', label: 'Menos de una hora', scores: { atencion: 4 } },
        { value: 'horas', label: 'Varias horas', scores: { atencion: 2 } },
        { value: 'dia', label: 'Al día siguiente o más', scores: { atencion: 1 } },
      ],
    },
    {
      id: 'respuesta_fuera',
      section: 'atencion',
      kind: 'choice',
      label: 'Fuera de horario (noches, fines de semana), ¿qué pasa con los mensajes?',
      required: true,
      options: [
        { value: 'contesto', label: 'Los contesto yo o alguien del equipo', scores: { atencion: 3, personas: 2 } },
        { value: 'automatico', label: 'Sale un mensaje automático', scores: { atencion: 3 } },
        { value: 'siguiente_dia', label: 'Se contestan al día siguiente', scores: { atencion: 1 } },
        { value: 'no_contesta', label: 'Muchos se quedan sin respuesta', scores: { atencion: 1 } },
      ],
    },
    {
      id: 'seguimiento',
      section: 'operacion',
      kind: 'choice',
      label: '¿Le das seguimiento a quien preguntó y no compró?',
      options: [
        { value: 'automatico', label: 'Sí, de forma automática', scores: { operacion: 5, atencion: 4 } },
        { value: 'manual', label: 'A veces, a mano', scores: { operacion: 3 } },
        { value: 'no', label: 'No', scores: { operacion: 1, atencion: 2 } },
      ],
    },
    {
      id: 'agenda',
      section: 'operacion',
      kind: 'choice',
      label: '¿Cómo agendas citas, visitas o eventos?',
      options: [
        { value: 'sistema', label: 'Con un sistema o enlace de agenda en línea', scores: { operacion: 5, herramientas: 4 } },
        { value: 'calendario', label: 'En un calendario (Google, Outlook)', scores: { operacion: 3 } },
        { value: 'cuaderno', label: 'En libreta, Excel o en el chat', scores: { operacion: 1 } },
        { value: 'no_aplica', label: 'Mi negocio no agenda' },
      ],
    },
    {
      id: 'captura_manual',
      section: 'operacion',
      kind: 'choice',
      label: '¿Copias datos a mano de un lugar a otro (del chat a Excel, a tu sistema)?',
      options: [
        { value: 'no', label: 'No, casi nunca', scores: { operacion: 5 } },
        { value: 'poco', label: 'Un poco, algunas veces por semana', scores: { operacion: 3 } },
        { value: 'mucho', label: 'Sí, todos los días', scores: { operacion: 1 } },
      ],
    },
    {
      id: 'info_escrita',
      section: 'operacion',
      kind: 'choice',
      label: '¿Tienes por escrito tus precios, políticas y respuestas frecuentes?',
      required: true,
      options: [
        { value: 'completa', label: 'Sí, todo en un documento o sitio', scores: { datos: 5 } },
        { value: 'parcial', label: 'Una parte', scores: { datos: 3 } },
        { value: 'no', label: 'No, lo sé de memoria', scores: { datos: 1 } },
      ],
    },
    {
      id: 'sistemas',
      section: 'herramientas',
      kind: 'multi',
      label: '¿Qué herramientas usas hoy?',
      options: [
        { value: 'excel', label: 'Excel o Google Sheets', scores: { herramientas: 2 } },
        { value: 'pos', label: 'Punto de venta', scores: { herramientas: 4 } },
        { value: 'crm', label: 'CRM o sistema de clientes', scores: { herramientas: 5 } },
        { value: 'facturacion', label: 'Sistema de facturación', scores: { herramientas: 3 } },
        { value: 'whatsapp_business', label: 'App WhatsApp Business', scores: { herramientas: 2 } },
        { value: 'ninguna', label: 'Ninguna en especial', scores: { herramientas: 1 } },
      ],
    },
    {
      id: 'datos_sensibles',
      section: 'decision',
      kind: 'choice',
      label: '¿Manejas datos sensibles de tus clientes?',
      required: true,
      options: [
        { value: 'no', label: 'No', scores: { riesgo: 5 } },
        { value: 'algunos', label: 'Algunos datos personales (dirección, fecha de nacimiento)', scores: { riesgo: 3 } },
        { value: 'salud_finanzas', label: 'Sí: salud, finanzas o menores de edad', scores: { riesgo: 1 } },
      ],
    },
    { id: 'ticket', presets: [{ label: 'Hasta $500', value: 300 }, { label: '$500 a $2,000', value: 1200 }, { label: '$2,000 a $10,000', value: 5000 }, { label: 'Más de $10,000', value: 20000 }], section: 'negocio', kind: 'number', label: '¿Cuánto vale una venta promedio?', unit: 'MXN', min: 1, max: 10_000_000, required: true },
    { id: 'ventas_mes', presets: [{ label: 'Hasta 10', value: 5 }, { label: '10 a 30', value: 20 }, { label: '30 a 100', value: 60 }, { label: 'Más de 100', value: 150 }], section: 'negocio', kind: 'number', label: '¿Cuántas ventas cierras al mes?', min: 0, max: 100_000, required: true },
    {
      id: 'cotizacion_min', step: 'optional', presets: [{ label: 'No cotizo', value: 0 }, { label: 'Menos de 10 min', value: 5 }, { label: '10 a 30 min', value: 20 }, { label: 'Más de 30 min', value: 45 }],
      section: 'operacion',
      kind: 'number',
      label: '¿Cuánto te toma hacer una cotización?',
      unit: 'minutos',
      min: 0,
      max: 10_000,
      bands: [
        { upTo: 0, scores: {} },
        { upTo: 10, scores: { operacion: 4 } },
        { upTo: 30, scores: { operacion: 3 } },
        { upTo: 10_000, scores: { operacion: 1 } },
      ],
    },
    {
      id: 'integrados', step: 'optional',
      section: 'herramientas',
      kind: 'choice',
      label: '¿Tus herramientas se pasan información entre sí?',
      options: [
        { value: 'si', label: 'Sí', scores: { herramientas: 5 } },
        { value: 'algunas', label: 'Algunas', scores: { herramientas: 3 } },
        { value: 'no', label: 'No, cada una va por su lado', scores: { herramientas: 1 } },
      ],
    },
    {
      id: 'responsable', step: 'optional',
      section: 'herramientas',
      kind: 'choice',
      label: '¿Quién se haría cargo de una solución nueva?',
      options: [
        { value: 'equipo', label: 'Alguien de mi equipo, con tiempo para eso', scores: { personas: 5 } },
        { value: 'yo', label: 'Yo, entre todo lo demás', scores: { personas: 3 } },
        { value: 'nadie', label: 'No hay quién', scores: { personas: 1 } },
      ],
    },
    { id: 'equipo', step: 'call', section: 'negocio', kind: 'number', label: '¿Cuántas personas trabajan contigo?', min: 0, max: 10_000 },
    { id: 'preguntas_top', step: 'call', section: 'atencion', kind: 'text', label: '¿Cuáles son las preguntas que más te hacen?', maxLength: 600 },
    {
      id: 'conversion', step: 'call',
      section: 'atencion',
      kind: 'number',
      label: 'De cada 10 personas que preguntan, ¿cuántas compran o agendan?',
      min: 0,
      max: 10,
      bands: [
        { upTo: 1, scores: { atencion: 1 } },
        { upTo: 3, scores: { atencion: 2 } },
        { upTo: 5, scores: { atencion: 3 } },
        { upTo: 10, scores: { atencion: 4 } },
      ],
    },
    {
      id: 'sistemas_nombres', step: 'call',
      section: 'herramientas',
      kind: 'text',
      label: '¿Cómo se llaman tus sistemas? (por ejemplo: Contpaqi, Shopify, Google Calendar)',
      maxLength: 300,
    },
    { id: 'ia_previa', step: 'call', section: 'herramientas', kind: 'text', label: '¿Ya usas alguna IA o automatización? ¿Qué funcionó y qué no?', maxLength: 400 },
    { id: 'nunca_decir', step: 'call', section: 'decision', kind: 'text', label: '¿Qué nunca debería decir o hacer un asistente en nombre de tu negocio?', maxLength: 400 },
    { id: 'exito_90', step: 'call', section: 'decision', kind: 'text', label: '¿Qué tendría que pasar en 90 días para que digas que valió la pena?', maxLength: 400 },
    {
      id: 'decide', step: 'call',
      section: 'decision',
      kind: 'choice',
      label: '¿Quién decide una compra así?',
      options: [
        { value: 'yo', label: 'Yo' },
        { value: 'socio', label: 'Lo decido con un socio o socia' },
        { value: 'otro', label: 'Otra persona' },
      ],
    },
    {
      id: 'sueldo_atencion', step: 'call',
      section: 'decision',
      kind: 'number',
      label: '¿Cuánto pagas al mes a quien atiende mensajes? (para calcular el ahorro)',
      unit: 'MXN',
      min: 0,
      max: 1_000_000,
    },
    { id: 'margen', step: 'call', section: 'decision', kind: 'number', label: '¿Qué margen de ganancia tienes por venta?', unit: '%', min: 0, max: 100 },
  ],
  opportunities: [
    {
      id: 'asistente-whatsapp',
      title: 'Contestar WhatsApp al momento, también fuera de horario',
      offer: offer('asistente-whatsapp'),
      applies: (a) => has(a, 'canales', 'whatsapp'),
      impact: assistantImpact,
      feasibility: assistantFeasibility,
      risk: assistantRisk,
      savings: assistantSavings,
      assumptions: assistantAssumptions,
    },
    {
      id: 'asistente-web',
      title: 'Contestar en tu sitio web al momento',
      offer: offer('asistente-web'),
      applies: (a) => has(a, 'canales', 'web') && !has(a, 'canales', 'whatsapp'),
      impact: assistantImpact,
      feasibility: assistantFeasibility,
      risk: assistantRisk,
      savings: assistantSavings,
      assumptions: assistantAssumptions,
    },
    {
      // Sin sitio: el paquete web trae el asistente incluido, así que el ahorro es el mismo.
      id: 'web-con-asistente',
      title: 'Aparecer en línea con un sitio que ya contesta por ti',
      offer: offer('web-completa'),
      applies: (a) => !has(a, 'canales', 'web'),
      impact: assistantImpact,
      // Además del conocimiento, hace falta logotipo, textos y fotos.
      feasibility: (a) => clamp(Math.min(assistantFeasibility(a), 4)),
      risk: assistantRisk,
      savings: assistantSavings,
      assumptions: assistantAssumptions,
    },
    {
      id: 'agente',
      title: 'Automatizar agenda, cotizaciones y seguimiento',
      offer: offer('agente'),
      applies: wantsAgent,
      impact: (a) => clamp(hoursImpact(agentSavings(a).hoursPerMonth) + (has(a, 'seguimiento', 'no') ? 1 : 0)),
      feasibility: (a) =>
        clamp((has(a, 'integrados', 'si') ? 4 : has(a, 'integrados', 'algunas') ? 3 : 2) - (has(a, 'info_escrita', 'no') ? 1 : 0)),
      risk: (a) => clamp(has(a, 'datos_sensibles', 'salud_finanzas') ? 5 : has(a, 'datos_sensibles', 'algunos') ? 3 : 2),
      savings: agentSavings,
      assumptions: [
        'Haces una cotización por cada venta cerrada y la automatización ahorra la mitad de su tiempo',
        'Copiar datos a mano todos los días son unas 10 horas al mes; algunas veces por semana, unas 3',
        'Un seguimiento automático recupera 1 de cada 20 de tus ventas del mes',
      ],
    },
  ],
  stack,
  economics(a) {
    const assumptions: string[] = [];
    let costPerHour = 50;
    if (num(a, 'sueldo_atencion') > 0) costPerHour = Math.round(num(a, 'sueldo_atencion') / 192);
    else assumptions.push('Una hora de atención cuesta unos $50 (no nos diste el sueldo de quien atiende)');
    let margin = 0.3;
    if (typeof a.margen === 'number') margin = a.margen / 100;
    else assumptions.push('Tu margen por venta es de 30% (no nos diste el tuyo)');
    assumptions.push('Donde elegiste un rango, usamos un valor dentro de ese rango');
    return { costPerHour, ticket: num(a, 'ticket'), margin, assumptions };
  },
  // Los niveles 2 y 3 del método de consultoría: se eligen en la revisión cuando
  // el prospecto contrata un diagnóstico más profundo. Express usa el modelo
  // del chat (assistant.config.ts).
  levels: [
    { id: 'express', label: 'Express' },
    {
      id: 'operacion',
      label: 'Operación',
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      maxTokens: 8000,
      instructions: [
        'Este es un diagnóstico de Operación, más profundo que el Express.',
        'Usa las notas de la sesión como evidencia principal y cítalas en la evidencia de cada área.',
        'En "oportunidad" escribe de 2 a 3 párrafos: el problema con su evidencia, cómo lo resuelve la oferta recomendada, el alcance (canales, volumen, qué se conecta) y qué pasa si no se hace nada.',
        'En "riesgos" detalla qué decisiones necesitan aprobación humana y qué datos toca la solución.',
        'Agrega la llave "tecnologia": 1 a 2 párrafos que expliquen la tecnología de HECHOS.tecnologia en palabras del dueño y qué hay que validar de sus sistemas. No recomiendes herramientas que no estén en HECHOS.',
      ].join('\n'),
    },
    {
      id: 'hoja-de-ruta',
      label: 'Hoja de ruta',
      model: 'claude-opus-5-5',
      effort: 'high',
      maxTokens: 16000,
      instructions: [
        'Este es una Hoja de ruta de IA para una empresa mediana, el nivel más profundo.',
        'Usa las notas de la sesión como evidencia principal.',
        'En "oportunidad" escribe de 3 a 5 párrafos: el piloto recomendado y por qué va primero, cómo siguen las otras oportunidades en orden, qué debe estar listo antes de cada una (información, sistemas, personas) y cómo se medirá el avance.',
        'En "riesgos" cubre gobernanza: datos personales (LFPDPPP), aprobación humana y quién es responsable de qué.',
        'Agrega la llave "tecnologia": 2 a 3 párrafos con la evaluación técnica: la arquitectura de HECHOS.tecnologia, el orden en que se conectan los sistemas del cliente, qué falta validar y el costo mensual del modelo si está en HECHOS. No recomiendes herramientas que no estén en HECHOS.',
      ].join('\n'),
    },
  ],
  contact: { email: 'contacto@3dev.mx', phone: '222 357 6770', web: '3dev.mx', booking: 'cal.com/marcohj/30min' },
  customWork: [
    'Automatizaciones a la medida (en n8n) conectadas a WhatsApp, correo, Google Sheets y Drive, Cal.com y a sistemas del negocio que tengan API o exporten archivos: punto de venta, CRM, facturación, expedientes.',
    'Por ejemplo: pasar pedidos o cotizaciones a una hoja, mandar recordatorios de pago o de cita, armar reportes, mover datos entre sistemas.',
    'Las acciones sensibles pasan por aprobación de una persona. Se venden con el Agente con automatización o como proyecto aparte, y se cotizan después de una llamada.',
    'No hacemos: contabilidad, nómina, sistemas de punto de venta o ERP nuevos, ni hardware.',
  ].join(' '),
  catalog: [
    { title: 'Sitios web', offers: ['web-esencial', 'web-completa', 'tienda-en-linea'].map(offer) },
    { title: 'Asistentes de IA', note: 'También sobre el sitio que ya tengas, o por enlace.', offers: ['asistente-web', 'asistente-whatsapp', 'agente'].map(offer) },
  ],
  draftRules: [
    'No te compares con agencias ni competidores.',
    'No clasifiques al negocio en voz alta (nada de "oferta chica" o "negocio pequeño").',
    'Nunca prometas resultados garantizados ni digas "IA ilimitada".',
    'Español completo: nada de "scope", "pitch", "leverage" ni "one page".',
    'Llama a las ofertas por su nombre exacto, como aparece en HECHOS.',
    'Los cálculos de ahorro son estimaciones con supuestos: dilo así.',
  ].join('\n'),
};

export default definition;
