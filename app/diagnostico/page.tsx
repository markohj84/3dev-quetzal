import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Space_Grotesk } from 'next/font/google';
import { getAssistantOr404 } from '../assistant';
import { loadDefinition } from './definition';
import { DiagnosticForm, type PublicQuestion } from './form';
import './diagnostico.css';

const font = Space_Grotesk({ subsets: ['latin'], variable: '--font-diag', display: 'swap' });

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
  const questions: PublicQuestion[] = def.questions.map((q) => ({
    id: q.id,
    section: q.section,
    label: q.label,
    help: q.help,
    required: Boolean(q.required),
    kind: q.kind,
    unit: q.kind === 'number' ? q.unit : undefined,
    min: q.kind === 'number' ? q.min : undefined,
    max: q.kind === 'number' ? q.max : undefined,
    maxLength: q.kind === 'text' ? q.maxLength : undefined,
    options: q.kind === 'choice' || q.kind === 'multi' ? q.options.map((o) => ({ value: o.value, label: o.label })) : undefined,
  }));

  return (
    <main className={`diag ${font.variable}`}>
      <header className="diag-hero">
        <span className="diag-mark" aria-hidden="true">{config.organization.trim()[0]?.toUpperCase()}</span>
        <p className="diag-kicker">{def.name} · {def.levels[0].label}</p>
        <h1>{def.title}</h1>
        <p>{def.intro}</p>
      </header>
      <DiagnosticForm sections={def.sections} questions={questions} />
    </main>
  );
}
