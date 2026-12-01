/* ============ Roots — Panel de administración ============ */
/*
   Usa Supabase (auth + base de datos + imágenes) con la clave publishable de
   data.js. La seguridad real está en la base: las reglas RLS solo dejan
   modificar datos a los usuarios de la tabla `admins`. Este panel además
   verifica eso al iniciar sesión y no muestra nada a quien no sea admin.
*/

const sb = supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.key, {
  auth: { persistSession: true, autoRefreshToken: true },
});
const BUCKET = "imagenes";
const h = escapeHTML; // de data.js

const state = {
  user: null,
  cats: [],
  prods: [],
  promos: [],
  ajustes: {},
  imgs: null, // se carga al abrir la biblioteca
};

/* =============================================================================
   Utilidades de interfaz
   ============================================================================= */
let toastTimer;
function toast(msg, isError = false) {
  const el = $("[data-toast]");
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
  el.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), isError ? 4500 : 2200);
}

function mensajeError(err) {
  const m = String(err?.message || err || "");
  if (/row-level security|permission denied|not authorized|No autorizado/i.test(m))
    return "No tienes permiso para hacer esto. Vuelve a iniciar sesión.";
  if (/duplicate key|already exists/i.test(m)) return "Ya existe un elemento con ese nombre o identificador.";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Sin conexión con la base de datos. Revisa tu internet.";
  if (/JWT|expired/i.test(m)) return "Tu sesión venció. Vuelve a iniciar sesión.";
  return m || "Ocurrió un error inesperado.";
}

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

// Ejecuta una acción mostrando errores amigables y deshabilitando el botón
async function accion(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    revisarPublicacion();
    return r;
  } catch (err) {
    console.error(err);
    toast(mensajeError(err), true);
    return undefined;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function slugify(texto) {
  return String(texto)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 60) || "item";
}

function slugUnico(base, existentes) {
  let s = base, n = 2;
  while (existentes.has(s)) s = `${base}-${n++}`;
  return s;
}

const fecha = (iso) =>
  iso ? new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

// ISO → valor para <input type="datetime-local">
function aLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const deLocal = (v) => (v ? new Date(v).toISOString() : null);

/* ---------- Ventana modal ---------- */
const modal = $("[data-modal]");
let modalOnClose = null;

function abrirModal(titulo, html, { wide = false, onClose = null } = {}) {
  $("[data-modal-title]").textContent = titulo;
  $("[data-modal-body]").innerHTML = html;
  modal.classList.toggle("modal--wide", wide);
  modal.hidden = false;
  modalOnClose = onClose;
  document.body.style.overflow = "hidden";
  const first = $("[data-modal-body] input:not([type=hidden]):not([readonly]), [data-modal-body] select, [data-modal-body] textarea");
  if (first && window.matchMedia("(min-width: 861px)").matches) first.focus();
  return $("[data-modal-body]");
}

function cerrarModal() {
  if (modal.hidden) return;
  modal.hidden = true;
  document.body.style.overflow = "";
  const cb = modalOnClose;
  modalOnClose = null;
  if (cb) cb();
}

modal.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) cerrarModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") cerrarModal(); });

// Confirmación (reemplaza a window.confirm, funciona igual en celular)
function confirmar(mensaje, { ok = "Confirmar", peligro = false } = {}) {
  return new Promise((resolve) => {
    let respuesta = false;
    const body = abrirModal("¿Confirmas?", `
      <div class="form">
        <p>${mensaje}</p>
        <div class="form-actions">
          <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
          <button type="button" class="btn ${peligro ? "btn--danger" : ""}" data-ok>${h(ok)}</button>
        </div>
      </div>`, { onClose: () => resolve(respuesta) });
    body.querySelector("[data-ok]").addEventListener("click", () => { respuesta = true; cerrarModal(); });
  });
}

/* =============================================================================
   Sesión
   ============================================================================= */
function mostrar(pantalla) {
  $("[data-boot]").hidden = pantalla !== "boot";
  $("[data-login]").hidden = pantalla !== "login";
  $("[data-app]").hidden = pantalla !== "app";
}

async function esAdmin(userId) {
  const fila = await q(sb.from("admins").select("user_id").eq("user_id", userId).maybeSingle());
  return !!fila;
}

async function entrar(user) {
  if (!(await esAdmin(user.id))) {
    await sb.auth.signOut();
    throw new Error("Este usuario no tiene permisos de administrador.");
  }
  state.user = user;
  $("[data-user]").textContent = user.email;
  await cargarTodo();
  mostrar("app");
  render();
  revisarPublicacion();
}

$("[data-login-form]").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const err = $("[data-login-error]");
  const btn = $("[data-login-btn]");
  err.textContent = "";
  const email = form.email.value.trim();
  const password = form.password.value;
  if (!email || !password) { err.textContent = "Completa el correo y la contraseña."; return; }

  btn.disabled = true;
  btn.textContent = "Ingresando…";
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    form.password.value = "";
    await entrar(data.user);
  } catch (ex) {
    const m = String(ex.message || "");
    err.textContent = /invalid login credentials/i.test(m)
      ? "Correo o contraseña incorrectos."
      : /rate limit|too many/i.test(m)
        ? "Demasiados intentos. Espera unos minutos y vuelve a probar."
        : mensajeError(ex);
  } finally {
    btn.disabled = false;
    btn.textContent = "Ingresar";
  }
});

async function cerrarSesion() {
  await sb.auth.signOut();
  state.user = null;
  location.hash = "";
  mostrar("login");
}
$("[data-logout]").addEventListener("click", cerrarSesion);
document.addEventListener("click", (e) => { if (e.target.closest("[data-logout-inline]")) cerrarSesion(); });

sb.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT" && state.user) {
    state.user = null;
    cerrarModal();
    mostrar("login");
  }
});

/* =============================================================================
   Datos
   ============================================================================= */
async function cargarTodo() {
  const [cats, prods, promos, ajustes] = await Promise.all([
    q(sb.from("categorias").select("*").order("orden")),
    q(sb.from("productos").select("*").order("orden")),
    q(sb.from("promociones").select("*").order("created_at", { ascending: false })),
    q(sb.from("ajustes").select("*")),
  ]);
  state.cats = cats;
  state.prods = prods;
  state.promos = promos;
  state.ajustes = Object.fromEntries(ajustes.map((a) => [a.clave, a.valor]));
}

const catNombre = (id) => state.cats.find((c) => c.id === id)?.nombre || "Sin categoría";
const prodNombre = (id) => state.prods.find((p) => p.id === id)?.nombre || "—";
const siguienteOrden = (lista) => lista.reduce((m, x) => Math.max(m, x.orden || 0), 0) + 1;

/* =============================================================================
   Navegación
   ============================================================================= */
const RUTAS = {
  panel:       { titulo: "Panel",       vista: vistaPanel },
  editor:      { titulo: "Editor visual de la página", vista: (el) => vistaEditor(el) },
  productos:   { titulo: "Productos",   vista: vistaProductos },
  categorias:  { titulo: "Categorías",  vista: vistaCategorias },
  promociones: { titulo: "Promociones", vista: vistaPromociones },
  imagenes:    { titulo: "Imágenes",    vista: vistaImagenes },
  ajustes:     { titulo: "Ajustes",     vista: vistaAjustes },
  historial:   { titulo: "Historial de publicaciones", vista: vistaHistorial },
};

