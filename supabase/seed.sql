-- =============================================================================
--  Roots — Datos iniciales
--  Copia exacta del menú y la configuración que hoy tiene data.js.
--  Ejecutar DESPUÉS de schema.sql. Se puede repetir: actualiza sin duplicar.
-- =============================================================================

-- Categorías (en el orden en que aparecen hoy en la página)
insert into public.categorias (slug, nombre, orden) values
  ('parrilla',        'Parrilla',        1),
  ('cocina-saltena',  'Cocina salteña',  2),
  ('acompanamientos', 'Acompañamientos', 3),
  ('postres',         'Postres',         4),
  ('bebidas',         'Bebidas',         5)
on conflict (slug) do update
  set nombre = excluded.nombre, orden = excluded.orden;

-- Productos (slug = mismo id que usa hoy el carrito)
insert into public.productos (slug, categoria_id, nombre, descripcion, precio, etiqueta, orden)
select p.slug, c.id, p.nombre, p.descripcion, p.precio, p.etiqueta, p.orden
from (values
  ('asado-2',   'parrilla',        'Parrillada para dos',  'Tira de asado, vacío, chorizo y morcilla a la leña, con chimichurri.', 32000, 'Para compartir', 1),
  ('bife',      'parrilla',        'Bife de chorizo',      '400 g a punto, con papas rústicas y criolla.',                         18500, 'Favorito',       2),
  ('vacio',     'parrilla',        'Vacío a la leña',      'Cocción lenta, jugoso por dentro y crocante por fuera.',               16500, null,             3),
  ('choripan',  'parrilla',        'Choripán',             'Chorizo casero en pan de campo con chimichurri.',                       6500, null,             4),
  ('empanadas', 'cocina-saltena',  'Empanadas salteñas',   'Docena de carne cortada a cuchillo, al horno de barro.',               14000, 'De la casa',     5),
  ('locro',     'cocina-saltena',  'Locro norteño',        'Maíz, zapallo, porotos y carnes, con su quiquirimichi.',               11000, null,             6),
  ('humita',    'cocina-saltena',  'Humita en chala',      'Choclo rallado, queso de cabra y albahaca. Dos unidades.',              7500, 'Vegetariano',    7),
  ('tamales',   'cocina-saltena',  'Tamales',              'De carne y maíz, envueltos en chala. Tres unidades.',                   8000, null,             8),
  ('ensalada',  'acompanamientos', 'Ensalada mixta',       'Lechuga, tomate y cebolla.',                                            4500, null,             9),
  ('papas',     'acompanamientos', 'Papas rústicas',       'Con romero y sal gruesa.',                                              5000, null,            10),
  ('quesillo',  'postres',         'Quesillo con cayote',  'Quesillo de cabra con dulce de cayote y nueces.',                       6000, null,            11),
  ('flan',      'postres',         'Flan casero',          'Con dulce de leche y crema.',                                           5000, null,            12),
  ('malbec',    'bebidas',         'Malbec de Cafayate',   'Botella 750 ml, Valles Calchaquíes.',                                  15000, null,            13),
  ('torrontes', 'bebidas',         'Torrontés',            'Botella 750 ml, blanco aromático salteño.',                            13000, null,            14),
  ('agua',      'bebidas',         'Agua / gaseosa',       '500 ml.',                                                               2500, null,            15)
) as p(slug, cat_slug, nombre, descripcion, precio, etiqueta, orden)
join public.categorias c on c.slug = p.cat_slug
on conflict (slug) do update
  set categoria_id = excluded.categoria_id,
      nombre       = excluded.nombre,
      descripcion  = excluded.descripcion,
      precio       = excluded.precio,
      etiqueta     = excluded.etiqueta,
      orden        = excluded.orden;

-- Ajustes generales (los mismos valores de ejemplo que tiene hoy CONFIG en data.js)
insert into public.ajustes (clave, valor) values
  ('whatsapp',     '"5493870000000"'),
  ('costo_envio',  '2500'),
  ('moneda',       '"$"'),
  ('ciudad',       '"Salta, Argentina"'),
  ('restaurante',  '{"nombre": "Roots", "direccion": "Balcarce 123, Salta, Argentina", "lat": -24.7859, "lng": -65.4116}')
on conflict (clave) do nothing;
