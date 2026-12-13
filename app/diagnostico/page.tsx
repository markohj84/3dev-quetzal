import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import { getAssistantOr404 } from '../assistant';
import { loadDefinition } from './definition';
import { DiagnosticForm, type PublicQuestion } from './form';
import './diagnostico.css';

const sans = Space_Grotesk({ subsets: ['latin'], variable: '--font-diag', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-diag-mono', display: 'swap' });

export async function generateMetadata(): Promise<Metadata> {
  const { folder } = await getAssistantOr404();
  const def = await loadDefinition(folder);
  return { title: def?.name ?? 'Diagnóstico', description: 'Descubre dónde pierde tiempo o clientes tu negocio y qué solución de IA lo resuelve.' };
}
export const dynamic = 'force-dynamic';
// The draft runs in after(), on this request's time.
export const maxDuration = 120;

export default async function DiagnosticoPage() {
  const { folder, config } = await getAssistantOr404();
  const def = await loadDefinition(folder);
  if (!def) notFound();

  // The rubric stays on the server: the browser gets the questions, not what each answer is worth.
  // Questions for the call never reach the form.
  const questions: PublicQuestion[] = def.questions
    .filter((q) => q.step !== 'call')
    .map((q) => ({
      id: q.id,
      section: q.section,
      label: q.label,
      help: q.help,
      required: Boolean(q.required),
      kind: q.kind,
      step: q.step === 'optional' || q.step === 'final' ? q.step : 'main',
      unit: q.kind === 'number' ? q.unit : undefined,
      min: q.kind === 'number' ? q.min : undefined,
      max: q.kind === 'number' ? q.max : undefined,
      presets: q.kind === 'number' ? q.presets : undefined,
      maxLength: q.kind === 'text' ? q.maxLength : undefined,
      options: q.kind === 'choice' || q.kind === 'multi' ? q.options.map((o) => ({ value: o.value, label: o.label })) : undefined,
    }));

  return (
    <main className={`dg ${sans.variable} ${mono.variable}`}>
      <header className="dg-brand">
        <span className="dg-logo">{config.organization}</span>
      </header>
      <DiagnosticForm title={def.title} intro={def.intro} name={def.name} questions={questions} />
    </main>
  );
}
