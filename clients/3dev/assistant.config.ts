import { AssistantConfig } from '../../core/config/schema.ts';
import { clientEnv } from '../../core/config/env.ts';

/** Once: the config's id and the prefix of its variables (clientEnv) must be the same string. */
const ID = 'quetzal-3dev';

/**
 * 3dev — client instance.
 *
 * Everything specific to 3dev lives in this directory: this file, voice.md,
 * knowledge/, and theme.css. Adding a second client means copying this
 * directory, not touching core/.
 */
export default AssistantConfig.parse({
  id: ID,
  replyWords: 30,
  name: 'Quetzal',
  organization: '3dev',
  locale: 'es-MX',
  domains: ['quetzal.3dev.mx'],

  scheduling: {
    provider: 'calcom',
    url: 'https://cal.com/marcohj/30min',
    durationMinutes: 30,
    maxOffers: 1,
    // Must match voice.md's exact offer line ("¿Quieres platicar con
    // nosotros?") or hasOffered never flips and the one-offer rule stops
    // being state-enforced.
    offerPattern: 'platicar(lo)? con nosotros|agendar|calendly|cal\\.com|schedule|booking',
    eventTypeId: 7433964,
    timeZone: 'America/Mexico_City',
    timeZoneLabel: 'hora del centro de México',
    earliestHour: 9,
    latestHour: 18,
  },

  channels: {
    web: {
      enabled: true,
      openers: [
        'Quiero una página web',
        'Quiero un asistente de IA',
        'Quiero un proyecto de marca',
        'Quiero saber más',
      ],
      bookingForm: {
        title: '¿Te contactamos?',
        subtitle: 'Con tu nombre y WhatsApp basta: nosotros te escribimos.',
        submit: 'Quiero que me contacten',
        done: 'Te escribiremos por WhatsApp.',
        button: 'También puedes agendar tu llamada',
      },
    },
    whatsapp: {
      enabled: true,
      phoneNumberId: clientEnv(ID, 'WHATSAPP_PHONE_NUMBER_ID'),
    },
  },

  notify: {
    email: 'contacto@3dev.mx',
    fromEmail: 'Quetzal <notificaciones@3dev.mx>',
    // The number lives in the environment: this repository is public.
    whatsapp: { to: clientEnv(ID, 'NOTIFY_WHATSAPP_TO'), template: 'aviso_lead' },
  },

  followUp: {
    afterHours: 24,
    template: 'seguimiento_lead',
    text: 'Hola {nombre}, soy Quetzal de 3dev. ¿Te gustaría que agendemos la llamada de 30 minutos? Contéstame y te paso los horarios.',
    countryCode: '52',
  },

  outOfScope: [
    'Detalles de clientes bajo confidencialidad',
    'Metodología interna de trabajo',
    'Asesoría técnica ajena a 3dev',
    'Temas de conocimiento general',
  ],
});
