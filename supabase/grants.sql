-- =============================================================================
--  Roots — Permisos de acceso a las tablas
--  Los proyectos nuevos de Supabase no dan acceso automático a las tablas.
--  Estos permisos habilitan el acceso; las reglas RLS de schema.sql siguen
--  decidiendo QUÉ puede ver o modificar cada uno:
--    · anon (clientes sin sesión): solo leer lo publicado/activo.
--    · authenticated (con sesión): las reglas solo dejan escribir a los admins.
--  Ejecutar después de schema.sql. Se puede repetir sin problemas.
-- =============================================================================

grant usage on schema public to anon, authenticated;

-- Clientes: solo lectura (RLS filtra lo inactivo, borradores y promos vencidas)
grant select on public.categorias, public.productos, public.promociones,
                public.ajustes, public.versiones_sitio
  to anon;

-- Usuarios con sesión: lectura y escritura (RLS solo deja escribir a admins)
grant select, insert, update, delete
  on public.categorias, public.productos, public.promociones,
     public.ajustes, public.versiones_sitio
  to authenticated;

-- Cada usuario puede consultar si él mismo es admin (RLS: solo su propia fila)
grant select on public.admins to authenticated;

grant usage, select on all sequences in schema public to authenticated;
