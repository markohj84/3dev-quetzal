import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import { requireAdmin } from '../../access';
import { listTenants } from '../../../assistant';
import { FichaView } from '../view';
import { loadDefinition } from '../../../diagnostico/definition';
import { effectiveResult } from '../../../diagnostico/effective';
import type { DiagnosticRow } from '../../../../core/diagnostic/store';
import type { Offer } from '../../../../core/diagnostic/score';

const font = Space_Grotesk({ subsets: ['latin'], variable: '--font-ficha', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-ficha-mono', display: 'swap' });

export const metadata: Metadata = { title: 'Ficha de diagnóstico', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** The sheets that leave: printed to PDF and sent after review. Everything on them is reviewed text, a computed figure or the offer catalog. */
export default async function FichaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sb = await requireAdmin();
  const { data, error } = await sb.from('diagnostics').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  const row = data as DiagnosticRow;
  const entry = (await listTenants()).find((e) => e.config.id === row.client_id);
  const def = entry ? await loadDefinition(entry.folder) : null;
  const level = def?.levels.find((l) => l.id === row.level)?.label ?? 'Express';
  const offers: Record<string, Offer> = Object.fromEntries((def?.opportunities ?? []).map((o) => [o.id, o.offer]));
  return (
    <FichaView
      row={row}
      result={effectiveResult(def, row)}
      org={entry?.config.organization ?? row.client_id}
      name={def?.name ?? 'Diagnóstico'}
      level={level}
      fontClass={`${font.variable} ${mono.variable}`}
      offers={offers}
      contact={def?.contact}
      catalog={def?.catalog}
    />
  );
}
