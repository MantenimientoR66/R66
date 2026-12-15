/* Control de cloro residual · Ruta de la Fruta
   Menú "Control de cloro": lo ven el administrador y los usuarios de consulta (rol lector).
   El lector registra la medición del día; el administrador puede cargar, corregir o borrar cualquier día.
   Descarga mensual: la planilla Excel original (planilla_cloro.xlsx, sin la columna de firma) y un informe con análisis.
   Se carga con <script src="cloro.js"></script> después de app.js. */
(function(){
"use strict";

const CLAVE_TOKEN = "ot_r66_token";
const PLANTILLA = "planilla_cloro.xlsx";
const HOJA = "xl/worksheets/sheet1.xml";
const XLSX_TIPO = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const JSZIP_URL = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
// Rango de cloro libre residual para agua potable (NCh 409/1): mínimo 0,2 y máximo 2,0 mg/L.
const MINIMO = 0.2, MAXIMO = 2.0;
const LUGARES = ["Baño área de higiene", "Baño 2do piso administración", "Baño 1er piso IF", "Baño 2do piso IF",
  "Baño 1er piso administración", "Baños área de emergencia", "Comedor 1er piso administración",
  "Comedor 2do piso administración", "Comedor emergencias", "Comedor IF"];
const APARIENCIAS = ["Clara", "Turbia", "Con color", "Con olor", "Con partículas"];
const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const DIAS = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];

/* ---------- lógica (no depende de la página) ---------- */
function esc(t){ return String(t == null ? "" : t).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function p2(n){ return String(n).padStart(2, "0"); }
function hoyLocal(){ const d = new Date(); return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
function fechaCorta(iso){ const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? m[3] + "-" + m[2] + "-" + m[1] : ""; }
function fechaBarra(iso){ return fechaCorta(iso).replace(/-/g, "/"); }
function diaTxt(iso){ return DIAS[new Date(iso + "T12:00:00").getDay()] + " " + fechaCorta(iso); }
function mesTxt(mes){ return MESES[Number(mes.slice(5,7)) - 1] + " " + mes.slice(0,4); }
function diasDelMes(mes){ return new Date(Number(mes.slice(0,4)), Number(mes.slice(5,7)), 0).getDate(); }
function ppm(n){ return n == null ? "" : Number(n).toLocaleString("es-CL", {minimumFractionDigits:2, maximumFractionDigits:2}); }
function leerPpm(t){
  const v = String(t == null ? "" : t).trim().replace(/\s/g, "").replace(",", ".");
  if (!v) return null;
  return /^\d{1,2}(\.\d{1,3})?$/.test(v) ? Math.round(Number(v) * 100) / 100 : NaN;
}
function enRango(c){ return c >= MINIMO && c <= MAXIMO; }

// Resumen del mes: registros por día, estadísticas y datos que faltan.
function resumenMes(registros, mes, hoy){
  const n = diasDelMes(mes), porDia = {};
  for (const r of registros || []) if (String(r.fecha).slice(0,7) === mes) porDia[String(r.fecha).slice(0,10)] = r;
  const dias = [];
  for (let d = 1; d <= n; d++) dias.push(mes + "-" + p2(d));
  const transcurridos = dias.filter(d => d <= hoy).length;
  const regs = dias.map(d => porDia[d]).filter(Boolean);
  const con = regs.filter(r => r.cloro != null).map(r => ({fecha:String(r.fecha).slice(0,10), v:Number(r.cloro), lugar:r.observaciones || "Sin lugar"}));
  const vals = con.map(x => x.v);
  const prom = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const de = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - prom) * (b - prom), 0) / (vals.length - 1)) : null;
  const max = con.reduce((m, x) => !m || x.v > m.v ? x : m, null), min = con.reduce((m, x) => !m || x.v < m.v ? x : m, null);
  const fuera = con.filter(x => !enRango(x.v));
  const sinRegistro = dias.filter(d => d <= hoy && !porDia[d]);
  const incompletos = regs.filter(r => r.cloro == null || !r.hora || !r.apariencia || !r.observaciones).map(r => String(r.fecha).slice(0,10));
  const lugares = {};
  for (const x of con){ const l = lugares[x.lugar] || (lugares[x.lugar] = {lugar:x.lugar, vals:[]}); l.vals.push(x.v); }
  const porLugar = Object.values(lugares).map(l => ({lugar:l.lugar, n:l.vals.length, prom:l.vals.reduce((a, b) => a + b, 0) / l.vals.length,
    min:Math.min(...l.vals), max:Math.max(...l.vals)})).sort((a, b) => b.n - a.n || a.lugar.localeCompare(b.lugar, "es"));
  const apariencias = {};
  for (const r of regs) if (r.apariencia) apariencias[r.apariencia] = (apariencias[r.apariencia] || 0) + 1;
  return {mes, n, dias, porDia, transcurridos, regs, con, prom, de, max, min, fuera, sinRegistro, incompletos, porLugar, apariencias};
}

