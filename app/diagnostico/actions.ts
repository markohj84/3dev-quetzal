'use server';

import { after } from 'next/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAssistantOr404 } from '../assistant';
import { loadDefinition } from './definition';
import { announceDiagnostic, draftDiagnostic } from './process';
import { createRateLimiter } from '../../core/store/session-store';
import { createDiagnosticStore, type DiagnosticContact } from '../../core/diagnostic/store';
import { diagnose, validateAnswers } from '../../core/diagnostic/score';
import { costUsd } from '../admin/pricing';

export interface FormState {
  status: 'idle' | 'error' | 'sent';
  /** Field ids to mark; "_" is a message for the whole form. */
  errors?: string[];
  message?: string;
  values?: Record<string, string | string[]>;
}

// A real business fills this in once; a script fills it in a hundred times.
const limiter = createRateLimiter(5, 60 * 60);

const contactFields = ['nombre', 'negocio', 'giro', 'correo', 'whatsapp'] as const;

function readContact(form: FormData): { contact: DiagnosticContact; errors: string[] } {
  const get = (k: string) => String(form.get(k) ?? '').trim().slice(0, 120);
  const contact: DiagnosticContact = { nombre: get('nombre'), negocio: get('negocio') };
  const errors: string[] = [];
  if (!contact.nombre) errors.push('nombre');
  if (!contact.negocio) errors.push('negocio');
  if (get('giro')) contact.giro = get('giro');
  const correo = get('correo').toLowerCase();
  if (correo) {
    if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(correo)) contact.correo = correo;
    else errors.push('correo');
  }
  const digits = get('whatsapp').replace(/\D/g, '');
  if (digits) {
    if (digits.length >= 10 && digits.length <= 15) contact.whatsapp = digits;
    else errors.push('whatsapp');
  }
  if (!contact.correo && !contact.whatsapp && !errors.includes('correo') && !errors.includes('whatsapp')) errors.push('correo', 'whatsapp');
  if (form.get('consentimiento') !== 'si') errors.push('consentimiento');
  return { contact, errors };
}

export async function submitDiagnostic(_prev: FormState, form: FormData): Promise<FormState> {
  const assistant = await getAssistantOr404();
  const def = await loadDefinition(assistant.folder);
  if (!def) notFound();

  const values: Record<string, string | string[]> = {};
  for (const k of [...contactFields, 'consentimiento']) values[k] = String(form.get(k) ?? '');
  const raw: Record<string, unknown> = {};
  for (const q of def.questions) {
    raw[q.id] = q.kind === 'multi' ? form.getAll(q.id).map(String) : form.get(q.id) ?? undefined;
    values[q.id] = q.kind === 'multi' ? (raw[q.id] as string[]) : String(raw[q.id] ?? '');
  }

  // Filled only by bots: the field is hidden from people. Same answer as success, nothing stored.
  if (String(form.get('sitio') ?? '')) return { status: 'sent' };

  const { contact, errors: contactErrors } = readContact(form);
  const checked = validateAnswers(def, raw);
  const errors = [...contactErrors, ...('errors' in checked ? checked.errors : [])];
  if (errors.length || !('answers' in checked)) {
    return { status: 'error', errors, values, message: 'Revisa los campos marcados.' };
  }

  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const allowed = await limiter.check(`diagnostico:${assistant.config.id}:${ip}`).catch(() => true);
  if (!allowed) return { status: 'error', errors: ['_'], values, message: 'Recibimos varios diagnósticos desde tu conexión. Intenta de nuevo en una hora.' };

  const result = diagnose(def, checked.answers, { costUsd });
  let id: string;
  try {
    id = await createDiagnosticStore(assistant.config.id).save(contact, checked.answers, result);
  } catch (error) {
    console.error('diagnostic save failed', error);
    return { status: 'error', errors: ['_'], values, message: 'No pudimos guardar tus respuestas. Intenta de nuevo en unos minutos.' };
  }

  const row = { id, contact, answers: checked.answers, result };
  // The draft takes a while and the alert must not wait on it: both after the answer.
  after(async () => {
    await announceDiagnostic(assistant, def, row).catch((e) => console.error('diagnostic alert failed', e));
    await draftDiagnostic(assistant, def, row);
  });
  return { status: 'sent' };
}
