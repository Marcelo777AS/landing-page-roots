/* ============ Roots — Editor visual de la página (GrapesJS) ============ */
/*
   Flujo: editar → Guardar borrador → Vista previa → Publicar (con confirmación).
   Todo se guarda en `versiones_sitio` con pagina = 'landing':
     · 'borrador'  → solo lo ven los administradores (uno por vez)
     · 'publicado' → lo que ven los clientes (lo aplica sitio.js en la página)
     · 'archivo'   → publicaciones anteriores (historial, se pueden restaurar)

   Las piezas del pedido (menú, carrito, formulario…) quedan protegidas: se
   pueden mover con su sección y cambiar de color, pero no borrar ni editar
   por dentro. Antes de guardar se verifica que sigan todas.
*/

const GRAPES_VER = "0.23.9";
const PAGINA = "landing";
const ed = {
  gjs: null,         // instancia de GrapesJS
  borradorId: null,  // fila 'borrador' en versiones_sitio
  tema: null,        // { colores: {...}, fuentes: {...} }
  sucio: false,      // cambios sin guardar
  guardando: false,
  autoTimer: null,
  cargandoLib: null,
};

/* ---------- Carga de la librería (solo al abrir el editor) ---------- */
function cargarGrapes() {
  if (window.grapesjs && window.GRAPES_ES) return Promise.resolve();
  if (ed.cargandoLib) return ed.cargandoLib;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `https://unpkg.com/grapesjs@${GRAPES_VER}/dist/css/grapes.min.css`;
  document.head.appendChild(css);
  const js = (src) => new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => mal(new Error("No se pudo cargar el editor. Revisa tu internet."));
    document.head.appendChild(s);
  });
  ed.cargandoLib = Promise.all([js(`https://unpkg.com/grapesjs@${GRAPES_VER}/dist/grapes.min.js`), js("/admin/grapes-es.js")])
    .catch((e) => { ed.cargandoLib = null; throw e; });
  return ed.cargandoLib;
}

/* ---------- Contenido: borrador, publicado u original ---------- */
async function leerVersion(estado) {
  return q(sb.from("versiones_sitio").select("id, contenido, creado_en, publicado_en")
    .eq("pagina", PAGINA).eq("estado", estado).order("id", { ascending: false }).limit(1).maybeSingle());
}

// La página original (index.html) como punto de partida
async function contenidoOriginal() {
  const res = await fetch("/index.html", { cache: "no-store" });
  if (!res.ok) throw new Error("No se pudo leer la página original");
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  doc.body.querySelectorAll("script").forEach((s) => s.remove());
  // Quita comentarios
  const it = doc.createNodeIterator(doc.body, NodeFilter.SHOW_COMMENT);
  const coms = []; let n; while ((n = it.nextNode())) coms.push(n);
  coms.forEach((c) => c.remove());
  normalizarRutas(doc.body);
  return { html: doc.body.innerHTML.trim(), css: "", tema: null };
}

