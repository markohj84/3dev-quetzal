'use client';

import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/admin', label: 'Uso' },
  { href: '/admin/diagnosticos', label: 'Diagnósticos' },
];

export function AdminNav() {
  const path = usePathname();
  const current = (href: string) => (href === '/admin' ? path === '/admin' : path.startsWith(href));
  return (
    <nav className="admin-nav" aria-label="Secciones">
      {LINKS.map((l) => (
        <a key={l.href} href={l.href} aria-current={current(l.href) ? 'page' : undefined}>{l.label}</a>
      ))}
    </nav>
  );
}