function rutaActual() {
  const r = location.hash.replace(/^#\/?/, "").split("?")[0];
  return RUTAS[r] ? r : "panel";
}

function render() {
  if (!state.user) return;
  const r = rutaActual();
  if (typeof salirEditor === "function") salirEditor(); // guarda y cierra el editor si estaba abierto
  $$("[data-route]").forEach((a) => a.classList.toggle("is-active", a.dataset.route === r));
  $("[data-title]").textContent = RUTAS[r].titulo;
  $("[data-actions]").innerHTML = "";
  RUTAS[r].vista($("[data-view]"));
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", render);

function acciones(html) { $("[data-actions]").innerHTML = html; }

/* =============================================================================
   Vista: Panel principal
   ============================================================================= */
function estadoPromo(p) {
  const ahora = Date.now();
  if (!p.activa) return { txt: "Inactiva", cls: "badge--off" };
  if (p.desde && new Date(p.desde).getTime() > ahora) return { txt: "Programada", cls: "badge--warn" };
  if (p.hasta && new Date(p.hasta).getTime() < ahora) return { txt: "Vencida", cls: "badge--off" };
  return { txt: "Vigente", cls: "badge--ok" };
}

function vistaPanel(el) {
  const activos = state.prods.filter((p) => p.activo).length;
  const promosVigentes = state.promos.filter((p) => estadoPromo(p).txt === "Vigente").length;
  const sinFoto = state.prods.filter((p) => p.activo && !p.imagen_url).length;
  const recientes = [...state.prods].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 5);
  const wa = state.ajustes.whatsapp;

  acciones(`<button type="button" class="btn btn--ghost btn--small mobile-only" data-logout-inline>Cerrar sesión</button>`);

  el.innerHTML = `
    <div class="cards">
      <a class="stat" href="#/productos"><div class="stat__num">${activos}</div><div class="stat__label">Productos visibles (de ${state.prods.length})</div></a>
      <a class="stat" href="#/categorias"><div class="stat__num">${state.cats.filter((c) => c.activa).length}</div><div class="stat__label">Categorías activas</div></a>
      <a class="stat" href="#/promociones"><div class="stat__num">${promosVigentes}</div><div class="stat__label">Promociones vigentes</div></a>
      <a class="stat" href="#/productos"><div class="stat__num">${sinFoto}</div><div class="stat__label">Platos sin foto</div></a>
    </div>

    ${wa === "5493870000000" ? `<p class="notice" style="margin-bottom:1.5rem">⚠️ El número de WhatsApp todavía es el de ejemplo, así que los pedidos no llegan a nadie. <a href="#/ajustes">Cámbialo en Ajustes</a>.</p>` : ""}

    <div class="box">
      <div class="box__head"><h2>Acciones rápidas</h2></div>
      <div class="box__body" style="display:flex;flex-wrap:wrap;gap:.6rem">
        <button type="button" class="btn" data-nuevo-producto>+ Nuevo producto</button>
        <button type="button" class="btn btn--ghost" data-nueva-promo>+ Nueva promoción</button>
        <a class="btn btn--ghost" href="#/imagenes">Subir fotos</a>
        <a class="btn btn--ghost" href="/index.html" target="_blank" rel="noopener">Ver la página ↗</a>
      </div>
    </div>

    <div class="box">
      <div class="box__head"><h2>Últimos productos modificados</h2></div>
      <ul class="list">
        ${recientes.map((p) => `
          <li class="row row--simple${p.activo ? "" : " is-off"}">
            <div class="row__main">
              <div class="row__title">${h(p.nombre)}</div>
              <div class="row__meta"><span>${h(catNombre(p.categoria_id))}</span><span>${fecha(p.updated_at)}</span></div>
            </div>
            <span class="row__price">${money(p.precio)}</span>
            <div class="row__actions"><button type="button" class="btn btn--ghost btn--small" data-edit-prod="${p.id}">Editar</button></div>
          </li>`).join("") || `<li class="empty">Todavía no hay productos.</li>`}
      </ul>
    </div>

    <p class="notice">Cuando tocas <strong>Guardar</strong>, el cambio queda como <strong>borrador</strong>: los clientes todavía no lo ven. Revísalo con <strong>Vista previa</strong> y, cuando esté listo, toca <strong>Publicar</strong>.</p>`;

  el.querySelector("[data-nuevo-producto]").addEventListener("click", () => formProducto());
  el.querySelector("[data-nueva-promo]").addEventListener("click", () => formPromo());
  el.querySelectorAll("[data-edit-prod]").forEach((b) =>
    b.addEventListener("click", () => formProducto(state.prods.find((p) => p.id === b.dataset.editProd))));
}

/* =============================================================================
   Vista: Productos
   ============================================================================= */
const filtroProd = { texto: "", cat: "" };

function vistaProductos(el) {
  acciones(`<button type="button" class="btn" data-nuevo>+ Nuevo producto</button>`);
  $("[data-actions] [data-nuevo]").addEventListener("click", () => formProducto());

  el.innerHTML = `
    <div class="toolbar">
      <input type="search" placeholder="Buscar por nombre…" value="${h(filtroProd.texto)}" data-buscar aria-label="Buscar producto" />
      <select data-filtro-cat aria-label="Filtrar por categoría">
        <option value="">Todas las categorías</option>
        ${state.cats.map((c) => `<option value="${c.id}" ${filtroProd.cat === c.id ? "selected" : ""}>${h(c.nombre)}</option>`).join("")}
        <option value="none" ${filtroProd.cat === "none" ? "selected" : ""}>Sin categoría</option>
      </select>
    </div>
    <div class="box"><ul class="list" data-lista></ul></div>`;
  const ul = el.querySelector("[data-lista]");

  const pintar = () => {
    const t = filtroProd.texto.trim().toLowerCase();
    const lista = state.prods
      .filter((p) => !t || p.nombre.toLowerCase().includes(t))
      .filter((p) => !filtroProd.cat || (filtroProd.cat === "none" ? !p.categoria_id : p.categoria_id === filtroProd.cat))
      .sort((a, b) => {
        const oa = state.cats.find((c) => c.id === a.categoria_id)?.orden ?? 999;
        const ob = state.cats.find((c) => c.id === b.categoria_id)?.orden ?? 999;
        return oa - ob || a.orden - b.orden;
      });

    ul.innerHTML = lista.map((p) => {
      const hermanos = state.prods.filter((x) => x.categoria_id === p.categoria_id).sort((a, b) => a.orden - b.orden);
      const i = hermanos.findIndex((x) => x.id === p.id);
      return `
        <li class="row${p.activo ? "" : " is-off"}">
          ${p.imagen_url ? `<img class="row__thumb" src="${h(p.imagen_url)}" alt="" loading="lazy" />` : `<div class="row__thumb">🍽️</div>`}
          <div class="row__main">
            <div class="row__title">${h(p.nombre)}</div>
            <div class="row__meta">
              <span>${h(catNombre(p.categoria_id))}</span>
              ${p.etiqueta ? `<span class="badge">${h(p.etiqueta)}</span>` : ""}
              ${p.activo ? "" : `<span class="badge badge--off">Oculto</span>`}
            </div>
          </div>
          <span class="row__price">${money(p.precio)}</span>
          <div class="row__actions">
            <label class="switch" title="Visible en la página">
              <input type="checkbox" data-toggle="${p.id}" ${p.activo ? "checked" : ""} aria-label="Visible en la página" />
              <span class="switch__track"></span>
            </label>
            <button type="button" class="icon-btn" data-subir="${p.id}" ${i <= 0 ? "disabled" : ""} aria-label="Subir">↑</button>
            <button type="button" class="icon-btn" data-bajar="${p.id}" ${i === hermanos.length - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
            <button type="button" class="btn btn--ghost btn--small" data-editar="${p.id}">Editar</button>
          </div>
        </li>`;
    }).join("") || `<li class="empty">No hay productos con ese filtro.</li>`;
  };
  pintar();

  el.querySelector("[data-buscar]").addEventListener("input", (e) => { filtroProd.texto = e.target.value; pintar(); });
  el.querySelector("[data-filtro-cat]").addEventListener("change", (e) => { filtroProd.cat = e.target.value; pintar(); });

  el.querySelector("[data-lista]").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.editar) formProducto(state.prods.find((p) => p.id === b.dataset.editar));
    if (b.dataset.subir || b.dataset.bajar) {
      const id = b.dataset.subir || b.dataset.bajar;
      const p = state.prods.find((x) => x.id === id);
      const hermanos = state.prods.filter((x) => x.categoria_id === p.categoria_id).sort((a, c) => a.orden - c.orden);
      const i = hermanos.findIndex((x) => x.id === id);
      const otro = hermanos[b.dataset.subir ? i - 1 : i + 1];
      if (!otro) return;
      await accion(b, async () => {
        // Intercambia el orden (si son iguales, desempata)
        let [oa, ob] = [otro.orden, p.orden];
        if (oa === ob) oa = b.dataset.subir ? ob - 1 : ob + 1;
        await q(sb.from("productos").update({ orden: oa }).eq("id", p.id));
        await q(sb.from("productos").update({ orden: ob }).eq("id", otro.id));
        p.orden = oa; otro.orden = ob;
        pintar();
      });
    }
  });

  el.querySelector("[data-lista]").addEventListener("change", async (e) => {
    const t = e.target.closest("[data-toggle]");
    if (!t) return;
    const p = state.prods.find((x) => x.id === t.dataset.toggle);
    const activo = t.checked;
    const ok = await accion(null, async () => {
      const [fila] = await q(sb.from("productos").update({ activo }).eq("id", p.id).select());
      Object.assign(p, fila);
      return true;
    }, activo ? `"${p.nombre}" ahora se ve en la página` : `"${p.nombre}" quedó oculto`);
    if (!ok) t.checked = !activo;
    pintar();
  });
}