// Escribe un valor en una celda del XML de la hoja, conservando el estilo que ya tenía.
function ponerCelda(xml, ref, valor){
  const re = new RegExp('<c r="' + ref + '"((?:\\s+[a-zA-Z:]+="[^"]*")*)\\s*(?:/>|>[\\s\\S]*?</c>)');
  const m = re.exec(xml);
  if (!m) throw new Error("La plantilla no tiene la celda " + ref + ". ¿Subiste la plantilla original?");
  const s = /\ss="(\d+)"/.exec(m[1]);
  const attr = ' r="' + ref + '"' + (s ? ' s="' + s[1] + '"' : "");
  const nuevo = typeof valor === "number"
    ? "<c" + attr + "><v>" + valor + "</v></c>"
    : "<c" + attr + ' t="inlineStr"><is><t xml:space="preserve">' + esc(valor) + "</t></is></c>";
  return xml.slice(0, m.index) + nuevo + xml.slice(m.index + m[0].length);
}
// Planilla del mes: una fila por día (fila 5 = día 1 ... fila 35 = día 31).
function llenarPlanilla(xml, r){
  xml = ponerCelda(xml, "I2", "Mes: " + MESES[Number(r.mes.slice(5,7)) - 1]);
  xml = ponerCelda(xml, "I3", "Año: " + r.mes.slice(0,4));
  if (r.n === 31) xml = ponerCelda(xml, "C35", 31);
  r.dias.forEach((d, i) => {
    const x = r.porDia[d], f = 5 + i;
    if (!x) return;
    xml = ponerCelda(xml, "D" + f, fechaBarra(d));
    if (x.hora) xml = ponerCelda(xml, "E" + f, x.hora);
    if (x.responsable) xml = ponerCelda(xml, "F" + f, x.responsable);
    if (x.cloro != null) xml = ponerCelda(xml, "G" + f, Number(x.cloro));
    if (x.apariencia) xml = ponerCelda(xml, "H" + f, x.apariencia);
    if (x.observaciones) xml = ponerCelda(xml, "I" + f, x.observaciones);
  });
  return xml;
}

