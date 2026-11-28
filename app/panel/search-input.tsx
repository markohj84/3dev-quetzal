'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/** Long enough to let a word finish; short enough to feel live. */
const DEBOUNCE_MS = 300;

/**
 * Searches as you type. The surrounding GET form still works without
 * JavaScript, and Enter submits it as before.
 */
export function SearchInput({ path, keep, q, placeholder }: {
  path: string; keep: Record<string, string>; q?: string; placeholder: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(q ?? '');
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sent = useRef(q ?? '');
  useEffect(() => () => clearTimeout(timer.current), []);
  // "Limpiar búsqueda" or the back button change q without typing: show it. Our own
  // results arriving late must not overwrite what's being typed, so those are skipped.
  useEffect(() => {
    if ((q ?? '') !== sent.current) { clearTimeout(timer.current); sent.current = q ?? ''; setValue(q ?? ''); }
  }, [q]);

  const onChange = (next: string) => {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const params = new URLSearchParams(keep);
      if (next.trim()) params.set('q', next.trim());
      // Same tidy-up as parseQuery, or the server's q would look like a navigation.
      sent.current = next.trim().replace(/\s+/g, ' ').slice(0, 80);
      // replace, not push: one history entry per search, not per keystroke.
      startTransition(() => router.replace(`${path}?${params}`, { scroll: false }));
    }, DEBOUNCE_MS);
  };

  return (
    <input
      type="search" name="q" value={value} onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder} aria-label="Buscar" maxLength={80} aria-busy={pending}
      autoComplete="off"
    />
  );
}