function formProducto(p = null) {
  // Es "nuevo" si no existe todavía en la base (también al volver de elegir foto)
  const nuevo = !p || !p.id;
  let imagen = p?.imagen_url || "";
  const body = abrirModal(nuevo ? "Nuevo producto" : "Editar producto", `
    <form class="form" data-form novalidate>
      <label class="field">Nombre
        <input name="nombre" required maxlength="80" value="${h(p?.nombre || "")}" />
      </label>
      <div class="form-row">
        <label class="field">Categoría
          <select name="categoria_id">
            ${state.cats.map((c) => `<option value="${c.id}" ${p?.categoria_id === c.id ? "selected" : ""}>${h(c.nombre)}${c.activa ? "" : " (oculta)"}</option>`).join("")}
            <option value="" ${p && !p.categoria_id ? "selected" : ""}>Sin categoría</option>
          </select>
        </label>
        <label class="field">Precio (${h(CONFIG.currency)})
          <input name="precio" type="number" inputmode="numeric" min="0" step="1" required value="${p ? p.precio : ""}" />
        </label>
      </div>
      <label class="field">Descripción
        <textarea name="descripcion" maxlength="300" rows="3">${h(p?.descripcion || "")}</textarea>
      </label>
      <label class="field">Etiqueta <small>Opcional. Ej.: Favorito, Vegetariano, Nuevo</small>
        <input name="etiqueta" maxlength="30" value="${h(p?.etiqueta || "")}" />
      </label>
      <div class="field">Foto
        <div class="photo-field">
          <div data-foto-prev></div>
          <div class="photo-field__btns">
            <button type="button" class="btn btn--ghost btn--small" data-elegir-foto>Elegir o subir foto</button>
            <button type="button" class="btn btn--ghost btn--small" data-quitar-foto>Quitar foto</button>
          </div>
        </div>
      </div>
      <label class="check"><input type="checkbox" name="activo" ${!p || p.activo ? "checked" : ""} /> Visible en la página</label>
      ${nuevo ? "" : `<p class="small muted">Identificador interno: <code>${h(p.slug)}</code> (no cambia, lo usan los pedidos)</p>`}
      <p class="form-error" data-error role="alert"></p>
      <div class="form-actions">
        ${nuevo ? "" : `<button type="button" class="btn btn--danger" data-borrar style="margin-right:auto">Eliminar</button>`}
        <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
        <button type="submit" class="btn" data-guardar>Guardar</button>
      </div>
    </form>`);

  const pintarFoto = () => {
    body.querySelector("[data-foto-prev]").innerHTML = imagen
      ? `<img class="photo-field__preview" src="${h(imagen)}" alt="" />`
      : `<div class="photo-field__preview">🍽️</div>`;
    body.querySelector("[data-quitar-foto]").hidden = !imagen;
  };
  pintarFoto();

  // La biblioteca se abre en la misma ventana: se guarda lo escrito y se restaura al volver
  body.querySelector("[data-elegir-foto]").addEventListener("click", async () => {
    const f = body.querySelector("[data-form]");
    const borrador = Object.fromEntries(new FormData(f));
    borrador.activo = f.activo.checked;
    const url = await elegirImagen();
    formProducto({ ...(p || {}), ...borrador, precio: borrador.precio === "" ? "" : Number(borrador.precio), imagen_url: url ?? imagen });
  });
  body.querySelector("[data-quitar-foto]").addEventListener("click", () => { imagen = ""; pintarFoto(); });

  body.querySelector("[data-borrar]")?.addEventListener("click", async () => {
    const promosAfectadas = state.promos.filter((x) => x.producto_id === p.id).length;
    const si = await confirmar(
      `Se va a eliminar <strong>${h(p.nombre)}</strong> de forma permanente.` +
      (promosAfectadas ? ` También se eliminarán ${promosAfectadas} promoción(es) de este producto.` : "") +
      `<br><br>Si solo quieres ocultarlo por un tiempo, usa el interruptor "Visible".`,
      { ok: "Eliminar", peligro: true });
    if (!si) return formProducto(p);
    await accion(null, async () => {
      await q(sb.from("productos").delete().eq("id", p.id));
      state.prods = state.prods.filter((x) => x.id !== p.id);
      state.promos = state.promos.filter((x) => x.producto_id !== p.id);
      render();
    }, "Producto eliminado");
  });

  body.querySelector("[data-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = body.querySelector("[data-error]");
    err.textContent = "";
    const nombre = f.nombre.value.trim();
    const precio = Number(f.precio.value);
    if (!nombre) { err.textContent = "Escribe el nombre del producto."; return; }
    if (f.precio.value === "" || !Number.isInteger(precio) || precio < 0) { err.textContent = "El precio tiene que ser un número entero, sin puntos ni comas (ej.: 18500)."; return; }

    const datos = {
      nombre,
      precio,
      categoria_id: f.categoria_id.value || null,
      descripcion: f.descripcion.value.trim(),
      etiqueta: f.etiqueta.value.trim() || null,
      imagen_url: imagen || null,
      activo: f.activo.checked,
    };

    await accion(body.querySelector("[data-guardar]"), async () => {
      if (nuevo) {
        datos.slug = slugUnico(slugify(nombre), new Set(state.prods.map((x) => x.slug)));
        datos.orden = siguienteOrden(state.prods);
        const [fila] = await q(sb.from("productos").insert(datos).select());
        state.prods.push(fila);
      } else {
        const [fila] = await q(sb.from("productos").update(datos).eq("id", p.id).select());
        Object.assign(state.prods.find((x) => x.id === p.id), fila);
      }
      cerrarModal();
      render();
    }, nuevo ? "Producto creado" : "Cambios guardados");
  });
}

