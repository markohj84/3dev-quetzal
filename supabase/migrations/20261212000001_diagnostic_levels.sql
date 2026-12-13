-- Diagnóstico más profundo: el nivel que se eligió en la revisión (cada nivel
-- redacta con su propio modelo) y las notas de la entrevista, que entran al
-- borrador como hechos.
alter table diagnostics add column level text not null default 'express';
alter table diagnostics add column notes text check (char_length(notes) <= 8000);
grant update (level, notes) on diagnostics to authenticated;
