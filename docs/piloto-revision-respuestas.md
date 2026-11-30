# Revisión interna de respuestas

Ventas y Logística abren **Revisar respuestas** desde su bandeja de pedidos. Cada área recibe los mismos 20 borradores y puede aprobar el original, guardar un texto corregido o devolverlo con motivo. La decisión queda asociada al caso y al área. La vista histórica `/piloto/pendientes?vista=respuestas` abre la muestra con el acceso vigente del área.

La tabla cuenta cada resultado, la mediana desde la publicación hasta la primera apertura y la mediana desde esa apertura hasta guardar la decisión. Las pausas cuentan en el tiempo de revisión. El indicador conjunto cuenta las consultas que ambas áreas aprobaron tal cual.

## Incorporar una muestra del piloto local

1. Con Node 24 y las dependencias del proyecto, ejecuta `node scripts/import-review.mjs /ruta/solicitudes.sqlite`. Lee la base local y muestra la huella de la muestra, cuántos borradores están listos y cuántas decisiones hay por área.
2. Aplica la migración `20261130000000_response_review_samples.sql` al entorno de destino. Configura `<PREFIJO>__REVIEW_SAMPLE` con el JSON `{"business":"Nombre del negocio","reviewSample":"huella de la muestra"}` tanto en el despliegue como al importar. Usa el nombre exacto del negocio. Este selector permite reutilizar los pases de área vigentes y tiene prioridad para ese negocio. También se admite el campo `reviewSample` dentro de la configuración original del piloto.
3. Para cargar la muestra anonimizada, con la configuración de ese piloto y las credenciales de Supabase de destino, ejecuta `node --env-file=.env.local scripts/import-review.mjs /ruta/solicitudes.sqlite --publicar <id-del-cliente>`. El comando inserta en una sola operación los borradores, las referencias, las aperturas y las decisiones registradas en el archivo. Un segundo intento sobre la misma muestra conserva la versión que ya existe.
4. Abre la bandeja con el acceso de cada área. El contador muestra las decisiones importadas y se actualiza al guardar. Un pase vencido pierde acceso y las decisiones siguen en la base. Para retomar la misma muestra al renovar la invitación, conserva el mismo cliente y la misma huella.

La base histórica permanece en el equipo. Después de la importación, las revisiones nuevas se guardan en Supabase. La carga es puntual, así que conviene cambiar ambas áreas a la bandeja compartida al mismo tiempo. La revisión interna no genera mensajes al comprador.
