/* ============ Roots — lógica de pedidos ============ */
/* La configuración, el menú y las utilidades están en data.js */

// ---- Estado ----
const cart = JSON.parse(localStorage.getItem("roots-cart") || "{}"); // { id: cantidad }
let activeCat = "Todo";

const getMode = () => $('input[name="mode"]:checked').value;

// Precio a cobrar y promoción (de catalogo.js). Si catalogo.js no cargó, se usa el precio de lista.
const precio = (d) => (typeof precioFinal === "function" ? precioFinal(d) : d.price);
const infoPromo = (d) => (typeof promoFor === "function" ? promoFor(d) : { precio: d.price, original: d.price, promo: null });
const cartEntries = () => Object.entries(cart).filter(([id]) => byId(id));

function saveCart() {
  localStorage.setItem("roots-cart", JSON.stringify(cart));
}

function setQty(id, qty) {
  if (qty <= 0) delete cart[id];
  else cart[id] = Math.min(qty, 50);
  saveCart();
  renderMenu();
  renderCart();
}

let toastTimer;
function toast(msg) {
  const el = $("[data-toast]");
  el.textContent = msg;
  el.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), 1800);
}

function qtyControl(id, qty) {
  return `
    <div class="qty">
      <button type="button" data-dec="${id}" aria-label="Quitar uno">−</button>
      <span>${qty}</span>
      <button type="button" data-inc="${id}" aria-label="Agregar uno">+</button>
    </div>`;
}

// ---- Render: pestañas ----
function renderTabs() {
  const cats = ["Todo", ...new Set(MENU.map((d) => d.cat))];
  $("[data-tabs]").innerHTML = cats
    .map((c) => `<button class="tab" role="tab" aria-selected="${c === activeCat}" data-cat="${escapeHTML(c)}">${escapeHTML(c)}</button>`)
    .join("");
}

// ---- Render: menú ----
function renderMenu() {
  const items = activeCat === "Todo" ? MENU : MENU.filter((d) => d.cat === activeCat);
  $("[data-menu]").innerHTML = items
    .map((d) => {
      const qty = cart[d.id] || 0;
      const p = infoPromo(d);
      const precioHTML = p.promo
        ? `<s class="dish__price-old">${money(p.original)}</s> ${money(p.precio)}`
        : money(d.price);
      return `
        <article class="dish${d.img ? " dish--img" : ""}">
          ${d.img ? `<img class="dish__img" src="${escapeHTML(d.img)}" alt="${escapeHTML(d.name)}" loading="lazy" />` : ""}
          ${p.promo ? `<span class="dish__promo">${escapeHTML(p.promo.nombre)}</span>` : ""}
          ${d.tag ? `<span class="dish__tag">${escapeHTML(d.tag)}</span>` : ""}
          <div class="dish__top">
            <h3 class="dish__name">${escapeHTML(d.name)}</h3>
            <span class="dish__price">${precioHTML}</span>
          </div>
          <p class="dish__desc">${escapeHTML(d.desc)}</p>
          <div class="dish__actions">
            ${qty ? qtyControl(d.id, qty) : `<button type="button" class="add" data-inc="${d.id}">Agregar +</button>`}
          </div>
        </article>`;
    })
    .join("");
}

// ---- Render: carrito ----
function totals() {
  const subtotal = cartEntries().reduce((s, [id, q]) => s + precio(byId(id)) * q, 0);
  const fee = getMode() === "delivery" && subtotal > 0 ? CONFIG.deliveryFee : 0;
  return { subtotal, fee, total: subtotal + fee };
}