/* =============================================================================
   Vista: Categorías
   ============================================================================= */
function vistaCategorias(el) {
  acciones(`<button type="button" class="btn" data-nueva>+ Nueva categoría</button>`);
  $("[data-actions] [data-nueva]").addEventListener("click", () => formCategoria());

  const lista = [...state.cats].sort((a, b) => a.orden - b.orden);
  el.innerHTML = `
    <div class="box">
      <ul class="list">
        ${lista.map((c, i) => {
          const n = state.prods.filter((p) => p.categoria_id === c.id).length;
          return `
            <li class="row row--simple${c.activa ? "" : " is-off"}">
              <div class="row__main">
                <div class="row__title">${h(c.nombre)}</div>
                <div class="row__meta"><span>${n} producto(s)</span>${c.activa ? "" : `<span class="badge badge--off">Oculta</span>`}</div>
              </div>
              <span></span>
              <div class="row__actions">
                <label class="switch" title="Visible en la página">
                  <input type="checkbox" data-toggle="${c.id}" ${c.activa ? "checked" : ""} aria-label="Visible en la página" />
                  <span class="switch__track"></span>
                </label>
                <button type="button" class="icon-btn" data-subir="${c.id}" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
                <button type="button" class="icon-btn" data-bajar="${c.id}" ${i === lista.length - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
                <button type="button" class="btn btn--ghost btn--small" data-editar="${c.id}">Editar</button>
              </div>
            </li>`;
        }).join("") || `<li class="empty">Todavía no hay categorías.</li>`}
      </ul>
    </div>
    <p class="notice">El orden de esta lista es el orden de las pestañas del menú en la página. Si ocultas una categoría, sus productos tampoco se muestran.</p>`;

  el.querySelector(".list").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.editar) return formCategoria(state.cats.find((c) => c.id === b.dataset.editar));
    const id = b.dataset.subir || b.dataset.bajar;
    if (!id) return;
    const i = lista.findIndex((c) => c.id === id);
    const otro = lista[b.dataset.subir ? i - 1 : i + 1];
    const c = lista[i];
    await accion(b, async () => {
      let [oa, ob] = [otro.orden, c.orden];
      if (oa === ob) oa = b.dataset.subir ? ob - 1 : ob + 1;
      await q(sb.from("categorias").update({ orden: oa }).eq("id", c.id));
      await q(sb.from("categorias").update({ orden: ob }).eq("id", otro.id));
      c.orden = oa; otro.orden = ob;
      render();
    });
  });

  el.querySelector(".list").addEventListener("change", async (e) => {
    const t = e.target.closest("[data-toggle]");
    if (!t) return;
    const c = state.cats.find((x) => x.id === t.dataset.toggle);
    const activa = t.checked;
    const ok = await accion(null, async () => {
      const [fila] = await q(sb.from("categorias").update({ activa }).eq("id", c.id).select());
      Object.assign(c, fila);
      return true;
    }, activa ? `"${c.nombre}" ahora se ve en la página` : `"${c.nombre}" quedó oculta`);
    if (!ok) t.checked = !activa;
    render();
  });
}

function formCategoria(c = null) {
  const nueva = !c;
  const body = abrirModal(nueva ? "Nueva categoría" : "Editar categoría", `
    <form class="form" data-form novalidate>
      <label class="field">Nombre
        <input name="nombre" required maxlength="40" value="${h(c?.nombre || "")}" />
      </label>
      <label class="check"><input type="checkbox" name="activa" ${!c || c.activa ? "checked" : ""} /> Visible en la página</label>
      <p class="form-error" data-error role="alert"></p>
      <div class="form-actions">
        ${nueva ? "" : `<button type="button" class="btn btn--danger" data-borrar style="margin-right:auto">Eliminar</button>`}
        <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
        <button type="submit" class="btn" data-guardar>Guardar</button>
      </div>
    </form>`);

  body.querySelector("[data-borrar]")?.addEventListener("click", async () => {
    const n = state.prods.filter((p) => p.categoria_id === c.id).length;
    const np = state.promos.filter((x) => x.categoria_id === c.id).length;
    const si = await confirmar(
      `Se va a eliminar la categoría <strong>${h(c.nombre)}</strong>.` +
      (n ? ` Sus ${n} producto(s) <strong>no se borran</strong>: quedan "Sin categoría" y en la página aparecen en "Otros".` : "") +
      (np ? ` Se eliminarán ${np} promoción(es) de esta categoría.` : ""),
      { ok: "Eliminar", peligro: true });
    if (!si) return formCategoria(c);
    await accion(null, async () => {
      await q(sb.from("categorias").delete().eq("id", c.id));
      state.cats = state.cats.filter((x) => x.id !== c.id);
      state.prods.forEach((p) => { if (p.categoria_id === c.id) p.categoria_id = null; });
      state.promos = state.promos.filter((x) => x.categoria_id !== c.id);
      render();
    }, "Categoría eliminada");
  });

  body.querySelector("[data-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const nombre = f.nombre.value.trim();
    if (!nombre) { body.querySelector("[data-error]").textContent = "Escribe el nombre de la categoría."; return; }
    const datos = { nombre, activa: f.activa.checked };
    await accion(body.querySelector("[data-guardar]"), async () => {
      if (nueva) {
        datos.slug = slugUnico(slugify(nombre), new Set(state.cats.map((x) => x.slug)));
        datos.orden = siguienteOrden(state.cats);
        const [fila] = await q(sb.from("categorias").insert(datos).select());
        state.cats.push(fila);
      } else {
        const [fila] = await q(sb.from("categorias").update(datos).eq("id", c.id).select());
        Object.assign(state.cats.find((x) => x.id === c.id), fila);
      }
      cerrarModal();
      render();
    }, nueva ? "Categoría creada" : "Cambios guardados");
  });
}

/* =============================================================================
   Vista: Promociones
   ============================================================================= */
function describirPromo(p) {
  const valor = p.tipo === "porcentaje" ? `${Number(p.valor)} % de descuento` : `${money(Number(p.valor))} de descuento`;
  const a = p.alcance === "todo" ? "en todo el menú"
    : p.alcance === "categoria" ? `en ${catNombre(p.categoria_id)}`
    : `en ${prodNombre(p.producto_id)}`;
  return `${valor} ${a}`;
}

