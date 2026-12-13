import Anthropic from '@anthropic-ai/sdk';
import type { Assistant } from '../assistant';
import { clientEnv, isMultiTenant } from '../../core/config/env';
import { createLeadNotifier } from '../../core/notify';
import { createUsageLog } from '../../core/store/db';
import { draftFacts, writeDraft } from '../../core/diagnostic/draft';
import { createDiagnosticStore, type DiagnosticRow } from '../../core/diagnostic/store';
import type { DiagnosticDefinition } from '../../core/diagnostic/score';
import { effectiveResult } from './effective';

/** Where the review happens. Locally there is no public admin to link to. */
export function reviewUrl(config: { domains?: string[] }, id: string): string | undefined {
  const host = isMultiTenant() ? config.domains?.[0] : process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}/admin/diagnosticos/${id}` : undefined;
}

/**
 * Drafts the report and saves it. A failure leaves draft_error for the
 * review page, which shows the scores anyway and offers to try again: the
 * prospect already has their "thank you", nothing on their side depends on it.
 */
export async function draftDiagnostic(
  assistant: Assistant,
  def: DiagnosticDefinition,
  row: Pick<DiagnosticRow, 'id' | 'answers' | 'result' | 'contact'> & Partial<Pick<DiagnosticRow, 'level' | 'notes' | 'recommended_override'>>,
) {
  const { config } = assistant;
  const level = def.levels.find((l) => l.id === row.level) ?? def.levels[0];
  const model = {
    model: level.model ?? config.model.model!,
    effort: level.effort !== undefined ? level.effort : (config.model.effort ?? null),
    maxTokens: level.maxTokens,
  };
  const store = createDiagnosticStore(config.id);
  try {
    const client = new Anthropic({
      apiKey: clientEnv(config.id, 'ANTHROPIC_API_KEY') ?? process.env.ANTHROPIC_API_KEY,
      // Longer than the chat's 30 s: nobody is waiting, and the deeper levels write a lot more.
      timeout: 240_000,
      maxRetries: 1,
    });
    const { usage, ...draft } = await writeDraft(client, model, def, draftFacts(def, row.answers, effectiveResult(def, { answers: row.answers, result: row.result, recommended_override: row.recommended_override ?? null }), row.contact, row.notes), level);
    await store.setDraft(row.id, draft, null);
    if (usage) await createUsageLog(config.id).record(`diagnostico-${row.id}`, usage).catch((e) => console.error('diagnostic usage log failed', e));
  } catch (error) {
    console.error('diagnostic draft failed', error);
    await store.setDraft(row.id, null, String((error as Error)?.message ?? error).slice(0, 300)).catch(() => {});
  }
}

export async function announceDiagnostic(assistant: Assistant, def: DiagnosticDefinition, row: Pick<DiagnosticRow, 'id' | 'contact' | 'result'>) {
  const { config, secrets } = assistant;
  const top = row.result.opportunities.find((o) => o.id === row.result.recommended);
  const contacto = [row.contact.whatsapp, row.contact.correo].filter(Boolean).join(' · ');
  await createLeadNotifier(config.notify, secrets).notify({
    channel: 'diagnóstico',
    contactId: `diagnostico-${row.id}`,
    transcript: [],
    captured: {
      nombre: row.contact.nombre,
      contacto,
      necesidad: `${def.name} de ${row.contact.negocio}${top ? ` — sugiere ${top.offer.name}` : ''}. Revísalo antes de enviarlo.`,
    },
    panelUrl: reviewUrl(config, row.id),
  });
}
