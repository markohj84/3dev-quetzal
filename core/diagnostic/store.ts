import { db } from '../store/db.ts';
import type { Answers, DiagnosticResult } from './score.ts';
import type { DraftCheck } from './draft.ts';

export interface DiagnosticContact {
  nombre: string;
  negocio: string;
  giro?: string;
  correo?: string;
  whatsapp?: string;
}

export type DiagnosticStatus = 'nuevo' | 'revisado' | 'enviado';

export interface DiagnosticRow {
  id: string;
  client_id: string;
  at: string;
  contact: DiagnosticContact;
  answers: Answers;
  result: DiagnosticResult;
  draft: DraftCheck | null;
  draft_error: string | null;
  final: Record<string, string> | null;
  status: DiagnosticStatus;
  reviewed_at: string | null;
  /** Which DraftLevel the current draft is for; the public form always starts at the first. */
  level: string;
  /** The reviewer's notes from the interview; they feed the deeper drafts as facts. */
  notes: string | null;
  /** An opportunity the reviewer chose over the rules' pick, usually the draft's suggestion. */
  recommended_override: string | null;
}

/**
 * Written with the service role: the public form has no session. The admin
 * reads and reviews through RLS with its own session; only the draft, which
 * the server writes, goes through here.
 */
export function createDiagnosticStore(clientId: string) {
  return {
    async save(contact: DiagnosticContact, answers: Answers, result: DiagnosticResult): Promise<string> {
      const { data, error } = await db()
        .from('diagnostics')
        .insert({ client_id: clientId, contact, answers, result })
        .select('id')
        .single();
      if (error) throw error;
      return (data as { id: string }).id;
    },
    async setDraft(id: string, draft: DraftCheck | null, draftError: string | null): Promise<void> {
      const { error } = await db().from('diagnostics').update({ draft, draft_error: draftError }).eq('id', id).eq('client_id', clientId);
      if (error) throw error;
    },
    async get(id: string): Promise<DiagnosticRow | null> {
      const { data, error } = await db().from('diagnostics').select('*').eq('id', id).eq('client_id', clientId).maybeSingle();
      if (error) throw error;
      return data as DiagnosticRow | null;
    },
  };
}