function renderCart() {
  const entries = cartEntries();
  const count = entries.reduce((s, [, q]) => s + q, 0);
  const { subtotal, fee, total } = totals();

  $$("[data-cart-count]").forEach((el) => (el.textContent = count));
  // "1 platillo" / "2 platillos": ajusta la palabra que sigue al número en la barra del carrito.
  // (Se hace aquí y no en el HTML para que funcione también con los diseños publicados desde el editor.)
  $$("[data-float-cart] [data-cart-count]").forEach((el) => {
    const t = el.nextSibling;
    if (t && t.nodeType === Node.TEXT_NODE) t.textContent = t.textContent.replace(/platillos?/i, count === 1 ? "platillo" : "platillos");
  });
  $("[data-cart-empty]").hidden = count > 0;
  $("[data-cart-totals]").hidden = count === 0;
  $("[data-float-cart]").hidden = count === 0;

  $("[data-cart-list]").innerHTML = entries
    .map(([id, q]) => {
      const d = byId(id);
      return `
        <li class="cart__item">
          <div>
            <div class="cart__item-name">${escapeHTML(d.name)}</div>
            <div class="cart__item-unit">${money(precio(d))} c/u</div>
          </div>
          ${qtyControl(id, q)}
          <div class="cart__item-total">${money(precio(d) * q)}</div>
        </li>`;
    })
    .join("");

  $("[data-subtotal]").textContent = money(subtotal);
  $("[data-delivery-fee]").textContent = money(fee);
  $("[data-delivery-row]").hidden = getMode() !== "delivery";
  $("[data-total]").textContent = money(total);
  $("[data-float-total]").textContent = money(total);
}

// ---- Modo: delivery / local ----
function updateMode() {
  const isDelivery = getMode() === "delivery";
  $("[data-delivery-fields]").hidden = !isDelivery;
  $("[data-local-fields]").hidden = isDelivery;
  $('[name="address"]').required = isDelivery;
  $('[name="time"]').required = !isDelivery;
  renderCart();
}

// ---- Envío del pedido ----
function buildMessage(data, order) {
  const { subtotal, fee, total } = totals();
  const isDelivery = data.mode === "delivery";
  const lines = [
    `Hola Roots! Quiero hacer un pedido 🌱`,
    ``,
    `*Pedido N°:* ${order.id}`,
    `*Modalidad:* ${isDelivery ? "Delivery" : "Comer en el local"}`,
    `*Nombre:* ${data.name}`,
    `*Teléfono:* ${data.phone}`,
  ];
  if (isDelivery) {
    lines.push(`*Dirección:* ${data.address}`, `*Pago:* ${data.payment}`);
  } else {
    lines.push(`*Hora de llegada:* ${data.time}`, `*Personas:* ${data.people}`);
  }
  lines.push(``, `*Pedido:*`);
  cartEntries().forEach(([id, q]) => {
    const d = byId(id);
    const p = infoPromo(d);
    const nota = p.promo ? ` (promo: ${p.promo.nombre})` : "";
    lines.push(`• ${q} x ${d.name} — ${money(p.precio * q)}${nota}`);
  });
  lines.push(``, `Subtotal: ${money(subtotal)}`);
  if (isDelivery) lines.push(`Envío: ${money(fee)}`);
  lines.push(`*Total: ${money(total)}*`);
  if (data.notes.trim()) lines.push(``, `*Notas:* ${data.notes.trim()}`);
  lines.push(``, `Seguimiento del pedido: ${trackingUrl(order)}`);
  return lines.join("\n");
}

function createOrder(data) {
  const isDelivery = data.mode === "delivery";
  const order = {
    id: newOrderId(),
    t: Date.now(),
    m: isDelivery ? "d" : "l",
    n: data.name.trim(),
    // [id, cantidad, precio cobrado, nombre]: el seguimiento muestra lo que se pidió,
    // aunque después cambien el menú o los precios.
    i: cartEntries().map(([id, q]) => [id, q, precio(byId(id)), byId(id).name]),
    f: isDelivery ? CONFIG.deliveryFee : 0,
  };
  if (isDelivery) order.a = data.address.trim();
  else Object.assign(order, { h: data.time, pp: Number(data.people) || 1 });
  return order;
}

// ---- Último pedido (para volver al seguimiento desde la landing) ----
function renderLastOrder() {
  const box = $("[data-last-order]");
  if (!box) return;
  const order = decodeOrder(localStorage.getItem("roots-last-order") || "");
  box.hidden = !order;
  if (!order) return;
  $("[data-last-order-id]").textContent = order.id;
  $("[data-last-order-link]").href = trackingUrl(order);
}

function showOrderSent(order) {
  const panel = $("[data-order-sent]");
  $("[data-order-sent-id]").textContent = order.id;
  $("[data-order-sent-link]").href = trackingUrl(order);
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
}

// ---- Datos del cliente recordados (solo en su propio teléfono/computadora) ----
const CLAVE_CLIENTE = "roots-cliente";
const CAMPOS_CLIENTE = ["name", "phone", "address", "payment"];

