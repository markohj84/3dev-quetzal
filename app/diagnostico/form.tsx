'use client';

import { useActionState, useEffect, useRef, useState, startTransition, type FormEvent, type KeyboardEvent } from 'react';
import { submitDiagnostic, type FormState } from './actions';

export interface PublicQuestion {
  id: string;
  section: string;
  label: string;
  help?: string;
  required: boolean;
  kind: 'number' | 'choice' | 'multi' | 'text';
  step: 'main' | 'optional' | 'final';
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  options?: { value: string; label: string }[];
  presets?: { label: string; value: number }[];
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

const CONTACT = ['nombre', 'negocio', 'giro', 'whatsapp', 'correo', 'consentimiento'];

type Values = Record<string, string | string[]>;
type Screen = { kind: 'intro' } | { kind: 'question'; q: PublicQuestion } | { kind: 'optional'; qs: PublicQuestion[] } | { kind: 'contact' };

/** Lets the next screen take focus and the tap show before moving on. */
const ADVANCE_MS = 220;

function Check() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function Arrow({ back }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={back ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function DiagnosticForm({ title, intro, name, questions }: { title: string; intro: string; name: string; questions: PublicQuestion[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(submitDiagnostic, { status: 'idle' });
  const [values, setValues] = useState<Values>({});
  const [at, setAt] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [touched, setTouched] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const main = questions.filter((q) => q.step === 'main');
  const optional = questions.filter((q) => q.step === 'optional');
  const finals = questions.filter((q) => q.step === 'final' && q.kind === 'text');
  const screens: Screen[] = [
    { kind: 'intro' },
    ...main.map((q) => ({ kind: 'question' as const, q })),
    ...(optional.length ? [{ kind: 'optional' as const, qs: optional }] : []),
    { kind: 'contact' },
  ];
  const total = screens.length - 1;
  const screen = screens[at];

  // A rejected send comes back with the fields to fix: go to the first screen that holds one.
  useEffect(() => {
    if (state.status !== 'error' || !state.errors?.length) return;
    const bad = new Set(state.errors);
    const i = screens.findIndex(
      (s) =>
        (s.kind === 'question' && bad.has(s.q.id)) ||
        (s.kind === 'optional' && s.qs.some((q) => bad.has(q.id))) ||
        (s.kind === 'contact' && (CONTACT.some((c) => bad.has(c)) || bad.has('_'))),
    );
    if (i > 0) {
      setDir(-1);
      setAt(i);
      setTouched(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (at > 0) headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [at]);

  if (state.status === 'sent') {
    return (
      <section className="dg-card dg-done" role="status">
        <div className="dg-done-mark" aria-hidden="true"><Check /></div>
        <p className="dg-eyebrow">listo</p>
        <h2>Recibimos tus respuestas.</h2>
        <p>Una persona del equipo revisa tu diagnóstico y te lo envía en PDF, normalmente en un día hábil: cómo está tu negocio hoy, qué te recomendamos y cuánto cuesta. Si dejaste tu WhatsApp, te lo mandamos por ahí.</p>
        <p>No tiene costo ni te compromete a contratar.</p>
      </section>
    );
  }

  const set = (id: string, v: string | string[]) => setValues((p) => ({ ...p, [id]: v }));
  const str = (id: string) => (typeof values[id] === 'string' ? (values[id] as string) : '');
  const list = (id: string) => (Array.isArray(values[id]) ? (values[id] as string[]) : []);
  const answered = (q: PublicQuestion) => (q.kind === 'multi' ? list(q.id).length > 0 : str(q.id).trim() !== '');
  const serverBad = new Set(state.status === 'error' ? state.errors ?? [] : []);

  const go = (to: number) => {
    setDir(to > at ? 1 : -1);
    setTouched(false);
    setAt(Math.max(0, Math.min(total, to)));
  };
  const next = () => go(at + 1);
  const later = () => window.setTimeout(next, ADVANCE_MS);

  const canContinue = () => {
    if (screen.kind !== 'question') return true;
    if (!screen.q.required) return true;
    if (!answered(screen.q)) return false;
    if (screen.q.kind === 'number') {
      const n = Number(str(screen.q.id).replace(/[,\s$%]/g, ''));
      return Number.isFinite(n) && (screen.q.min === undefined || n >= screen.q.min) && (screen.q.max === undefined || n <= screen.q.max);
    }
    return true;
  };

  const contactProblems = () => {
    const p: string[] = [];
    if (!str('nombre').trim()) p.push('nombre');
    if (!str('negocio').trim()) p.push('negocio');
    const tel = str('whatsapp').replace(/\D/g, '');
    const mail = str('correo').trim();
    if (tel && (tel.length < 10 || tel.length > 15)) p.push('whatsapp');
    if (mail && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(mail)) p.push('correo');
    if (!tel && !mail) p.push('whatsapp');
    if (str('consentimiento') !== 'si') p.push('consentimiento');
    return p;
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (screen.kind !== 'contact') {
      if (canContinue()) next();
      else setTouched(true);
      return;
    }
    if (contactProblems().length) {
      setTouched(true);
      return;
    }
    // Not the form `action` prop: that resets every field when the server answers, and an error must keep them.
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };

  // Enter in a text field moves on instead of sending early; in a textarea it stays a new line.
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && screen.kind !== 'contact') {
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const contactBad = touched ? new Set([...contactProblems(), ...serverBad]) : serverBad;
  const progress = Math.round((at / total) * 100);

  return (
    <form ref={formRef} className="dg-form" onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate>
      {at > 0 && (
        <div className="dg-top">
          <button type="button" className="dg-back" onClick={() => go(at - 1)} aria-label="Pregunta anterior">
            <Arrow back />
          </button>
          <div className="dg-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={at} aria-label="Avance">
            <span style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
          <span className="dg-count" aria-live="polite">
            {screen.kind === 'question' ? `${at} / ${main.length}` : screen.kind === 'optional' ? 'extra' : 'final'}
          </span>
        </div>
      )}

      {/* Every answer stays in the DOM so the send carries all of them; only the current screen shows. */}
      {screens.map((s, i) => {
        const shown = i === at;
        const anim = shown ? (dir === 1 ? 'dg-in-next' : 'dg-in-back') : '';
        if (s.kind === 'intro') {
          return (
            <section key="intro" hidden={!shown} className={`dg-screen dg-intro ${anim}`}>
              <p className="dg-eyebrow">{name.toLowerCase()} · express</p>
              <h1>{title}</h1>
              <p className="dg-lead">{intro}</p>
              <ul className="dg-facts">
                <li><b>{main.length}</b><span>preguntas</span></li>
                <li><b>3 min</b><span>aprox.</span></li>
                <li><b>Gratis</b><span>sin compromiso</span></li>
              </ul>
              <button type="button" className="dg-btn" onClick={next}>Empezar <Arrow /></button>
            </section>
          );
        }

        if (s.kind === 'question') {
          const q = s.q;
          const bad = (touched && shown && !canContinue()) || serverBad.has(q.id);
          return (
            <section key={q.id} hidden={!shown} className={`dg-screen ${anim}`} aria-labelledby={`${q.id}-h`}>
              <h2 id={`${q.id}-h`} ref={shown ? headingRef : undefined} tabIndex={-1} className="dg-q">{q.label}</h2>
              {q.kind === 'multi' && <p className="dg-help">Elige todas las que apliquen.</p>}

              {(q.kind === 'choice' || q.kind === 'multi') && (
                <div className="dg-options" role={q.kind === 'choice' ? 'radiogroup' : 'group'} aria-labelledby={`${q.id}-h`}>
                  {q.options!.map((o) => {
                    const on = q.kind === 'multi' ? list(q.id).includes(o.value) : str(q.id) === o.value;
                    return (
                      <label key={o.value} className={`dg-option${on ? ' is-on' : ''}`}>
                        <input
                          type={q.kind === 'multi' ? 'checkbox' : 'radio'}
                          name={q.id}
                          value={o.value}
                          checked={on}
                          onChange={(e) => {
                            if (q.kind === 'multi') {
                              const cur = list(q.id);
                              set(q.id, e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value));
                            } else {
                              set(q.id, o.value);
                              if (shown) later();
                            }
                          }}
                        />
                        <span className="dg-option-label">{o.label}</span>
                        <span className="dg-tick" aria-hidden="true"><Check /></span>
                      </label>
                    );
                  })}
                </div>
              )}

              {q.kind === 'number' && (
                <>
                  {q.presets && (
                    <div className="dg-options" role="radiogroup" aria-labelledby={`${q.id}-h`}>
                      {q.presets.map((p) => {
                        const on = str(q.id) === String(p.value) && str(`${q.id}__preset`) === p.label;
                        return (
                          <button
                            key={p.label}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            className={`dg-option${on ? ' is-on' : ''}`}
                            onClick={() => {
                              setValues((prev) => ({ ...prev, [q.id]: String(p.value), [`${q.id}__preset`]: p.label }));
                              later();
                            }}
                          >
                            <span className="dg-option-label">{p.label}</span>
                            <span className="dg-tick" aria-hidden="true"><Check /></span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <label className="dg-exact">
                    <span>{q.presets ? 'O escribe el número exacto' : 'Tu respuesta'}{q.unit ? ` (${q.unit})` : ''}</span>
                    <input
                      name={q.id}
                      type="number"
                      inputMode="decimal"
                      min={q.min}
                      max={q.max}
                      step="any"
                      value={str(q.id)}
                      onChange={(e) => setValues((prev) => ({ ...prev, [q.id]: e.target.value, [`${q.id}__preset`]: '' }))}
                      aria-invalid={bad || undefined}
                      aria-describedby={bad ? `${q.id}-err` : undefined}
                    />
                  </label>
                </>
              )}

              {q.kind === 'text' && (
                <textarea name={q.id} rows={3} maxLength={q.maxLength} value={str(q.id)} onChange={(e) => set(q.id, e.target.value)} />
              )}

              {bad && (
                <p className="dg-err" id={`${q.id}-err`} role="alert">
                  {q.kind === 'number' ? 'Elige un rango o escribe un número válido.' : 'Elige una respuesta para seguir.'}
                </p>
              )}

              {(q.kind !== 'choice' || answered(q) || !q.required) && (
                <div className="dg-actions">
                  <button type="submit" className="dg-btn" aria-disabled={!canContinue() || undefined}>
                    Continuar <Arrow />
                  </button>
                  {!q.required && <button type="button" className="dg-skip" onClick={next}>Omitir</button>}
                </div>
              )}
            </section>
          );
        }

        if (s.kind === 'optional') {
          return (
            <section key="optional" hidden={!shown} className={`dg-screen ${anim}`} aria-labelledby="opt-h">
              <p className="dg-eyebrow">opcional</p>
              <h2 id="opt-h" ref={shown ? headingRef : undefined} tabIndex={-1} className="dg-q">¿Afinamos el cálculo?</h2>
              <p className="dg-help">Tres preguntas rápidas para que el ahorro sea más preciso. Puedes omitirlas.</p>
              {s.qs.map((q) => (
                <fieldset key={q.id} className="dg-mini">
                  <legend>{q.label}</legend>
                  <div className="dg-chips">
                    {q.kind === 'number'
                      ? (q.presets ?? []).map((p) => {
                          const on = str(q.id) === String(p.value);
                          return (
                            <button key={p.label} type="button" aria-pressed={on} className={`dg-chip${on ? ' is-on' : ''}`} onClick={() => set(q.id, on ? '' : String(p.value))}>
                              {p.label}
                            </button>
                          );
                        })
                      : (q.options ?? []).map((o) => {
                          const on = str(q.id) === o.value;
                          return (
                            <button key={o.value} type="button" aria-pressed={on} className={`dg-chip${on ? ' is-on' : ''}`} onClick={() => set(q.id, on ? '' : o.value)}>
                              {o.label}
                            </button>
                          );
                        })}
                  </div>
                  <input type="hidden" name={q.id} value={str(q.id)} />
                </fieldset>
              ))}
              <div className="dg-actions">
                <button type="submit" className="dg-btn">Continuar <Arrow /></button>
                <button type="button" className="dg-skip" onClick={next}>Omitir</button>
              </div>
            </section>
          );
        }

        return (
          <section key="contact" hidden={!shown} className={`dg-screen ${anim}`} aria-labelledby="contact-h">
            <p className="dg-eyebrow">último paso</p>
            <h2 id="contact-h" ref={shown ? headingRef : undefined} tabIndex={-1} className="dg-q">¿A quién le enviamos tu diagnóstico?</h2>
            {state.status === 'error' && serverBad.has('_') && <p className="dg-alert" role="alert">{state.message}</p>}
            <div className="dg-fields">
              <label className="dg-field">
                <span>Tu nombre</span>
                <input name="nombre" autoComplete="name" value={str('nombre')} onChange={(e) => set('nombre', e.target.value)} aria-invalid={contactBad.has('nombre') || undefined} />
                {contactBad.has('nombre') && <small className="dg-err">Escribe tu nombre.</small>}
              </label>
              <label className="dg-field">
                <span>Nombre del negocio</span>
                <input name="negocio" autoComplete="organization" value={str('negocio')} onChange={(e) => set('negocio', e.target.value)} aria-invalid={contactBad.has('negocio') || undefined} />
                {contactBad.has('negocio') && <small className="dg-err">Escribe el nombre del negocio.</small>}
              </label>
              <label className="dg-field">
                <span>Giro</span>
                <select name="giro" value={str('giro')} onChange={(e) => set('giro', e.target.value)}>
                  <option value="">Elige uno (opcional)</option>
                  {GIROS.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </label>
              <label className="dg-field">
                <span>WhatsApp</span>
                <input name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" placeholder="10 dígitos" value={str('whatsapp')} onChange={(e) => set('whatsapp', e.target.value)} aria-invalid={contactBad.has('whatsapp') || undefined} />
                {contactBad.has('whatsapp') && <small className="dg-err">Déjanos un WhatsApp de 10 dígitos o un correo.</small>}
              </label>
              <label className="dg-field">
                <span>Correo <em>(opcional si dejas WhatsApp)</em></span>
                <input name="correo" type="email" autoComplete="email" value={str('correo')} onChange={(e) => set('correo', e.target.value)} aria-invalid={contactBad.has('correo') || undefined} />
                {contactBad.has('correo') && <small className="dg-err">Escribe un correo válido o deja tu WhatsApp.</small>}
              </label>
            </div>
            {finals.map((q) => (
              <label key={q.id} className="dg-field dg-note">
                <span>{q.label}</span>
                {q.help && <small className="dg-hint">{q.help}</small>}
                <textarea name={q.id} rows={3} maxLength={q.maxLength} value={str(q.id)} onChange={(e) => set(q.id, e.target.value)} />
                {q.maxLength && <small className="dg-counter">{str(q.id).length} / {q.maxLength}</small>}
              </label>
            ))}
            <label className={`dg-consent${contactBad.has('consentimiento') ? ' is-bad' : ''}`}>
              <input type="checkbox" name="consentimiento" value="si" checked={str('consentimiento') === 'si'} onChange={(e) => set('consentimiento', e.target.checked ? 'si' : '')} />
              <span>
                Acepto el <a href="/privacidad" target="_blank" rel="noopener">aviso de privacidad</a> y que usen mis respuestas para preparar mi diagnóstico.
              </span>
            </label>
            {contactBad.has('consentimiento') && <small className="dg-err">Necesitamos tu autorización para preparar el diagnóstico.</small>}
            {/* Hidden from people, filled by bots. */}
            <input name="sitio" tabIndex={-1} autoComplete="off" className="dg-trap" aria-hidden="true" />
            <div className="dg-actions">
              <button type="submit" className="dg-btn" disabled={pending} aria-busy={pending}>
                {pending ? 'Enviando…' : 'Enviar y recibir mi diagnóstico'} {!pending && <Arrow />}
              </button>
            </div>
            <p className="dg-fine">Una persona revisa tu diagnóstico antes de enviártelo.</p>
          </section>
        );
      })}
    </form>
  );
}
