-- =============================================================================
--  Roots — Base de datos del sistema de administración (Supabase / Postgres)
--  Fase A: tablas, reglas de seguridad (RLS) y almacenamiento de imágenes.
--
--  Cómo usarlo: Supabase → SQL Editor → pegar todo este archivo → Run.
--  Se puede ejecutar más de una vez sin duplicar nada.
--
--  Regla general de seguridad:
--    · Cualquiera (clientes) puede LEER lo que está publicado/activo.
--    · Solo los usuarios que están en la tabla `admins` pueden MODIFICAR.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Administradores
-- -----------------------------------------------------------------------------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  created_at timestamptz not null default now()
);

-- ¿El usuario que hace la consulta es administrador?
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- Mantiene la columna updated_at al día
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Categorías del menú
-- -----------------------------------------------------------------------------
create table if not exists public.categorias (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  nombre     text not null,
  orden      integer not null default 0,
  activa     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists categorias_updated_at on public.categorias;
create trigger categorias_updated_at before update on public.categorias
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Productos (platos y bebidas)
--   slug = identificador que usa el carrito y el link de seguimiento
--          (ej. "bife"). No cambiarlo una vez publicado.
-- -----------------------------------------------------------------------------
create table if not exists public.productos (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  categoria_id uuid references public.categorias(id) on delete set null,
  nombre       text not null,
  descripcion  text not null default '',
  precio       integer not null check (precio >= 0),
  etiqueta     text,
  imagen_url   text,
  activo       boolean not null default true,
  orden        integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists productos_categoria_idx on public.productos(categoria_id);

drop trigger if exists productos_updated_at on public.productos;
create trigger productos_updated_at before update on public.productos
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Promociones y descuentos
--   tipo:    'porcentaje' (ej. 10 = 10 %) o 'monto' (pesos de descuento por unidad)
--   alcance: 'todo', 'categoria' o 'producto'
-- -----------------------------------------------------------------------------
create table if not exists public.promociones (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null,
  descripcion  text,
  tipo         text not null check (tipo in ('porcentaje', 'monto')),
  valor        numeric(12, 2) not null check (valor > 0),
  alcance      text not null default 'todo' check (alcance in ('todo', 'categoria', 'producto')),
  categoria_id uuid references public.categorias(id) on delete cascade,
  producto_id  uuid references public.productos(id) on delete cascade,
  desde        timestamptz,
  hasta        timestamptz,
  activa       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint promo_porcentaje_max check (tipo <> 'porcentaje' or valor <= 100),
  constraint promo_alcance_valido check (
       (alcance = 'todo')
    or (alcance = 'categoria' and categoria_id is not null)
    or (alcance = 'producto'  and producto_id  is not null)
  ),
  constraint promo_fechas check (desde is null or hasta is null or desde < hasta)
);

drop trigger if exists promociones_updated_at on public.promociones;
create trigger promociones_updated_at before update on public.promociones
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Ajustes generales (WhatsApp, costo de envío, datos del local, etc.)
-- -----------------------------------------------------------------------------
create table if not exists public.ajustes (
  clave      text primary key,
  valor      jsonb not null,
  updated_at timestamptz not null default now()
);

drop trigger if exists ajustes_updated_at on public.ajustes;
create trigger ajustes_updated_at before update on public.ajustes
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Versiones de la landing (editor visual)
--   estado: 'borrador'  → solo lo ven los administradores
--           'publicado' → lo que ven los clientes (una sola versión a la vez)
--           'archivo'   → versiones publicadas anteriormente (historial)
-- -----------------------------------------------------------------------------
create table if not exists public.versiones_sitio (
  id          bigint generated always as identity primary key,
  pagina      text not null default 'landing',
  estado      text not null default 'borrador' check (estado in ('borrador', 'publicado', 'archivo')),
  contenido   jsonb not null,
  nota        text,
  creado_por  uuid references auth.users(id) on delete set null,
  creado_en   timestamptz not null default now(),
  publicado_en timestamptz
);

create index if not exists versiones_pagina_estado_idx on public.versiones_sitio(pagina, estado);
create unique index if not exists una_publicada_por_pagina
  on public.versiones_sitio(pagina) where estado = 'publicado';

-- Publica una versión: la anterior publicada pasa al historial.
-- Solo administradores. Todo ocurre en una sola transacción.
create or replace function public.publicar_version(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pagina text;
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  select pagina into v_pagina from public.versiones_sitio where id = p_id;
  if v_pagina is null then
    raise exception 'La versión % no existe', p_id;
  end if;

  update public.versiones_sitio
     set estado = 'archivo'
   where pagina = v_pagina and estado = 'publicado';

  update public.versiones_sitio
     set estado = 'publicado', publicado_en = now()
   where id = p_id;
end;
$$;

revoke all on function public.publicar_version(bigint) from public, anon;
grant execute on function public.publicar_version(bigint) to authenticated;

-- =============================================================================
-- Seguridad: Row Level Security
-- =============================================================================
alter table public.admins          enable row level security;
alter table public.categorias      enable row level security;
alter table public.productos       enable row level security;
alter table public.promociones     enable row level security;
alter table public.ajustes         enable row level security;
alter table public.versiones_sitio enable row level security;

-- admins: cada usuario solo puede ver si él mismo es admin. Nadie la modifica
-- desde la página; los administradores se agregan desde el panel de Supabase.
drop policy if exists "admins: ver el propio" on public.admins;
create policy "admins: ver el propio" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- categorías
drop policy if exists "categorias: lectura publica" on public.categorias;
create policy "categorias: lectura publica" on public.categorias
  for select to anon, authenticated using (activa or public.is_admin());

drop policy if exists "categorias: admin escribe" on public.categorias;
create policy "categorias: admin escribe" on public.categorias
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- productos
drop policy if exists "productos: lectura publica" on public.productos;
create policy "productos: lectura publica" on public.productos
  for select to anon, authenticated using (activo or public.is_admin());

drop policy if exists "productos: admin escribe" on public.productos;
create policy "productos: admin escribe" on public.productos
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- promociones: el público solo ve las activas y vigentes
drop policy if exists "promociones: lectura publica" on public.promociones;
create policy "promociones: lectura publica" on public.promociones
  for select to anon, authenticated using (
    public.is_admin()
    or (activa
        and (desde is null or desde <= now())
        and (hasta is null or hasta >= now()))
  );

drop policy if exists "promociones: admin escribe" on public.promociones;
create policy "promociones: admin escribe" on public.promociones
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ajustes
drop policy if exists "ajustes: lectura publica" on public.ajustes;
create policy "ajustes: lectura publica" on public.ajustes
  for select to anon, authenticated using (true);

drop policy if exists "ajustes: admin escribe" on public.ajustes;
create policy "ajustes: admin escribe" on public.ajustes
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- versiones del sitio: el público solo ve la publicada
drop policy if exists "versiones: lectura publica" on public.versiones_sitio;
create policy "versiones: lectura publica" on public.versiones_sitio
  for select to anon, authenticated using (estado = 'publicado' or public.is_admin());

drop policy if exists "versiones: admin escribe" on public.versiones_sitio;
create policy "versiones: admin escribe" on public.versiones_sitio
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- =============================================================================
-- Almacenamiento de imágenes (bucket público de solo lectura)
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagenes', 'imagenes', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "imagenes: admin sube" on storage.objects;
create policy "imagenes: admin sube" on storage.objects
  for insert to authenticated with check (bucket_id = 'imagenes' and public.is_admin());

drop policy if exists "imagenes: admin modifica" on storage.objects;
create policy "imagenes: admin modifica" on storage.objects
  for update to authenticated using (bucket_id = 'imagenes' and public.is_admin())
  with check (bucket_id = 'imagenes' and public.is_admin());

drop policy if exists "imagenes: admin borra" on storage.objects;
create policy "imagenes: admin borra" on storage.objects
  for delete to authenticated using (bucket_id = 'imagenes' and public.is_admin());

-- El panel necesita listar la biblioteca de imágenes
drop policy if exists "imagenes: admin lista" on storage.objects;
create policy "imagenes: admin lista" on storage.objects
  for select to authenticated using (bucket_id = 'imagenes' and public.is_admin());
