/* ============ Roots — diseño de la página desde el editor visual ============ */
/*
   Si hay una versión de la página PUBLICADA desde el editor visual del panel,
   la aplica antes de que arranque la lógica de pedidos (script.js).

   Red de seguridad: si la nube no responde a tiempo, o la versión guardada no
   tiene todas las piezas que necesita el pedido, se usa la página original
   (index.html) tal cual. Los pedidos nunca dependen del editor.

   También lo usa el panel (con window.SITIO_SIN_CARGA = true) para compartir
   las mismas reglas: piezas protegidas, validación, tema y limpieza.
*/
(function () {
  // Piezas que necesita script.js para que el pedido funcione
  const REQUERIDOS = [
    "[data-cart-count]", "[data-cart-empty]", "[data-cart-list]", "[data-cart-totals]",
    "[data-delivery-fee]", "[data-delivery-fields]", "[data-delivery-row]", "[data-float-cart]",
    "[data-float-total]", "[data-form-error]", "[data-last-order-id]", "[data-last-order-link]",
    "[data-last-order]", "[data-local-fields]", "[data-menu]", "[data-order-form]",
    "[data-order-sent-id]", "[data-order-sent-link]", "[data-order-sent]", "[data-subtotal]",
    "[data-tabs]", "[data-toast]", "[data-total]", "[data-year]",
  ];

  // Bloques protegidos en el editor (se pueden mover y colorear, no romper por dentro)
  const PROTEGIDOS = [
    { sel: "[data-tabs]", txt: "🔒 Pestañas del menú · se arman solas" },
    { sel: "[data-menu]", txt: "🔒 Menú · se edita en Productos" },
    { sel: "[data-cart]", txt: "🔒 Carrito · se calcula solo" },
    { sel: "[data-order-form]", txt: "🔒 Formulario de pedido · arma el mensaje de WhatsApp" },
    { sel: "[data-last-order]", txt: "🔒 Último pedido del cliente" },
    { sel: "[data-float-cart]", txt: "🔒 Barra del carrito (celular)" },
    { sel: "[data-toast]", txt: "🔒 Avisos" },
    { sel: ".nav .btn", txt: "🔒 Botón Pedir ahora con carrito" },
    { sel: "[data-year]", txt: "" },
  ];

  const FUENTES_TITULO = ["Fraunces", "Playfair Display", "Lora", "Merriweather", "DM Serif Display"];
  const FUENTES_TEXTO = ["Inter", "Poppins", "Montserrat", "Nunito", "Open Sans", "Lato"];
  const COLORES = [
    { v: "--c1", n: "Fondo", def: "#170000" },
    { v: "--c2", n: "Fondo alternativo", def: "#350a06" },
    { v: "--c3", n: "Líneas y bordes", def: "#56070c" },
    { v: "--c4", n: "Botones", def: "#8f3d38" },
    { v: "--c5", n: "Acento", def: "#cb7169" },
    { v: "--ink", n: "Texto", def: "#f6e7e3" },
    { v: "--muted", n: "Texto suave", def: "#d6a39c" },
  ];

  const esColor = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);

  function cssTema(tema) {
    if (!tema) return "";
    const decl = [];
    for (const { v } of COLORES) {
      const c = tema.colores && tema.colores[v];
      if (esColor(c)) decl.push(`${v}:${c}`);
    }
    const ft = tema.fuentes || {};
    if (FUENTES_TITULO.includes(ft.titulos)) decl.push(`--serif:"${ft.titulos}",Georgia,serif`);
    if (FUENTES_TEXTO.includes(ft.texto)) decl.push(`--sans:"${ft.texto}",system-ui,sans-serif`);
    return decl.length ? `:root{${decl.join(";")}}` : "";
  }

  function urlFuentes(tema) {
    const ft = (tema && tema.fuentes) || {};
    const fams = [];
    if (FUENTES_TITULO.includes(ft.titulos) && ft.titulos !== "Fraunces") fams.push(`family=${ft.titulos.replace(/ /g, "+")}:wght@400;600`);
    if (FUENTES_TEXTO.includes(ft.texto) && ft.texto !== "Inter") fams.push(`family=${ft.texto.replace(/ /g, "+")}:wght@400;500;600`);
    return fams.length ? `https://fonts.googleapis.com/css2?${fams.join("&")}&display=swap` : "";
  }

  // Aplica el tema en un documento (la página o el lienzo del editor)
  function aplicarTema(doc, tema) {
    let st = doc.getElementById("sitio-tema");
    if (!st) { st = doc.createElement("style"); st.id = "sitio-tema"; doc.head.appendChild(st); }
    st.textContent = cssTema(tema);
    const url = urlFuentes(tema);
    let ln = doc.getElementById("sitio-fuentes");
    if (url) {
      if (!ln) { ln = doc.createElement("link"); ln.id = "sitio-fuentes"; ln.rel = "stylesheet"; doc.head.appendChild(ln); }
      if (ln.href !== url) ln.href = url;
    } else if (ln) ln.remove();
  }

  // Quita scripts, eventos "on…" y enlaces javascript: (seguridad)
  function limpiar(raiz) {
    raiz.querySelectorAll("script, iframe, object, embed").forEach((n) => n.remove());
    raiz.querySelectorAll("*").forEach((el) => {
      for (const a of [...el.attributes]) {
        if (/^on/i.test(a.name)) el.removeAttribute(a.name);
        if (/^(href|src|action|formaction)$/i.test(a.name) && /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
      }
    });
    return raiz;
  }

  // ¿Tiene todas las piezas del pedido? Devuelve la lista de las que faltan
  function faltantes(raiz) {
    return REQUERIDOS.filter((s) => !raiz.querySelector(s));
  }

  function contenidoValido(c) {
    if (!c || typeof c.html !== "string" || c.html.length < 200) return null;
    const doc = new DOMParser().parseFromString(`<body>${c.html}</body>`, "text/html");
    limpiar(doc.body);
    if (faltantes(doc.body).length) return null;
    return doc.body;
  }

  window.SitioRoots = { REQUERIDOS, PROTEGIDOS, COLORES, FUENTES_TITULO, FUENTES_TEXTO, cssTema, aplicarTema, limpiar, faltantes, contenidoValido };

  if (window.SITIO_SIN_CARGA) return;

  /* ---------------- Carga en la página ---------------- */
  const BORRADOR = new URLSearchParams(location.search).has("borrador");
  const CACHE = "roots-sitio-publicado";

  function cargarScriptPedido() {
    if (window.ROOTS_PEDIDO_CARGADO) return; // ya lo cargó la red de seguridad
    window.ROOTS_PEDIDO_CARGADO = true;
    const s = document.createElement("script");
    s.src = "script.js";
    document.body.appendChild(s);
  }

  function mostrar() {
    document.documentElement.classList.remove("sitio-cargando");
  }

  async function pedir(path, token) {
    const { url, key } = CONFIG.supabase;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    try {
      const res = await fetch(`${url}/rest/v1/${path}`, {
        headers: { apikey: key, Authorization: `Bearer ${token || key}` },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`Supabase respondió ${res.status}`);
      return await res.json();
    } finally { clearTimeout(t); }
  }

  async function obtener() {
    if (BORRADOR && typeof tokenAdmin === "function" && tokenAdmin()) {
      try {
        const f = await pedir("versiones_sitio?select=id,contenido&pagina=eq.landing&estado=eq.borrador&order=id.desc&limit=1", tokenAdmin());
        if (f[0]) return f[0];
      } catch (e) { console.warn("Roots: no se pudo leer el borrador del diseño —", e.message); }
    }
    const f = await pedir("versiones_sitio?select=id,contenido&pagina=eq.landing&estado=eq.publicado&limit=1");
    if (!BORRADOR) {
      try { f[0] ? localStorage.setItem(CACHE, JSON.stringify(f[0])) : localStorage.removeItem(CACHE); } catch {}
    }
    return f[0] || null;
  }

  function aplicar(v) {
    const cuerpo = contenidoValido(v.contenido);
    if (!cuerpo) { console.warn("Roots: la versión del editor no es válida; se usa la página original"); return false; }
    // Reemplaza el contenido de la página, conservando los scripts y avisos ya cargados
    const conservar = (n) => n.tagName === "SCRIPT" || (n.hasAttribute && n.hasAttribute("data-aviso-borrador"));
    const primerScript = [...document.body.children].find((n) => n.tagName === "SCRIPT");
    [...document.body.childNodes].forEach((n) => { if (!(n.nodeType === 1 && conservar(n))) n.remove(); });
    const frag = document.createDocumentFragment();
    [...cuerpo.childNodes].forEach((n) => frag.appendChild(document.importNode(n, true)));
    document.body.insertBefore(frag, primerScript || null);
    let st = document.getElementById("sitio-css");
    if (!st) { st = document.createElement("style"); st.id = "sitio-css"; document.head.appendChild(st); }
    st.textContent = typeof v.contenido.css === "string" ? v.contenido.css.replace(/<\/?style/gi, "") : "";
    aplicarTema(document, v.contenido.tema);
    return true;
  }

  (async function iniciar() {
    let v = null;
    try {
      v = await obtener();
    } catch (e) {
      console.warn("Roots: diseño desde la nube no disponible —", e.message);
      try { v = JSON.parse(localStorage.getItem(CACHE) || "null"); } catch {}
    }
    try {
      if (v) aplicar(v);
    } catch (e) {
      console.error("Roots: error al aplicar el diseño; se usa la página original", e);
    }
    mostrar();
    cargarScriptPedido();
  })();
})();
