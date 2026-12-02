-- Catastro no pide la imagen del DNI del grupo familiar (La Milagrosa y Menem): solo el acta de nacimiento.
-- Cambia únicamente a quién se le pide el requisito "dni"; no toca personas ni documentos cargados.
update public.legal_frameworks f
set config = jsonb_set(f.config, '{requisitos}', (
      select jsonb_agg(case when r.valor->>'clave' = 'dni' then jsonb_set(r.valor, '{roles}', (r.valor->'roles') - 'grupo_familiar') else r.valor end order by r.orden)
      from jsonb_array_elements(f.config->'requisitos') with ordinality as r(valor, orden)
    )),
    updated_at = now()
where f.id in ('ley_5670', 'ley_8162');
