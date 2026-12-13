'use client';

export function PrintButton() {
  return (
    <button type="button" className="ficha-print" onClick={() => window.print()}>
      Imprimir o guardar como PDF
    </button>
  );
}
