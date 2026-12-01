-- =============================================================================
--  Roots — Borrador y publicación del catálogo
--
--  Desde ahora:
--    · Lo que se edita en el panel (productos, categorías, promociones, ajustes)
--      es un BORRADOR: solo lo ven los administradores.
--    · Los clientes ven la última versión PUBLICADA, que se guarda como una
--      copia completa en `versiones_sitio` (pagina = 'catalogo').
--    · Cada publicación anterior queda en el historial y se puede restaurar.
--
--  Cómo usarlo: Supabase → SQL Editor → pegar todo este archivo → Run.
--  Se puede ejecutar más de una vez sin problemas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Foto completa del catálogo tal como está ahora en el panel (el borrador).
-- Sin fechas de modificación, para poder comparar si hay cambios reales.
-- -----------------------------------------------------------------------------
create or replace function public.catalogo_actual()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  return jsonb_build_object(
    'categorias', coalesce((
      select jsonb_agg(to_jsonb(c) - 'created_at' - 'updated_at' order by c.orden, c.id)
        from public.categorias c), '[]'::jsonb),
    'productos', coalesce((
      select jsonb_agg(to_jsonb(p) - 'created_at' - 'updated_at' order by p.orden, p.id)
        from public.productos p), '[]'::jsonb),
    'promociones', coalesce((
      select jsonb_agg(to_jsonb(r) - 'created_at' - 'updated_at' order by r.id)
        from public.promociones r), '[]'::jsonb),
    'ajustes', coalesce((
      select jsonb_object_agg(a.clave, a.valor)
        from public.ajustes a), '{}'::jsonb)
  );
end;
$$;

revoke all on function public.catalogo_actual() from public, anon;
grant execute on function public.catalogo_actual() to authenticated;

-- -----------------------------------------------------------------------------
-- ¿Hay cambios en el panel que todavía no se publicaron?
-- -----------------------------------------------------------------------------
create or replace function public.catalogo_pendiente()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pub jsonb;
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  select contenido into v_pub
    from public.versiones_sitio
   where pagina = 'catalogo' and estado = 'publicado';

  return v_pub is distinct from public.catalogo_actual();
end;
$$;

revoke all on function public.catalogo_pendiente() from public, anon;
grant execute on function public.catalogo_pendiente() to authenticated;

-- -----------------------------------------------------------------------------
-- Publicar: copia el borrador actual y lo deja como versión publicada.
-- La versión publicada anterior pasa al historial ('archivo').
-- -----------------------------------------------------------------------------
create or replace function public.publicar_catalogo(p_nota text default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contenido jsonb;
  v_id bigint;
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  v_contenido := public.catalogo_actual();

  if jsonb_array_length(v_contenido -> 'productos') = 0 then
    raise exception 'No se puede publicar un menú sin productos';
  end if;

  if not public.catalogo_pendiente() then
    raise exception 'No hay cambios para publicar';
  end if;

  update public.versiones_sitio
     set estado = 'archivo'
   where pagina = 'catalogo' and estado = 'publicado';

  insert into public.versiones_sitio (pagina, estado, contenido, nota, creado_por, publicado_en)
  values ('catalogo', 'publicado', v_contenido, nullif(trim(p_nota), ''), auth.uid(), now())
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.publicar_catalogo(text) from public, anon;
grant execute on function public.publicar_catalogo(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Restaurar: vuelve a poner en el PANEL (borrador) el contenido de una versión
-- del historial. No publica nada: después hay que revisar y tocar "Publicar".
-- -----------------------------------------------------------------------------
create or replace function public.restaurar_catalogo(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  select contenido into v
    from public.versiones_sitio
   where id = p_id and pagina = 'catalogo';

  if v is null then
    raise exception 'La versión % no existe', p_id;
  end if;

  delete from public.promociones where true;
  delete from public.productos   where true;
  delete from public.categorias  where true;
  delete from public.ajustes     where true;

  insert into public.categorias (id, slug, nombre, orden, activa)
  select id, slug, nombre, orden, activa
    from jsonb_populate_recordset(null::public.categorias, v -> 'categorias');

  insert into public.productos (id, slug, categoria_id, nombre, descripcion, precio, etiqueta, imagen_url, activo, orden)
  select id, slug, categoria_id, nombre, coalesce(descripcion, ''), precio, etiqueta, imagen_url, activo, orden
    from jsonb_populate_recordset(null::public.productos, v -> 'productos');

  insert into public.promociones (id, nombre, descripcion, tipo, valor, alcance, categoria_id, producto_id, desde, hasta, activa)
  select id, nombre, descripcion, tipo, valor, alcance, categoria_id, producto_id, desde, hasta, activa
    from jsonb_populate_recordset(null::public.promociones, v -> 'promociones');

  insert into public.ajustes (clave, valor)
  select key, value from jsonb_each(coalesce(v -> 'ajustes', '{}'::jsonb));
end;
$$;

revoke all on function public.restaurar_catalogo(bigint) from public, anon;
grant execute on function public.restaurar_catalogo(bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- Privacidad del borrador: los clientes ya no leen las tablas directamente.
-- Solo ven la versión publicada (versiones_sitio con estado 'publicado').
-- -----------------------------------------------------------------------------
drop policy if exists "categorias: lectura publica" on public.categorias;
drop policy if exists "categorias: admin lee" on public.categorias;
create policy "categorias: admin lee" on public.categorias
  for select to authenticated using (public.is_admin());

drop policy if exists "productos: lectura publica" on public.productos;
drop policy if exists "productos: admin lee" on public.productos;
create policy "productos: admin lee" on public.productos
  for select to authenticated using (public.is_admin());

drop policy if exists "promociones: lectura publica" on public.promociones;
drop policy if exists "promociones: admin lee" on public.promociones;
create policy "promociones: admin lee" on public.promociones
  for select to authenticated using (public.is_admin());

drop policy if exists "ajustes: lectura publica" on public.ajustes;
drop policy if exists "ajustes: admin lee" on public.ajustes;
create policy "ajustes: admin lee" on public.ajustes
  for select to authenticated using (public.is_admin());

revoke select on public.categorias, public.productos, public.promociones, public.ajustes from anon;

-- -----------------------------------------------------------------------------
-- Primera versión publicada = el catálogo tal como está hoy.
-- (Solo se crea si todavía no hay ninguna versión publicada del catálogo.)
-- -----------------------------------------------------------------------------
insert into public.versiones_sitio (pagina, estado, contenido, nota, publicado_en)
select 'catalogo', 'publicado',
       jsonb_build_object(
         'categorias', coalesce((select jsonb_agg(to_jsonb(c) - 'created_at' - 'updated_at' order by c.orden, c.id) from public.categorias c), '[]'::jsonb),
         'productos', coalesce((select jsonb_agg(to_jsonb(p) - 'created_at' - 'updated_at' order by p.orden, p.id) from public.productos p), '[]'::jsonb),
         'promociones', coalesce((select jsonb_agg(to_jsonb(r) - 'created_at' - 'updated_at' order by r.id) from public.promociones r), '[]'::jsonb),
         'ajustes', coalesce((select jsonb_object_agg(a.clave, a.valor) from public.ajustes a), '{}'::jsonb)
       ),
       'Versión inicial (menú original)', now()
 where not exists (
   select 1 from public.versiones_sitio where pagina = 'catalogo' and estado = 'publicado'
 );

-- Comprobación: debe mostrar 1 fila con 15 productos
select id, estado, nota, jsonb_array_length(contenido -> 'productos') as productos
  from public.versiones_sitio
 where pagina = 'catalogo' and estado = 'publicado';
