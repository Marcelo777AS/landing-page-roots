/* ============ Roots — catálogo en la nube (Supabase) ============ */
/*
   Carga desde Supabase los productos, categorías, promociones y ajustes que
   maneja el panel de administración, y los aplica sobre MENU y CONFIG.

   Respaldo: si Supabase no responde (sin internet, caído, error), la página
   sigue funcionando con el menú y la configuración de data.js. Los pedidos
   nunca dependen de que la nube esté disponible.

   Expone:
     window.catalogoListo  → promesa que resuelve "nube" o "local"
     promoFor(d)           → { precio, original, promo } con el mejor descuento vigente
     precioFinal(d)        → precio a cobrar (con promoción si corresponde)
*/

let PROMOS = [];

async function sbGet(path, timeoutMs = 5000) {
  const { url, key } = CONFIG.supabase || {};
  if (!url || !key) throw new Error("Supabase no configurado");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Supabase respondió ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Solo URLs de imagen seguras (evita "javascript:" u otros esquemas)
const urlImagenSegura = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);

function aplicarAjustes(filas) {
  const a = Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
  if (typeof a.whatsapp === "string" && /^\d{8,15}$/.test(a.whatsapp)) CONFIG.whatsapp = a.whatsapp;
  if (Number.isFinite(a.costo_envio) && a.costo_envio >= 0) CONFIG.deliveryFee = a.costo_envio;
  if (typeof a.moneda === "string" && a.moneda) CONFIG.currency = a.moneda;
  if (typeof a.ciudad === "string" && a.ciudad) CONFIG.city = a.ciudad;
  if (a.restaurante && typeof a.restaurante === "object") {
    const r = a.restaurante;
    if (r.nombre) CONFIG.restaurant.name = r.nombre;
    if (r.direccion) CONFIG.restaurant.address = r.direccion;
    if (Number.isFinite(r.lat)) CONFIG.restaurant.lat = r.lat;
    if (Number.isFinite(r.lng)) CONFIG.restaurant.lng = r.lng;
  }
}

async function cargarCatalogo() {
  const [cats, prods, promos, ajustes] = await Promise.all([
    sbGet("categorias?select=id,nombre,orden&order=orden.asc"),
    sbGet("productos?select=id,slug,categoria_id,nombre,descripcion,precio,etiqueta,imagen_url,orden&order=orden.asc"),
    sbGet("promociones?select=id,nombre,tipo,valor,alcance,categoria_id,producto_id"),
    sbGet("ajustes?select=clave,valor"),
  ]);

  // Seguridad: si la nube devuelve un menú vacío o raro, no se reemplaza el local
  if (!Array.isArray(prods) || prods.length === 0) throw new Error("La nube no devolvió productos");

  const catPorId = new Map(cats.map((c) => [c.id, c]));
  const ordenCat = (p) => (catPorId.get(p.categoria_id)?.orden ?? 999);

  const nuevoMenu = prods
    // un producto de una categoría desactivada no se muestra
    .filter((p) => !p.categoria_id || catPorId.has(p.categoria_id))
    .sort((a, b) => ordenCat(a) - ordenCat(b) || a.orden - b.orden)
    .map((p) => ({
      id: p.slug,
      uid: p.id,
      catId: p.categoria_id,
      cat: catPorId.get(p.categoria_id)?.nombre || "Otros",
      name: p.nombre,
      desc: p.descripcion || "",
      price: p.precio,
      tag: p.etiqueta || undefined,
      img: urlImagenSegura(p.imagen_url),
    }));

  MENU.splice(0, MENU.length, ...nuevoMenu);
  PROMOS = Array.isArray(promos) ? promos : [];
  if (Array.isArray(ajustes)) aplicarAjustes(ajustes);
  return "nube";
}

// ---- Promociones ----
function promoAplica(promo, d) {
  if (promo.alcance === "todo") return true;
  if (promo.alcance === "categoria") return !!d.catId && promo.categoria_id === d.catId;
  if (promo.alcance === "producto") return !!d.uid && promo.producto_id === d.uid;
  return false;
}

function precioConPromo(precio, promo) {
  const v = Number(promo.valor) || 0;
  const p = promo.tipo === "porcentaje" ? precio * (1 - v / 100) : precio - v;
  return Math.max(0, Math.round(p));
}

// Mejor descuento vigente para un producto (las promos vencidas ya las filtra Supabase)
function promoFor(d) {
  let mejor = { precio: d.price, original: d.price, promo: null };
  for (const promo of PROMOS) {
    if (!promoAplica(promo, d)) continue;
    const precio = precioConPromo(d.price, promo);
    if (precio < mejor.precio) mejor = { precio, original: d.price, promo };
  }
  return mejor;
}

const precioFinal = (d) => promoFor(d).precio;

window.catalogoListo = cargarCatalogo().catch((err) => {
  console.warn("Roots: se usa el menú local de data.js —", err.message);
  return "local";
});