function guardarCliente(data) {
  const guardado = {};
  CAMPOS_CLIENTE.forEach((k) => { if (data[k] && String(data[k]).trim()) guardado[k] = String(data[k]).trim(); });
  try { localStorage.setItem(CLAVE_CLIENTE, JSON.stringify(guardado)); } catch (_) {}
}

function completarCliente() {
  const form = $("[data-order-form]");
  let datos = null;
  try { datos = JSON.parse(localStorage.getItem(CLAVE_CLIENTE) || "null"); } catch (_) {}
  if (!form || !datos || !Object.keys(datos).length) return;

  CAMPOS_CLIENTE.forEach((k) => {
    const el = form.elements[k];
    if (el && datos[k]) el.value = datos[k];
  });

  if ($("[data-cliente-aviso]", form)) return;
  const aviso = document.createElement("p");
  aviso.className = "form__hint muted";
  aviso.setAttribute("data-cliente-aviso", "");
  aviso.style.margin = "0 0 .75rem";
  aviso.innerHTML = 'Completamos tus datos del último pedido. <button type="button" class="link-btn" data-cliente-borrar style="background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit">No soy yo / borrar mis datos</button>';
  const fila = $(".form__row", form);
  (fila ? fila.parentNode : form).insertBefore(aviso, fila || form.firstChild);

  $("[data-cliente-borrar]", aviso).addEventListener("click", () => {
    try { localStorage.removeItem(CLAVE_CLIENTE); } catch (_) {}
    ["name", "phone", "address"].forEach((k) => { if (form.elements[k]) form.elements[k].value = ""; });
    if (form.elements.payment) form.elements.payment.selectedIndex = 0;
    aviso.remove();
    toast("Listo, borramos tus datos de este dispositivo.");
  });
}

function handleSubmit(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const error = $("[data-form-error]");
  error.textContent = "";
  $$(".is-invalid", form).forEach((el) => el.classList.remove("is-invalid"));

  if (!Object.keys(cart).length) {
    error.textContent = "Agrega al menos un platillo a tu pedido.";
    return;
  }

  const invalid = $$("input, select, textarea", form).filter(
    (el) => el.required && !el.closest("[hidden]") && !el.value.trim()
  );
  if (invalid.length) {
    invalid.forEach((el) => el.classList.add("is-invalid"));
    invalid[0].focus();
    error.textContent = "Completa los campos marcados.";
    return;
  }

  const data = Object.fromEntries(new FormData(form));
  const order = createOrder(data);
  const url = `https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent(buildMessage(data, order))}`;
  window.open(url, "_blank", "noopener");

  localStorage.setItem("roots-last-order", encodeOrder(order));
  guardarCliente(data);
  renderLastOrder();
  showOrderSent(order);
  toast("¡Pedido listo! Envíalo desde WhatsApp.");
}

// ---- Eventos ----
document.addEventListener("click", (e) => {
  const inc = e.target.closest("[data-inc]");
  const dec = e.target.closest("[data-dec]");
  const tab = e.target.closest("[data-cat]");

  if (inc) {
    const id = inc.dataset.inc;
    const wasEmpty = !cart[id];
    setQty(id, (cart[id] || 0) + 1);
    if (wasEmpty) toast(`${byId(id).name} agregado`);
  }
  if (dec) setQty(dec.dataset.dec, (cart[dec.dataset.dec] || 0) - 1);
  if (tab) {
    activeCat = tab.dataset.cat;
    renderTabs();
    renderMenu();
  }
});

$$('input[name="mode"]').forEach((r) => r.addEventListener("change", updateMode));
$("[data-order-form]").addEventListener("submit", handleSubmit);
$("[data-year]").textContent = new Date().getFullYear();

// ---- Inicio ----
// 1) Se muestra enseguida el menú local (data.js).
renderTabs();
renderMenu();
updateMode();
renderLastOrder();
completarCliente();

// 2) Cuando llega el catálogo de la nube, se actualiza el menú y se limpian del
//    carrito los platos que ya no estén disponibles.
(window.catalogoListo || Promise.resolve("local")).then(() => {
  Object.keys(cart).forEach((id) => { if (!byId(id)) delete cart[id]; });
  saveCart();
  if (activeCat !== "Todo" && !MENU.some((d) => d.cat === activeCat)) activeCat = "Todo";
  renderTabs();
  renderMenu();
  renderCart();
});
