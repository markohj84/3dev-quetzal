-- La recomendación que eligió quien revisa en lugar de la de las reglas
-- (normalmente la que sugirió la IA al leer el comentario del prospecto).
-- La puntuación original queda intacta en result; esto solo la sustituye al
-- redactar y al imprimir la ficha, y solo por una opción que aplicaba.
alter table diagnostics add column recommended_override text;
grant update (recommended_override) on diagnostics to authenticated;
