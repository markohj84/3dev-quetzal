# Buscador del panel y vencimiento de leads

## Por qué

Marco quiere que la bandeja y la base no se llenen con el tiempo. La limpieza
nocturna (`purge_expired()`) ya borra mensajes, contactos y uso a los 12 meses,
y seguimientos y fichas a los 90 días. Los leads son lo único que nunca vence,
y eso contradice el aviso de privacidad, que promete 12 meses. Encontrar una
conversación vieja hoy obliga a hojear la lista por periodo.

## Metas

- Los leads vencen a los 12 meses, como los mensajes.
- Un buscador en Conversaciones y en Leads.

## Fuera de alcance

- Borrar desde el panel: el panel sigue en solo lectura (salvo el handoff). Las
  solicitudes de borrado siguen con `scripts/forget-contact.mjs`.
- Archivar u ocultar conversaciones.
- Buscar en Citas: la lista solo trae las próximas y es corta.
- Que la búsqueda ignore acentos ("Maria" no encuentra "María").

## Enfoques considerados

1. **Buscador + vencimiento de leads** (elegido). El crecimiento se resuelve
   solo y no hay borrados por error.
2. Lo anterior más un botón "Borrar" por conversación. Descartado: obliga a abrir
   la base a escrituras del dueño, y un clic equivocado borra a un cliente real.
3. Archivar. Descartado: nada sale de la base, así que no ayuda al crecimiento.

## Diseño

**Vencimiento.** Una migración nueva reemplaza `purge_expired()` y agrega
`delete from leads where at < now() - interval '12 months'`.
`scripts/check-purge.mjs` gana un caso: un lead de 400 días se borra y uno de 5
días se queda. En CLAUDE.md, "sin vencimiento" pasa a "12 meses".

**Buscador.**

- Va como un campo `?q=` en la barra de cada pestaña, junto a los filtros.
- Con `q` activo, la búsqueda abarca todo lo que se guarda (12 meses) y no solo
  el periodo: el periodo se ve atenuado y la lista dice "Resultados para «…»"
  con un enlace para limpiar.
- **Conversaciones** coinciden por:
  - nombre del contacto o del lead;
  - número o id (`contact_id`);
  - contacto que dejó el lead (teléfono o correo);
  - texto de cualquier mensaje.

  Se juntan los `contact_id` que coinciden y solo se cargan los mensajes de
  esos contactos.
- **Leads** coinciden por nombre, contacto o necesidad.
- Sin coincidencias, se muestra un estado vacío con "Limpiar búsqueda".
- El texto se recorta a 80 caracteres. Se escapan `%`, `_` y `\` para `ilike`.
- Cada campo va en su propia llamada `.ilike()`, nunca dentro de un `.or()`
  armado con texto: una coma o un paréntesis en la búsqueda no puede cambiar el
  filtro.
- La lectura sigue con la sesión del dueño, así que RLS limita la búsqueda a su
  cliente.
- `check-panel-pages.mjs` busca algo que existe y algo que no.

## Decisiones que dejé al constructor

- Tope de contactos por búsqueda (sugerido: 200, con aviso si se llega).
- Si la búsqueda en mensajes necesita un índice `pg_trgm`. Primero se mide; sin
  índice basta mientras un cliente tenga pocas decenas de miles de mensajes.
