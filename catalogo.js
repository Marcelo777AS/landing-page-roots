/* ============ Roots — catálogo en la nube (Supabase) ============ */
/*
   Carga desde Supabase la versión PUBLICADA del catálogo (productos,
   categorías, promociones y ajustes) y la aplica sobre MENU y CONFIG.
   Lo que se edita en el panel es un borrador: los clientes no lo ven hasta
   que un administrador toca "Publicar". Con /?borrador=1 un administrador
   con sesión abierta puede ver el borrador antes de publicarlo.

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

// ---- Vista previa del borrador (solo administradores con sesión abierta) ----
// /?borrador=1 muestra lo que hay en el panel antes de publicarlo.
const VISTA_BORRADOR = new URLSearchParams(location.search).has("borrador");

function tokenAdmin() {
  try {
    const ref = new URL(CONFIG.supabase.url).hostname.split(".")[0];
    const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || "null");
    return s && s.access_token;
  } catch { return null; }
}

async function leerBorrador() {
  const { url, key } = CONFIG.supabase || {};
  const token = tokenAdmin();
  if (!token) throw new Error("Para ver el borrador, inicia sesión en el panel");
  const res = await fetch(`${url}/rest/v1/rpc/catalogo_actual`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) throw new Error("No se pudo leer el borrador. Vuelve a abrir el panel e inicia sesión.");
  return res.json();
}

function avisoBorrador(texto, error) {
  const div = document.createElement("div");
  div.setAttribute("role", "status");
  div.setAttribute("data-aviso-borrador", "");
  // Franja arriba de todo (no tapa botones; se va al hacer scroll)
  div.style.cssText = "position:relative;z-index:9999;padding:8px 16px;text-align:center;" +
    "font:600 13px/1.35 system-ui,sans-serif;" + (error ? "background:#fff;color:#56070c;" : "background:#f2c14e;color:#170000;");
  div.textContent = texto;
  document.body.prepend(div);
}

// Lo publicado: una copia completa del catálogo guardada al tocar "Publicar"
async function leerPublicado() {
  const filas = await sbGet("versiones_sitio?select=contenido&pagina=eq.catalogo&estado=eq.publicado&limit=1");
  if (!Array.isArray(filas) || !filas[0]) throw new Error("Todavía no hay una versión publicada");
  return filas[0].contenido;
}

function promoVigente(p, ahora = Date.now()) {
  return p.activa !== false
    && (!p.desde || Date.parse(p.desde) <= ahora)
    && (!p.hasta || Date.parse(p.hasta) >= ahora);
}

async function cargarCatalogo() {
  let c;
  if (VISTA_BORRADOR) {
    try {
      c = await leerBorrador();
      avisoBorrador("Vista previa del borrador · los clientes todavía no ven estos cambios");
    } catch (e) {
      avisoBorrador(e.message + ". Se muestra la versión publicada.", true);
      c = await leerPublicado();
    }
  } else {
    c = await leerPublicado();
  }

  const cats = (c.categorias || []).filter((x) => x.activa !== false);
  const prods = (c.productos || []).filter((x) => x.activo !== false);
  const promos = (c.promociones || []).filter((x) => promoVigente(x));
  const ajustes = Object.entries(c.ajustes || {}).map(([clave, valor]) => ({ clave, valor }));

  // Seguridad: si la nube devuelve un menú vacío o raro, no se reemplaza el local
  if (prods.length === 0) throw new Error("La nube no devolvió productos");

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
  PROMOS = promos;
  aplicarAjustes(ajustes);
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

// Mejor descuento vigente para un producto
function promoFor(d) {
  let mejor = { precio: d.price, original: d.price, promo: null };
  for (const promo of PROMOS) {
    if (!promoVigente(promo) || !promoAplica(promo, d)) continue;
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