function vistaPromociones(el) {
  acciones(`<button type="button" class="btn" data-nueva>+ Nueva promoción</button>`);
  $("[data-actions] [data-nueva]").addEventListener("click", () => formPromo());

  el.innerHTML = `
    <div class="box">
      <ul class="list">
        ${state.promos.map((p) => {
          const st = estadoPromo(p);
          const fechas = [p.desde && `desde ${fecha(p.desde)}`, p.hasta && `hasta ${fecha(p.hasta)}`].filter(Boolean).join(" · ");
          return `
            <li class="row row--simple${p.activa ? "" : " is-off"}">
              <div class="row__main">
                <div class="row__title">${h(p.nombre)} <span class="badge ${st.cls}">${st.txt}</span></div>
                <div class="row__meta"><span>${h(describirPromo(p))}</span>${fechas ? `<span>${fechas}</span>` : ""}</div>
              </div>
              <span></span>
              <div class="row__actions">
                <label class="switch" title="Activa">
                  <input type="checkbox" data-toggle="${p.id}" ${p.activa ? "checked" : ""} aria-label="Activa" />
                  <span class="switch__track"></span>
                </label>
                <button type="button" class="btn btn--ghost btn--small" data-editar="${p.id}">Editar</button>
              </div>
            </li>`;
        }).join("") || `<li class="empty">Todavía no hay promociones. Crea una con "+ Nueva promoción".</li>`}
      </ul>
    </div>
    <p class="notice">Si a un plato le corresponden varias promociones, la página aplica la que da el mayor descuento. El precio con descuento aparece en el menú, el carrito y el mensaje de WhatsApp.</p>`;

  el.querySelector(".list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-editar]");
    if (b) formPromo(state.promos.find((p) => p.id === b.dataset.editar));
  });
  el.querySelector(".list").addEventListener("change", async (e) => {
    const t = e.target.closest("[data-toggle]");
    if (!t) return;
    const p = state.promos.find((x) => x.id === t.dataset.toggle);
    const activa = t.checked;
    const ok = await accion(null, async () => {
      const [fila] = await q(sb.from("promociones").update({ activa }).eq("id", p.id).select());
      Object.assign(p, fila);
      return true;
    }, activa ? "Promoción activada" : "Promoción desactivada");
    if (!ok) t.checked = !activa;
    render();
  });
}

function formPromo(p = null) {
  const nueva = !p;
  const body = abrirModal(nueva ? "Nueva promoción" : "Editar promoción", `
    <form class="form" data-form novalidate>
      <label class="field">Nombre <small>Se muestra en el plato y en el mensaje de WhatsApp. Ej.: "Martes de empanadas"</small>
        <input name="nombre" required maxlength="40" value="${h(p?.nombre || "")}" />
      </label>
      <div class="form-row">
        <label class="field">Tipo de descuento
          <select name="tipo">
            <option value="porcentaje" ${p?.tipo !== "monto" ? "selected" : ""}>Porcentaje (%)</option>
            <option value="monto" ${p?.tipo === "monto" ? "selected" : ""}>Monto fijo (${h(CONFIG.currency)})</option>
          </select>
        </label>
        <label class="field"><span data-valor-label>Descuento</span>
          <input name="valor" type="number" inputmode="decimal" min="0" step="any" required value="${p ? Number(p.valor) : ""}" />
        </label>
      </div>
      <div class="form-row">
        <label class="field">Se aplica a
          <select name="alcance">
            <option value="todo" ${!p || p.alcance === "todo" ? "selected" : ""}>Todo el menú</option>
            <option value="categoria" ${p?.alcance === "categoria" ? "selected" : ""}>Una categoría</option>
            <option value="producto" ${p?.alcance === "producto" ? "selected" : ""}>Un producto</option>
          </select>
        </label>
        <label class="field" data-campo-cat>Categoría
          <select name="categoria_id">
            ${state.cats.map((c) => `<option value="${c.id}" ${p?.categoria_id === c.id ? "selected" : ""}>${h(c.nombre)}</option>`).join("")}
          </select>
        </label>
        <label class="field" data-campo-prod>Producto
          <select name="producto_id">
            ${state.prods.map((x) => `<option value="${x.id}" ${p?.producto_id === x.id ? "selected" : ""}>${h(x.nombre)}</option>`).join("")}
          </select>
        </label>
      </div>
      <div class="form-row">
        <label class="field">Empieza <small>Opcional. Vacío = desde ya</small>
          <input name="desde" type="datetime-local" value="${aLocal(p?.desde)}" />
        </label>
        <label class="field">Termina <small>Opcional. Vacío = sin fecha de fin</small>
          <input name="hasta" type="datetime-local" value="${aLocal(p?.hasta)}" />
        </label>
      </div>
      <label class="field">Descripción <small>Opcional, uso interno</small>
        <textarea name="descripcion" maxlength="200" rows="2">${h(p?.descripcion || "")}</textarea>
      </label>
      <label class="check"><input type="checkbox" name="activa" ${!p || p.activa ? "checked" : ""} /> Activa</label>
      <p class="form-error" data-error role="alert"></p>
      <div class="form-actions">
        ${nueva ? "" : `<button type="button" class="btn btn--danger" data-borrar style="margin-right:auto">Eliminar</button>`}
        <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
        <button type="submit" class="btn" data-guardar>Guardar</button>
      </div>
    </form>`);

  const f = body.querySelector("[data-form]");
  const sync = () => {
    body.querySelector("[data-campo-cat]").hidden = f.alcance.value !== "categoria";
    body.querySelector("[data-campo-prod]").hidden = f.alcance.value !== "producto";
    body.querySelector("[data-valor-label]").textContent = f.tipo.value === "porcentaje" ? "Descuento (%)" : `Descuento (${CONFIG.currency})`;
  };
  f.alcance.addEventListener("change", sync);
  f.tipo.addEventListener("change", sync);
  sync();

  body.querySelector("[data-borrar]")?.addEventListener("click", async () => {
    const si = await confirmar(`Se va a eliminar la promoción <strong>${h(p.nombre)}</strong>.`, { ok: "Eliminar", peligro: true });
    if (!si) return formPromo(p);
    await accion(null, async () => {
      await q(sb.from("promociones").delete().eq("id", p.id));
      state.promos = state.promos.filter((x) => x.id !== p.id);
      render();
    }, "Promoción eliminada");
  });

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = body.querySelector("[data-error]");
    err.textContent = "";
    const nombre = f.nombre.value.trim();
    const valor = Number(f.valor.value);
    const desde = deLocal(f.desde.value);
    const hasta = deLocal(f.hasta.value);
    if (!nombre) { err.textContent = "Escribe un nombre para la promoción."; return; }
    if (!(valor > 0)) { err.textContent = "El descuento tiene que ser mayor que cero."; return; }
    if (f.tipo.value === "porcentaje" && valor > 100) { err.textContent = "El porcentaje no puede ser mayor que 100."; return; }
    if (desde && hasta && new Date(desde) >= new Date(hasta)) { err.textContent = "La fecha de fin tiene que ser posterior a la de inicio."; return; }
    if (f.alcance.value === "categoria" && !f.categoria_id.value) { err.textContent = "Elige una categoría."; return; }
    if (f.alcance.value === "producto" && !f.producto_id.value) { err.textContent = "Elige un producto."; return; }

    const datos = {
      nombre,
      descripcion: f.descripcion.value.trim() || null,
      tipo: f.tipo.value,
      valor,
      alcance: f.alcance.value,
      categoria_id: f.alcance.value === "categoria" ? f.categoria_id.value : null,
      producto_id: f.alcance.value === "producto" ? f.producto_id.value : null,
      desde,
      hasta,
      activa: f.activa.checked,
    };
    await accion(body.querySelector("[data-guardar]"), async () => {
      if (nueva) {
        const [fila] = await q(sb.from("promociones").insert(datos).select());
        state.promos.unshift(fila);
      } else {
        const [fila] = await q(sb.from("promociones").update(datos).eq("id", p.id).select());
        Object.assign(state.promos.find((x) => x.id === p.id), fila);
      }
      cerrarModal();
      render();
    }, nueva ? "Promoción creada" : "Cambios guardados");
  });
}