// Gráfico diario (SVG): columnas por día y franja del rango permitido.
function graficoSvg(r, ancho){
  const W = ancho || 760, H = 230, iz = 38, de = 8, ar = 12, ab = 26, pw = W - iz - de, ph = H - ar - ab;
  const tope = Math.max(2.5, Math.ceil(Math.max(0, ...r.con.map(x => x.v)) * 2) / 2);
  const y = v => ar + ph - v / tope * ph, paso = pw / r.n, bw = Math.max(3, paso * 0.62);
  let s = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" role="img" aria-label="Nivel de cloro libre por día" style="max-width:' + W + 'px;font:11px system-ui,sans-serif">';
  s += '<rect x="' + iz + '" y="' + y(MAXIMO) + '" width="' + pw + '" height="' + (y(MINIMO) - y(MAXIMO)) + '" fill="#1f7a4d" fill-opacity="0.08"/>';
  for (let v = 0; v <= tope + 1e-9; v += 0.5){
    s += '<line x1="' + iz + '" x2="' + (W - de) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#cfdde6" stroke-width="' + (v ? 1 : 1.5) + '"/>';
    s += '<text x="' + (iz - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" fill="#4f6478">' + String(v.toFixed(1)).replace(".", ",") + "</text>";
  }
  for (const [v, t] of [[MINIMO, "mín. " + ppm(MINIMO)], [MAXIMO, "máx. " + ppm(MAXIMO)]])
    s += '<line x1="' + iz + '" x2="' + (W - de) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#1f7a4d" stroke-dasharray="4 3"/>' +
         '<text x="' + (W - de - 2) + '" y="' + (y(v) - 3) + '" text-anchor="end" fill="#1f7a4d">' + t + "</text>";
  r.dias.forEach((d, i) => {
    const x = r.porDia[d], cx = iz + paso * i + paso / 2;
    if (x && x.cloro != null){
      const v = Number(x.cloro);
      s += '<rect x="' + (cx - bw / 2) + '" y="' + y(v) + '" width="' + bw + '" height="' + (y(0) - y(v)) + '" rx="1.5" fill="' + (enRango(v) ? "#2a78d6" : "#b3261e") + '"><title>' +
        esc(diaTxt(d) + ": " + ppm(v) + " ppm" + (x.observaciones ? " · " + x.observaciones : "")) + "</title></rect>";
    }
    if (r.n <= 20 || i % 2 === 0) s += '<text x="' + cx + '" y="' + (H - 9) + '" text-anchor="middle" fill="#4f6478">' + (i + 1) + "</text>";
  });
  return s + "</svg>";
}

// Informe mensual para abrir, imprimir o guardar como PDF.
function informeHtml(r, quien, logo, generado){
  const fila = (d, i) => {
    const x = r.porDia[d] || {};
    const fueraR = x.cloro != null && !enRango(Number(x.cloro));
    return "<tr><td class=\"c\">" + (i + 1) + "</td><td>" + (x.fecha ? fechaBarra(d) : "") + "</td><td class=\"c\">" + esc(x.hora || "") + "</td><td>" + esc(x.responsable || "") +
      "</td><td class=\"c" + (fueraR ? " fuera" : "") + "\">" + (x.cloro != null ? ppm(x.cloro) : "") + "</td><td>" + esc(x.apariencia || "") + "</td><td>" + esc(x.observaciones || "") + "</td></tr>";
  };
  const hay = r.con.length > 0;
  const res = [
    ["Mediciones con nivel de cloro", r.con.length + " de " + r.n + " días del mes"],
    ["Promedio del mes", hay ? ppm(r.prom) + " ppm" : "—"],
    ["Mínimo", r.min ? ppm(r.min.v) + " ppm (" + fechaCorta(r.min.fecha) + ", " + esc(r.min.lugar) + ")" : "—"],
    ["Máximo", r.max ? ppm(r.max.v) + " ppm (" + fechaCorta(r.max.fecha) + ", " + esc(r.max.lugar) + ")" : "—"],
    ["Desviación estándar", r.de != null ? ppm(r.de) + " ppm" : "—"],
    ["Fuera del rango " + ppm(MINIMO) + " a " + ppm(MAXIMO) + " ppm", hay ? r.fuera.length + (r.fuera.length ? " (" + r.fuera.map(x => fechaCorta(x.fecha) + ": " + ppm(x.v)).join("; ") + ")" : "") : "—"],
    ["Días sin registro", r.sinRegistro.length ? r.sinRegistro.length + " (" + r.sinRegistro.map(d => d.slice(8)).join(", ") + ")" : "0"],
    ["Apariencia del agua", Object.keys(r.apariencias).length ? Object.entries(r.apariencias).map(([k, v]) => esc(k) + ": " + v).join(" · ") : "—"]
  ];
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>Control de cloro residual · " + esc(mesTxt(r.mes)) + "</title><style>" +
    "body{font:13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;color:#002d57;margin:0;background:#fff}main{max-width:1050px;margin:0 auto;padding:22px 20px 50px}" +
    "header{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:4px solid #01add3;padding-bottom:10px}header img{height:56px}" +
    "h1{font-size:20px;margin:0}h2{font-size:16px;margin:24px 0 8px}.mesano{text-align:right;font-weight:600}" +
    "table{border-collapse:collapse;width:100%}th,td{border:1px solid #9fb3c3;padding:5px 7px;text-align:left;vertical-align:middle}th{background:#eef4f8;font-weight:600}" +
    ".c{text-align:center}.fuera{color:#b3261e;font-weight:700}.res th{width:270px;background:#f6fafc}.pie{color:#4f6478}" +
    ".barra{margin:12px 0}.barra button{font:600 14px system-ui,sans-serif;padding:9px 16px;border-radius:4px;border:1px solid #002d57;background:#002d57;color:#fff;cursor:pointer}" +
    ".salto{break-before:page}@media print{.barra{display:none}main{padding:0}}</style></head><body><main>" +
    "<header>" + (logo ? '<img src="' + logo + '" alt="Ruta de la Fruta">' : "<b>Ruta de la Fruta</b>") +
    "<h1>Planilla de control de cloro residual</h1><div class=\"mesano\">Mes: " + esc(MESES[Number(r.mes.slice(5,7)) - 1]) + "<br>Año: " + r.mes.slice(0,4) + "</div></header>" +
    '<div class="barra"><button type="button" onclick="window.print()">Imprimir o guardar como PDF</button></div>' +
    "<table><tr><th class=\"c\">N°</th><th>Fecha<br>(dd/mm/aaaa)</th><th class=\"c\">Hora<br>(24 horas)</th><th>Responsable de la medición</th>" +
    "<th class=\"c\">Nivel de cloro libre<br>(ppm o mg/L)</th><th>Apariencia del agua</th><th>Observaciones<br>(lugar de medición)</th></tr>" +
    r.dias.map(fila).join("") + "</table>" +
    '<h2 class="salto">Análisis del mes</h2><table class="res">' + res.map(x => "<tr><th>" + x[0] + "</th><td>" + x[1] + "</td></tr>").join("") + "</table>" +
    "<h2>Nivel de cloro libre por día</h2>" + graficoSvg(r, 1000) +
    '<p class="pie">Barras azules: dentro del rango de ' + ppm(MINIMO) + " a " + ppm(MAXIMO) + " ppm (franja verde, NCh 409/1). Barras rojas: fuera de rango.</p>" +
    "<h2>Por lugar de medición</h2>" + (r.porLugar.length
      ? "<table><tr><th>Lugar</th><th class=\"c\">Mediciones</th><th class=\"c\">Promedio (ppm)</th><th class=\"c\">Mínimo</th><th class=\"c\">Máximo</th></tr>" +
        r.porLugar.map(l => "<tr><td>" + esc(l.lugar) + "</td><td class=\"c\">" + l.n + "</td><td class=\"c\">" + ppm(l.prom) + "</td><td class=\"c\">" + ppm(l.min) + "</td><td class=\"c\">" + ppm(l.max) + "</td></tr>").join("") + "</table>"
      : '<p class="pie">Sin mediciones en este mes.</p>') +
    '<p class="pie">Informe generado el ' + esc(generado) + " por " + esc(quien) + ".</p></main></body></html>";
}

if (typeof document === "undefined"){          // para las pruebas fuera del navegador
  module.exports = {resumenMes, llenarPlanilla, ponerCelda, informeHtml, leerPpm, LUGARES};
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
function tile(rotulo, valor, detalle, principal){
  return h("div", {class:"tile" + (principal ? " hero" : "")}, h("span", {class:"tile-r"}, rotulo), h("span", {class:"tile-v"}, valor), h("span", {class:"tile-d"}, detalle));
}
function tabla(cab, filas, numericas){
  return h("div", {class:"tabla-caja"}, h("table", {class:"rep"},
    h("thead", null, h("tr", null, cab.map((c, i) => h("th", {class: numericas.includes(i) ? "num-cel" : null, scope:"col"}, c)))),
    h("tbody", null, filas.map(f => h("tr", null, f.map((c, i) => h("td", {class: numericas.includes(i) ? "num-cel" : null}, c)))))));
}
function opciones(sel, lista, actual, vacio){
  sel.replaceChildren(h("option", {value:""}, vacio));
  const todas = actual && !lista.includes(actual) ? lista.concat([actual]) : lista;
  for (const x of todas) sel.append(h("option", {value:x}, x));
  sel.value = actual || "";
}

let sb = null, datos = null, ui = null, cargandoDatos = false, sec = null, btn = null, urlInf = null, editando = null;

function leerToken(){ try { return localStorage.getItem(CLAVE_TOKEN); } catch(e){ return null; } }
async function rpc(fn, args){
  const cfg = window.OT_CONFIG || {}, token = leerToken();
  if (!token) throw new Error("Tu sesión venció. Vuelve a ingresar.");
  if (!cfg.url || !cfg.key || !window.supabase) throw new Error("No se pudo conectar con la base de datos.");
  if (!sb) sb = window.supabase.createClient(cfg.url, cfg.key, {auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
  let res;
  try { res = await sb.rpc(fn, Object.assign({p_token:token}, args || {})); }
  catch (e){ throw new Error("No hay conexión. Revisa tu internet e intenta otra vez."); }
  if (res.error){
    if (res.error.code === "OT401") throw new Error("Tu sesión venció. Vuelve a ingresar.");
    if (res.error.code && /^(PGRST|42)/.test(res.error.code)) throw new Error("La base de datos aún no tiene el control de cloro.");
    throw new Error(res.error.message || "No se pudo completar la operación.");
  }
  return res.data;
}
function cargarJSZip(){
  if (window.JSZip) return Promise.resolve(window.JSZip);
  return new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = JSZIP_URL;
    s.onload = () => window.JSZip ? ok(window.JSZip) : mal(new Error("No se pudo cargar el generador de archivos. Recarga la página."));
    s.onerror = () => mal(new Error("No se pudo cargar el generador de archivos. Revisa tu conexión y recarga la página."));
    document.head.append(s);
  });
}
function bajarBlob(blob, nombre){
  const url = URL.createObjectURL(blob), a = h("a", {href:url, download:nombre});
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function aDataUrl(blob){ return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(blob); }); }
function ahoraHora(){ const d = new Date(); return p2(d.getHours()) + ":" + p2(d.getMinutes()); }
function hoy(){ return datos && datos.hoy ? String(datos.hoy).slice(0,10) : hoyLocal(); }
function esAdmin(){ return datos && datos.rol === "admin"; }
function registroDe(f){ return (datos && datos.registros || []).find(r => String(r.fecha).slice(0,10) === f) || null; }

/* foto de la medición (opcional, una por registro) */
let fotoNueva = null, fotoVista = null, fotoQuitar = false;
const fotosVistas = {};          // fotos ya pedidas a la base de datos en esta sesión
async function traerFoto(x){
  const f = String(x.fecha).slice(0,10), k = f + "|" + (x.actualizado || x.cargado || "");
  if (!fotosVistas[k]){
    const d = await rpc("ot_cloro_foto", {p_fecha:f});
    if (typeof d !== "string" || !d.startsWith("data:image/")) throw new Error("La foto no se pudo cargar.");
    fotosVistas[k] = d;
  }
  return fotosVistas[k];
}
function limpiarFoto(){
  if (fotoVista) URL.revokeObjectURL(fotoVista);
  fotoNueva = null; fotoVista = null; fotoQuitar = false; ui.foto.value = "";
}
function pintarFoto(){
  const x = registroDe(ui.fecha.value), guardada = !!(x && x.tiene_foto) && !fotoQuitar;
  ui.fotoVista.replaceChildren();
  ui.fotoQuita.hidden = !(fotoNueva || guardada);
  if (fotoNueva){
    ui.fotoVista.append(h("img", {class:"foto", alt:"Foto elegida", src:fotoVista}), h("span", {class:"nota"}, "Foto lista. Se guarda junto con el registro. Para cambiarla, elige otra:"));
  } else if (guardada){
    const nota = h("span", {class:"nota"}, "Cargando foto…");
    ui.fotoVista.append(nota);
    traerFoto(x).then(src => {
      if (!nota.isConnected) return;
      nota.before(h("img", {class:"foto", alt:"Foto de la medición", src}));
      nota.textContent = "Foto guardada. Para cambiarla, elige otra:";
    }).catch(e => { nota.textContent = e.message; });
  } else if (fotoQuitar) ui.fotoVista.append(h("span", {class:"nota"}, "La foto se quitará al guardar el registro."));
}
function elegirFoto(){
  const f = ui.foto.files && ui.foto.files[0];
  if (!f) return;
  if (fotoVista) URL.revokeObjectURL(fotoVista);
  fotoNueva = f; fotoVista = URL.createObjectURL(f); fotoQuitar = false;
  pintarFoto();
}
function quitarFoto(){
  const x = registroDe(ui.fecha.value), habiaNueva = !!fotoNueva;
  limpiarFoto();
  fotoQuitar = !habiaNueva && !!(x && x.tiene_foto);      // si solo se descarta la elegida, queda la que ya estaba guardada
  pintarFoto();
}
async function verFoto(x, boton){
  boton.disabled = true;
  try {
    const src = await traerFoto(x);
    const d = h("dialog", {"aria-label":"Foto de la medición", style:"max-width:min(94vw,900px);border:0;border-radius:6px;padding:14px"},
      h("p", {style:"margin:0 0 10px;font-weight:600"}, diaTxt(String(x.fecha).slice(0,10)) + (x.cloro != null ? " · " + ppm(x.cloro) + " ppm" : "")),
      h("img", {class:"foto", alt:"Foto de la medición", src, style:"max-height:70vh"}),
      h("div", {class:"acciones", style:"margin-top:10px"}, h("button", {class:"btn", type:"button", onclick: () => d.close()}, "Cerrar")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal();
  } catch (e){ ui.estInf.textContent = e.message; }
  boton.disabled = false;
}

/* formulario del registro diario */
function llenarFormulario(f){
  const x = registroDe(f), adm = esAdmin();
  ui.fecha.value = f;
  ui.fechaCaja.hidden = !adm;
  ui.fechaFija.hidden = adm;
  ui.fechaFija.textContent = "Medición de hoy: " + diaTxt(f);
  ui.hora.value = x && x.hora ? x.hora : ahoraHora();
  ui.cloro.value = x && x.cloro != null ? ppm(x.cloro) : "";
  opciones(ui.apar, APARIENCIAS, x ? x.apariencia : "Clara", "Elige…");
  opciones(ui.lugar, LUGARES, x ? x.observaciones : "", "Elige dónde se midió…");
  ui.respCaja.hidden = !adm;
  const ult = (datos.registros || []).slice().reverse().find(r => r.responsable);
  ui.resp.value = x && x.responsable ? x.responsable : (ult ? ult.responsable : "");
  ui.guardar.textContent = x ? "Actualizar registro" : "Guardar registro";
  ui.borrar.hidden = !(adm && x);
  limpiarFoto(); pintarFoto();
  ui.estado.textContent = !adm && x ? "Ya registraste la medición de hoy (" + (x.hora || "") + ", " + ppm(x.cloro) + " ppm). Puedes corregirla durante el día." : "";
}
async function guardar(ev){
  ev.preventDefault();
  const adm = esAdmin(), f = adm ? ui.fecha.value : hoy(), c = leerPpm(ui.cloro.value);
  if (!f){ ui.estado.textContent = "Elige la fecha."; return; }
  if (Number.isNaN(c)){ ui.estado.textContent = "Escribe el nivel de cloro solo con números, por ejemplo 1,25."; return; }
  if (!adm){
    if (!ui.hora.value){ ui.estado.textContent = "Escribe la hora de la medición."; return; }
    if (c == null){ ui.estado.textContent = "Escribe el nivel de cloro libre."; return; }
    if (!ui.apar.value){ ui.estado.textContent = "Elige la apariencia del agua."; return; }
    if (!ui.lugar.value){ ui.estado.textContent = "Elige el lugar donde se midió."; return; }
  }
  ui.guardar.disabled = true; ui.estado.textContent = "Guardando…";
  try {
    const args = {p_fecha:f, p_hora:ui.hora.value || null, p_cloro:c, p_apariencia:ui.apar.value || null,
      p_observaciones:ui.lugar.value || null, p_responsable: adm ? ui.resp.value : null};
    if (fotoNueva){
      try { args.p_foto = await window.__otPrepararFoto(fotoNueva); }
      catch (e){ throw new Error("No se pudo procesar la foto. Prueba con otra imagen en JPG o PNG."); }
    } else if (fotoQuitar) args.p_foto = "";
    await rpc("ot_cloro_guardar", args);
    await actualizar(f);
    ui.estado.textContent = "Registro del " + fechaCorta(f) + " guardado.";
  } catch (e){ ui.estado.textContent = e.message; }
  ui.guardar.disabled = false;
}
async function borrar(){
  const f = ui.fecha.value;
  if (!f || !registroDe(f)) return;
  ui.borrar.disabled = true; ui.estado.textContent = "Eliminando…";
  try { await rpc("ot_cloro_eliminar", {p_fecha:f}); await actualizar(f); ui.estado.textContent = "Registro del " + fechaCorta(f) + " eliminado."; }
  catch (e){ ui.estado.textContent = e.message; }
  ui.borrar.disabled = false;
}

/* análisis del mes */
function render(){
  const caja = ui.cuerpo; caja.replaceChildren();
  ui.enlaces.replaceChildren();
  if (!datos){ caja.append(h("p", {class:"nota"}, "Cargando…")); return; }
  const mes = ui.mes.value || hoy().slice(0,7), r = resumenMes(datos.registros, mes, hoy()), hay = r.con.length > 0, adm = esAdmin();
  caja.append(h("div", {class:"tiles"},
    tile("Promedio de cloro libre", hay ? ppm(r.prom) + " ppm" : "—", hay ? "con " + r.con.length + (r.con.length === 1 ? " medición" : " mediciones") : "sin mediciones este mes", true),
    tile("Mínimo", r.min ? ppm(r.min.v) + " ppm" : "—", r.min ? diaTxt(r.min.fecha).toLowerCase() + " · " + r.min.lugar : ""),
    tile("Máximo", r.max ? ppm(r.max.v) + " ppm" : "—", r.max ? diaTxt(r.max.fecha).toLowerCase() + " · " + r.max.lugar : ""),
    tile("Fuera de rango", hay ? String(r.fuera.length) : "—", "rango " + ppm(MINIMO) + " a " + ppm(MAXIMO) + " ppm (NCh 409/1)"),
    tile("Días con registro", r.regs.length + " de " + r.transcurridos, r.sinRegistro.length ? r.sinRegistro.length + (r.sinRegistro.length === 1 ? " día sin registro" : " días sin registro") : "días transcurridos del mes")));
  if (r.incompletos.length)
    caja.append(h("p", {class:"mensaje"}, "Registros con datos por completar: " + r.incompletos.map(fechaCorta).join(", ") + "." + (adm ? " Tócalos en la tabla para completarlos." : "")));
  if (hay){
    const g = h("div", {class:"grafico"}); g.innerHTML = graficoSvg(r, 760);
    caja.append(h("h3", null, "Nivel de cloro libre por día"), g,
      h("p", {class:"nota"}, "Franja verde: rango permitido. Las barras rojas están fuera de rango."));
  }
  if (r.porLugar.length)
    caja.append(h("h3", null, "Por lugar de medición"),
      tabla(["Lugar", "Mediciones", "Promedio (ppm)", "Mínimo", "Máximo"], r.porLugar.map(l => [l.lugar, String(l.n), ppm(l.prom), ppm(l.min), ppm(l.max)]), [1,2,3,4]));
  caja.append(h("h3", null, "Registros de " + mesTxt(mes).toLowerCase()));
  const falta = h("span", {style:"color:var(--alerta);font-weight:600"}, "Falta");
  const filas = r.dias.filter(d => d <= hoy()).slice().reverse().map(d => {
    const x = r.porDia[d];
    const cl = x && x.cloro != null ? h("span", {style: enRango(Number(x.cloro)) ? null : "color:var(--alerta);font-weight:700"}, ppm(x.cloro)) : x ? falta.cloneNode(true) : "";
    return [diaTxt(d), x ? (x.hora || falta.cloneNode(true)) : h("span", {class:"nota"}, "Sin registro"), cl, x ? (x.apariencia || "") : "", x ? (x.observaciones || falta.cloneNode(true)) : "",
      x ? (x.responsable || "") : "",
      x && x.tiene_foto ? h("button", {class:"btn chico", type:"button", onclick: ev => verFoto(x, ev.currentTarget)}, "Ver foto") : "",
      adm ? h("button", {class:"btn chico", type:"button", onclick: () => { llenarFormulario(d); ui.det.open = true; ui.cloro.focus(); }}, x ? "Editar" : "Cargar") : ""];
  });
  caja.append(tabla(["Día", "Hora", "Cloro (ppm)", "Apariencia", "Lugar", "Responsable", "Foto", ""], filas, [2]));
}

async function actualizar(fechaForm){
  if (cargandoDatos) return;
  cargandoDatos = true;
  try {
    datos = await rpc("ot_cloro_listar");
    if (!ui.mes.value) ui.mes.value = hoy().slice(0,7);
    ui.mes.max = hoy().slice(0,7); ui.fecha.max = hoy();
    llenarFormulario(esAdmin() ? (fechaForm || ui.fecha.value || hoy()) : hoy());
  } catch (e){ ui.estado.textContent = e.message; }
  cargandoDatos = false;
  render();
}

async function descargarExcel(){
  if (!datos) return;
  const r = resumenMes(datos.registros, ui.mes.value || hoy().slice(0,7), hoy());
  ui.bajar.disabled = true; ui.estInf.textContent = "Preparando la planilla…";
  try {
    const JSZip = await cargarJSZip();
    let resp;
    try { resp = await fetch(PLANTILLA, {cache:"no-cache"}); } catch (e){ throw new Error("No hay conexión. Revisa tu internet e intenta otra vez."); }
    if (!resp.ok) throw new Error("No se encontró " + PLANTILLA + " en el repositorio.");
    const zip = await JSZip.loadAsync(await resp.arrayBuffer()), arch = zip.file(HOJA);
    if (!arch) throw new Error("La plantilla no tiene el formato esperado.");
    zip.file(HOJA, llenarPlanilla(await arch.async("string"), r));
    bajarBlob(new Blob([await zip.generateAsync({type:"uint8array", compression:"DEFLATE"})], {type:XLSX_TIPO}),
      "Control_cloro_" + MESES[Number(r.mes.slice(5,7)) - 1] + "_" + r.mes.slice(0,4) + ".xlsx");
    ui.estInf.textContent = "Planilla de " + mesTxt(r.mes).toLowerCase() + " descargada.";
  } catch (e){ ui.estInf.textContent = e.message || "No se pudo armar la planilla."; }
  ui.bajar.disabled = false;
}
async function generarInforme(){
  if (!datos) return;
  const r = resumenMes(datos.registros, ui.mes.value || hoy().slice(0,7), hoy());
  let logo = "";
  try { logo = await aDataUrl(await (await fetch("logo.png")).blob()); } catch (e){}
  const d = new Date(), gen = p2(d.getDate()) + "-" + p2(d.getMonth() + 1) + "-" + d.getFullYear() + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
  if (urlInf) URL.revokeObjectURL(urlInf);
  urlInf = URL.createObjectURL(new Blob([informeHtml(r, datos.nombre, logo, gen)], {type:"text/html"}));
  ui.estInf.textContent = "Informe de " + mesTxt(r.mes).toLowerCase() + " listo.";
  ui.enlaces.replaceChildren(h("a", {class:"btn wa", href:urlInf, target:"_blank", rel:"noopener"}, "Abrir informe"),
    h("a", {class:"btn", href:urlInf, download:"Informe_cloro_" + r.mes + ".html"}, "Descargar archivo"));
}

function iniciar(){
  const nav = $("nav"), base = $("flujo");
  const modelo = nav && nav.querySelector("button");
  if (!nav || !base || !modelo) return;

  ui = {
    fecha: h("input", {id:"cl-fecha", type:"date", onchange: () => llenarFormulario(ui.fecha.value)}),
    fechaFija: h("p", {class:"nota", style:"font-weight:600"}),
    hora: h("input", {id:"cl-hora", type:"time"}),
    cloro: h("input", {id:"cl-ppm", inputmode:"decimal", maxlength:"6", placeholder:"Ej.: 1,25", autocomplete:"off"}),
    apar: h("select", {id:"cl-apar"}),
    lugar: h("select", {id:"cl-lugar"}),
    resp: h("input", {id:"cl-resp", maxlength:"120", autocomplete:"off"}),
    foto: h("input", {id:"cl-foto", type:"file", accept:"image/*", onchange: elegirFoto}),
    fotoVista: h("div", {class:"lista"}),
    fotoQuita: h("button", {class:"btn peligro", type:"button", hidden:true, onclick: quitarFoto}, "Quitar foto"),
    guardar: h("button", {class:"btn principal", type:"submit"}, "Guardar registro"),
    borrar: h("button", {class:"btn peligro", type:"button", hidden:true, onclick: borrar}, "Eliminar registro"),
    estado: h("p", {class:"nota", role:"status"}),
    mes: h("input", {id:"cl-mes", type:"month", onchange: () => { ui.estInf.textContent = ""; render(); }}),
    bajar: h("button", {class:"btn principal", type:"button", onclick: descargarExcel}, "Descargar planilla Excel"),
    informe: h("button", {class:"btn", type:"button", onclick: generarInforme}, "Informe con análisis (imprimir o PDF)"),
    estInf: h("span", {class:"nota", role:"status"}),
    enlaces: h("div", {class:"acciones"}),
    cuerpo: h("div", {class:"lista"})
  };
  ui.fechaCaja = h("label", {for:"cl-fecha"}, "Fecha de la medición", ui.fecha);
  ui.respCaja = h("label", {for:"cl-resp"}, "Responsable de la medición", ui.resp);
  const form = h("form", {class:"lista", onsubmit: guardar},
    ui.fechaFija, ui.fechaCaja,
    h("div", {class:"fila"},
      h("label", {for:"cl-hora"}, "Hora (24 horas)", ui.hora),
      h("label", {for:"cl-ppm"}, "Nivel de cloro libre (ppm o mg/L)", ui.cloro),
      h("label", {for:"cl-apar"}, "Apariencia del agua", ui.apar)),
    h("label", {for:"cl-lugar"}, "Lugar de medición", ui.lugar),
    ui.respCaja,
    h("div", {class:"foto-casilla"}, h("label", {for:"cl-foto"}, "Foto de la medición (opcional)"), ui.fotoVista, ui.foto, ui.fotoQuita),
    h("div", {class:"acciones"}, ui.guardar, ui.borrar),
    ui.estado);

  sec = base.cloneNode(false); sec.id = "cloro"; sec.hidden = true;
  ui.det = h("details", {open:true}, h("summary", null, "Registro diario"), form);
  sec.append(h("h2", null, "Control de cloro residual"), ui.det,
    h("h3", null, "Informe mensual"),
    h("label", {for:"cl-mes"}, "Mes", ui.mes),
    h("div", {class:"acciones"}, ui.bajar, ui.informe, ui.estInf), ui.enlaces,
    ui.cuerpo);
  base.before(sec);

  btn = modelo.cloneNode(false);
  btn.removeAttribute("id"); btn.dataset.v = "cloro"; btn.type = "button"; btn.textContent = "Control de cloro";
  btn.setAttribute("aria-pressed", "false");
  const otros = [...nav.querySelectorAll("button")];
  const ref = nav.querySelector('button[data-v="flujo"]') || otros[otros.length - 1];
  ref.after(btn);

  const OTRAS = ["cola", "buscador", "filtros", "nueva", "lista", "reportes", "flujo", "horas", "plan", "equipo", "feriados", "bitacoras"];
  btn.addEventListener("click", () => {
    for (const id of OTRAS){ const el = $(id); if (el) el.hidden = true; }
    const cuenta = $("cuenta"); if (cuenta) cuenta.hidden = !window.__otLector;
    sec.hidden = false;
    for (const b of nav.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn));
    actualizar();
  });
  for (const b of otros) b.addEventListener("click", () => { sec.hidden = true; });   // la app muestra su propia vista
  const app = $("v-app");
  if (app) new MutationObserver(() => { if (app.hidden){ sec.hidden = true; datos = null; ui.mes.value = ""; } }).observe(app, {attributes:true, attributeFilter:["hidden"]});
}
iniciar();
})();
