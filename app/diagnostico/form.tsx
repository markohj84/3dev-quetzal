'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { submitDiagnostic, type FormState } from './actions';

export interface PublicQuestion {
  id: string;
  section: string;
  label: string;
  help?: string;
  required: boolean;
  kind: 'number' | 'choice' | 'multi' | 'text';
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  options?: { value: string; label: string }[];
}

const GIROS = [
  'Clínica dental o de estética',
  'Inmobiliaria',
  'Salón o jardín de eventos',
  'Escuela o academia',
  'Hotel u hospedaje',
  'Servicios profesionales',
  'Comercio o tienda',
  'Restaurante o cafetería',
  'Otro',
];

function SendButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="diag-btn" disabled={pending} aria-busy={pending}>
      {pending ? 'Enviando…' : 'Enviar mis respuestas'}
    </button>
  );
}

export function DiagnosticForm({ sections, questions }: { sections: { id: string; title: string }[]; questions: PublicQuestion[] }) {
  const [state, action] = useActionState<FormState, FormData>(submitDiagnostic, { status: 'idle' });

  if (state.status === 'sent') {
    return (
      <section className="diag-card diag-done" role="status">
        <h2>Listo, recibimos tus respuestas</h2>
        <p>Una persona del equipo revisa tu diagnóstico y te lo envía, normalmente en un día hábil. Si dejaste tu WhatsApp, te escribimos por ahí.</p>
      </section>
    );
  }

  const v = state.values ?? {};
  const bad = new Set(state.errors ?? []);
  const text = (id: string) => (typeof v[id] === 'string' ? (v[id] as string) : '');
  const list = (id: string) => (Array.isArray(v[id]) ? (v[id] as string[]) : []);
  const err = (id: string) => (bad.has(id) ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-err` } : {});
  const Hint = ({ id, children }: { id: string; children: React.ReactNode }) =>
    bad.has(id) ? <span className="diag-err" id={`${id}-err`}>{children}</span> : null;

  let n = 0;
  return (
    <form action={action} className="diag-form" noValidate>
      {state.message && <p className="diag-alert" role="alert">{state.message}</p>}

      <fieldset className="diag-card">
        <legend><span className="diag-step">1</span>Tus datos</legend>
        <div className="diag-grid">
          <label className="diag-field">
            <span>Tu nombre <em>*</em></span>
            <input name="nombre" autoComplete="name" defaultValue={text('nombre')} required {...err('nombre')} />
            <Hint id="nombre">Escribe tu nombre.</Hint>
          </label>
          <label className="diag-field">
            <span>Nombre del negocio <em>*</em></span>
            <input name="negocio" autoComplete="organization" defaultValue={text('negocio')} required {...err('negocio')} />
            <Hint id="negocio">Escribe el nombre del negocio.</Hint>
          </label>
          <label className="diag-field">
            <span>Giro</span>
            <select name="giro" defaultValue={text('giro')}>
              <option value="">Elige uno</option>
              {GIROS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <label className="diag-field">
            <span>WhatsApp</span>
            <input name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" placeholder="10 dígitos" defaultValue={text('whatsapp')} {...err('whatsapp')} />
            <Hint id="whatsapp">Déjanos un WhatsApp de 10 dígitos o un correo.</Hint>
          </label>
          <label className="diag-field diag-wide">
            <span>Correo</span>
            <input name="correo" type="email" autoComplete="email" defaultValue={text('correo')} {...err('correo')} />
            <Hint id="correo">Déjanos un correo válido o un WhatsApp.</Hint>
          </label>
        </div>
        {/* Hidden from people, filled by bots. */}
        <input name="sitio" tabIndex={-1} autoComplete="off" className="diag-trap" aria-hidden="true" />
      </fieldset>

      {sections.map((s, i) => (
        <fieldset key={s.id} className="diag-card">
          <legend><span className="diag-step">{i + 2}</span>{s.title}</legend>
          {questions.filter((q) => q.section === s.id).map((q) => {
            n++;
            const title = (
              <span className="diag-q">
                <b>{n}.</b> {q.label} {q.required && <em>*</em>}
              </span>
            );
            const hint = <Hint id={q.id}>{q.kind === 'number' ? 'Escribe un número válido.' : 'Elige una respuesta.'}</Hint>;
            if (q.kind === 'choice' || q.kind === 'multi') {
              const multi = q.kind === 'multi';
              return (
                <div key={q.id} role={multi ? 'group' : 'radiogroup'} aria-labelledby={`${q.id}-l`} className="diag-field" {...err(q.id)}>
                  <span id={`${q.id}-l`}>{title}</span>
                  {multi && <small>Puedes elegir varias.</small>}
                  <div className="diag-options">
                    {q.options!.map((o) => (
                      <label key={o.value} className="diag-option">
                        <input
                          type={multi ? 'checkbox' : 'radio'}
                          name={q.id}
                          value={o.value}
                          defaultChecked={multi ? list(q.id).includes(o.value) : text(q.id) === o.value}
                        />
                        <span>{o.label}</span>
                      </label>
                    ))}
                  </div>
                  {hint}
                </div>
              );
            }
            if (q.kind === 'text') {
              return (
                <label key={q.id} className="diag-field">
                  {title}
                  <textarea name={q.id} rows={3} maxLength={q.maxLength} defaultValue={text(q.id)} />
                </label>
              );
            }
            return (
              <label key={q.id} className="diag-field diag-number">
                {title}
                <span className="diag-unit">
                  <input name={q.id} type="number" inputMode="decimal" min={q.min} max={q.max} step="any" defaultValue={text(q.id)} {...err(q.id)} />
                  {q.unit && <span>{q.unit}</span>}
                </span>
                {hint}
              </label>
            );
          })}
        </fieldset>
      ))}

      <div className="diag-card diag-send">
        <label className="diag-consent" {...err('consentimiento')}>
          <input type="checkbox" name="consentimiento" value="si" defaultChecked={v.consentimiento === 'si'} />
          <span>
            Acepto el <a href="/privacidad" target="_blank" rel="noopener">aviso de privacidad</a> y que usen mis respuestas para preparar mi diagnóstico.
          </span>
        </label>
        <Hint id="consentimiento">Necesitamos tu autorización para preparar el diagnóstico.</Hint>
        <SendButton />
        <p className="diag-fine">Los campos con * son obligatorios. Una persona revisa tu diagnóstico antes de enviártelo.</p>
      </div>
    </form>
  );
}