// "logo.jpg" → "/logo.jpg" (así funciona igual en el editor y en la página)
function normalizarRutas(raiz) {
  raiz.querySelectorAll("[src], [href]").forEach((el) => {
    for (const at of ["src", "href"]) {
      const v = el.getAttribute(at);
      if (v && !/^([a-z]+:|\/|#|\?)/i.test(v)) el.setAttribute(at, "/" + v);
    }
  });
}

/* ---------- Protección de las piezas del pedido ---------- */
const BLOQUEADO = { removable: false, draggable: false, copyable: false, editable: false, droppable: false };

function proteger(gjs) {
  const wrapper = gjs.getWrapper();
  const protegidos = new Set();
  for (const { sel } of SitioRoots.PROTEGIDOS) {
    wrapper.find(sel).forEach((c) => {
      protegidos.add(c);
      c.set({ ...BLOQUEADO, selectable: true, hoverable: true, stylable: true });
      // Interior: no se puede seleccionar ni tocar
      c.onAll((hijo) => { if (hijo !== c) hijo.set({ ...BLOQUEADO, selectable: false, hoverable: false, layerable: false }); });
      // Contenedores: no se pueden borrar ni duplicar (se borraría el pedido)
      let p = c.parent();
      while (p && p !== wrapper) { p.set({ removable: false, copyable: false }); p = p.parent(); }
    });
  }
  // Las secciones principales y sus ids se conservan (los usan los botones del menú de arriba)
  wrapper.find("main > section, header.nav, footer.footer").forEach((s) => s.set({ copyable: false }));
  return protegidos.size;
}

function cssLienzo() {
  const marcas = SitioRoots.PROTEGIDOS.filter((p) => p.txt).map(({ sel, txt }) => `
    ${sel} { outline: 2px dashed rgba(203,113,105,.75) !important; outline-offset: 4px; }
    ${sel === ".nav .btn" ? "" : `${sel}::before { content: "${txt}"; display: block; grid-column: 1 / -1; flex-basis: 100%;
      margin: 0 0 .6rem; padding: .45rem .7rem; border-radius: 8px; background: rgba(203,113,105,.15);
      color: #f0b0a8; font: 600 12px/1.3 Inter, system-ui, sans-serif; }`}`).join("");
  return `${marcas}
    [data-menu]:empty, [data-tabs]:empty { min-height: 3rem; }
    html { scroll-behavior: auto; }`;
}

/* ---------- Bloques para agregar ---------- */
function bloques() {
  const ph = "/hero.svg";
  return [
    { id: "sec-texto", label: "📝 Sección de texto", category: "Secciones", content: `
      <section class="section"><div class="container">
        <p class="eyebrow">Etiqueta</p>
        <h2>Título de la sección</h2>
        <p class="muted" style="max-width:60ch;margin-top:1rem">Escribe aquí el texto de esta sección. Haz doble clic para editarlo.</p>
      </div></section>` },
    { id: "sec-texto-foto", label: "🖼️ Texto + foto", category: "Secciones", content: `
      <section class="section section--alt"><div class="container" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:2.5rem;align-items:center">
        <div><p class="eyebrow">Nuestra historia</p><h2>Una cocina con raíces.</h2>
          <p class="muted" style="margin-top:1rem">Cuenta aquí quiénes son, de dónde vienen sus recetas y qué los hace especiales.</p>
          <a href="#menu" class="btn" style="margin-top:1.5rem">Ver el menú</a></div>
        <img src="${ph}" alt="" style="width:100%;border-radius:14px;aspect-ratio:4/3;object-fit:cover" />
      </div></section>` },
    { id: "sec-galeria", label: "📷 Galería de 3 fotos", category: "Secciones", content: `
      <section class="section"><div class="container">
        <p class="eyebrow">Galería</p><h2>Así se ve en la mesa.</h2>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem;margin-top:2rem">
          <img src="${ph}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:14px" />
          <img src="${ph}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:14px" />
          <img src="${ph}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:14px" />
        </div>
      </div></section>` },
    { id: "sec-cita", label: "💬 Opinión de cliente", category: "Secciones", content: `
      <section class="section section--alt"><div class="container" style="text-align:center;max-width:46rem">
        <p style="font-family:var(--serif);font-size:1.6rem;line-height:1.35">“Las mejores empanadas de Salta. Volvemos cada semana.”</p>
        <p class="muted" style="margin-top:1rem">— Nombre del cliente</p>
      </div></section>` },
    { id: "el-titulo", label: "🔠 Título", category: "Elementos", content: `<h2>Nuevo título</h2>` },
    { id: "el-parrafo", label: "¶ Párrafo", category: "Elementos", content: `<p>Nuevo párrafo. Haz doble clic para escribir.</p>` },
    { id: "el-boton", label: "🔘 Botón", category: "Elementos", content: `<a href="#pedido" class="btn">Pedir ahora</a>` },
    { id: "el-imagen", label: "🖼️ Imagen", category: "Elementos", activate: true, select: true,
      content: { type: "image", attributes: { alt: "" }, style: { width: "100%", "border-radius": "14px" } } },
    { id: "el-espacio", label: "↕️ Espacio", category: "Elementos", content: `<div style="height:3rem"></div>` },
  ];
}

/* ---------- Vista ---------- */
async function vistaEditor(el) {
  document.body.classList.add("modo-editor");
  el.innerHTML = `
    <div class="ed">
      <div class="ed__bar">
        <span class="ed__estado" data-ed-estado>Cargando el editor…</span>
        <div class="ed__grupo">
          <button type="button" class="icon-btn" data-ed-deshacer title="Deshacer" aria-label="Deshacer">↶</button>
          <button type="button" class="icon-btn" data-ed-rehacer title="Rehacer" aria-label="Rehacer">↷</button>
          <button type="button" class="btn btn--ghost btn--small" data-ed-tema>🎨 Colores y fuentes</button>
        </div>
        <div class="ed__grupo">
          <button type="button" class="btn btn--ghost btn--small" data-ed-mas>⋯ Más</button>
          <button type="button" class="btn btn--ghost btn--small" data-ed-guardar>Guardar borrador</button>
          <button type="button" class="btn btn--ghost btn--small" data-ed-preview>Vista previa ↗</button>
          <button type="button" class="btn btn--small" data-ed-publicar>Publicar</button>
        </div>
      </div>
      <p class="notice ed__aviso-movil">El editor se usa mejor en una computadora o tablet. En el celular puedes revisar, guardar y publicar.</p>
      <p class="notice ed__ayuda">💡 <strong>Doble clic</strong> en un texto para escribir · <strong>doble clic</strong> en una foto para cambiarla · arrastra secciones desde <strong>➕ Bloques</strong> (arriba a la derecha) · lo que tiene <strong>🔒</strong> está protegido.</p>
      <div class="ed__lienzo"><div id="gjs"></div></div>
    </div>`;

  const estado = el.querySelector("[data-ed-estado]");
  try {
    await cargarGrapes();
    // Contenido inicial: borrador → publicado → página original
    const [borr, publ] = await Promise.all([leerVersion("borrador"), leerVersion("publicado")]);
    let contenido;
    if (borr) { ed.borradorId = borr.id; contenido = borr.contenido; }
    else { ed.borradorId = null; contenido = publ ? publ.contenido : await contenidoOriginal(); }
    if (!el.isConnected) return; // cambiaste de sección mientras cargaba
    await montar(el, contenido);
    ed.sucio = false;
    pintarEstado(borr ? `Borrador guardado · ${fecha(borr.creado_en)}` : publ ? "Mostrando la versión publicada" : "Mostrando la página original");
  } catch (err) {
    console.error(err);
    estado.textContent = "⚠️ " + mensajeError(err);
    return;
  }

  el.querySelector("[data-ed-deshacer]").addEventListener("click", () => ed.gjs.UndoManager.undo());
  el.querySelector("[data-ed-rehacer]").addEventListener("click", () => ed.gjs.UndoManager.redo());
  el.querySelector("[data-ed-tema]").addEventListener("click", abrirTema);
  el.querySelector("[data-ed-guardar]").addEventListener("click", (e) => guardarBorrador(e.currentTarget));
  el.querySelector("[data-ed-preview]").addEventListener("click", vistaPrevia);
  el.querySelector("[data-ed-publicar]").addEventListener("click", publicarDiseno);
  el.querySelector("[data-ed-mas]").addEventListener("click", menuMas);
}

async function montar(el, contenido) {
  destruirEditor();
  ed.tema = contenido.tema ? JSON.parse(JSON.stringify(contenido.tema)) : null;
  const assets = (await cargarImagenes().catch(() => [])).map((i) => i.url);

  const gjs = grapesjs.init({
    container: el.querySelector("#gjs"),
    height: "100%",
    width: "auto",
    fromElement: false,
    components: contenido.html,
    style: contenido.css || "",
    storageManager: false,
    undoManager: { trackSelection: false },
    i18n: { locale: "es", detectLocale: false, localeFallback: "es", messages: { es: window.GRAPES_ES } },
    canvas: {
      styles: [
        "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600&display=swap",
        "/styles.css",
      ],
    },
    protectedCss: "",
    deviceManager: {
      devices: [
        { id: "escritorio", name: "Computadora", width: "" },
        { id: "tablet", name: "Tablet", width: "768px", widthMedia: "992px" },
        { id: "celular", name: "Celular", width: "375px", widthMedia: "480px" },
      ],
    },
    assetManager: {
      assets,
      autoAdd: true,
      uploadFile: async (e) => {
        const files = [...((e.dataTransfer || e.target).files || [])];
        const urls = await accion(null, () => subirImagenes(files), files.length > 1 ? "Fotos subidas" : "Foto subida");
        if (urls) gjs.AssetManager.add(urls);
      },
    },
    blockManager: { blocks: bloques() },
    selectorManager: { componentFirst: true },
  });
  ed.gjs = gjs;
  window.editorRoots = gjs; // para depurar

  // Botones de GrapesJS: sin "ver código" ni importar; con textos en español
  gjs.Panels.removeButton("options", "export-template");
  const titulos = { "sw-visibility": "Mostrar bordes", preview: "Vista rápida", fullscreen: "Pantalla completa",
    "open-sm": "🎨 Estilo", "open-tm": "⚙️ Ajustes", "open-layers": "☰ Capas", "open-blocks": "➕ Bloques" };
  for (const [id, t] of Object.entries(titulos)) {
    const b = gjs.Panels.getButton("options", id) || gjs.Panels.getButton("views", id);
    if (b) b.set("attributes", { title: t });
  }

  await new Promise((ok) => (typeof gjs.onReady === "function" ? gjs.onReady(ok) : gjs.on("load", ok)));

  proteger(gjs);
  // Marcas 🔒: van directo al lienzo, nunca al contenido que se guarda
  const cdoc = gjs.Canvas.getDocument();
  const marcas = cdoc.createElement("style");
  marcas.textContent = cssLienzo();
  cdoc.head.appendChild(marcas);
  SitioRoots.aplicarTema(cdoc, ed.tema);
  gjs.UndoManager.clear();
  // Abre directamente los bloques, que es lo más útil
  gjs.Panels.getButton("views", "open-blocks")?.set("active", true);

  // Solo cuenta como cambio si GrapesJS registró una edición real (no al terminar de cargar)
  gjs.clearDirtyCount();
  // (al terminar de cargar, GrapesJS avisa un "cambio" sin nada que deshacer: ese se ignora)
  gjs.on("update", () => { if (gjs.getDirtyCount() > 0 && gjs.UndoManager.hasUndo()) marcarSucio(); });
  gjs.on("component:remove", (c) => {
    const id = c.getAttributes && c.getAttributes().id;
    if (id && gjs.getWrapper().find(`a[href="#${id}"]`).length) {
      toast(`Ojo: el menú de arriba tenía un botón que llevaba a esta sección (#${id}). Puedes deshacer con ↶.`, true);
    }
  });
}

function destruirEditor() {
  clearTimeout(ed.autoTimer);
  // Al cerrar, GrapesJS "quita" todos los elementos: se apagan los avisos para que no salten
  if (ed.gjs) { try { ed.gjs.off(); ed.gjs.destroy(); } catch (e) { console.warn(e); } }
  ed.gjs = null;
}

function marcarSucio() {
  ed.sucio = true;
  pintarEstado("● Cambios sin guardar");
  // Guardado automático del borrador (los clientes no lo ven) 20 s después del último cambio
  clearTimeout(ed.autoTimer);
  ed.autoTimer = setTimeout(() => { if (ed.sucio) guardarBorrador(null, true); }, 20000);
}

function pintarEstado(txt) {
  const e = $("[data-ed-estado]");
  if (e) { e.textContent = txt; e.classList.toggle("is-sucio", ed.sucio); }
}

/* ---------- Exportar y validar ---------- */
function exportar() {
  const gjs = ed.gjs;
  const doc = new DOMParser().parseFromString(`<body>${gjs.getHtml()}</body>`, "text/html");
  // getHtml puede traer su propio <body>; nos quedamos con el interior
  const cuerpo = doc.body.children.length === 1 && doc.body.firstElementChild.tagName === "BODY" ? doc.body.firstElementChild : doc.body;
  cuerpo.querySelectorAll("style").forEach((s) => s.remove()); // marcas 🔒 del editor
  SitioRoots.limpiar(cuerpo);
  const html = cuerpo.innerHTML.trim();
  const css = gjs.getCss({ avoidProtected: true, keepUnusedStyles: false }) || "";
  const faltan = SitioRoots.faltantes(cuerpo);
  const ids = new Set([...cuerpo.querySelectorAll("[id]")].map((x) => x.id));
  const rotos = [...new Set([...cuerpo.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href").slice(1)).filter((id) => id && !ids.has(id)))];
  return { contenido: { html, css, tema: ed.tema, base: "index.html", version: 1 }, faltan, rotos };
}

async function guardarBorrador(btn, auto = false) {
  if (!ed.gjs || ed.guardando) return false;
  const { contenido, faltan } = exportar();
  if (faltan.length) {
    toast("No se puede guardar: falta una pieza del pedido. Usa ↶ Deshacer.", true);
    console.warn("Faltan:", faltan);
    return false;
  }
  ed.guardando = true;
  const ok = await accion(btn, async () => {
    if (ed.borradorId) {
      const filas = await q(sb.from("versiones_sitio").update({ contenido, creado_en: new Date().toISOString() })
        .eq("id", ed.borradorId).eq("estado", "borrador").select("id"));
      if (filas.length) return true;
    }
    const [fila] = await q(sb.from("versiones_sitio")
      .insert({ pagina: PAGINA, estado: "borrador", contenido, creado_por: state.user.id }).select("id"));
    ed.borradorId = fila.id;
    return true;
  }, auto ? null : "Borrador guardado. Los clientes todavía no lo ven.");
  ed.guardando = false;
  if (ok) {
    ed.sucio = false;
    ed.gjs?.clearDirtyCount();
    pintarEstado(`${auto ? "Guardado automático" : "Borrador guardado"} · ${fecha(new Date().toISOString())}`);
  }
  return !!ok;
}

async function vistaPrevia() {
  const w = window.open("about:blank", "_blank");
  if (ed.sucio && !(await guardarBorrador(null))) { w && w.close(); return; }
  if (!ed.borradorId) { w && w.close(); toast("No hay cambios: la página se ve igual que la publicada."); return; }
  if (w) w.location = "/index.html?borrador=1";
}

async function publicarDiseno() {
  if (ed.sucio && !(await guardarBorrador(null))) return;
  if (!ed.borradorId) { toast("No hay cambios para publicar."); return; }
  const { rotos } = exportar();
  const si = await confirmar(
    "Los clientes van a ver <strong>este diseño</strong> desde ahora." +
    `<br><br><a href="/index.html?borrador=1" target="_blank" rel="noopener">Ver la vista previa antes de publicar ↗</a>` +
    (rotos.length ? `<br><br>⚠️ Hay botones que llevan a secciones que ya no existen: <strong>${rotos.map((r) => "#" + h(r)).join(", ")}</strong>.` : "") +
    "<br><br>La versión anterior queda en el historial, por si quieres volver a ella.",
    { ok: "Publicar ahora" });
  if (!si) return;
  const ok = await accion($("[data-ed-publicar]"), async () => {
    await q(sb.rpc("publicar_version", { p_id: ed.borradorId }));
    return true;
  }, "¡Diseño publicado! Los clientes ya lo ven.");
  if (ok) {
    ed.borradorId = null;
    ed.sucio = false;
    pintarEstado(`Publicado · ${fecha(new Date().toISOString())}`);
  }
}

/* ---------- Colores y fuentes ---------- */
function abrirTema() {
  const t = ed.tema || { colores: {}, fuentes: {} };
  const color = (v, def) => (t.colores && t.colores[v]) || def;
  const opt = (lista, sel, def) => lista.map((f) => `<option ${(sel || def) === f ? "selected" : ""}>${f}</option>`).join("");
  const body = abrirModal("Colores y fuentes", `
    <form class="form" data-form-tema>
      <p class="small muted">Se aplican a toda la página. Los ves en el lienzo al instante.</p>
      <div class="tema-grid">
        ${SitioRoots.COLORES.map(({ v, n, def }) => `
          <label class="tema-color"><input type="color" name="${v}" value="${color(v, def)}" /><span>${n}</span></label>`).join("")}
      </div>
      <div class="form-row">
        <label class="field"><span>Fuente de títulos</span><select name="titulos">${opt(SitioRoots.FUENTES_TITULO, t.fuentes?.titulos, "Fraunces")}</select></label>
        <label class="field"><span>Fuente de textos</span><select name="texto">${opt(SitioRoots.FUENTES_TEXTO, t.fuentes?.texto, "Inter")}</select></label>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn--ghost" data-tema-reset>Volver a los originales</button>
        <button type="submit" class="btn">Listo</button>
      </div>
    </form>`);
  const f = body.querySelector("[data-form-tema]");
  const leer = () => {
    const colores = {};
    SitioRoots.COLORES.forEach(({ v, def }) => { const c = f.elements[v].value.toLowerCase(); if (c !== def) colores[v] = c; });
    const fuentes = {};
    if (f.titulos.value !== "Fraunces") fuentes.titulos = f.titulos.value;
    if (f.texto.value !== "Inter") fuentes.texto = f.texto.value;
    return Object.keys(colores).length || Object.keys(fuentes).length ? { colores, fuentes } : null;
  };
  const aplicar = () => {
    ed.tema = leer();
    SitioRoots.aplicarTema(ed.gjs.Canvas.getDocument(), ed.tema);
    marcarSucio();
  };
  f.addEventListener("input", aplicar);
  f.addEventListener("change", aplicar);
  body.querySelector("[data-tema-reset]").addEventListener("click", () => {
    SitioRoots.COLORES.forEach(({ v, def }) => (f.elements[v].value = def));
    f.titulos.value = "Fraunces"; f.texto.value = "Inter";
    aplicar();
  });
  f.addEventListener("submit", (e) => { e.preventDefault(); cerrarModal(); });
}

/* ---------- Más: historial, descartar, original ---------- */
async function menuMas() {
  const versiones = await accion(null, () => q(sb.from("versiones_sitio")
    .select("id, estado, nota, publicado_en, creado_en")
    .eq("pagina", PAGINA).in("estado", ["publicado", "archivo"])
    .order("id", { ascending: false }).limit(20)));
  if (!versiones) return;

  const body = abrirModal("Historial y opciones", `
    <div class="form">
      ${ed.borradorId ? `<button type="button" class="btn btn--ghost" data-descartar>🗑️ Descartar el borrador (volver a lo publicado)</button>` : ""}
      <button type="button" class="btn btn--ghost" data-original>↺ Empezar desde el diseño original de la página</button>
      <h3 style="font-size:1rem;margin-top:.5rem">Publicaciones anteriores</h3>
      <ul class="list">
        ${versiones.map((v) => `
          <li class="row row--simple">
            <div class="row__main">
              <div class="row__title">${fecha(v.publicado_en || v.creado_en)} ${v.estado === "publicado" ? `<span class="badge badge--ok">La ven los clientes</span>` : ""}</div>
            </div>
            <div class="row__actions"><button type="button" class="btn btn--ghost btn--small" data-restaurar="${v.id}">Abrir en el editor</button></div>
          </li>`).join("") || `<li class="empty">Todavía no publicaste ningún diseño.</li>`}
      </ul>
      <p class="small muted">Abrir una versión la carga como <strong>borrador</strong>: los clientes no ven nada hasta que toques Publicar.</p>
    </div>`, { wide: true });

  const cargarComoBorrador = async (contenido, msg) => {
    cerrarModal();
    const vista = $("[data-view]");
    await accion(null, async () => {
      await montar(vista, contenido);
      ed.sucio = true;
      await guardarBorrador(null, true);
    });
    toast(msg);
  };

  body.querySelector("[data-descartar]")?.addEventListener("click", async () => {
    const si = await confirmar("Se borra el borrador y el editor vuelve a mostrar lo que ven los clientes.", { ok: "Descartar", peligro: true });
    if (!si) return;
    const ok = await accion(null, async () => {
      await q(sb.from("versiones_sitio").delete().eq("id", ed.borradorId).eq("estado", "borrador"));
      return true;
    }, "Borrador descartado");
    if (ok) { ed.borradorId = null; ed.sucio = false; render(); }
  });

  body.querySelector("[data-original]").addEventListener("click", async () => {
    const si = await confirmar("El editor va a mostrar la página original de Roots, sin los cambios del editor. Se guarda como borrador: los clientes no ven nada hasta que publiques.", { ok: "Usar el original" });
    if (!si) return;
    const c = await accion(null, () => contenidoOriginal());
    if (c) await cargarComoBorrador(c, "Diseño original cargado como borrador");
  });

  body.querySelector(".list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-restaurar]");
    if (!b) return;
    const si = await confirmar("Esa versión se va a abrir en el editor como borrador." + (ed.borradorId || ed.sucio ? "<br><br>⚠️ Reemplaza el borrador que tienes ahora." : ""), { ok: "Abrir" });
    if (!si) return;
    const fila = await accion(null, () => q(sb.from("versiones_sitio").select("contenido").eq("id", b.dataset.restaurar).single()));
    if (fila) await cargarComoBorrador(fila.contenido, "Versión cargada como borrador. Revisa y toca Publicar.");
  });
}

/* ---------- Salir del editor ---------- */
// Lo llama el panel al cambiar de sección: guarda el borrador si quedó algo pendiente
function salirEditor() {
  document.body.classList.remove("modo-editor");
  clearTimeout(ed.autoTimer);
  if (ed.gjs && ed.sucio) {
    const g = ed.gjs;
    guardarBorrador(null, true)
      .then((ok) => ok && toast("Guardé tu borrador del editor"))
      .finally(() => {
        if (ed.gjs === g) destruirEditor();
        else { try { g.off(); g.destroy(); } catch {} }
      });
  } else destruirEditor();
}

window.addEventListener("beforeunload", (e) => {
  if (ed.gjs && ed.sucio) { e.preventDefault(); e.returnValue = ""; }
});
