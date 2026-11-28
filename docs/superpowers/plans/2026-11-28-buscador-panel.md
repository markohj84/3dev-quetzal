# Buscador del panel y vencimiento de leads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Los leads vencen a los 12 meses, y Conversaciones y Leads tienen un buscador `?q=` que abarca todo lo guardado.

**Architecture:**
- **Migración:** reemplaza `purge_expired()` para que también borre los leads viejos.
- **Leads:** la búsqueda filtra en memoria, porque `leadsByContact` ya trae todos.
- **Conversaciones:** la búsqueda junta los `contact_id` que coinciden con cinco consultas `ilike` separadas. Después carga solo los mensajes de esos contactos y los pasa por el `summarizeConversations` que ya existe.
- **Interfaz:** un formulario GET en `Nav`.

**Tech Stack:** Next.js 15 App Router (Server Components), Supabase (`@supabase/ssr`, RLS), CSS plano en `app/panel/panel.css`.

**Spec:** `docs/superpowers/specs/2026-11-28-buscador-panel-design.md`

## Global Constraints

- El panel nunca usa `service_role`; toda lectura va con la sesión del dueño (RLS).
- Nada en `core/` cambia; `npm run check:boundary` debe pasar.
- Texto de cara al usuario en español; nombres en inglés; comentarios solo para el *por qué*.
- Sin framework de pruebas: autopruebas con `assert` al final del archivo (`npm test`) y `scripts/check-*.mjs` contra servicios reales.
- La búsqueda se recorta a 80 caracteres; `%`, `_` y `\` se escapan; cada campo va en su propio `.ilike()`, nunca un `.or()` armado con texto.
- El tráfico `eval%` no aparece nunca, tampoco en búsquedas.
- Tope de contactos por búsqueda: **100**. Decisión del constructor: el spec sugería 200, pero 200 ids en un `.in()` ponen la URL de PostgREST cerca de su límite. Con el tope se muestra el aviso.

## Review Focus

1. **Búsqueda de `%` o `_` sola:** debe encontrar solo textos que contienen ese carácter, no listar todo.
2. **Coma, paréntesis o comillas** (`a,b)`): responde 200 y filtra por el texto tal cual, sin error ni filtro cambiado.
3. **Conversación más vieja que el periodo elegido:** aparece al buscar, aunque `dias=7`.
4. **`q` vacío o solo espacios:** se comporta como sin búsqueda (la lista normal del periodo).
5. **Contacto `eval-*` cuyo mensaje coincide:** no aparece en los resultados.

Las pruebas de cada punto van en la Task 4 (1, 2, 3, 5) y en la Task 2 (4).

---

### Task 1: Los leads vencen a los 12 meses

**Files:**
- Create: `supabase/migrations/20261128000000_purge_leads.sql`
- Modify: `scripts/check-purge.mjs`
- Modify: `CLAUDE.md` (sección "Tool-calling", "las rutas lo guardan sin vencimiento en `leads`", y sección "Registro de conversaciones", la lista de plazos de `purge_expired()`)

**Interfaces:**
- Produces: `purge_expired()` borra `leads` con `at` de hace más de 12 meses.

- [ ] **Step 1: Escribir la prueba que falla en `scripts/check-purge.mjs`**
  - Agregar `leads` a `cleanup()` antes de `contacts`.
  - Insertar dos leads de `C`: `contact_id: 'viejo'` con `at: ago(400)` y `contact_id: 'reciente'` con `at: ago(5)`. Los dos con `channel: 'whatsapp'`, `nombre`, `contacto`.
  - Después del RPC:
    ```js
    const leads = await must(sb.from('leads').select('contact_id').eq('client_id', C));
    assert.deepEqual(leads.map((l) => l.contact_id), ['reciente'], 'el lead vence a los 12 meses, como el aviso de privacidad promete');
    ```
- [ ] **Step 2: Correr y ver que falla**
  - Run: `node --env-file=.env.local scripts/check-purge.mjs`
  - Expected: `AssertionError` con "el lead vence a los 12 meses".
- [ ] **Step 3: Escribir la migración**
  - Copiar el cuerpo de `supabase/migrations/20261025000001_purge_usage.sql`: `create or replace`, `language sql`, `set search_path = public` y el `revoke execute ... from public, anon, authenticated`.
  - Agregar `delete from leads where at < now() - interval '12 months';`.
  - Encabezado de una línea con el porqué: el aviso de privacidad promete 12 meses.
- [ ] **Step 4: Aplicar la migración**
  - Run: `npx supabase db push --db-url "$POSTGRES_URL_NON_POOLING"`, con la variable cargada de `.env.local`.
  - Si `.env.local` no tiene `POSTGRES_URL_NON_POOLING`, parar y pedírsela a Marco. No sacarla de Vercel.
- [ ] **Step 5: Correr y ver que pasa**
  - Run: `node --env-file=.env.local scripts/check-purge.mjs`
  - Expected: `check-purge: passed`
- [ ] **Step 6: CLAUDE.md**
  - "sin vencimiento en `leads`" pasa a "en `leads` (12 meses)".
  - Agregar "leads 12 meses" a la lista de plazos de `purge_expired()`.
- [ ] **Step 7: Commit** `feat(db): los leads vencen a los 12 meses`

### Task 2: Normalizar y escapar la búsqueda

**Files:**
- Modify: `app/panel/shape.ts` (funciones nuevas y sus autopruebas al final)

**Interfaces:**
- Produces:
  - `parseQuery(raw?: string): string | undefined`: hace trim, colapsa espacios a uno y corta a 80. Regresa `undefined` si queda vacío.
  - `ilikePattern(q: string): string`: regresa `%…%` con `\`, `%` y `_` escapados con `\`.
  - `matchesQuery(q: string, ...fields: (string | null | undefined)[]): boolean`: compara con `toLocaleLowerCase('es')` y `includes`.

- [ ] **Step 1: Escribir las autopruebas**
  ```ts
  assert.equal(parseQuery(undefined), undefined);
  assert.equal(parseQuery('   '), undefined, 'solo espacios = sin búsqueda');
  assert.equal(parseQuery('  ana   lópez '), 'ana lópez');
  assert.equal(parseQuery('x'.repeat(200))?.length, 80);
  assert.equal(ilikePattern('50%_a\\b'), '%50\\%\\_a\\\\b%');
  assert.equal(ilikePattern('a,b)'), '%a,b)%', 'comas y paréntesis pasan tal cual: van en .ilike(), no en .or()');
  assert.ok(matchesQuery('ORTO', 'Luis', null, 'ortodoncia'));
  assert.ok(!matchesQuery('carillas', 'Luis', undefined));
  ```
- [ ] **Step 2: Correr y ver que falla**
  - Run: `node app/panel/shape.ts`
  - Expected: falla, porque `parseQuery` no está definido.
- [ ] **Step 3: Implementar las tres funciones en `app/panel/shape.ts`**
- [ ] **Step 4: Correr y ver que pasa**
  - Run: `node app/panel/shape.ts && npm test`
  - Expected: todo pasa.
- [ ] **Step 5: Commit** `feat(panel): normalizar y escapar la búsqueda`

### Task 3: Búsqueda en los cargadores y en la interfaz

**Files:**
- Modify: `app/panel/data.ts` (`loadConversations`, `loadLeads` y un helper nuevo)
- Modify: `app/panel/nav.tsx` (prop `search`)
- Modify: `app/panel/(app)/conversaciones/page.tsx`
- Modify: `app/panel/(app)/leads/page.tsx`
- Modify: `app/panel/panel.css`

**Interfaces:**
- Consumes: `parseQuery`, `ilikePattern` y `matchesQuery` de la Task 2.
- Produces:
  - `loadConversations(sb, period, channel, page, q?: string)` regresa `{ rows, hasMore, taken, truncated: boolean }`.
  - `loadLeads(sb, period, q?: string)`.
  - En `Nav`, la prop `search?: { q?: string; placeholder: string; keep: Record<string, string> }`.

- [ ] **Step 1: Agregar `matchingContactIds(sb, clientId, q): Promise<{ ids: string[]; truncated: boolean }>` en `data.ts`**
  - Lanza cinco consultas en paralelo. Todas llevan `.eq('client_id', clientId).not('contact_id', 'like', EVAL)` y `select('contact_id')`:

    | Tabla | Campo con `.ilike(..., ilikePattern(q))` |
    |---|---|
    | `contacts` | `name` |
    | `contacts` | `contact_id` |
    | `leads` | `nombre` |
    | `leads` | `contacto` |
    | `messages` | `content` |

  - La de mensajes va con `.order('at', { ascending: false }).limit(1000)`, para que los primeros ids sean los más recientes.
  - Junta los ids en un `Set` y corta a `SEARCH_LIMIT = 100`. `truncated` es `true` si había más.
  - Cualquier `error` se lanza, igual que los demás cargadores.
- [ ] **Step 2: Agregar la rama `q` en `loadConversations`**
  - Con `q`, en lugar de `messagesSince` y `contactsSeenSince`:
    - Mensajes: `selectAll` de `messages` con `.in('contact_id', ids)`, sin filtro de fecha.
    - Contactos: `contacts` con `.in('contact_id', ids)`.
    - Citas: `bookedPhones` desde hace 365 días.
  - Sin ids, regresa vacío sin consultar más.
  - El resto (handoffs, `summarizeConversations`, canal, paginación) no cambia.
- [ ] **Step 3: Agregar la rama `q` en `loadLeads`**
  - Con `q`, ignora el periodo y filtra con `matchesQuery(q, l.nombre, l.contacto, l.necesidad)`.
- [ ] **Step 4: Agregar `search` en `Nav`**
  - Formulario `<form className="search" role="search" action={path} method="get">`:
    - un `<input type="hidden">` por cada entrada de `keep`;
    - `<input type="search" name="q" defaultValue={q} placeholder={placeholder} aria-label="Buscar" maxLength={80}>`.
  - Va a la izquierda de `filters`.
  - Con `q`:
    - `.period` lleva además la clase `is-muted`;
    - los enlaces del periodo conservan `q`;
    - debajo de la barra va `<p className="results-for">Resultados para «{q}» · <a href={path + '?dias=' + days}>Limpiar búsqueda</a></p>`.
- [ ] **Step 5: Conectar las páginas**
  - En las dos: `const query = parseQuery(sp.q)`; pasar `search={{ q: query, placeholder, keep }}` a `Nav`.
  - **Conversaciones:**
    - placeholder "Buscar por nombre, número o mensaje";
    - `keep` = `dias` y `canal`;
    - `link()` conserva `q`, y el pager también;
    - con `truncated`, va una nota "Se muestran las 100 más recientes; afina la búsqueda".
  - **Leads:**
    - placeholder "Buscar por nombre, contacto o necesidad";
    - `keep` = `dias`.
  - **Vacío con `q`** (las dos): "Sin resultados para «q»" y el enlace "Limpiar búsqueda".
- [ ] **Step 6: CSS**
  - `.search input` con el mismo alto, radio y fondo que `.segmented`, y con foco visible.
  - En ≤560px, `.search` ocupa la fila completa.
  - `.period.is-muted { opacity: .55 }`.
  - `.results-for` en `--muted`, 13px.
  - Mínimo 44px táctil en móvil.
- [ ] **Step 7: Verificar tipos y autopruebas**
  - Run: `npx tsc --noEmit && npm test && npm run check:boundary`
  - Expected: sin errores.
- [ ] **Step 8: Commit** `feat(panel): buscador en conversaciones y leads`

### Task 4: Prueba de búsqueda contra el dev server

**Files:**
- Modify: `scripts/check-panel-pages.mjs`

**Interfaces:**
- Consumes: las páginas con `?q=` de la Task 3.

- [ ] **Step 1: Agregar los datos de prueba**
  - `OLD = 'panelcheck-old'`:
    - contacto `channel: 'web'`, `name: 'Olga Panel'`, `last_seen_at: at(200 * 1440)`;
    - mensaje `'Quiero cotizar carillas'` con `at: at(200 * 1440)`.
  - Agregar `OLD` a cada `.in(...)` de `cleanup()`.
  - Al mensaje `NOISE` agregar la palabra "carillas": `'mensaje de eval carillas'`.
- [ ] **Step 2: Escribir las aserciones, después de las de leads**
  ```js
  const buscar = (path) => page(path);
  assert.match(await buscar('/panel/conversaciones?dias=7&q=limpieza'), /Ana Panel/, 'busca en el texto de los mensajes');
  assert.doesNotMatch(await buscar('/panel/conversaciones?dias=7&q=limpieza'), /Luis Panel/);
  assert.match(await buscar('/panel/conversaciones?dias=7&q=carillas'), /Olga Panel/, 'la búsqueda abarca más que el periodo');
  assert.doesNotMatch(await buscar('/panel/conversaciones?dias=7&q=carillas'), /Eval Ruido/, 'el tráfico de evals no aparece al buscar');
  assert.match(await buscar('/panel/conversaciones?q=luis.panel%40'), /Luis Panel/, 'busca en el contacto del lead');
  assert.doesNotMatch(await buscar('/panel/conversaciones?q=%25'), /Ana Panel/, 'un % se busca literal, no lista todo');
  assert.match(await buscar(`/panel/conversaciones?q=${encodeURIComponent('a,b)')}`), /Sin resultados/, 'coma y paréntesis no rompen el filtro');
  assert.match(await buscar('/panel/leads?q=ortodoncia'), /Luis Panel/);
  assert.match(await buscar('/panel/leads?q=zzzz-nada'), /Sin resultados/);
  ```
- [ ] **Step 3: Correr y ver que pasa**
  - Run: `CLIENT=demo-dental npm run dev`, en segundo plano.
  - Luego: `node --env-file=.env.demo-dental scripts/check-panel-pages.mjs demo-dental`
  - Expected: termina sin `AssertionError`.
- [ ] **Step 4: Commit** `test(panel): búsqueda en check-panel-pages`