/* =============================================================================
   Imágenes: biblioteca, subida y selector
   ============================================================================= */
const urlPublica = (nombre) => sb.storage.from(BUCKET).getPublicUrl(nombre).data.publicUrl;

async function cargarImagenes(forzar = false) {
  if (state.imgs && !forzar) return state.imgs;
  const lista = await q(sb.storage.from(BUCKET).list("", { limit: 1000, sortBy: { column: "created_at", order: "desc" } }));
  state.imgs = lista
    .filter((o) => o.id && !o.name.startsWith("."))
    .map((o) => ({ nombre: o.name, url: urlPublica(o.name), tam: o.metadata?.size || 0, fecha: o.created_at }));
  return state.imgs;
}

// Achica las fotos grandes antes de subirlas (máx. 1600 px, formato WebP o JPG)
async function prepararImagen(file) {
  if (file.type === "image/svg+xml") return { blob: file, ext: "svg", tipo: file.type };
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Formato no permitido. Usa fotos JPG, PNG o WebP.");
  const bmp = await createImageBitmap(file);
  const max = 1600;
  const escala = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const aBlob = (tipo, calidad) => new Promise((r) => canvas.toBlob(r, tipo, calidad));
  let blob = await aBlob("image/webp", 0.85);
  if (blob && blob.type === "image/webp") return { blob, ext: "webp", tipo: "image/webp" };
  blob = await aBlob("image/jpeg", 0.85);
  return { blob, ext: "jpg", tipo: "image/jpeg" };
}

async function subirImagenes(files) {
  const subidas = [];
  for (const file of files) {
    const { blob, ext, tipo } = await prepararImagen(file);
    if (blob.size > 5 * 1024 * 1024) throw new Error(`"${file.name}" pesa más de 5 MB incluso achicada.`);
    const base = slugify(file.name.replace(/\.[^.]+$/, "")).slice(0, 40);
    const nombre = `${Date.now()}-${base}.${ext}`;
    await q(sb.storage.from(BUCKET).upload(nombre, blob, { contentType: tipo, cacheControl: "31536000", upsert: false }));
    subidas.push(urlPublica(nombre));
  }
  await cargarImagenes(true);
  return subidas;
}

function htmlSubida() {
  return `
    <label class="dropzone" data-drop>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/svg+xml" multiple data-file />
      <strong>📤 Toca aquí o arrastra fotos para subirlas</strong><br />
      <span class="small">JPG, PNG o WebP. Las fotos grandes se achican solas.</span>
    </label>`;
}

function conectarSubida(raiz, alSubir) {
  const zona = raiz.querySelector("[data-drop]");
  const input = raiz.querySelector("[data-file]");
  const subir = async (files) => {
    if (!files.length) return;
    zona.querySelector("strong").textContent = "Subiendo…";
    const urls = await accion(null, () => subirImagenes([...files]), files.length > 1 ? "Fotos subidas" : "Foto subida");
    zona.querySelector("strong").textContent = "📤 Toca aquí o arrastra fotos para subirlas";
    input.value = "";
    if (urls) alSubir(urls);
  };
  input.addEventListener("change", () => subir(input.files));
  zona.addEventListener("dragover", (e) => { e.preventDefault(); zona.classList.add("is-over"); });
  zona.addEventListener("dragleave", () => zona.classList.remove("is-over"));
  zona.addEventListener("drop", (e) => { e.preventDefault(); zona.classList.remove("is-over"); subir(e.dataTransfer.files); });
}

async function vistaImagenes(el) {
  el.innerHTML = `${htmlSubida()}<div data-galeria><p class="empty">Cargando imágenes…</p></div>`;
  conectarSubida(el, () => pintar());
  // Se guarda la galería: si cambias de sección mientras algo carga, no hay error
  const galeria = el.querySelector("[data-galeria]");

  const pintar = () => {
    const usos = (url) => state.prods.filter((p) => p.imagen_url === url).map((p) => p.nombre);
    galeria.innerHTML = state.imgs.length ? `
      <div class="gallery">
        ${state.imgs.map((img) => {
          const u = usos(img.url);
          return `
            <div class="tile">
              <img src="${h(img.url)}" alt="" loading="lazy" />
              <div class="tile__info">${u.length ? `En uso: ${h(u.join(", "))}` : "Sin usar"} · ${Math.round(img.tam / 1024)} KB</div>
              <div class="tile__actions">
                <button type="button" class="btn btn--ghost" data-copiar="${h(img.url)}">Copiar link</button>
                <button type="button" class="btn btn--danger" data-borrar="${h(img.nombre)}">Borrar</button>
              </div>
            </div>`;
        }).join("")}
      </div>` : `<p class="empty">Todavía no subiste imágenes.</p>`;
  };

  await accion(null, async () => { await cargarImagenes(); pintar(); });

  galeria.addEventListener("click", async (e) => {
    const copiar = e.target.closest("[data-copiar]");
    const borrar = e.target.closest("[data-borrar]");
    if (copiar) {
      await navigator.clipboard?.writeText(copiar.dataset.copiar);
      toast("Link copiado");
    }
    if (borrar) {
      const img = state.imgs.find((i) => i.nombre === borrar.dataset.borrar);
      // Si la página publicada usa esta foto, borrarla la rompería para los clientes
      const publicada = await accion(null, () => leerPublicado());
      if (publicada === undefined) return;
      const enPublicada = (publicada?.contenido?.productos || []).filter((p) => p.imagen_url === img.url);
      if (enPublicada.length) {
        abrirModal("Todavía no se puede borrar", `
          <div class="form">
            <p>Los clientes ven esta foto en la página publicada, en: <strong>${h(enPublicada.map((p) => p.nombre).join(", "))}</strong>.</p>
            <p>Para borrarla: quítala de esos platos (o cámbiala por otra), toca <strong>Publicar</strong> y después vuelve a borrarla.</p>
            <div class="form-actions"><button type="button" class="btn" data-close>Entendido</button></div>
          </div>`);
        return;
      }
      const u = state.prods.filter((p) => p.imagen_url === img.url);
      const si = await confirmar(
        "La imagen se va a borrar de forma permanente." +
        (u.length ? `<br><br>⚠️ La usa${u.length > 1 ? "n" : ""}: <strong>${h(u.map((p) => p.nombre).join(", "))}</strong>. Esos platos quedarán sin foto.` : ""),
        { ok: "Borrar", peligro: true });
      if (!si) return;
      await accion(null, async () => {
        for (const p of u) {
          await q(sb.from("productos").update({ imagen_url: null }).eq("id", p.id));
          p.imagen_url = null;
        }
        await q(sb.storage.from(BUCKET).remove([img.nombre]));
        await cargarImagenes(true);
        pintar();
      }, "Imagen borrada");
    }
  });
}

