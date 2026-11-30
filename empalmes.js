/* Empalmes CGE y Chilquinta · Ruta de la Fruta
   Consulta de los empalmes eléctricos (ubicación, medidor, N° de cliente, tarifa, potencia y estado) para trámites.
   Solo lectura. El administrador lo abre desde el menú "Empalmes"; los técnicos lo ven como una sección desplegable.
   Se carga con <script src="empalmes.js"></script> después de app.js. */
(function(){
"use strict";

const CLAVE_TOKEN = "ot_r66_token";
const TIPOS = ["Iluminación", "PMV", "SOS", "Los Culenes", "Shelter", "CCTV", "ASAE"];

/* ---------- lógica (no depende de la página) ---------- */
function sinTildes(t){ return String(t == null ? "" : t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
function digitos(t){ return String(t == null ? "" : t).replace(/\D/g, ""); }
function kwTxt(n){ return n == null ? "Sin dato" : Number(n).toLocaleString("es-CL", {maximumFractionDigits:2}) + " kW"; }
function conectado(e){ return /^conectado$/i.test(String(e.estado || "").trim()); }
function pendiente(e){ return !e.cliente || !conectado(e); }
// Todas las palabras deben aparecer. Los números se comparan solo por sus dígitos: "107840" encuentra "107.840" y "107+840".
function coincide(e, consulta){
  const pals = sinTildes(consulta).split(/\s+/).filter(Boolean);
  if (!pals.length) return true;
  const texto = sinTildes([e.compania, e.tarifa, e.ubicacion, e.descripcion, e.tipo, e.medidor, e.cliente, e.estado].join(" "));
  const nums = [e.ubicacion, e.descripcion, e.medidor, e.cliente].map(digitos);
  return pals.every(p => texto.includes(p) || (/^\d[\d.+,]*$/.test(p) && digitos(p).length >= 2 && nums.some(n => n.includes(digitos(p)))));
}
function filtrar(lista, f){
  return (lista || []).filter(e => (!f.compania || e.compania === f.compania) && (!f.tipo || e.tipo === f.tipo) &&
    (!f.pendientes || pendiente(e)) && coincide(e, f.q || ""));
}
function resumen(lista){
  const sinCliente = lista.filter(e => !e.cliente).length, noConectados = lista.filter(e => !conectado(e)).length;
  const kw = lista.reduce((a, e) => a + (e.potencia_kw != null ? Number(e.potencia_kw) : 0), 0);
  return {total:lista.length, sinCliente, noConectados, kw};
}

if (typeof document === "undefined"){          // para las pruebas fuera del navegador
  module.exports = {coincide, filtrar, resumen, pendiente};
  return;
}

/* ---------- página ---------- */
const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids){
  const e = document.createElement(tag);
  for (const k in (attrs || {})){
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()){
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}

let sb = null, datos = null, ui = null, sec = null, btn = null, cargando = false, rol = "";

function leerToken(){ try { return localStorage.getItem(CLAVE_TOKEN); } catch(e){ return null; } }
async function traer(){
  const cfg = window.OT_CONFIG || {}, token = leerToken();
  if (!token) throw new Error("Tu sesión venció. Vuelve a ingresar.");
  if (!cfg.url || !cfg.key || !window.supabase) throw new Error("No se pudo conectar con la base de datos.");
  if (!sb) sb = window.supabase.createClient(cfg.url, cfg.key, {auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
  let res;
  try { res = await sb.rpc("ot_empalmes_listar", {p_token:token}); }
  catch (e){ throw new Error("No hay conexión. Revisa tu internet e intenta otra vez."); }
  if (res.error){
    if (res.error.code === "OT401") throw new Error("Tu sesión venció. Vuelve a ingresar.");
    throw new Error(res.error.message || "No se pudieron cargar los empalmes.");
  }
  return res.data;
}
async function cargar(){
  if (cargando || datos) { render(); return; }
  cargando = true; ui.estado.textContent = "Cargando empalmes…";
  try { datos = await traer(); ui.estado.textContent = ""; }
  catch (e){ ui.estado.textContent = e.message; }
  cargando = false;
  render();
}

function copiar(texto, boton){
  const listo = () => { const t = boton.textContent; boton.textContent = "Copiado"; setTimeout(() => { boton.textContent = t; }, 1500); };
  try { navigator.clipboard.writeText(texto).then(listo, () => {}); } catch(e){}
}
function dato(rotulo, valor, copiable, alerta){
  return h("div", {class:"bloque"}, h("span", {class:"rot"}, rotulo),
    h("div", {class:"acciones", style:"gap:8px"},
      h("span", {class:"cod", style: alerta ? "color:var(--alerta)" : null}, valor),
      copiable ? h("button", {class:"btn chico", type:"button", "aria-label":"Copiar " + rotulo.toLowerCase(), onclick: ev => copiar(copiable, ev.currentTarget)}, "Copiar") : null));
}
function tarjeta(e){
  const ok = conectado(e);
  return h("article", {class:"trab", style:"border-left:6px solid " + (pendiente(e) ? "var(--alerta)" : "var(--ok)")},
    h("div", {class:"trab-cab"}, h("b", null, e.descripcion || "Empalme"), h("span", {class:"pill", style:"color:var(--info)"}, e.tipo || "")),
    h("div", {class:"meta"}, h("span", null, e.ubicacion), h("span", null, e.compania + " · " + (e.tarifa || "")), h("span", null, "Potencia: " + kwTxt(e.potencia_kw))),
    h("div", {class:"fila"},
      dato("N° de medidor", e.medidor || "Sin dato", e.medidor),
      dato("Código de cliente", e.cliente || "Sin código de cliente", e.cliente, !e.cliente),
      dato("Estado", e.estado || "Sin dato", null, !ok)));
}
function render(){
  if (!ui) return;
  const caja = ui.cuerpo; caja.replaceChildren();
  if (!datos) return;
  const todos = datos.empalmes || [];
  const f = {q:ui.q.value, compania:ui.comp.value, tipo:ui.tipo.value, pendientes:ui.pend.checked};
  const lista = filtrar(todos, f), r = resumen(todos);
  ui.resumen.textContent = r.total + " empalmes · " + r.sinCliente + " sin código de cliente · " + r.noConectados +
    (r.noConectados === 1 ? " no figura como conectado" : " no figuran como conectados") + " · potencia total " + kwTxt(r.kw) + ".";
  caja.append(h("p", {class:"nota", role:"status"}, lista.length === todos.length ? "Mostrando los " + lista.length + " empalmes." :
    lista.length ? lista.length + (lista.length === 1 ? " empalme encontrado." : " empalmes encontrados.") : "No hay empalmes con esa búsqueda."));
  for (const e of lista) caja.append(tarjeta(e));
}
function descargar(){
  if (!datos || !window.XLSX){ ui.estado.textContent = "No se pudo preparar el Excel. Recarga la página."; return; }
  const filas = (datos.empalmes || []).map(e => ({"Compañía":e.compania, "Detalle contrato":e.tarifa, "Ubicación servicio":e.ubicacion,
    "Potencia conectada (kW)":e.potencia_kw != null ? Number(e.potencia_kw) : "", "Descripción / N° de empalme":e.descripcion, "Tipo":e.tipo,
    "N° medidor":e.medidor || "", "Código cliente":e.cliente || "", "Estado":e.estado || ""}));
  const hoja = window.XLSX.utils.json_to_sheet(filas);
  hoja["!cols"] = [10, 14, 38, 12, 34, 12, 14, 14, 36].map(w => ({wch:w}));
  const libro = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(libro, hoja, "Empalmes");
  window.XLSX.writeFile(libro, "Empalmes_CGE_Chilquinta.xlsx");
}

function aplicarRol(r){
  rol = r || "";
  if (!sec) return;
  datos = null;
  if (btn) btn.hidden = rol !== "admin";
  if (rol === "trabajador"){ sec.hidden = false; ui.det.open = false; }
  else sec.hidden = true;
}

function iniciar(){
  const nav = $("nav"), base = $("flujo"), ancla = $("hallazgo");
  const modelo = nav && nav.querySelector("button");
  if (!nav || !base || !modelo || !ancla) return;

  ui = {
    q: h("input", {id:"em-q", type:"search", placeholder:"Kilómetro, medidor, N° de cliente, E12, SOS…", autocomplete:"off", oninput: () => render()}),
    comp: h("select", {id:"em-comp", onchange: () => render()}, h("option", {value:""}, "Todas"), h("option", {value:"CGE"}, "CGE"), h("option", {value:"Chilquinta"}, "Chilquinta")),
    tipo: h("select", {id:"em-tipo", onchange: () => render()}, h("option", {value:""}, "Todos"), TIPOS.map(t => h("option", {value:t}, t))),
    pend: h("input", {id:"em-pend", type:"checkbox", style:"width:auto", onchange: () => render()}),
    resumen: h("p", {class:"nota"}),
    estado: h("p", {class:"nota", role:"status"}),
    cuerpo: h("div", {class:"lista"})
  };
  ui.det = h("details", {open:true, ontoggle: () => { if (ui.det.open) cargar(); }},
    h("summary", null, "Empalmes CGE y Chilquinta"),
    h("div", {class:"lista"},
      h("p", {class:"nota"}, "Datos de los empalmes eléctricos para trámites con CGE y Chilquinta. Solo consulta."),
      h("label", {for:"em-q"}, "Buscar", ui.q),
      h("div", {class:"fila"}, h("label", {for:"em-comp"}, "Compañía", ui.comp), h("label", {for:"em-tipo"}, "Tipo", ui.tipo)),
      h("label", {for:"em-pend", style:"flex-direction:row;align-items:center;gap:8px"}, ui.pend, "Solo los que tienen algo pendiente (sin código de cliente o no conectados)"),
      h("div", {class:"acciones"}, h("button", {class:"btn chico", type:"button", onclick: descargar}, "Descargar Excel")),
      ui.resumen, ui.estado, ui.cuerpo));
  sec = base.cloneNode(false); sec.id = "empalmes"; sec.hidden = true;
  sec.append(ui.det);
  ancla.after(sec);

  btn = modelo.cloneNode(false);
  btn.removeAttribute("id"); btn.dataset.v = "empalmes"; btn.type = "button"; btn.textContent = "Empalmes"; btn.hidden = true;
  btn.setAttribute("aria-pressed", "false");
  const otros = [...nav.querySelectorAll("button")];
  nav.append(btn);

  const OTRAS = ["cola", "buscador", "filtros", "nueva", "lista", "reportes", "flujo", "horas", "plan", "equipo", "feriados", "cuenta", "bitacoras", "cloro"];
  btn.addEventListener("click", () => {
    for (const id of OTRAS){ const el = $(id); if (el) el.hidden = true; }
    sec.hidden = false; ui.det.open = true;
    for (const b of nav.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn));
    cargar();
  });
  for (const b of otros) b.addEventListener("click", () => { if (rol === "admin") sec.hidden = true; });
  document.addEventListener("ot:rol", ev => aplicarRol(ev.detail));
  const app = $("v-app");
  if (app) new MutationObserver(() => { if (app.hidden){ sec.hidden = true; datos = null; } }).observe(app, {attributes:true, attributeFilter:["hidden"]});
}
iniciar();
})();