// Abre la biblioteca para elegir una foto. Devuelve la URL elegida, o null si se cancela.
function elegirImagen() {
  return new Promise((resolve) => {
    let elegida = null;
    const body = abrirModal("Elegir foto", `
      ${htmlSubida()}
      <div data-galeria><p class="empty">Cargando imágenes…</p></div>
      <div class="form-actions"><button type="button" class="btn btn--ghost" data-close>Cancelar</button></div>`,
      { wide: true, onClose: () => resolve(elegida) });

    const pintar = () => {
      body.querySelector("[data-galeria]").innerHTML = state.imgs.length ? `
        <div class="gallery">
          ${state.imgs.map((img) => `
            <button type="button" class="tile tile--pick" data-pick="${h(img.url)}" style="padding:0;font:inherit;color:inherit">
              <img src="${h(img.url)}" alt="" loading="lazy" />
            </button>`).join("")}
        </div>` : `<p class="empty">Todavía no hay fotos. Sube la primera arriba.</p>`;
    };
    conectarSubida(body, (urls) => { elegida = urls[0]; cerrarModal(); });
    accion(null, async () => { await cargarImagenes(); pintar(); });
    body.querySelector("[data-galeria]").addEventListener("click", (e) => {
      const t = e.target.closest("[data-pick]");
      if (!t) return;
      elegida = t.dataset.pick;
      cerrarModal();
    });
  });
}

/* =============================================================================
   Vista: Ajustes
   ============================================================================= */
function vistaAjustes(el) {
  const a = state.ajustes;
  const r = a.restaurante || {};
  el.innerHTML = `
    <form class="box" data-form novalidate>
      <div class="box__head"><h2>Pedidos</h2></div>
      <div class="box__body form">
        <label class="field">Número de WhatsApp que recibe los pedidos
          <small>Con código de país y de área, sin + ni espacios. Ej.: 5493871234567</small>
          <input name="whatsapp" inputmode="numeric" value="${h(a.whatsapp || "")}" />
        </label>
        <label class="field">Costo de envío (${h(CONFIG.currency)})
          <input name="costo_envio" type="number" min="0" step="1" inputmode="numeric" value="${Number(a.costo_envio) || 0}" />
        </label>
      </div>
      <div class="box__head"><h2>Local</h2></div>
      <div class="box__body form">
        <label class="field">Dirección del local <small>Se usa en el mapa de seguimiento</small>
          <input name="direccion" maxlength="120" value="${h(r.direccion || "")}" />
        </label>
        <label class="field">Ciudad <small>Se agrega a la dirección de los clientes para ubicarla en el mapa</small>
          <input name="ciudad" maxlength="80" value="${h(a.ciudad || "")}" />
        </label>
        <p class="form-error" data-error role="alert"></p>
        <div class="form-actions"><button type="submit" class="btn" data-guardar>Guardar ajustes</button></div>
      </div>
    </form>

    <div class="box">
      <div class="box__head"><h2>Sesión</h2></div>
      <div class="box__body" style="display:flex;flex-wrap:wrap;align-items:center;gap:1rem;justify-content:space-between">
        <span class="muted small">Conectado como ${h(state.user.email)}</span>
        <button type="button" class="btn btn--ghost" data-logout-inline>Cerrar sesión</button>
      </div>
    </div>`;

  el.querySelector("[data-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = el.querySelector("[data-error]");
    err.textContent = "";
    const whatsapp = f.whatsapp.value.replace(/\D/g, "");
    const envio = Number(f.costo_envio.value);
    if (!/^\d{8,15}$/.test(whatsapp)) { err.textContent = "El número de WhatsApp tiene que tener entre 8 y 15 dígitos, con código de país (ej.: 5493871234567)."; return; }
    if (!Number.isInteger(envio) || envio < 0) { err.textContent = "El costo de envío tiene que ser un número entero (ej.: 2500)."; return; }

    const restaurante = { ...r, direccion: f.direccion.value.trim() || r.direccion };
    const filas = [
      { clave: "whatsapp", valor: whatsapp },
      { clave: "costo_envio", valor: envio },
      { clave: "ciudad", valor: f.ciudad.value.trim() || a.ciudad },
      { clave: "restaurante", valor: restaurante },
    ];
    await accion(el.querySelector("[data-guardar]"), async () => {
      await q(sb.from("ajustes").upsert(filas));
      filas.forEach((x) => (state.ajustes[x.clave] = x.valor));
      f.whatsapp.value = whatsapp;
    }, "Ajustes guardados");
  });
}

/* =============================================================================
   Publicación: borrador (lo que editas aquí) → versión publicada (lo que ven
   los clientes). Cada publicación queda en el historial y se puede restaurar.
   ============================================================================= */
const pub = { pendiente: null, timer: null };

async function leerPublicado() {
  return q(sb.from("versiones_sitio").select("id, contenido, nota, publicado_en")
    .eq("pagina", "catalogo").eq("estado", "publicado").maybeSingle());
}

// Revisa (con una pequeña espera, para agrupar varios cambios) si hay algo sin publicar
function revisarPublicacion() {
  if (!state.user) return;
  clearTimeout(pub.timer);
  pub.timer = setTimeout(async () => {
    const { data, error } = await sb.rpc("catalogo_pendiente");
    pub.pendiente = error ? "error" : !!data;
    if (error) console.error(error);
    pintarBarra();
  }, 350);
}

function pintarBarra() {
  const barra = $("[data-pubbar]");
  const txt = $("[data-pub-txt]");
  const btn = $("[data-pub-btn]");
  barra.hidden = !state.user || pub.pendiente === null;
  barra.classList.toggle("is-pending", pub.pendiente === true);
  if (pub.pendiente === "error") {
    txt.textContent = "⚠️ No se pudo revisar el estado de publicación. Revisa tu conexión.";
    btn.disabled = true;
  } else if (pub.pendiente) {
    txt.textContent = "● Tienes cambios del menú sin publicar. Los clientes todavía ven la versión anterior.";
    btn.disabled = false;
  } else {
    txt.textContent = "✓ Menú publicado. Los clientes ven lo mismo que tienes aquí.";
    btn.disabled = true;
  }
}

$("[data-pub-btn]").addEventListener("click", () => abrirPublicar());

// Lista en palabras simples qué cambió entre lo publicado (a) y el borrador (b)
function resumenCambios(a, b) {
  a = a || { categorias: [], productos: [], promociones: [], ajustes: {} };
  const out = [];
  const porId = (lista) => new Map((lista || []).map((x) => [x.id, x]));
  const cat = (id, ...fuentes) => fuentes.map((f) => porId(f.categorias).get(id)?.nombre).find(Boolean) || "Sin categoría";

  // Productos
  const pa = porId(a.productos), pb = porId(b.productos);
  for (const [id, p] of pb) {
    const v = pa.get(id);
    const n = `<b>${h(p.nombre)}</b>`;
    if (!v) { out.push(`➕ Plato nuevo: ${n} (${money(p.precio)})`); continue; }
    if (v.precio !== p.precio) out.push(`💲 ${n}: ${money(v.precio)} → ${money(p.precio)}`);
    if (v.activo !== p.activo) out.push(p.activo ? `👁️ ${n} vuelve a mostrarse` : `🙈 ${n} se oculta`);
    if (v.nombre !== p.nombre) out.push(`✏️ «${h(v.nombre)}» ahora se llama ${n}`);
    if (v.categoria_id !== p.categoria_id) out.push(`🗂️ ${n} pasa a ${h(cat(p.categoria_id, b))}`);
    const otros = [];
    if ((v.descripcion || "") !== (p.descripcion || "")) otros.push("descripción");
    if ((v.etiqueta || "") !== (p.etiqueta || "")) otros.push("etiqueta");
    if ((v.imagen_url || "") !== (p.imagen_url || "")) otros.push("foto");
    if (otros.length) out.push(`✏️ ${n}: cambia ${otros.join(", ")}`);
  }
  for (const [id, v] of pa) if (!pb.has(id)) out.push(`🗑️ Plato eliminado: <b>${h(v.nombre)}</b>`);
  const ordenComun = (m, otro) => [...m.values()].filter((x) => otro.has(x.id)).sort((x, y) => x.orden - y.orden).map((x) => x.id).join();
  if (ordenComun(pa, pb) !== ordenComun(pb, pa)) out.push("↕️ Cambia el orden de los platos");

  // Categorías
  const ca = porId(a.categorias), cb = porId(b.categorias);
  for (const [id, c] of cb) {
    const v = ca.get(id);
    const n = `<b>${h(c.nombre)}</b>`;
    if (!v) { out.push(`➕ Categoría nueva: ${n}`); continue; }
    if (v.nombre !== c.nombre) out.push(`✏️ La categoría «${h(v.nombre)}» ahora se llama ${n}`);
    if (v.activa !== c.activa) out.push(c.activa ? `👁️ La categoría ${n} vuelve a mostrarse` : `🙈 La categoría ${n} se oculta`);
  }
  for (const [id, v] of ca) if (!cb.has(id)) out.push(`🗑️ Categoría eliminada: <b>${h(v.nombre)}</b>`);
  if (ordenComun(ca, cb) !== ordenComun(cb, ca)) out.push("↕️ Cambia el orden de las categorías");

  // Promociones
  const ra = porId(a.promociones), rb = porId(b.promociones);
  for (const [id, r] of rb) {
    const v = ra.get(id);
    if (!v) out.push(`🏷️ Promoción nueva: <b>${h(r.nombre)}</b>`);
    else if (JSON.stringify(v) !== JSON.stringify(r)) out.push(`🏷️ Cambia la promoción <b>${h(r.nombre)}</b>`);
  }
  for (const [id, v] of ra) if (!rb.has(id)) out.push(`🗑️ Promoción eliminada: <b>${h(v.nombre)}</b>`);

  // Ajustes
  const ja = a.ajustes || {}, jb = b.ajustes || {};
  const nombres = { whatsapp: "Número de WhatsApp", costo_envio: "Costo de envío", restaurante: "Datos del local", ciudad: "Ciudad", moneda: "Moneda" };
  for (const k of new Set([...Object.keys(ja), ...Object.keys(jb)])) {
    if (JSON.stringify(ja[k]) === JSON.stringify(jb[k])) continue;
    if (k === "costo_envio" && Number.isFinite(ja[k]) && Number.isFinite(jb[k])) out.push(`🛵 Costo de envío: ${money(ja[k])} → ${money(jb[k])}`);
    else out.push(`⚙️ Cambia: ${h(nombres[k] || k)}`);
  }
  return out;
}

async function abrirPublicar() {
  const datos = await accion($("[data-pub-btn]"), async () => {
    const [publicado, actual] = await Promise.all([leerPublicado(), q(sb.rpc("catalogo_actual"))]);
    return { publicado, actual };
  });
  if (!datos) return;
  const cambios = resumenCambios(datos.publicado?.contenido, datos.actual);
  if (!cambios.length) { toast("No hay cambios para publicar"); revisarPublicacion(); return; }

  const body = abrirModal("Publicar cambios", `
    <form class="form" data-form-pub>
      <p>Esto es lo que van a ver los clientes desde ahora:</p>
      <ul class="diff">${cambios.map((c) => `<li>${c}</li>`).join("")}</ul>
      <p class="small"><a href="/index.html?borrador=1" target="_blank" rel="noopener">Ver la vista previa antes de publicar ↗</a></p>
      <label class="field">
        <span>Nota (opcional)</span>
        <input name="nota" maxlength="120" placeholder="Ej.: Precios de diciembre" />
      </label>
      <div class="form-actions">
        <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
        <button type="submit" class="btn" data-guardar>Publicar ahora</button>
      </div>
    </form>`, { wide: true });

  body.querySelector("[data-form-pub]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nota = e.currentTarget.nota.value.trim();
    const ok = await accion(body.querySelector("[data-guardar]"), async () => {
      await q(sb.rpc("publicar_catalogo", { p_nota: nota || null }));
      return true;
    }, "¡Publicado! Los clientes ya ven los cambios.");
    if (ok) {
      cerrarModal();
      if (rutaActual() === "historial") render();
    }
  });
}

async function vistaHistorial(el) {
  el.innerHTML = `<p class="empty">Cargando historial…</p>`;
  const versiones = await accion(null, () => q(sb.from("versiones_sitio")
    .select("id, estado, nota, publicado_en, creado_en, contenido")
    .eq("pagina", "catalogo").neq("estado", "borrador")
    .order("id", { ascending: false }).limit(30)));
  if (!versiones) { el.innerHTML = `<p class="empty">No se pudo cargar el historial.</p>`; return; }

  const pendiente = pub.pendiente === true;
  el.innerHTML = `
    <p class="notice" style="margin-bottom:1.2rem">Cada vez que tocas <strong>Publicar</strong> se guarda una copia aquí.
      <strong>Restaurar</strong> trae esa versión de vuelta al panel como borrador: revisa y toca <strong>Publicar</strong> para que los clientes la vean.</p>
    <div class="box">
      <ul class="list">
        ${versiones.map((v) => {
          const n = (v.contenido?.productos || []).filter((p) => p.activo !== false).length;
          const actual = v.estado === "publicado";
          return `
            <li class="row row--simple">
              <div class="row__main">
                <div class="row__title">${fecha(v.publicado_en || v.creado_en)} ${actual ? `<span class="badge badge--ok">La ven los clientes</span>` : ""}</div>
                <div class="row__meta"><span>${h(v.nota || "Sin nota")}</span><span>${n} platos visibles</span></div>
              </div>
              <div class="row__actions">
                ${actual
                  ? (pendiente ? `<button type="button" class="btn btn--ghost btn--small" data-restaurar="${v.id}" data-descartar>Descartar cambios sin publicar</button>` : "")
                  : `<button type="button" class="btn btn--ghost btn--small" data-restaurar="${v.id}">Restaurar</button>`}
              </div>
            </li>`;
        }).join("") || `<li class="empty">Todavía no hay publicaciones.</li>`}
      </ul>
    </div>`;

  el.querySelector(".list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-restaurar]");
    if (!b) return;
    const v = versiones.find((x) => String(x.id) === b.dataset.restaurar);
    const descartar = b.hasAttribute("data-descartar");
    const si = await confirmar(descartar
      ? "Se van a <strong>descartar todos los cambios que no publicaste</strong> y el panel vuelve a quedar igual que la página publicada."
      : `El panel va a quedar igual que la versión del <strong>${fecha(v.publicado_en || v.creado_en)}</strong><br><br>` +
        "Los clientes no ven nada hasta que toques <strong>Publicar</strong>." +
        (pendiente ? "<br><br>⚠️ Perderás los cambios que todavía no publicaste." : ""),
      { ok: descartar ? "Descartar cambios" : "Restaurar", peligro: true });
    if (!si) return;
    const ok = await accion(b, async () => {
      await q(sb.rpc("restaurar_catalogo", { p_id: v.id }));
      await cargarTodo();
      return true;
    }, descartar ? "Cambios descartados" : "Versión restaurada en el panel. Revisa y toca Publicar.");
    if (ok) render();
  });
}

/* =============================================================================
   Inicio
   ============================================================================= */
(async function iniciar() {
  try {
    const { data } = await sb.auth.getSession();
    if (data.session?.user) {
      await entrar(data.session.user);
      return;
    }
  } catch (err) {
    console.error(err);
    $("[data-login-error]").textContent = mensajeError(err);
  }
  mostrar("login");
})();
