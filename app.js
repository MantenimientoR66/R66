(function(){
"use strict";
const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids){
  const e = document.createElement(tag);
  for (const k in (attrs||{})){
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

const CLAVE_TOKEN = "ot_r66_token";
const S = {
  feriados:[], huellaFer:"", sb:null, token:null, yo:null, admin:false, control:false, fuera:false, huellaInc:"", ordenes:[], trabajadores:[], plan:[], huellaPlan:"", importar:null,
  huella:"", huellaEquipo:"", filtro:"todas", abiertos:{}, borradores:{}, notas:{}, ocupado:{},
  confirmar:{}, errores:{}, fotos:{}, pidiendoFoto:{}, temporal:"", reloj:null
};
// Códigos de actividad de la bitácora de trabajos diarios (Control diario trabajos mantención).
const ACTIVIDADES = [
  ["", "Segregación de Obra"],
  ["DMV 01", "Mantención Plantas de Tratamiento de Aguas Servidas"],
  ["DMV 02", "Mantención de sistemas de abastecimiento de agua potable"],
  ["DMV 03", "Mantención Grupos Generadores"],
  ["DMV 04", "Mantención de Subestaciones y Empalmes"],
  ["DMV 05", "Mantención Sistema Hidropack Edificios y Regadío"],
  ["DMV 06", "Mantención de Iluminación Interior Edificios"],
  ["DMV 07", "Mantención Termos Eléctricos"],
  ["DMV 08", "Mantención de Aires Acondicionado Edificios"],
  ["DMV 09", "Revisión Seguridad Salas Técnicas FF"],
  ["DMV 10", "Mantención Equipamiento de Pórticos FF"],
  ["DMV 11", "Mantención de Equipos de Salas Técnicas FF"],
  ["DMV 12", "Mantención de Estaciones y Servidores de Datos"],
  ["DMV 13", "Mantención de Respaldo a Bases de Datos"],
  ["DMV 14", "Mantención de UPS de Respaldo"],
  ["DMV 15", "Mantención Transmisión de Voz, Datos y Video"],
  ["DMV 16", "Mantención Rack de Comunicaciones"],
  ["DMV 17", "Mantención Cámaras de Seguridad"],
  ["DMV 18", "Mantención de Estaciones y Servidores de Video"],
  ["DMV 19", "Mantención de Estaciones de Conteo Vehicular"],
  ["DMV 20", "Mantención de Iluminación Exterior de Calzadas"],
  ["DMV 21", "Mantención de Citófonos de Emergencia (Postes SOS)"],
  ["DMV 22", "Mantención de Letreros Dinámicos"],
  ["DSI 01", "Mantención Sistema Alarmas SICAS"],
  ["", "Flujómetro"]
].map(([c, d]) => c ? c + " · " + d : d);
function opcionesActividad(sel, valor){
  sel.replaceChildren(h("option", {value:""}, "Elige el código de actividad"));
  const lista = (valor && !ACTIVIDADES.includes(valor)) ? [valor].concat(ACTIVIDADES) : ACTIVIDADES;
  for (const a of lista) sel.append(h("option", {value:a}, a));
  sel.value = valor || "";
}
const FLUJO = "Flujómetro";      // esta actividad solo pide una foto del medidor y los metros cúbicos
// Tipos: "ot" (orden de trabajo), "incidencia" (fuera de horario) y "hallazgo" (autohallazgo que informa el técnico).
function esOT(o){ return o.tipo !== "incidencia" && o.tipo !== "hallazgo"; }
function esHal(o){ return o.tipo === "hallazgo"; }
function codigo(o){ return (o.tipo === "incidencia" ? "INC-" : esHal(o) ? "AH-" : "OT-") + String(o.numero || 0).padStart(4,"0"); }
function esFlujo(o){ return esOT(o) && o.actividad === FLUJO; }
// Hay dos flujómetros. Las lecturas anteriores al segundo medidor no traen número y son del 1.
const MEDIDORES = {1:"Flujómetro 1 (planta de tratamiento)", 2:"Flujómetro 2 (sala de servidores)"};
function medidorDe(o){ return Number(o.medidor) === 2 ? 2 : 1; }
function m3Txt(n){ return Number(n).toLocaleString("es-CL", {maximumFractionDigits:3}); }
const ESTADOS = {asignada:"Asignada", ejecucion:"En ejecución", devuelta:"Devuelta para corregir", revision:"Por revisar", cerrada:"Cerrada"};

function aviso(texto, bien){
  const a = $("aviso");
  if (!texto){ a.hidden = true; return; }
  a.textContent = texto; a.hidden = false; a.className = "mensaje" + (bien ? " bien" : "");
}
function vista(nombre){
  for (const v of ["v-activar","v-login","v-cambiar","v-app"]) $(v).hidden = v !== nombre;
  $("salir").hidden = !(nombre === "v-app" || nombre === "v-cambiar");
  if (nombre !== "v-app" && S.reloj){ clearInterval(S.reloj); S.reloj = null; }
}
function guardarToken(t){
  S.token = t;
  try { if (t) localStorage.setItem(CLAVE_TOKEN, t); else localStorage.removeItem(CLAVE_TOKEN); } catch(e){}
}
function leerToken(){ try { return localStorage.getItem(CLAVE_TOKEN); } catch(e){ return null; } }

async function rpc(fn, args){
  let res;
  try { res = await S.sb.rpc(fn, args || {}); }
  catch (e){ throw new Error("No hay conexión. Revisa tu internet e intenta otra vez."); }
  if (res.error){
    const e = res.error;
    if (e.code === "OT401"){ cerrarLocal("Tu sesión venció. Vuelve a ingresar."); throw new Error("Tu sesión venció."); }
    if (e.code === "OT402"){ mostrarCambio(); throw new Error(e.message); }
    if (/fetch|network/i.test(e.message || "")) throw new Error("No hay conexión. Revisa tu internet e intenta otra vez.");
    if (e.code && /^(PGRST|42)/.test(e.code)) throw new Error("La base de datos no está al día. Ejecuta de nuevo el archivo supabase.sql en el SQL Editor de Supabase.");
    throw new Error(e.message || "No se pudo completar la operación.");
  }
  return res.data;
}

/* ---------- acceso ---------- */
function cerrarLocal(msg){
  guardarToken(null); S.yo = null; S.ordenes = []; S.trabajadores = []; S.lectores = []; S.plan = []; S.huella = ""; S.huellaEquipo = ""; S.huellaPlan = ""; S.huellaRep = null; S.huellaInc = ""; S.huellaFer = ""; S.importar = null;
  S.fotos = {}; S.borradores = {}; S.temporal = ""; S.busqueda = ""; S.indiceBusq = {}; $("buscar").value = "";
  $("rol").textContent = "";
  vista("v-login");
  if (msg) $("l-estado").textContent = msg;
}
function mostrarCambio(){
  $("rol").textContent = S.yo ? S.yo.nombre : "";
  $("c-actual").value = S.temporal || "";
  vista("v-cambiar");
  ($("c-actual").value ? $("c-nueva") : $("c-actual")).focus();
}
function entrar(sesion){
  guardarToken(sesion.token); S.yo = sesion.usuario;
  if (S.yo.debe_cambiar){ mostrarCambio(); return; }
  abrirApp();
}
function abrirApp(){
  S.admin = S.yo.rol === "admin"; S.control = S.yo.rol === "control"; S.lector = S.yo.rol === "lector"; S.temporal = "";
  $("rol").textContent = S.yo.nombre + (S.admin ? " · Administrador" : S.control ? " · Centro de control" : S.lector ? " · Control de cloro y flujómetros" : " · Técnico");
  $("nueva").hidden = !S.admin; $("equipo").hidden = !S.admin; $("plan").hidden = !S.admin;
  $("incidencia").hidden = !S.control; $("feriados").hidden = !S.admin; $("reportes").hidden = !S.admin;
  $("nav").hidden = !(S.admin || S.lector); $("flujo").hidden = true;
  window.__otLector = !!S.lector;
  try { document.dispatchEvent(new CustomEvent("ot:rol", {detail:S.yo.rol})); } catch(e){}   // módulos aparte (empalmes)
  // El lector solo ve Control de cloro y Flujómetro en el menú.
  for (const b of $("nav").querySelectorAll("button")) b.hidden = !!S.lector && !["cloro","flujo"].includes(b.dataset.v);
  $("hallazgo").hidden = S.admin || S.control;
  $("horas").hidden = S.control; $("he-trab-caja").hidden = !S.admin; $("he-excel").hidden = !S.admin;
  S.horas = null; S.hePeriodo = ""; prepararHoras();
  for (const id of ["buscador","filtros","lista","cuenta"]) $(id).hidden = false;
  if (S.admin) mostrarVista(S.vista || "ordenes");
  if (S.lector){
    // Usuario de solo consulta: ve el reporte de flujómetros y su contraseña; no edita nada.
    for (const id of ["cola","buscador","filtros","nueva","lista","hallazgo","horas","alerta-inc"]) $(id).hidden = true;
    $("cuenta").hidden = false; $("fm-caja").hidden = true;
    const bc = $("nav").querySelector('button[data-v="cloro"]');
    if (bc) bc.click(); else mostrarVista("flujo");
  } else $("fm-caja").hidden = false;
  aviso("");
  vista("v-app"); render(); cargar();
  S.reloj = setInterval(cargar, 30000);
}

$("form-activar").addEventListener("submit", async ev => {
  ev.preventDefault();
  const c = $("a-clave").value, est = $("a-estado");
  if (c !== $("a-clave2").value){ est.textContent = "Las dos contraseñas no coinciden."; return; }
  $("a-enviar").disabled = true; est.textContent = "Guardando…";
  try { const s = await rpc("ot_activar_admin", {p_clave:c}); $("a-clave").value = $("a-clave2").value = ""; est.textContent = ""; entrar(s); }
  catch (e){ est.textContent = e.message; }
  $("a-enviar").disabled = false;
});
$("form-login").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("l-estado"), clave = $("l-clave").value;
  $("l-enviar").disabled = true; est.textContent = "Ingresando…";
  try {
    const r = await rpc("ot_login", {p_usuario:$("l-usuario").value, p_clave:clave});
    if (!r.ok) est.textContent = r.error;
    else { est.textContent = ""; $("l-clave").value = ""; S.temporal = r.usuario.debe_cambiar ? clave : ""; entrar(r); }
  } catch (e){ est.textContent = e.message; }
  $("l-enviar").disabled = false;
});
$("form-cambiar").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("c-estado"), n = $("c-nueva").value;
  if (n !== $("c-nueva2").value){ est.textContent = "Las dos contraseñas nuevas no coinciden."; return; }
  $("c-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_cambiar_mi_clave", {p_token:S.token, p_actual:$("c-actual").value, p_nueva:n});
    $("c-actual").value = $("c-nueva").value = $("c-nueva2").value = ""; est.textContent = "";
    S.yo.debe_cambiar = false; abrirApp();
  } catch (e){ est.textContent = e.message; }
  $("c-enviar").disabled = false;
});
$("form-clave").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("m-estado");
  $("m-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_cambiar_mi_clave", {p_token:S.token, p_actual:$("m-actual").value, p_nueva:$("m-nueva").value});
    $("m-actual").value = $("m-nueva").value = ""; est.textContent = "Contraseña cambiada.";
  } catch (e){ est.textContent = e.message; }
  $("m-enviar").disabled = false;
});
$("salir").addEventListener("click", async () => {
  const t = S.token; cerrarLocal("");
  try { await S.sb.rpc("ot_salir", {p_token:t}); } catch(e){}
});

/* ---------- datos ---------- */
let cargando = false;
async function cargar(){
  if (cargando || !S.token || $("v-app").hidden) return;
  cargando = true;
  try {
    const d = await rpc("ot_listar", {p_token:S.token});
    const hu = JSON.stringify(d.ordenes), he = JSON.stringify([d.trabajadores, d.lectores || [], d.turnos || [], d.turnos_calendario || null]);
    S.turnos = d.turnos || [];
    S.turnosCal = d.turnos_calendario || null;       // null = la base de datos aún no tiene los turnos manuales
    const hp = JSON.stringify(d.plan || []), hm = JSON.stringify(d.flujo_manual || []);
    S.flujoManual = d.flujo_manual || [];
    S.ordenes = d.ordenes; S.trabajadores = d.trabajadores; S.lectores = d.lectores || []; S.plan = d.plan || [];
    if (he !== S.huellaEquipo){ S.huellaEquipo = he; renderEquipo(); }
    if (hp !== S.huellaPlan){ S.huellaPlan = hp; renderPlan(); }
    const hf = JSON.stringify(d.feriados || []);
    if (hf !== S.huellaFer){ S.huellaFer = hf; S.feriados = d.feriados || []; renderFeriados(); }
    S.fuera = !!d.fuera_horario; S.sinHorario = !!d.sin_horario;
    const hi = he + "|" + S.fuera + "|" + S.sinHorario;
    if (S.control && hi !== S.huellaInc){ S.huellaInc = hi; renderIncidencia(); }
    const cambioRep = hu !== S.huella || hp + hm !== S.huellaRep;
    if (hu !== S.huella){ S.huella = hu; render(); }
    if (cambioRep){ S.huellaRep = hp + hm; renderReportes(); renderFlujo(); }
    if ($("aviso").textContent.startsWith("No hay conexión")) aviso("");
  } catch (e){ if (S.token && !$("v-app").hidden) aviso(e.message); }
  cargando = false;
}

function fecha(iso){
  if (!iso) return "";
  const d = new Date(iso), p = n => String(n).padStart(2,"0");
  return p(d.getDate())+"-"+p(d.getMonth()+1)+"-"+d.getFullYear()+" "+p(d.getHours())+":"+p(d.getMinutes());
}
function fechaCorta(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||"");
  return m ? m[3]+"-"+m[2]+"-"+m[1] : "";
}
function hoyIso(){
  const d = new Date(), p = n => String(n).padStart(2,"0");
  return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate());
}
function numTxt(n){ return "OT-" + String(n||0).padStart(4,"0"); }
/* ---------- buscador ---------- */
// Busca por palabras en todo el historial: código (OT-0024, INC-0003, AH-0001), título, detalle, actividad,
// ubicación, técnico, quién la creó, lo que informó el técnico, notas y fechas. Todas las palabras deben aparecer.
function normTxt(t){ return String(t == null ? "" : t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
function textoBusqueda(o){
  const k = o.id + "|" + (o.enviado || "") + "|" + o.estado + "|" + (o.cerrada || "") + "|" + o.trabajador_id;
  S.indiceBusq = S.indiceBusq || {};
  const c = S.indiceBusq[o.id];
  if (c && c.k === k) return c.t;
  const t = normTxt([codigo(o), o.titulo, o.detalle, o.actividad, o.codigo_actividad, o.ubicacion, o.trabajador, o.creada_por,
    o.descripcion_realizada, o.nota_cierre, o.nota_devolucion, ESTADOS[o.estado], o.prioridad,
    o.tipo === "incidencia" ? "incidencia" : esHal(o) ? "autohallazgo hallazgo" : "orden de trabajo",
    o.origen === "plan" ? "preventivo plan" : o.origen === "ronda" ? "ronda" : o.origen === "flujometro" ? "lectura diaria" : "",
    esFlujo(o) ? MEDIDORES[medidorDe(o)] : "", o.metros_cubicos != null ? String(o.metros_cubicos).replace(".", ",") : "",
    o.creada ? fechaCorta(isoLocal(o.creada)) : "", o.fecha_limite ? fechaCorta(o.fecha_limite) : "",
    o.enviado ? fechaCorta(isoLocal(o.enviado)) : "", o.cerrada ? fechaCorta(isoLocal(o.cerrada)) : ""].join(" \n "));
  S.indiceBusq[o.id] = {k, t};
  return t;
}
function coincideBusqueda(o, palabras){
  const t = textoBusqueda(o);
  return palabras.every(w => {
    const m = /^(ot|inc|ah)-?0*(\d+)$/.exec(w);      // "ot-24", "OT0024" o "inc-3" buscan ese código exacto
    if (m) return codigo(o).toLowerCase() === m[1] + "-" + m[2].padStart(4, "0");
    return t.includes(w);
  });
}
function palabrasBusqueda(){ return normTxt(S.busqueda || "").split(/\s+/).filter(Boolean); }
$("buscar").addEventListener("input", ev => {
  const antes = !!(S.busqueda || "").trim();
  S.busqueda = ev.target.value;
  if (!antes && S.busqueda.trim()) S.filtro = "todas";   // al empezar a buscar, mira todo el historial
  render();
});

function enFiltro(o){
  const e = o.estado;
  if (S.filtro === "todas") return true;
  if (S.filtro === "hallazgos") return esHal(o);
  if (S.filtro === "pendientes") return e === "asignada";
  if (S.filtro === "ejecucion") return e === "ejecucion" || e === "devuelta";   // una OT devuelta vuelve a manos del técnico
  return e === S.filtro;
}

/* ---------- aviso por WhatsApp ---------- */
function enlaceWhatsApp(o){
  const num = String(o.telefono || "").replace(/\D/g, "");
  if (num.length < 8) return null;
  const lineas = [
    "*Incidencia INC-" + String(o.numero || 0).padStart(4,"0") + " · Ruta de la Fruta*",
    "Informada: " + fecha(o.creada) + (o.creada_por ? " por " + o.creada_por : ""),
    o.ubicacion ? "Ubicación: " + o.ubicacion : null,
    "Qué pasa: " + o.detalle,
    "Plazo: cerrarla antes del " + fecha(plazoInc(o)),
    "Ciérrala aquí: " + location.origin + location.pathname
  ].filter(Boolean);
  return "https://wa.me/" + num + "?text=" + encodeURIComponent(lineas.join("\n"));
}

/* ---------- plazo de las incidencias ---------- */
// Cada incidencia tiene 24 horas de plazo desde que se informa. A las 12 horas sin cerrar pasa a alerta.
const PLAZO_INC_H = 24, ALERTA_INC_H = 12;
function horasInc(o){ return (Date.now() - new Date(o.creada)) / 3600000; }
function nivelInc(o){
  if (o.tipo !== "incidencia" || o.estado === "cerrada") return 0;
  const hs = horasInc(o);
  return hs >= PLAZO_INC_H ? 2 : hs >= ALERTA_INC_H ? 1 : 0;
}
function plazoInc(o){ return new Date(new Date(o.creada).getTime() + PLAZO_INC_H * 3600000); }

/* ---------- OT de a una: cola y tiempo máximo en ejecución ---------- */
// Cada OT tiene 4 horas como máximo desde que el técnico la acepta hasta que envía su reporte; pasado eso queda en alerta.
const MAX_EJEC_H = 4;
function horasEjec(o){ return esOT(o) && o.estado === "ejecucion" && o.aceptada ? (Date.now() - new Date(o.aceptada)) / 3600000 : 0; }
function excedida(o){ return horasEjec(o) >= MAX_EJEC_H; }
function duracionTxt(x){
  const m = Math.max(0, Math.floor(x * 60)), hs = Math.floor(m / 60);
  return hs ? hs + " h " + String(m % 60).padStart(2, "0") + " min" : m + " min";
}
function porCola(a, b){ return ((a.orden_cola ?? 1e9) - (b.orden_cola ?? 1e9)) || (a.numero - b.numero); }
// Cola de un técnico: sus OT asignadas que aún no acepta, en el orden que definió el administrador.
// El técnico solo recibe sus propias OT, así que para él no hace falta filtrar por técnico.
function colaDe(tid){ return S.ordenes.filter(o => esOT(o) && o.estado === "asignada" && (!tid || o.trabajador_id === tid)).sort(porCola); }
function activasDe(tid){ return S.ordenes.filter(o => esOT(o) && (o.estado === "ejecucion" || o.estado === "devuelta") && (!tid || o.trabajador_id === tid)); }
function firmaAlertas(){ return S.ordenes.map(o => nivelInc(o) + (o.estado === "ejecucion" ? "." + Math.floor(horasEjec(o) * 12) : "")).join(""); }
let ultimaFirma = "";
setInterval(() => {            // el paso del tiempo cambia las alertas aunque no cambien los datos
  if ($("v-app").hidden) return;
  const f = firmaAlertas();
  if (f !== ultimaFirma){ render(); renderReportes(); }
}, 60000);

/* ---------- render ---------- */
function render(){
  if (S.lector) return;   // el lector no tiene lista de órdenes
  if (eligiendoFoto()){ S.renderPendiente = true; return; }
  const act = document.activeElement, actId = act && act.id;
  let sel = null;
  try { if (actId && act.selectionStart != null) sel = [act.selectionStart, act.selectionEnd]; } catch(e){}

  const jefe = S.admin || S.control;
  const peso = jefe ? {revision:0, devuelta:1, ejecucion:2, asignada:3, cerrada:4} : {devuelta:0, ejecucion:1, asignada:2, revision:3, cerrada:4};
  ultimaFirma = firmaAlertas();
  const enCola = (a, b) => a.estado === "asignada" && b.estado === "asignada"
    ? ((a.tipo === "incidencia" ? 0 : 1) - (b.tipo === "incidencia" ? 0 : 1)) || (esOT(a) && esOT(b) ? porCola(a, b) : 0) : 0;
  let items = S.ordenes.slice().sort((a,b) => (jefe ? nivelInc(b) - nivelInc(a) : 0) || (excedida(b) - excedida(a)) || (peso[a.estado]-peso[b.estado]) || enCola(a, b) || (new Date(b.creada) - new Date(a.creada)));
  const enAlerta = jefe ? items.filter(o => nivelInc(o) > 0) : [];
  const otAlerta = items.filter(excedida);
  const ban = $("alerta-inc"), lineas = [];
  if (enAlerta.length){
    const venc = enAlerta.filter(o => nivelInc(o) === 2).length;
    lineas.push((enAlerta.length === 1 ? "1 incidencia lleva" : enAlerta.length + " incidencias llevan") + " más de " + ALERTA_INC_H + " horas sin cerrar" +
      (venc ? "; " + (venc === 1 ? "1 ya superó" : venc + " ya superaron") + " el plazo de " + PLAZO_INC_H + " horas." : "."));
  }
  if (otAlerta.length){
    lineas.push(S.admin
      ? (otAlerta.length === 1 ? "1 OT lleva" : otAlerta.length + " OT llevan") + " más de " + MAX_EJEC_H + " horas en ejecución: " +
        otAlerta.map(o => numTxt(o.numero) + " de " + o.trabajador + " (" + duracionTxt(horasEjec(o)) + ")").join(", ") + "."
      : "Tu " + numTxt(otAlerta[0].numero) + " lleva más de " + MAX_EJEC_H + " horas en ejecución. Termínala y envía el reporte.");
  }
  ban.hidden = !lineas.length;
  ban.textContent = lineas.join("\n");
  renderCola();
  const palabras = palabrasBusqueda(), todos = items;
  if (palabras.length) items = items.filter(o => coincideBusqueda(o, palabras));
  const info = $("buscar-info");
  info.textContent = palabras.length ? (items.length ? (items.length === 1 ? "1 trabajo encontrado" : items.length + " trabajos encontrados") + " de " + todos.length + "." : "Ningún trabajo coincide con la búsqueda.") : "";
  const cuenta = {todas:items.length, pendientes:0, ejecucion:0, revision:0, cerrada:0, hallazgos:items.filter(esHal).length};
  for (const o of items){
    if (o.estado === "asignada") cuenta.pendientes++; else if (o.estado === "devuelta") cuenta.ejecucion++; else cuenta[o.estado]++;
  }
  const f = $("filtros"); f.replaceChildren();
  const rotulos = [["todas","Todas"],["pendientes", jefe ? "Sin aceptar" : "Por aceptar"],["ejecucion","En ejecución"],
                   ["revision", jefe ? "Por revisar" : "Enviadas"],["cerrada","Cerradas"]].concat(S.control ? [] : [["hallazgos","Autohallazgos"]]);
  for (const [k, t] of rotulos){
    f.append(h("button", {class:"filtro", type:"button", id:"f-"+k, "aria-pressed": String(S.filtro===k),
      onclick: () => { S.filtro = k; render(); }}, h("b", null, cuenta[k]), h("span", null, t)));
  }
  const lista = $("lista"); lista.replaceChildren();
  const vis = items.filter(enFiltro);
  if (!vis.length){
    lista.append(h("p", {class:"nota"},
      palabras.length ? (items.length ? "Ningún resultado de la búsqueda está en este estado. Elige Todas." : "No hay trabajos que coincidan con «" + S.busqueda.trim() + "». Prueba con otra palabra.")
      : items.length ? "No hay órdenes en este estado."
      : S.control ? "No hay incidencias registradas."
      : S.admin ? "Todavía no has asignado órdenes de trabajo."
      : "No tienes órdenes de trabajo asignadas por ahora."));
  }
  for (const o of vis) lista.append(tarjeta(o));
  if (actId){
    const el = $(actId);
    if (el && el !== document.activeElement){ el.focus({preventScroll:true}); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch(e){} }
  }
}

function bloque(rot, ...kids){ return h("div", {class:"bloque"}, h("span", {class:"rot"}, rot), ...kids); }

// Fotos guardadas de un trabajo: números de 1 a 5 (foto, foto2 … foto5).
const MAX_FOTOS = 5;
function fotosGuardadas(o){ return Array.isArray(o.fotos) ? o.fotos : [o.tiene_foto ? 1 : 0, o.tiene_foto2 ? 2 : 0].filter(Boolean); }
function claveFoto(o, n){ return o.id + "|" + (o.enviado || "") + "|" + (o.fotos_cambio || "") + "|" + n; }
function imagen(o, n){
  if (!fotosGuardadas(o).includes(n)) return h("p", {class:"nota"}, "Sin foto.");
  const k = claveFoto(o, n);
  if (S.fotos[k]) return h("img", {class:"foto", alt:"Foto " + n + " del trabajo", src:S.fotos[k]});
  if (S.fotos[k] === "") return h("p", {class:"nota"}, "La foto no se pudo cargar.");
  if (!S.pidiendoFoto[k]){
    S.pidiendoFoto[k] = true;
    rpc("ot_foto", {p_token:S.token, p_ot:o.id, p_n:n})
      .then(d => { S.fotos[k] = (typeof d === "string" && d.startsWith("data:image/")) ? d : ""; })
      .catch(() => { S.fotos[k] = ""; })
      .then(() => { delete S.pidiendoFoto[k]; if (!$("v-app").hidden) render(); });
  }
  return h("p", {class:"nota"}, "Cargando foto…");
}
function galeria(o){
  const ns = fotosGuardadas(o);
  if (!ns.length && o.fotos_borradas)
    return bloque("Fotos", h("p", {class:"nota"}, "Las fotos se eliminaron el " + fecha(o.fotos_borradas) + " para liberar espacio. Están en el informe descargado de ese período."));
  return bloque(ns.length > 1 ? "Fotos (" + ns.length + ")" : "Foto",
    h("div", {class:"fotos"}, ns.length ? ns.map(n => imagen(o, n)) : h("p", {class:"nota"}, "Sin foto.")));
}

// Editor de fotos: cada elemento de la lista es {n} (foto ya guardada) o {file, vista} (foto nueva elegida en el teléfono).
// El técnico puede agregar hasta 'max', reemplazar cualquiera o quitarla y elegir otra antes de enviar.
function listaFotos(o){ return o ? fotosGuardadas(o).map(n => ({n})) : []; }
function soltarVistas(lista){ for (const it of lista || []) if (it.vista) URL.revokeObjectURL(it.vista); }
function conFotos(lista){ return lista.filter(it => it.file || it.n); }
// Mientras el técnico tiene abierta la cámara o la galería, la página no se redibuja (si no, el campo de foto se pierde).
function eligiendoFoto(){ return S.eligiendoFoto && Date.now() - S.eligiendoFoto < 180000; }
function terminarEleccion(){ if (!S.eligiendoFoto) return; S.eligiendoFoto = 0; if (S.renderPendiente){ S.renderPendiente = false; render(); } }
window.addEventListener("focus", () => setTimeout(() => { if (eligiendoFoto() && Date.now() - S.eligiendoFoto > 1500) terminarEleccion(); }, 1200));
// Una casilla de foto siempre a la vista (la obligatoria) y el botón "Agregar más fotos" suma casillas hasta 'max'.
// Cada casilla se puede cambiar o quitar antes de enviar.
function editorFotos(clave, lista, o, opts, refrescar){
  const max = opts.max || MAX_FOTOS, bloqueado = !!opts.ocupado;
  if (!lista.length) lista.push({});
  const caja = h("div", {class:"bloque fotos-editor"}, h("span", {class:"rot"}, opts.titulo || "Fotos"));
  const casillas = h("div", {class:"fotos-casillas"});
  lista.forEach((it, i) => {
    const tiene = !!(it.file || it.n);
    const vista = it.vista ? h("img", {class:"foto", alt:"Foto " + (i+1) + " elegida", src:it.vista}) : it.n ? imagen(o, it.n) : null;
    const inp = h("input", {type:"file", accept:"image/*", id:clave + "-f" + i, disabled:bloqueado,
      onclick: () => { S.eligiendoFoto = Date.now(); },
      oncancel: () => terminarEleccion(),
      onchange: ev => {
        const f = ev.target.files && ev.target.files[0];
        S.eligiendoFoto = 0; S.renderPendiente = false;
        if (f){
          if (it.vista) URL.revokeObjectURL(it.vista);
          lista[i] = {file:f, vista:URL.createObjectURL(f)};
        }
        refrescar();
      }});
    const nombre = "Foto " + (i+1) + (i === 0 && opts.obligatoria ? " (obligatoria)" : " (opcional)");
    casillas.append(h("div", {class:"foto-casilla"},
      h("label", {for:inp.id}, nombre),
      vista,
      tiene ? h("span", {class:"nota"}, it.file ? "Foto lista. Para cambiarla, elige otra:" : "Foto guardada. Para cambiarla, elige otra:") : null,
      inp,
      (i > 0 || tiene) ? h("button", {class:"btn peligro", type:"button", id:clave + "-q" + i, disabled:bloqueado,
        onclick: () => {
          if (it.vista) URL.revokeObjectURL(it.vista);
          if (i === 0 && lista.length === 1) lista[0] = {}; else lista.splice(i, 1);
          refrescar();
        }}, tiene ? "Quitar foto" : "Quitar casilla") : null));
  });
  caja.append(casillas);
  if (lista.length < max)
    caja.append(h("div", {class:"acciones"},
      h("button", {class:"btn", type:"button", id:clave + "-mas", disabled:bloqueado, onclick: () => { lista.push({}); refrescar(); }}, "Agregar más fotos"),
      h("span", {class:"nota"}, lista.length + " de " + max + " fotos")));
  else if (max > 1) caja.append(h("p", {class:"nota"}, "Llegaste al máximo de " + max + " fotos."));
  return caja;
}
// Prepara la lista para la base de datos: fotos nuevas reducidas a JPG y {n} para las que se conservan.
async function fotosParaEnviar(lista){
  const r = [];
  for (const it of conFotos(lista)){
    if (!it.file){ r.push({n:it.n}); continue; }
    try { r.push(await prepararFoto(it.file)); }
    catch (e){ throw new Error("No se pudo procesar la foto " + (r.length + 1) + ". Prueba con otra imagen en JPG o PNG."); }
  }
  return r;
}
// El técnico corrige las fotos de un reporte ya enviado mientras el administrador no lo cierre.
function corregirFotos(o){
  const id = o.id, ocupado = !!S.ocupado[id];
  S.corregir = S.corregir || {};
  const lista = S.corregir[id];
  if (!lista) return h("div", {class:"acciones"},
    h("button", {class:"btn", type:"button", id:"cfo-"+id, onclick: () => { S.corregir[id] = listaFotos(o); render(); }}, "Corregir fotos"),
    h("span", {class:"nota"}, "Si una foto quedó mal, puedes reemplazarla, quitarla o agregar otra mientras no se cierre."));
  return h("div", {class:"lista"},
    editorFotos("cf-"+id, lista, o, {max: esFlujo(o) ? 1 : MAX_FOTOS, obligatoria:true, titulo:"Corregir fotos", ocupado}, render),
    h("div", {class:"acciones"},
      h("button", {class:"btn principal", type:"button", id:"cfg-"+id, disabled:ocupado,
        onclick: async () => {
          if (!conFotos(lista).length){ S.errores[id] = "Debe quedar al menos una foto."; render(); return; }
          S.ocupado[id] = true; delete S.errores[id]; render();
          try {
            await rpc("ot_fotos_guardar", {p_token:S.token, p_ot:id, p_fotos: await fotosParaEnviar(lista)});
            soltarVistas(lista); delete S.corregir[id];
          } catch (e){ S.errores[id] = e.message; }
          delete S.ocupado[id];
          await cargar(); render();
        }}, ocupado ? "Guardando…" : "Guardar fotos"),
      h("button", {class:"btn", type:"button", id:"cfc-"+id, disabled:ocupado,
        onclick: () => { soltarVistas(lista); delete S.corregir[id]; delete S.errores[id]; render(); }}, "Cancelar")));
}

function tarjeta(o){
  const estado = o.estado, id = o.id, inc = o.tipo === "incidencia", hal = esHal(o), jefe = S.admin || S.control;
  const necesitaAccion = (jefe && inc && estado !== "cerrada") || (S.admin ? estado === "revision" : S.control ? false : (estado === "asignada" || estado === "ejecucion" || estado === "devuelta"));
  const nivel = nivelInc(o), exc = excedida(o), roja = (jefe && nivel > 0) || exc;
  const rotEstado = jefe && nivel > 0 ? (nivel === 2 ? "Plazo vencido" : "Sin cerrar hace " + Math.floor(horasInc(o)) + " h")
    : exc ? "Más de " + MAX_EJEC_H + " h en ejecución"
    : hal ? (estado === "cerrada" ? "Revisado" : jefe ? "Por revisar" : "Enviado")
    : inc && estado === "asignada" ? "Abierta" : inc && estado === "devuelta" ? "Reabierta" : ESTADOS[estado];
  const cola = !inc && estado === "asignada" ? colaDe(S.admin ? o.trabajador_id : null) : null;
  const lugar = cola ? cola.findIndex(x => x.id === id) + 1 : 0;
  const abierto = (id in S.abiertos) ? S.abiertos[id] : necesitaAccion;
  const vencida = estado !== "cerrada" && o.fecha_limite && o.fecha_limite < hoyIso();
  const meta = h("div", {class:"meta"},
    jefe ? h("span", null, o.trabajador) : null,
    inc ? h("span", null, "Incidencia fuera de horario") : null,
    hal ? h("span", null, "Autohallazgo") : null,
    hal && !jefe ? h("span", null, "Informado el " + fecha(o.creada)) : null,
    o.ubicacion ? h("span", null, o.ubicacion) : null,
    o.origen === "plan" ? h("span", null, "Preventivo") : null,
    o.origen === "ronda" ? h("span", null, "Ronda automática de turno") : null,
    esFlujo(o) ? h("span", null, MEDIDORES[medidorDe(o)]) : null,
    o.origen === "flujometro" ? h("span", null, "Lectura diaria automática") : null,
    !inc && o.prioridad && o.prioridad !== "Normal" ? h("span", null, "Prioridad " + o.prioridad.toLowerCase()) : null,
    o.fecha_limite ? h("span", {class: vencida ? "vencida" : null}, (vencida ? "Vencida el " : "Límite ") + fechaCorta(o.fecha_limite)) : null,
    lugar ? h("span", null, lugar === 1 ? "Primera en la cola" : "Lugar " + lugar + " en la cola") : null,
    !inc && estado === "ejecucion" && o.aceptada ? h("span", {class: exc ? "vencida" : null}, "En ejecución hace " + duracionTxt(horasEjec(o))) : null);
  const cab = h("button", {class:"ot-cab", type:"button", id:"cab-"+id, "aria-expanded": String(abierto),
    onclick: () => { S.abiertos[id] = !abierto; render(); }},
    h("div", {class:"ot-linea"}, h("span", {class:"num"}, codigo(o)), h("span", {class:"pill " + (roja ? "e-devuelta" : "e-"+estado)}, rotEstado)),
    h("h3", null, o.titulo), meta);
  const card = h("article", {class:"ot e-"+estado + (roja ? " alerta" : "")}, cab);
  if (!abierto) return card;

  const cuerpo = h("div", {class:"ot-cuerpo"});
  if (o.actividad) cuerpo.append(bloque("Código de actividad", h("p", {class:"cod"}, o.actividad)));
  if (o.cantidad != null) cuerpo.append(bloque("Cantidad programada", h("p", {class:"cod"}, cantTxt(o.cantidad) + " " + (o.unidad || "UN"))));
  if (hal){
    cuerpo.append(bloque("Ubicación", h("p", null, o.ubicacion || "—")));
    cuerpo.append(bloque("Descripción del hallazgo", h("p", null, o.detalle)));
    if (o.descripcion_realizada) cuerpo.append(bloque("Qué hizo el técnico", h("p", null, o.descripcion_realizada)));
    if (!(S.corregir && S.corregir[id])) cuerpo.append(galeria(o));
    cuerpo.append(h("p", {class:"nota"}, "Informado el " + fecha(o.creada) + " por " + o.trabajador + "."));
    if (!jefe && estado === "revision"){
      cuerpo.append(h("p", {class:"nota"}, "Enviado. Falta que el administrador lo revise."));
      cuerpo.append(corregirFotos(o));
    }
    if (estado === "cerrada")
      cuerpo.append(bloque("Revisión", h("p", null, "Revisado el " + fecha(o.cerrada) + (o.nota_cierre ? "\n" + o.nota_cierre : ""))));
    if (S.errores[id]) cuerpo.append(h("p", {class:"mensaje"}, S.errores[id]));
    if (S.admin) cuerpo.append(accionesAdmin(o));
    card.append(cuerpo);
    return card;
  }
  cuerpo.append(bloque(inc ? "Qué está pasando" : "Detalle del trabajo", h("p", null, o.detalle)));
  cuerpo.append(h("p", {class:"nota"}, inc ? "Informada el " + fecha(o.creada) + (o.creada_por ? " por " + o.creada_por : "") : "Asignada el " + fecha(o.creada)));
  if (o.aceptada) cuerpo.append(h("p", {class:"nota"}, "Aceptada el " + fecha(o.aceptada) + ", " + horasTxt(horasEntre(o.creada, o.aceptada)) + " después de " + (inc ? "informada" : "asignada") + "."));
  if (inc && estado !== "cerrada")
    cuerpo.append(h("p", {class: nivel ? "devol" : "nota"}, (nivel === 2 ? "Plazo vencido: había que cerrarla antes del " : "Plazo de " + PLAZO_INC_H + " horas: hay que cerrarla antes del ") + fecha(plazoInc(o)) + "."));
  if (inc && estado === "cerrada" && o.cerrada)
    cuerpo.append(h("p", {class:"nota"}, new Date(o.cerrada) <= plazoInc(o) ? "Cerrada dentro del plazo de " + PLAZO_INC_H + " horas." : "Cerrada fuera del plazo de " + PLAZO_INC_H + " horas."));
  if (o.nota_reasignacion) cuerpo.append(h("p", {class:"nota"}, o.nota_reasignacion));
  if (estado === "devuelta" && o.nota_devolucion)
    cuerpo.append(h("div", {class:"devol"}, h("b", null, "Devuelta por el administrador: "), o.nota_devolucion));
  if (!inc && estado === "ejecucion" && o.aceptada)
    cuerpo.append(h("p", {class: exc ? "devol" : "nota"}, exc
      ? "Superó el tiempo máximo de " + MAX_EJEC_H + " horas: lleva " + duracionTxt(horasEjec(o)) + " en ejecución."
      : "Tiempo máximo: " + MAX_EJEC_H + " horas desde que se aceptó. Lleva " + duracionTxt(horasEjec(o)) + "; queda " + duracionTxt(MAX_EJEC_H - horasEjec(o)) + "."));

  const editable = !jefe && (estado === "ejecucion" || estado === "devuelta");
  if (o.enviado && !editable){
    const flu = esFlujo(o);
    cuerpo.append(h("div", {class:"lista"},
      inc || flu ? null : bloque("Código de actividad informado por el técnico", h("p", {class:"cod"}, o.codigo_actividad || "—")),
      flu ? bloque("Lectura del flujómetro", h("p", {class:"cod"}, o.metros_cubicos != null ? m3Txt(o.metros_cubicos) + " m³" : "—"))
          : bloque(inc ? "Cómo se resolvió" : "Trabajo realizado", h("p", null, o.descripcion_realizada || "—")),
      S.corregir && S.corregir[id] ? null : galeria(o),
      h("p", {class:"nota"}, (inc ? "Cierre informado el " : "Reporte enviado el ") + fecha(o.enviado))));
  }
  if (jefe && estado === "devuelta") cuerpo.append(h("p", {class:"nota"}, inc ? "Reabierta. Esperando que el técnico la cierre otra vez." : "Esperando que el técnico corrija y reenvíe."));
  if (jefe && estado === "asignada") cuerpo.append(h("p", {class:"nota"}, inc ? "El técnico de turno aún no la acepta."
    : "El técnico aún no acepta la OT. Es la " + lugar + "ª de su cola; cambia el orden en Cola de trabajo, arriba."));
  if (jefe && estado === "ejecucion") cuerpo.append(h("p", {class:"nota"}, inc ? "En ejecución: el técnico de turno la aceptó y aún no la cierra." : "En ejecución: el técnico la aceptó y aún no envía su reporte."));
  const activa = !jefe && !inc && estado === "asignada" ? activasDe(null)[0] : null;
  if (activa)
    cuerpo.append(h("p", {class:"nota"}, "Las OT se hacen de a una. Primero termina la " + numTxt(activa.numero) +
      (activa.estado === "devuelta" ? ", que te devolvieron para corregir," : "") + " y envía su reporte."));
  else if (!jefe && !inc && estado === "asignada" && lugar > 1)
    cuerpo.append(h("p", {class:"nota"}, "Está en el lugar " + lugar + " de tu cola. Te toca primero la " + numTxt(cola[0].numero) + "; el administrador define el orden."));
  else if (!jefe && estado === "asignada"){
    cuerpo.append(h("div", {class:"acciones"},
      h("button", {class:"btn principal", type:"button", id:"ace-"+id, disabled:!!S.ocupado[id],
        onclick: () => accion(id, "ot_aceptar", {p_ot:id}, () => { S.abiertos[id] = true; })}, S.ocupado[id] ? "Aceptando…" : inc ? "Aceptar incidencia" : "Aceptar OT"),
      h("span", {class:"nota"}, "Al aceptarla queda en ejecución y podrás " + (inc ? "cerrarla." : "enviar tu reporte. Tienes " + MAX_EJEC_H + " horas como máximo."))));
  }
  if (editable) cuerpo.append(formReporte(o));
  if (!jefe && estado === "revision"){
    cuerpo.append(h("p", {class:"nota"}, "Reporte enviado. Falta que el administrador cierre la OT."));
    cuerpo.append(corregirFotos(o));
  }
  if (estado === "cerrada")
    cuerpo.append(bloque("Cierre", h("p", null, "Cerrada el " + fecha(o.cerrada) + (inc ? " por " + o.trabajador : "") + (o.nota_cierre ? "\n" + o.nota_cierre : ""))));
  if (inc && jefe && estado !== "cerrada"){
    const enlace = enlaceWhatsApp(o);
    cuerpo.append(enlace
      ? h("div", {class:"acciones"}, h("a", {class:"btn wa", id:"wa-"+id, href:enlace, target:"_blank", rel:"noopener"}, "Avisar por WhatsApp a " + o.trabajador),
          h("span", {class:"nota"}, "Se abre WhatsApp con el mensaje escrito; solo falta enviarlo."))
      : h("p", {class:"nota"}, "No se puede avisar por WhatsApp: falta el teléfono de " + o.trabajador + ". El administrador lo agrega en Equipo."));
  }
  if (S.errores[id]) cuerpo.append(h("p", {class:"mensaje"}, S.errores[id]));
  if (S.admin) cuerpo.append(accionesAdmin(o));
  card.append(cuerpo);
  return card;
}

/* ---------- cola de trabajo (administrador) ---------- */
function renderCola(){
  const sec = $("cola");
  if (!S.admin){ sec.hidden = true; return; }
  const caja = $("cola-lista"); caja.replaceChildren();
  const ids = new Set(S.trabajadores.filter(t => t.rol === "trabajador" && t.activo).map(t => t.id));
  for (const o of S.ordenes) if (esOT(o) && o.estado !== "cerrada" && o.estado !== "revision") ids.add(o.trabajador_id);
  const nombre = id => (S.trabajadores.find(t => t.id === id) || {}).nombre || (S.ordenes.find(o => o.trabajador_id === id) || {}).trabajador || "Técnico";
  const tecnicos = [...ids].map(id => ({id, nombre:nombre(id)})).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  if (!tecnicos.length) caja.append(h("p", {class:"nota"}, "No hay técnicos activos."));
  for (const t of tecnicos){
    const cola = colaDe(t.id), act = activasDe(t.id);
    const bloq = h("div", {class:"trab"}, h("div", {class:"trab-cab"}, h("b", null, t.nombre),
      h("span", {class:"usr"}, cola.length ? cola.length + " OT en cola" : "Cola vacía")));
    if (!act.length) bloq.append(h("p", {class:"nota"}, "Sin OT en ejecución." + (cola.length ? " Puede aceptar la " + numTxt(cola[0].numero) + "." : "")));
    for (const a of act){
      const exc = excedida(a);
      bloq.append(h("p", {class: exc ? "devol" : "nota"}, h("b", null, numTxt(a.numero) + " · " + a.titulo), " — ",
        a.estado === "devuelta" ? "devuelta para corregir"
        : "en ejecución hace " + duracionTxt(horasEjec(a)) + (exc ? ", superó las " + MAX_EJEC_H + " horas" : "")));
    }
    if (cola.length){
      const ol = h("ol", {class:"cola"});
      cola.forEach((o, i) => {
        const oc = !!S.ocupado["cola"];
        ol.append(h("li", null,
          h("span", {class:"cola-t"}, h("b", null, numTxt(o.numero)), " " + o.titulo,
            o.fecha_limite ? h("span", {class:"usr"}, " · límite " + fechaCorta(o.fecha_limite)) : null,
            o.prioridad && o.prioridad !== "Normal" ? h("span", {class:"usr"}, " · " + o.prioridad.toLowerCase()) : null),
          h("span", {class:"acciones"},
            h("button", {class:"btn chico", type:"button", id:"cs-"+o.id, disabled: oc || i === 0, "aria-label":"Subir " + numTxt(o.numero),
              onclick: () => moverCola(o.id, "subir")}, "↑"),
            h("button", {class:"btn chico", type:"button", id:"cb-"+o.id, disabled: oc || i === cola.length - 1, "aria-label":"Bajar " + numTxt(o.numero),
              onclick: () => moverCola(o.id, "bajar")}, "↓"),
            i > 1 ? h("button", {class:"btn chico", type:"button", id:"cp-"+o.id, disabled: oc,
              onclick: () => moverCola(o.id, "primero")}, "Primero") : null)));
      });
      bloq.append(ol);
    }
    caja.append(bloq);
  }
}
async function moverCola(id, a){
  if (S.ocupado["cola"]) return;
  S.ocupado["cola"] = true; $("cola-estado").textContent = ""; renderCola();
  try { await rpc("ot_cola_mover", {p_token:S.token, p_ot:id, p_a:a}); }
  catch (e){ $("cola-estado").textContent = e.message; }
  delete S.ocupado["cola"];
  await cargar(); render();
}

function formReporte(o){
  const id = o.id, inc = o.tipo === "incidencia";
  if (esFlujo(o)) return formFlujo(o);
  const b = S.borradores[id] || (S.borradores[id] = {codigo:o.codigo_actividad||o.actividad||"", descripcion:o.descripcion_realizada||"", fotos:listaFotos(o)});
  const ocupado = !!S.ocupado[id];
  const selCod = h("select", {id:"cod-"+id, required:true, onchange: ev => { b.codigo = ev.target.value; }});
  opcionesActividad(selCod, b.codigo);
  return h("form", {class:"lista", onsubmit: ev => { ev.preventDefault(); enviarReporte(o); }},
    h("span", {class:"bloque"}, h("span", {class:"rot"}, inc ? "Cierre de la incidencia" : "Tu reporte")),
    inc ? null : h("label", {for:"cod-"+id}, "Código de actividad realizado", selCod),
    h("label", {for:"des-"+id}, inc ? "Cómo se resolvió" : "Descripción del trabajo realizado",
      h("textarea", {id:"des-"+id, required:true, maxlength:"4000", value:b.descripcion,
        oninput: ev => { b.descripcion = ev.target.value; }})),
    editorFotos("fot-"+id, b.fotos, o, {max:MAX_FOTOS, obligatoria:!inc, titulo: inc ? "Fotos (opcionales)" : "Fotos del trabajo", ocupado}, render),
    h("div", {class:"acciones"},
      h("button", {class:"btn principal", type:"submit", id:"env-"+id, disabled:ocupado},
        ocupado ? "Enviando…" : inc ? "Cerrar incidencia" : o.enviado ? "Reenviar reporte" : "Enviar reporte")));
}

// Flujómetro: solo la foto del medidor y los metros cúbicos.
function formFlujo(o){
  const id = o.id, ocupado = !!S.ocupado[id];
  const b = S.borradores[id] || (S.borradores[id] = {m3:o.metros_cubicos != null ? String(o.metros_cubicos).replace(".", ",") : "", file:null, vista:null});
  const prev = b.vista ? h("img", {class:"foto", alt:"Foto seleccionada", src:b.vista}) : o.tiene_foto ? imagen(o, 1) : null;
  return h("form", {class:"lista", onsubmit: ev => { ev.preventDefault(); enviarFlujo(o); }},
    h("span", {class:"bloque"}, h("span", {class:"rot"}, "Lectura del " + MEDIDORES[medidorDe(o)].charAt(0).toLowerCase() + MEDIDORES[medidorDe(o)].slice(1))),
    h("label", {for:"m3-"+id}, "Metros cúbicos (m³)",
      h("input", {id:"m3-"+id, required:true, inputmode:"decimal", maxlength:"14", placeholder:"Ej.: 1250,5", value:b.m3,
        oninput: ev => { b.m3 = ev.target.value; }})),
    h("label", {for:"fot-"+id}, prev ? "Cambiar foto" : "Foto del flujómetro",
      h("input", {id:"fot-"+id, type:"file", accept:"image/*",
        onchange: ev => {
          const file = ev.target.files && ev.target.files[0];
          if (!file) return;
          if (b.vista) URL.revokeObjectURL(b.vista);
          b.file = file; b.vista = URL.createObjectURL(file); render();
        }})),
    prev,
    h("div", {class:"acciones"},
      h("button", {class:"btn principal", type:"submit", id:"env-"+id, disabled:ocupado},
        ocupado ? "Enviando…" : o.enviado ? "Reenviar lectura" : "Enviar lectura")));
}
// Acepta "1250,5", "1250.5" y "1.250,5".
function leerM3(t){
  let v = String(t || "").trim().replace(/\s/g, "");
  if (!v) return null;
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
}
async function enviarFlujo(o){
  const id = o.id, b = S.borradores[id];
  if (!b || S.ocupado[id]) return;
  const m3 = leerM3(b.m3);
  if (m3 == null){ S.errores[id] = "Escribe los metros cúbicos solo con números, por ejemplo 1250,5."; render(); return; }
  if (!b.file && !o.tiene_foto){ S.errores[id] = "Agrega la foto del flujómetro antes de enviar."; render(); return; }
  S.ocupado[id] = true; delete S.errores[id]; render();
  try {
    let foto = null;
    if (b.file){
      try { foto = await prepararFoto(b.file); }
      catch (e){ throw new Error("No se pudo procesar la foto. Prueba con otra imagen en JPG o PNG."); }
    }
    await rpc("ot_reportar", {p_token:S.token, p_ot:id, p_codigo:FLUJO, p_descripcion:"", p_foto:foto, p_foto2:null, p_m3:m3});
    if (b.vista) URL.revokeObjectURL(b.vista);
    delete S.borradores[id]; delete S.abiertos[id];
  } catch (e){ S.errores[id] = e.message; }
  delete S.ocupado[id];
  await cargar(); render();
}

function accionesAdmin(o){
  const id = o.id, estado = o.estado, ocupado = !!S.ocupado[id], hal = esHal(o);
  const caja = h("div", {class:"lista"});
  if (estado === "revision"){
    caja.append(h("label", {for:"nota-"+id}, hal ? "Nota de revisión (opcional)" : "Nota (obligatoria si devuelves la OT)",
      h("textarea", {id:"nota-"+id, maxlength:"1000", value:S.notas[id]||"", style:"min-height:60px",
        oninput: ev => { S.notas[id] = ev.target.value; }})));
  }
  const incAbierta = o.tipo === "incidencia" && estado !== "cerrada";
  if ((estado === "asignada" && esOT(o)) || incAbierta){
    // OT: se mueve mientras nadie la acepte y entra al final de la cola del nuevo técnico.
    // Incidencia: se reasigna mientras no esté cerrada y queda abierta para que el nuevo técnico la acepte.
    const otros = S.trabajadores.filter(t => t.rol === "trabajador" && t.activo && t.id !== o.trabajador_id);
    if (otros.length){
      S.mover = S.mover || {};
      if (!otros.some(t => t.id === S.mover[id])) S.mover[id] = "";
      const sel = h("select", {id:"mov-"+id, onchange: ev => { S.mover[id] = ev.target.value; render(); }},
        h("option", {value:""}, "Elige otro técnico"), otros.map(t => h("option", {value:t.id}, t.nombre)));
      sel.value = S.mover[id];
      caja.append(h("label", {for:"mov-"+id}, incAbierta ? "Reasignar esta incidencia a otro técnico" : "Mover esta OT a otro técnico", sel),
        h("div", {class:"acciones"},
          h("button", {class:"btn", type:"button", id:"movb-"+id, disabled: ocupado || !S.mover[id],
            onclick: () => accion(id, "ot_reasignar", {p_ot:id, p_trabajador:S.mover[id]}, () => { delete S.mover[id]; })},
            ocupado ? (incAbierta ? "Reasignando…" : "Moviendo…") : (incAbierta ? "Reasignar incidencia" : "Mover OT")),
          h("span", {class:"nota"}, incAbierta
            ? (estado === "asignada" ? "El técnico elegido la recibe abierta para aceptarla. Avísale por WhatsApp después."
              : "Vuelve a quedar abierta: el técnico elegido debe aceptarla. " + o.trabajador + " deja de verla. Avísale por WhatsApp después.")
            : "Queda al final de la cola del técnico elegido.")));
    }
  }
  const fila = h("div", {class:"acciones"});
  if (estado === "revision"){
    fila.append(h("button", {class:"btn principal", type:"button", id:"cer-"+id, disabled:ocupado,
      onclick: () => accion(id, "ot_cerrar", {p_ot:id, p_nota:S.notas[id]||""}, () => { delete S.notas[id]; delete S.abiertos[id]; })}, hal ? "Marcar como revisado" : "Cerrar OT"));
    if (!hal) fila.append(h("button", {class:"btn", type:"button", id:"dev-"+id, disabled:ocupado,
      onclick: () => {
        if (!(S.notas[id]||"").trim()){ S.errores[id] = "Escribe en la nota qué debe corregir el técnico."; render(); return; }
        accion(id, "ot_devolver", {p_ot:id, p_nota:S.notas[id]}, () => { delete S.notas[id]; });
      }}, "Devolver al técnico"));
  }
  if (estado === "cerrada"){
    fila.append(h("button", {class:"btn", type:"button", id:"rea-"+id, disabled:ocupado,
      onclick: () => accion(id, "ot_reabrir", {p_ot:id})}, hal ? "Volver a por revisar" : "Reabrir OT"));
  }
  if (S.confirmar[id]){
    fila.append(h("button", {class:"btn peligro", type:"button", id:"eli2-"+id, disabled:ocupado,
      onclick: () => accion(id, "ot_eliminar", {p_ot:id}, () => { delete S.confirmar[id]; })}, hal ? "Sí, eliminar este autohallazgo" : "Sí, eliminar esta OT"),
      h("button", {class:"btn", type:"button", id:"can-"+id, onclick: () => { delete S.confirmar[id]; render(); }}, "Cancelar"));
  } else {
    fila.append(h("button", {class:"btn peligro", type:"button", id:"eli-"+id,
      onclick: () => { S.confirmar[id] = true; render(); }}, "Eliminar"));
  }
  caja.append(fila);
  return caja;
}

async function accion(id, fn, args, alTerminar){
  if (S.ocupado[id]) return;
  S.ocupado[id] = true; delete S.errores[id]; render();
  try { await rpc(fn, Object.assign({p_token:S.token}, args)); if (alTerminar) alTerminar(); }
  catch (e){ S.errores[id] = e.message; }
  delete S.ocupado[id];
  await cargar(); render();
}

/* ---------- fotos ---------- */
async function aJpegDataUrl(file, lado, calidad){
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const s = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth*s)); c.height = Math.max(1, Math.round(img.naturalHeight*s));
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", calidad);
  } finally { URL.revokeObjectURL(url); }
}
async function prepararFoto(file){
  for (const [lado, q] of [[1280,.72],[1100,.64],[900,.56],[720,.5],[560,.45]]){
    const d = await aJpegDataUrl(file, lado, q);
    if (d.startsWith("data:image/jpeg;base64,") && d.length <= 420000) return d;
  }
  throw new Error("foto");
}
window.__otPrepararFoto = prepararFoto;   // la usa también cloro.js
async function enviarReporte(o){
  const id = o.id, b = S.borradores[id], inc = o.tipo === "incidencia";
  if (!b || S.ocupado[id]) return;
  if (inc && !b.descripcion.trim()){ S.errores[id] = "Describe cómo se resolvió la incidencia."; render(); return; }
  if (!inc && (!b.codigo.trim() || !b.descripcion.trim())){ S.errores[id] = "Completa el código de actividad y la descripción."; render(); return; }
  if (!inc && !conFotos(b.fotos).length){ S.errores[id] = "Agrega al menos una foto del trabajo antes de enviar."; render(); return; }
  S.ocupado[id] = true; delete S.errores[id]; render();
  try {
    const fotos = await fotosParaEnviar(b.fotos);
    await rpc("ot_reportar_fotos", {p_token:S.token, p_ot:id, p_codigo:inc ? null : b.codigo, p_descripcion:b.descripcion, p_fotos:fotos});
    soltarVistas(b.fotos);
    delete S.borradores[id]; delete S.abiertos[id];
  } catch (e){ S.errores[id] = e.message; }
  delete S.ocupado[id];
  await cargar(); render();
}

/* ---------- autohallazgos (técnico) ---------- */
(function(){
  const sel = $("h-act");
  sel.replaceChildren(h("option", {value:""}, "Sin código de actividad"));
  for (const a of ACTIVIDADES) if (a !== FLUJO) sel.append(h("option", {value:a}, a));
})();
S.halFotos = [];
function fotosHal(){ $("h-fotos").replaceChildren(editorFotos("hf", S.halFotos, null, {max:MAX_FOTOS, obligatoria:true, titulo:"Fotos del hallazgo"}, fotosHal)); }
fotosHal();
$("form-hal").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("h-estado"), btn = $("h-enviar");
  if (!conFotos(S.halFotos).length){ est.textContent = "Agrega al menos una foto del hallazgo."; return; }
  btn.disabled = true; est.textContent = "Enviando…";
  try {
    const fotos = await fotosParaEnviar(S.halFotos);
    const n = await rpc("ot_hallazgo_enviar", {p_token:S.token, p_titulo:$("h-titulo").value, p_detalle:$("h-desc").value, p_ubicacion:$("h-lugar").value,
      p_actividad:$("h-act").value, p_realizado:$("h-hecho").value, p_fotos:fotos});
    $("form-hal").reset();
    soltarVistas(S.halFotos); S.halFotos = []; fotosHal();
    est.textContent = "AH-" + String(n).padStart(4,"0") + " enviado. El administrador lo verá en Por revisar.";
    await cargar();
  } catch (e){ est.textContent = e.message; }
  btn.disabled = false;
});

/* ---------- equipo ---------- */
function claveAzar(){
  const abc = "abcdefghjkmnpqrstuvwxyz23456789", v = new Uint32Array(10);
  crypto.getRandomValues(v);
  return Array.from(v, n => abc[n % abc.length]).join("");
}
/* ---------- turnos de emergencia ---------- */
// Viernes en que parte el turno que cubre el día dado (el viernes mismo cuenta como inicio de su turno).
function viernesDe(iso){ const d = new Date(iso + "T12:00:00Z"); return sumarIso(iso, -((d.getUTCDay() + 2) % 7)); }
function turnoTxt(inicio){ return "Viernes " + fechaCorta(inicio) + " 14:30 al viernes " + fechaCorta(sumarIso(inicio, 7)) + " 8:29"; }
function renderTurnos(activos){
  const tur = $("turnos-lista"); tur.replaceChildren();
  const manual = !!S.turnosCal;
  const cal = manual ? S.turnosCal : (S.turnos || []).map(x => ({inicio:x.desde, hasta:x.hasta, tecnico:x.tecnico, manual:false}));
  $("form-turno").hidden = !manual; $("tu-falta").hidden = manual;
  if (manual){
    const sel = $("tu-trab"), previo = sel.value;
    sel.replaceChildren(h("option", {value:""}, "Elige un técnico"));
    for (const t of activos) sel.append(h("option", {value:t.id}, t.nombre));
    if (previo && activos.some(t => t.id === previo)) sel.value = previo;
    if (cal.length){ $("tu-fecha").min = cal[0].inicio; if (!$("tu-fecha").value) $("tu-fecha").value = cal[0].inicio; }
    vistaTurno();
  }
  if (!cal.some(x => x.tecnico)){ tur.append(h("p", {class:"nota"}, "Ningún técnico tiene turnos. Incluye al menos a uno en la rotación o asigna un turno a mano.")); return; }
  const fila = (x, i) => h("tr", null,
    h("td", null, turnoTxt(x.inicio) + (i === 0 ? " (vigente)" : "")),
    h("td", null, x.tecnico || "Sin técnico"),
    h("td", null, x.manual ? "Asignado a mano" : "Rotación automática"),
    manual ? h("td", null, h("div", {class:"acciones"},
      h("button", {class:"btn chico", type:"button", onclick: () => { $("tu-fecha").value = x.inicio; if (x.tecnico_id) $("tu-trab").value = x.tecnico_id; vistaTurno(); $("tu-trab").focus(); }}, "Cambiar"),
      x.manual ? h("button", {class:"btn chico", type:"button", onclick: async ev => {
        ev.target.disabled = true;
        try { await rpc("ot_turno_quitar", {p_token:S.token, p_inicio:x.inicio}); $("tu-estado").textContent = "El turno del " + fechaCorta(x.inicio) + " volvió a la rotación automática."; await cargar(); }
        catch (e){ $("tu-estado").textContent = e.message; ev.target.disabled = false; }
      }}, "Volver a la rotación") : null)) : null);
  const tabla = filas => h("div", {class:"tabla-caja"}, h("table", {class:"rep"},
    h("thead", null, h("tr", null, h("th", {scope:"col"}, "Turno de emergencia"), h("th", {scope:"col"}, "Técnico"), h("th", {scope:"col"}, "Origen"), manual ? h("th", {scope:"col"}, "") : null)),
    h("tbody", null, filas)));
  tur.append(tabla(cal.slice(0, 8).map(fila)));
  if (cal.length > 8) tur.append(h("details", null, h("summary", {class:"mas"}, "Ver los " + (cal.length - 8) + " turnos siguientes"), tabla(cal.slice(8).map((x, i) => fila(x, i + 8)))));
}
// Muestra a qué turno corresponde la fecha elegida en el calendario.
function vistaTurno(){
  const f = $("tu-fecha").value, v = $("tu-vista");
  if (!f){ v.textContent = "Elige en el calendario cualquier día del turno que quieres asignar."; return; }
  const ini = viernesDe(f), x = (S.turnosCal || []).find(t => t.inicio === ini);
  v.textContent = "Turno: " + turnoTxt(ini).toLowerCase() + "." + (x && x.tecnico ? " Hoy lo tiene " + x.tecnico + (x.manual ? " (asignado a mano)." : " (rotación automática).") : "");
}
$("tu-fecha").addEventListener("change", vistaTurno);
$("form-turno").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("tu-estado"), f = $("tu-fecha").value, id = $("tu-trab").value;
  if (!f){ est.textContent = "Elige la fecha del turno en el calendario."; return; }
  if (!id){ est.textContent = "Elige al técnico."; return; }
  const ini = viernesDe(f), t = S.trabajadores.find(x => x.id === id);
  $("tu-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_turno_asignar", {p_token:S.token, p_inicio:ini, p_id:id});
    est.textContent = "Listo: " + (t ? t.nombre : "el técnico") + " queda con el turno del " + turnoTxt(ini).toLowerCase() + ".";
    await cargar();
  } catch (e){ est.textContent = e.message; }
  $("tu-enviar").disabled = false;
});

function renderEquipo(){
  if (!S.admin) return;
  const activos = S.trabajadores.filter(t => t.activo && t.rol !== "control");
  // Los usuarios de control de cloro y flujómetros (rol lector) vienen aparte: se administran aquí, pero no reciben OT ni turnos.
  const personas = S.trabajadores.concat(S.lectores || []);
  $("equipo-titulo").textContent = "Equipo (" + personas.length + ")";
  const sel = $("n-trab"), previo = sel.value;
  sel.replaceChildren(h("option", {value:""}, "Elige un técnico"));
  for (const t of activos) sel.append(h("option", {value:t.id}, t.nombre));
  if (previo && activos.some(t => t.id === previo)) sel.value = previo;

  renderTurnos(activos);
  const selH = $("he-trab"), prevH = selH.value;
  selH.replaceChildren(h("option", {value:""}, "Elige un técnico"));
  for (const t of S.trabajadores.filter(t => t.rol !== "control")) selH.append(h("option", {value:t.id}, t.nombre));
  if (prevH) selH.value = prevH;

  const lista = $("equipo-lista"); lista.replaceChildren();
  for (const t of personas){
    const estado = !t.activo ? "Desactivado" : t.sin_clave ? "Sin contraseña: entrégale una clave temporal"
                 : t.debe_cambiar ? "Tiene clave temporal; falta que cree la suya" : "Activo";
    const inp = h("input", {id:"tc-"+t.id, maxlength:"60", placeholder:"Clave temporal nueva"});
    const tel = h("input", {id:"tf-"+t.id, type:"tel", maxlength:"20", value:t.telefono || "", placeholder:"+56912345678"});
    const est = h("span", {class:"nota"});
    const hacer = async (btn, fn, args, ok) => {
      btn.disabled = true; est.textContent = "Guardando…";
      try { await rpc(fn, Object.assign({p_token:S.token, p_id:t.id}, args)); est.textContent = ok; await cargar(); }
      catch (e){ est.textContent = e.message; }
      btn.disabled = false;
    };
    lista.append(h("div", {class:"trab"},
      h("div", {class:"trab-cab"}, h("b", null, t.nombre), h("span", {class:"usr"}, "Usuario: " + t.usuario + (t.rol === "lector" ? " · Control de cloro y flujómetros" : t.rol === "control" ? " · Centro de control" + (t.sin_horario ? " · Sin límite de horario" : "") : t.de_turno ? " · De turno ahora" : t.en_turnos ? " · Hace turnos" : ""))),
      h("span", {class:"nota"}, estado),
      h("label", {for:"tf-"+t.id}, "Teléfono para WhatsApp (con código de país)", tel),
      h("div", {class:"acciones"},
        h("button", {class:"btn chico", type:"button", id:"tfg-"+t.id, onclick: ev => hacer(ev.target, "ot_telefono", {p_telefono:tel.value}, "Teléfono guardado.")}, "Guardar teléfono")),
      h("label", {for:"tc-"+t.id}, "Clave temporal (mínimo 8 caracteres)", inp),
      h("div", {class:"acciones"},
        h("button", {class:"btn chico", type:"button", id:"tg-"+t.id, onclick: () => { inp.value = claveAzar(); est.textContent = "Anótala antes de guardar: después no se puede ver."; }}, "Generar"),
        h("button", {class:"btn chico", type:"button", id:"ts-"+t.id, onclick: ev => {
          const c = inp.value;
          if (c.length < 8){ est.textContent = "La clave temporal debe tener al menos 8 caracteres."; return; }
          hacer(ev.target, "ot_clave_trabajador", {p_clave:c}, "Clave temporal guardada: " + c);
        }}, "Guardar clave temporal"),
        t.rol === "lector" ? null : t.rol === "control" ? h("button", {class:"btn chico", type:"button", id:"th-"+t.id,
          onclick: ev => hacer(ev.target, "ot_sin_horario", {p_valor:!t.sin_horario}, "")}, t.sin_horario ? "Limitar al horario" : "Permitir a cualquier hora")
        : h("button", {class:"btn chico", type:"button", id:"tt-"+t.id,
          onclick: ev => hacer(ev.target, "ot_turno", {p_turno:!t.en_turnos}, "")}, t.en_turnos ? "Sacar de los turnos" : "Incluir en los turnos"),
        t.rol === "trabajador" && t.en_turnos && t.activo && !t.de_turno ? h("button", {class:"btn chico", type:"button", id:"tn-"+t.id,
          onclick: ev => hacer(ev.target, "ot_turno_fijar", {}, "")}, "Dejar de turno ahora") : null,
        h("button", {class:"btn chico" + (t.activo ? " peligro" : ""), type:"button", id:"ta-"+t.id,
          onclick: ev => hacer(ev.target, "ot_activar_trabajador", {p_activo:!t.activo}, "")}, t.activo ? "Desactivar" : "Activar")),
      est));
  }
}
$("form-trab").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("t-estado"), u = $("t-usuario").value, c = $("t-clave").value;
  $("t-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_crear_trabajador", {p_token:S.token, p_usuario:u, p_nombre:$("t-nombre").value, p_clave:c, p_rol:$("t-rol").value});
    est.textContent = "Usuario agregado. Usuario: " + u.trim().toLowerCase() + " · Clave temporal: " + c;
    $("t-nombre").value = $("t-usuario").value = $("t-clave").value = "";
    await cargar();
  } catch (e){ est.textContent = e.message; }
  $("t-enviar").disabled = false;
});

$("form-nueva").addEventListener("submit", async ev => {
  ev.preventDefault();
  const wid = $("n-trab").value, btn = $("n-enviar"), est = $("n-estado");
  if (!wid){ est.textContent = "Elige un técnico."; return; }
  let act = $("n-act").value;
  if (!act){ est.textContent = "Elige el código de actividad."; return; }
  if (act === OTROS){
    const nuevo = $("n-act-otro").value.trim().replace(/\s+/g, " ");
    if (!nuevo){ est.textContent = "Escribe el código nuevo de actividad."; $("n-act-otro").focus(); return; }
    act = "Otros · " + nuevo;
  }
  btn.disabled = true; est.textContent = "Guardando…";
  try {
    const n = await rpc("ot_crear", {p_token:S.token, p_trabajador:wid, p_actividad:act, p_titulo:$("n-titulo").value, p_detalle:$("n-detalle").value,
      p_ubicacion:$("n-lugar").value, p_prioridad:$("n-prio").value, p_fecha:$("n-fecha").value || null,
      p_medidor: act === FLUJO ? Number($("n-medidor").value) || 1 : null});
    const t = S.trabajadores.find(x => x.id === wid);
    est.textContent = numTxt(n) + " asignada" + (t ? " a " + t.nombre : "") + ".";
    for (const k of ["n-titulo","n-detalle","n-lugar","n-fecha"]) $(k).value = "";
    $("n-prio").value = "Normal"; $("n-act").value = ""; $("n-act-otro").value = ""; $("n-act-otro-caja").hidden = true; $("n-medidor-caja").hidden = true;
    await cargar();
  } catch (e){ est.textContent = e.message; }
  btn.disabled = false;
});

// "Otros": el administrador escribe a mano un código de actividad que no está en la lista.
const OTROS = "__otros__";
opcionesActividad($("n-act"), "");
$("n-act").append(h("option", {value:OTROS}, "Otros (escribir un código nuevo)"));
$("n-act").addEventListener("change", () => {
  const otro = $("n-act").value === OTROS;
  $("n-act-otro-caja").hidden = !otro;
  $("n-medidor-caja").hidden = $("n-act").value !== FLUJO;
  if ($("n-act").value === FLUJO){
    if (!$("n-titulo").value.trim()) $("n-titulo").value = "Lectura " + MEDIDORES[Number($("n-medidor").value) || 1].replace(/^F/, "f");
    if (!$("n-detalle").value.trim()) $("n-detalle").value = "Adjunta una foto del medidor y anota los metros cúbicos.";
  }
  if (otro) $("n-act-otro").focus();
});

$("n-medidor").addEventListener("change", () => {
  const t = $("n-titulo").value.trim();
  if (!t || /^Lectura (de )?flujómetro/i.test(t)) $("n-titulo").value = "Lectura " + MEDIDORES[Number($("n-medidor").value) || 1].replace(/^F/, "f");
});

/* ---------- incidencias (centro de control) ---------- */
function renderIncidencia(){
  const sel = $("i-trab"), previo = sel.value;
  const deTurno = S.trabajadores.find(t => t.de_turno);
  sel.replaceChildren(h("option", {value:""}, "Elige al técnico de turno"));
  for (const t of S.trabajadores) sel.append(h("option", {value:t.id}, t.nombre + (t.de_turno ? " (de turno)" : "")));
  if (previo && previo !== S.turnoAuto && S.trabajadores.some(t => t.id === previo)) sel.value = previo;   // respeta un cambio hecho a mano
  else sel.value = deTurno ? deTurno.id : "";
  S.turnoAuto = deTurno ? deTurno.id : "";
  $("i-turno").textContent = deTurno ? "De turno esta semana: " + deTurno.nombre + ". Queda elegido automáticamente." : "No hay un técnico de turno definido. Avisa al administrador.";
  $("i-enviar").disabled = !S.fuera;
  $("i-horario").textContent = S.sinHorario
    ? "Esta cuenta puede crear incidencias a cualquier hora."
    : S.fuera
    ? "Estás fuera del horario laboral: puedes crear incidencias para el personal de turno."
    : "Ahora es horario laboral (lunes a jueves de 8:30 a 18:30, viernes de 8:30 a 14:30). Las incidencias solo se pueden crear fuera de ese horario, o en fin de semana y feriados.";
}
$("form-inc").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("i-estado"), wid = $("i-trab").value;
  if (!wid){ est.textContent = "Elige al técnico de turno."; return; }
  $("i-enviar").disabled = true; est.textContent = "Enviando…";
  try {
    const n = await rpc("ot_incidencia_crear", {p_token:S.token, p_trabajador:wid, p_descripcion:$("i-desc").value, p_ubicacion:$("i-lugar").value});
    const t = S.trabajadores.find(x => x.id === wid);
    est.textContent = "INC-" + String(n).padStart(4,"0") + " enviada" + (t ? " a " + t.nombre : "") + ". Avísale por WhatsApp con el botón de la incidencia.";
    $("i-desc").value = $("i-lugar").value = "";
    await cargar();
    const nueva = S.ordenes.find(o => o.tipo === "incidencia" && o.numero === n);
    if (nueva){ S.abiertos[nueva.id] = true; render(); }
  } catch (e){ est.textContent = e.message; }
  $("i-enviar").disabled = !S.fuera;
});

/* ---------- panel del administrador ---------- */
function isoLocal(v){
  if (!v) return "";
  const d = new Date(v), p = n => String(n).padStart(2,"0");
  return isNaN(d) ? "" : d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate());
}
function sumarIso(iso, n){ const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0,10); }
function lunesDe(iso){ const d = new Date(iso + "T12:00:00Z"); return sumarIso(iso, -((d.getUTCDay() + 6) % 7)); }
function semanaIso(iso){
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);            // jueves de esa semana
  const ene4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4, 12));
  return 1 + Math.round(((d - ene4) / 86400000 - 3 + ((ene4.getUTCDay() + 6) % 7)) / 7);
}
const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
function mesTxt(clave){ return MESES[Number(clave.slice(5,7)) - 1] + " " + clave.slice(0,4); }
function hecha(o){ return o.tipo === "incidencia" ? o.estado === "cerrada" : (o.estado === "revision" || o.estado === "cerrada"); }
function fechaHecha(o){ return isoLocal(o.tipo === "incidencia" ? o.cerrada : o.enviado); }
function diaRef(o){ return o.fecha_limite || isoLocal(o.creada); }      // día al que pertenece el trabajo
function pct(h, p){ return p ? Math.round(100 * h / p) + " %" : "—"; }
function horasEntre(a, b){ return (new Date(b) - new Date(a)) / 3600000; }
function prom(lista){ return lista.length ? lista.reduce((s, x) => s + x, 0) / lista.length : null; }
function horasTxt(x){
  if (x == null) return "—";
  const d = n => String(Math.round(n * 10) / 10).replace(".", ",");
  return x < 1 ? Math.round(x * 60) + " min" : x < 48 ? d(x) + " h" : d(x / 24) + " días";
}
function tabla(cabeceras, filas, vacio){
  if (!filas.length) return h("p", {class:"nota"}, vacio);
  return h("div", {class:"tabla-caja"}, h("table", {class:"rep"},
    h("thead", null, h("tr", null, cabeceras.map((c, i) => h("th", {class: i ? "num-cel" : null, scope:"col"}, c)))),
    h("tbody", null, filas.map(f => h("tr", null, f.map((c, i) => h("td", {class: i ? "num-cel" : null}, c)))))));
}
// Preventivos programados: las OT que ya generó el plan más lo que aún falta por generar.
function preventivos(){
  const out = S.ordenes.filter(o => o.origen === "plan" && o.fecha_limite)
    .map(o => ({fecha:o.fecha_limite, tecnico:o.trabajador, hecha:hecha(o)}));
  for (const p of S.plan) out.push({fecha:p.fecha, tecnico:p.tecnico, hecha:false});
  return out;
}

// Etiqueta flotante de los gráficos: el valor va primero y en negrita.
function conTip(el, titulo, lineas){
  const tip = $("tip");
  const mostrar = (x, y) => {
    tip.replaceChildren(h("span", {class:"tip-t"}, titulo), ...lineas.map(l => h("span", null, h("b", null, l[1]), " " + l[0])));
    tip.hidden = false;
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + "px";
    tip.style.top = Math.max(8, y - hh - 12) + "px";
  };
  el.addEventListener("pointermove", ev => mostrar(ev.clientX, ev.clientY));
  el.addEventListener("pointerleave", () => { tip.hidden = true; });
  el.addEventListener("focus", () => { const r = el.getBoundingClientRect(); mostrar(r.left + r.width / 2, r.top); });
  el.addEventListener("blur", () => { tip.hidden = true; });
}
function techo(max){
  if (max <= 4) return 4;
  if (max <= 10) return 2 * Math.ceil(max / 2);
  const paso = Math.pow(10, Math.floor(Math.log10(max))) / (max / Math.pow(10, Math.floor(Math.log10(max))) < 3 ? 5 : 1);
  return 2 * paso * Math.ceil(max / (2 * paso));
}
// Columnas sobre una sola línea base. bandas: [{rotulo, titulo, valores:[...]}]; series: [{nombre, clase}]
function graficoColumnas(bandas, series, cadaRotulo){
  const tope = techo(Math.max(0, ...bandas.flatMap(b => b.valores)));
  const plot = h("div", {class:"g-plot"});
  for (const f of [1, .5, 0]) plot.append(h("div", {class:"g-grid" + (f ? "" : " g-base"), style:"bottom:" + (f * 100) + "%"}, h("span", null, String(Math.round(tope * f)))));
  const fila = h("div", {class:"g-bandas"});
  bandas.forEach(b => {
    const lineas = series.map((s, j) => [s.nombre, String(b.valores[j])]);
    const grupo = h("div", {class:"g-banda", tabindex:"0", role:"img", "aria-label": b.titulo + ": " + lineas.map(l => l[1] + " " + l[0]).join(", ")},
      b.valores.map((v, k) => h("div", {class:"g-bar " + series[k].clase, style:"height:" + (v / tope * 100) + "%"})));
    conTip(grupo, b.titulo, lineas);
    fila.append(grupo);
  });
  plot.append(fila);
  return h("div", {class:"grafico"},
    series.length > 1 ? h("div", {class:"g-ley"}, series.map(s => h("span", null, h("i", {class:s.clase}), s.nombre))) : null,
    plot,
    h("div", {class:"g-x"}, bandas.map((b, i) => h("span", null, i % cadaRotulo === 0 ? b.rotulo : ""))));
}
function tile(rotulo, valor, detalle, principal){
  return h("div", {class:"tile" + (principal ? " hero" : "")}, h("span", {class:"tile-r"}, rotulo), h("span", {class:"tile-v"}, valor), h("span", {class:"tile-d"}, detalle));
}

function renderReportes(){
  if (!S.admin) return;
  const hoy = hoyIso();
  if (!$("r-mes").value) $("r-mes").value = hoy.slice(0,7);
  const mes = $("r-mes").value || hoy.slice(0,7), caja = $("r-cuerpo"); caja.replaceChildren();
  opcionesInforme(mes);
  cargarEspacio();

  // Alertas: lo que venció sin que el técnico lo realizara (no dependen del mes elegido).
  const alertas = [];
  for (const o of S.ordenes){
    if (o.tipo === "incidencia"){
      const nv = nivelInc(o);
      if (nv) alertas.push([isoLocal(o.creada), o.trabajador + " no ha cerrado la incidencia INC-" + String(o.numero).padStart(4,"0") + ", informada el " + fecha(o.creada) +
        (nv === 2 ? ". Superó el plazo de " + PLAZO_INC_H + " horas." : ". Lleva más de " + ALERTA_INC_H + " horas; el plazo vence el " + fecha(plazoInc(o)) + ".")]);
    } else if (excedida(o)){
      alertas.push([isoLocal(o.aceptada), o.trabajador + " lleva " + duracionTxt(horasEjec(o)) + " con " + numTxt(o.numero) + " (" + (o.actividad || o.titulo) + ") en ejecución. El máximo es " + MAX_EJEC_H + " horas."]);
    }
    if (esOT(o) && o.fecha_limite && o.fecha_limite < hoy && !hecha(o)){
      alertas.push([o.fecha_limite, o.trabajador + " no realizó " + numTxt(o.numero) + " (" + (o.actividad || o.titulo) + "), programada para el " + diaTxt(o.fecha_limite).toLowerCase() +
        (o.estado === "devuelta" ? ". Está devuelta para corregir." : ".")]);
    }
  }
  alertas.sort((x, y) => x[0] < y[0] ? 1 : -1);
  $("nav-panel").textContent = "Panel" + (alertas.length ? " (" + alertas.length + ")" : "");

  // Datos del mes elegido.
  const ots = S.ordenes.filter(o => esOT(o) && diaRef(o).slice(0,7) === mes);
  const hals = S.ordenes.filter(o => esHal(o) && isoLocal(o.creada).slice(0,7) === mes);
  const porGenerar = S.plan.filter(p => p.fecha.slice(0,7) === mes);
  const hechas = ots.filter(hecha);
  const prev = preventivos(), prevMes = prev.filter(p => p.fecha.slice(0,7) === mes), prevHechos = prevMes.filter(p => p.hecha).length;
  const abiertas = S.ordenes.filter(o => esOT(o) && !hecha(o));
  const incs = S.ordenes.filter(o => o.tipo === "incidencia" && isoLocal(o.creada).slice(0,7) === mes), incHechas = incs.filter(hecha);
  const horasOt = lista => prom(lista.filter(o => o.enviado).map(o => horasEntre(o.creada, o.enviado)));
  // Tiempos por etapa: solo cuentan las OT que el técnico aceptó con el botón (las anteriores no tienen esa hora).
  const tAceptar = lista => prom(lista.filter(o => o.aceptada).map(o => horasEntre(o.creada, o.aceptada)));
  const tEjecutar = lista => prom(lista.filter(o => o.aceptada && o.enviado && hecha(o)).map(o => horasEntre(o.aceptada, o.enviado)));
  const tCerrar = lista => prom(lista.filter(o => o.enviado && o.cerrada && o.estado === "cerrada").map(o => horasEntre(o.enviado, o.cerrada)));
  const tTotal = lista => prom(lista.filter(o => o.cerrada && o.estado === "cerrada").map(o => horasEntre(o.creada, o.cerrada)));
  const enEjec = S.ordenes.filter(o => o.estado === "ejecucion");
  const ejecutadas = ots.filter(o => o.aceptada && o.enviado && hecha(o)), aTiempoEjec = ejecutadas.filter(o => horasEntre(o.aceptada, o.enviado) <= MAX_EJEC_H);

  caja.append(h("div", {class:"tiles"},
    tile("Cumplimiento preventivo, " + mesTxt(mes).toLowerCase(), pct(prevHechos, prevMes.length), prevHechos + " de " + prevMes.length + " preventivos realizados", true),
    tile("OT realizadas", String(hechas.length), "de " + (ots.length + porGenerar.length) + " asignadas en el mes"),
    tile("Horas promedio abiertas", horasTxt(horasOt(hechas)), "desde que se asigna hasta el reporte"),
    tile("OT abiertas ahora", String(abiertas.length), abiertas.length ? "antigüedad promedio " + horasTxt(prom(abiertas.map(o => horasEntre(o.creada, Date.now())))) : "nada pendiente"),
    tile("Incidencias atendidas", incHechas.length + " de " + incs.length, incHechas.length ? "cierre promedio en " + horasTxt(prom(incHechas.map(o => horasEntre(o.creada, o.cerrada)))) : "sin cierres en el mes"),
    tile("Autohallazgos", String(hals.length), hals.length ? hals.filter(o => o.estado !== "cerrada").length + " por revisar" : "ninguno en el mes"),
    tile("Alertas", String(alertas.length), alertas.length ? "revísalas más abajo" : "sin trabajos vencidos")));

  caja.append(h("h3", null, "Tiempos de las OT, " + mesTxt(mes).toLowerCase()));
  caja.append(h("div", {class:"tiles"},
    tile("Espera hasta aceptar", horasTxt(tAceptar(ots)), "desde que se crea la OT hasta que el técnico la acepta"),
    tile("Tiempo en ejecución", horasTxt(tEjecutar(ots)), "desde que la acepta hasta que envía su reporte"),
    tile("Espera hasta el cierre", horasTxt(tCerrar(ots)), "desde el reporte hasta que la cierras"),
    tile("Total, de creada a cerrada", horasTxt(tTotal(ots)), "promedio de las OT cerradas del mes"),
    tile("En ejecución ahora", String(enEjec.length), enEjec.length ? "aceptadas y sin reporte todavía" + (enEjec.filter(excedida).length ? "; " + enEjec.filter(excedida).length + " con más de " + MAX_EJEC_H + " h" : "") : "ninguna en este momento"),
    tile("Ejecutadas dentro de " + MAX_EJEC_H + " h", ejecutadas.length ? pct(aTiempoEjec.length, ejecutadas.length) : "—", aTiempoEjec.length + " de " + ejecutadas.length + " OT, desde que se aceptan hasta el reporte"),
    tile("Incidencias: espera hasta aceptar", horasTxt(tAceptar(incs)), "desde que se informa hasta que el técnico de turno la acepta")));

  caja.append(h("h3", null, "Alertas"));
  if (!alertas.length) caja.append(h("p", {class:"nota"}, "Sin alertas: no hay trabajos vencidos sin realizar, OT con más de " + MAX_EJEC_H + " horas en ejecución ni incidencias abiertas hace más de 12 horas."));
  else {
    caja.append(h("div", {class:"lista"}, alertas.slice(0, 5).map(al => h("p", {class:"mensaje"}, al[1]))));
    if (alertas.length > 5) caja.append(h("details", null, h("summary", {class:"mas"}, "Ver las otras " + (alertas.length - 5) + " alertas"),
      h("div", {class:"lista"}, alertas.slice(5).map(al => h("p", {class:"mensaje"}, al[1])))));
  }

  // Trabajos realizados por día del mes (OT e incidencias, según el día en que el técnico los informó).
  const diasMes = new Date(Number(mes.slice(0,4)), Number(mes.slice(5,7)), 0).getDate();
  const porDia = Array.from({length:diasMes}, (_, i) => {
    const dia = mes + "-" + String(i + 1).padStart(2,"0");
    return {rotulo:String(i + 1), titulo:diaTxt(dia), valores:[S.ordenes.filter(o => !esHal(o) && hecha(o) && fechaHecha(o) === dia).length]};
  });
  caja.append(h("h3", null, "Trabajos realizados por día, " + mesTxt(mes).toLowerCase()));
  caja.append(graficoColumnas(porDia, [{nombre:"trabajos realizados", clase:"s-real"}], 5));

  // Preventivos por semana (hasta hoy).
  const grupos = (clave) => {
    const g = {};
    for (const p of prev){ const k = clave(p.fecha); (g[k] = g[k] || {p:0, h:0}); g[k].p++; if (p.hecha) g[k].h++; }
    return Object.keys(g).filter(k => k <= clave(hoy)).sort().reverse().slice(0, 8).map(k => [k, g[k]]);
  };
  const sem = grupos(lunesDe), meses = grupos(f => f.slice(0,7));
  caja.append(h("h3", null, "Preventivos programados y realizados por semana"));
  if (!sem.length) caja.append(h("p", {class:"nota"}, "Todavía no hay trabajos preventivos programados hasta esta semana."));
  else caja.append(graficoColumnas(sem.slice().reverse().map(([k, v]) => ({rotulo:"Sem. " + semanaIso(k), titulo:"Semana " + semanaIso(k) + " (" + fechaCorta(k) + " al " + fechaCorta(sumarIso(k, 6)) + ")", valores:[v.p, v.h]})),
    [{nombre:"programados", clase:"s-prog"}, {nombre:"realizados", clase:"s-real"}], 1));

  // Rendimiento por técnico en el mes.
  const tecnicos = [...new Set(S.trabajadores.filter(t => t.rol !== "control").map(t => t.nombre).concat(S.ordenes.map(o => o.trabajador)))].sort();
  const rend = tecnicos.map(t => {
    const mias = ots.filter(o => o.trabajador === t), mh = mias.filter(hecha), conPlazo = mh.filter(o => o.fecha_limite && o.enviado);
    const mInc = incs.filter(o => o.trabajador === t), mIncH = mInc.filter(hecha);
    return {t, asignadas:mias.length + porGenerar.filter(p => p.tecnico === t).length, hechas:mh.length,
      aTiempo:conPlazo.length ? pct(conPlazo.filter(o => isoLocal(o.enviado) <= o.fecha_limite).length, conPlazo.length) : "—",
      horas:horasTxt(horasOt(mh)), acepta:horasTxt(tAceptar(mias)), ejecuta:horasTxt(tEjecutar(mias)), devueltas:mias.filter(o => o.nota_devolucion).length,
      hal:hals.filter(o => o.trabajador === t).length, inc:mIncH.length + " de " + mInc.length, horasInc:horasTxt(prom(mIncH.map(o => horasEntre(o.creada, o.cerrada))))};
  });
  caja.append(h("h3", null, "Rendimiento por técnico, " + mesTxt(mes).toLowerCase()));
  if (!rend.length) caja.append(h("p", {class:"nota"}, "Todavía no hay técnicos."));
  else {
    caja.append(h("div", {class:"medidores"}, rend.map(r => h("div", {class:"medidor"},
      h("span", {class:"med-n"}, r.t),
      h("div", {class:"meter", role:"img", "aria-label": r.t + ": " + r.hechas + " de " + r.asignadas + " OT realizadas"}, h("i", {style:"width:" + (r.asignadas ? Math.min(100, 100 * r.hechas / r.asignadas) : 0) + "%"})),
      h("span", {class:"med-v"}, r.asignadas ? r.hechas + " de " + r.asignadas + " (" + pct(r.hechas, r.asignadas) + ")" : "sin OT")))));
    caja.append(tabla(["Técnico", "OT asignadas", "Realizadas", "Cumplimiento", "A tiempo", "Espera hasta aceptar", "Tiempo en ejecución", "Horas promedio abiertas", "Devueltas", "Incidencias atendidas", "Cierre promedio de incidencia", "Autohallazgos"],
      rend.map(r => [r.t, r.asignadas, r.hechas, pct(r.hechas, r.asignadas), r.aTiempo, r.acepta, r.ejecuta, r.horas, r.devueltas, r.inc, r.horasInc, r.hal]), ""));
  }

  // Incidencias por centro de control en el mes.
  const centros = [...new Set(incs.map(o => o.creada_por || "Sin nombre"))].sort();
  caja.append(h("h3", null, "Incidencias por centro de control, " + mesTxt(mes).toLowerCase()));
  caja.append(tabla(["Centro de control", "Informadas", "Atendidas", "Abiertas", "Dentro del plazo de 24 h"], centros.map(c => {
    const m = incs.filter(o => (o.creada_por || "Sin nombre") === c), at = m.filter(hecha);
    return [c, m.length, at.length, m.length - at.length, at.length ? pct(at.filter(o => new Date(o.cerrada) <= plazoInc(o)).length, at.length) : "—"];
  }), "No hay incidencias en este mes."));

  // Cumplimiento del plan preventivo en tablas.
  const filasCump = (lista, rotulo) => lista.map(([k, v]) => [rotulo(k), v.p, v.h, v.p - v.h, pct(v.h, v.p)]);
  caja.append(h("h3", null, "Cumplimiento preventivo semanal"));
  caja.append(tabla(["Semana", "Programados", "Realizados", "Pendientes", "Cumplimiento"],
    filasCump(sem, k => "Semana " + semanaIso(k) + " (" + fechaCorta(k) + " al " + fechaCorta(sumarIso(k, 6)) + ")"), "Todavía no hay trabajos preventivos programados hasta esta semana."));
  caja.append(h("h3", null, "Cumplimiento preventivo mensual"));
  caja.append(tabla(["Mes", "Programados", "Realizados", "Pendientes", "Cumplimiento"], filasCump(meses, mesTxt), "Todavía no hay trabajos preventivos programados hasta este mes."));
  caja.append(h("p", {class:"nota"}, "Un trabajo cuenta como realizado cuando el técnico envió su reporte, aunque todavía no lo hayas cerrado. Las horas abiertas van desde que la OT se asigna hasta ese reporte. Los tiempos por etapa solo cuentan las OT aceptadas con el botón Aceptar. Cada OT pertenece al mes de su fecha límite, o al de su creación si no tiene. El mes en curso incluye lo programado para los días que faltan."));
}
$("r-mes").addEventListener("change", () => { $("inf-enlaces").replaceChildren(); $("inf-estado").textContent = ""; renderReportes(); });
$("inf-rango").addEventListener("change", () => { $("inf-enlaces").replaceChildren(); $("inf-estado").textContent = ""; });

// Opciones del informe: el mes completo o cada semana (lunes a domingo) que toca el mes elegido.
function ultimoDia(mes){ const [a, m] = mes.split("-").map(Number); return mes + "-" + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0"); }
function opcionesInforme(mes){
  const sel = $("inf-rango"), antes = sel.value, fin = ultimoDia(mes);
  sel.replaceChildren(h("option", {value:"mes"}, "Mes completo"));
  for (let l = lunesDe(mes + "-01"); l <= fin; l = sumarIso(l, 7))
    sel.append(h("option", {value:l}, "Semana " + semanaIso(l) + " (" + fechaCorta(l).slice(0,5) + " al " + fechaCorta(sumarIso(l, 6)).slice(0,5) + ")"));
  sel.value = [...sel.options].some(o => o.value === antes) ? antes : "mes";
}

/* ---------- espacio de la base de datos ---------- */
// Se consulta como máximo cada 2 minutos (o al registrar un informe descargado).
function mbTxt(b){ return (b / 1048576).toLocaleString("es-CL", {maximumFractionDigits: b < 10485760 ? 1 : 0}) + " MB"; }
async function cargarEspacio(forzar){
  if (!S.admin) return;
  if (!forzar && S.espacioHora && Date.now() - S.espacioHora < 120000){ pintarEspacio(); return; }
  S.espacioHora = Date.now();
  try { S.espacio = await rpc("ot_espacio", {p_token:S.token}); } catch (e){ S.espacio = {error:e.message}; }
  pintarEspacio();
}
function pintarEspacio(){
  const caja = $("espacio"), d = S.espacio;
  if (!caja || !d) return;
  if (d.error){ caja.replaceChildren(h("p", {class:"nota"}, "No se pudo consultar el espacio: " + d.error)); return; }
  const p = Math.min(100, Math.round(100 * d.usado / d.limite)), nivel = p >= 85 ? "alto" : p >= 65 ? "medio" : "bajo";
  caja.replaceChildren(
    h("div", {class:"espacio-cab"}, h("b", null, "Espacio de la base de datos"), h("span", {class:"espacio-pct " + nivel}, p + " %")),
    h("div", {class:"espacio-barra", role:"progressbar", "aria-valuemin":"0", "aria-valuemax":"100", "aria-valuenow":String(p), "aria-label":"Espacio usado"},
      h("span", {class:nivel, style:"width:" + Math.max(p, 1) + "%"})),
    h("p", {class:"nota"}, mbTxt(d.usado) + " usados de " + mbTxt(d.limite) + " del plan gratuito. Fotos guardadas: " + d.fotos +
      " (" + mbTxt(d.bytes_fotos) + ")" + (d.borradas ? "; " + d.borradas + " trabajos antiguos ya liberaron sus fotos." : ".")),
    h("p", {class:"nota"}, "Las fotos de los trabajos cerrados hace más de " + d.semanas + " semanas se eliminan solas, solo si ya están en un informe que abriste o descargaste. El texto de los trabajos se guarda siempre." +
      (d.ultimo_informe ? " Último informe registrado: " + fecha(d.ultimo_informe) + "." : " Aún no hay informes registrados.")),
    d.sin_respaldo ? h("p", {class:"devol"}, d.sin_respaldo + (d.sin_respaldo === 1 ? " trabajo cerrado" : " trabajos cerrados") + " hace más de " + d.semanas +
      " semanas aún " + (d.sin_respaldo === 1 ? "tiene" : "tienen") + " fotos que no están en ningún informe descargado (desde el " + fechaCorta(d.sin_respaldo_desde) +
      "). Genera y descarga el informe semanal de esas semanas para que se liberen.") : null);
}

/* ---------- informe semanal o mensual con fotos ---------- */
function esc(t){ return String(t == null ? "" : t).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function aDataUrl(blob){ return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(blob); }); }
async function fotoDe(o, n){
  const k = claveFoto(o, n);
  if (S.fotos[k]) return S.fotos[k];
  try { const d = await rpc("ot_foto", {p_token:S.token, p_ot:o.id, p_n:n}); if (typeof d === "string" && d.startsWith("data:image/")) return d; } catch (e){}
  return "";
}
let urlInforme = null;
async function generarInforme(){
  const mes = $("r-mes").value || hoyIso().slice(0,7), est = $("inf-estado"), btn = $("inf-generar"), enl = $("inf-enlaces");
  const rango = $("inf-rango").value || "mes", semanal = rango !== "mes";
  const desde = semanal ? rango : mes + "-01", hasta = semanal ? sumarIso(rango, 6) : ultimoDia(mes);
  const enRango = d => !!d && d >= desde && d <= hasta;
  const periodo = semanal ? "Semana " + semanaIso(desde) + " · lunes " + fechaCorta(desde) + " al domingo " + fechaCorta(hasta) : mesTxt(mes);
  const periodoTxt = semanal ? "la semana " + semanaIso(desde) + " (" + fechaCorta(desde) + " al " + fechaCorta(hasta) + ")" : mesTxt(mes).toLowerCase();
  const porFecha = (a, b) => diaRef(a) < diaRef(b) ? -1 : diaRef(a) > diaRef(b) ? 1 : (a.numero - b.numero);
  const trabajos = S.ordenes.filter(o => !esHal(o) && (enRango(diaRef(o)) || (hecha(o) && enRango(fechaHecha(o))))).sort(porFecha);
  const hals = S.ordenes.filter(o => esHal(o) && enRango(isoLocal(o.creada))).sort(porFecha);
  enl.replaceChildren();
  if (!trabajos.length && !hals.length){ est.textContent = "No hay trabajos ni autohallazgos en " + periodoTxt + "."; return; }
  btn.disabled = true;
  try {
    // Fotos: de a cuatro a la vez, mostrando el avance.
    const conFoto = trabajos.concat(hals).flatMap(o => fotosGuardadas(o).map(n => [o, n])), fotos = {};
    let listas = 0, sig = 0;
    const obrero = async () => { while (sig < conFoto.length){ const [o, n] = conFoto[sig++]; fotos[o.id + "|" + n] = await fotoDe(o, n); listas++; est.textContent = "Cargando fotos: " + listas + " de " + conFoto.length + "…"; } };
    est.textContent = conFoto.length ? "Cargando fotos: 0 de " + conFoto.length + "…" : "Armando el informe…";
    await Promise.all([obrero(), obrero(), obrero(), obrero()]);
    let logo = "";
    try { logo = await aDataUrl(await (await fetch("logo.png")).blob()); } catch (e){}

    const ots = trabajos.filter(o => o.tipo !== "incidencia"), incs = trabajos.filter(o => o.tipo === "incidencia");
    const tecnicos = [...new Set(trabajos.concat(hals).map(o => o.trabajador))].sort();
    const numero = codigo;
    const estadoTxt = o => hecha(o) ? (o.estado === "cerrada" ? "Cerrada" : "Realizada, por revisar") : o.estado === "ejecucion" ? "En ejecución" : (o.tipo === "incidencia" ? "Abierta" : "No realizada");
    const fotosInforme = (o, de) => {
      const ns = fotosGuardadas(o);
      if (!ns.length) return '<p class="sin">' + (o.fotos_borradas ? "Fotos eliminadas el " + esc(fechaCorta(isoLocal(o.fotos_borradas))) + " para liberar espacio; están en un informe anterior." : "Sin foto.") + "</p>";
      return ns.map((n, i) => fotos[o.id + "|" + n] ? '<img src="' + fotos[o.id + "|" + n] + '" alt="Foto ' + (i+1) + " " + de + " " + esc(numero(o)) + '">'
        : '<p class="sin">La foto ' + (i+1) + " no se pudo cargar.</p>").join("");
    };
    const fila = (r, v) => v ? "<tr><th>" + esc(r) + "</th><td>" + esc(v) + "</td></tr>" : "";
    const bloques = trabajos.map(o => {
      const inc = o.tipo === "incidencia";
      return '<section class="trabajo"><h3>' + esc(numero(o)) + " · " + esc(inc ? "Incidencia fuera de horario" : (o.actividad || o.titulo)) + ' <span class="est' + (hecha(o) ? "" : " no") + '">' + esc(estadoTxt(o)) + "</span></h3><table>" +
        fila("Técnico", o.trabajador) + fila(inc ? "Informada por" : "", inc ? o.creada_por : "") + fila("Trabajo", inc ? "" : o.titulo) +
        fila(inc ? "Informada el" : "Asignada el", fecha(o.creada)) + fila("Aceptada el", o.aceptada ? fecha(o.aceptada) : "") + fila("Fecha programada", o.fecha_limite ? fechaCorta(o.fecha_limite) : "") +
        fila("Origen", o.origen === "plan" ? "Plan preventivo" : o.origen === "ronda" ? "Ronda automática del turno de emergencia" : o.origen === "flujometro" ? "Lectura diaria automática del turno de emergencia" : "") + fila("Cantidad programada", o.cantidad != null ? cantTxt(o.cantidad) + " " + (o.unidad || "UN") : "") +
        fila("Ubicación", o.ubicacion) + fila(inc ? "Qué pasó" : "Detalle", o.detalle) +
        fila("Código informado", inc ? "" : o.codigo_actividad) + fila("Metros cúbicos", o.metros_cubicos != null ? m3Txt(o.metros_cubicos) + " m³" : "") + fila(inc ? "Cómo se resolvió" : "Trabajo realizado", o.descripcion_realizada) +
        fila(inc ? "Cerrada el" : "Reporte enviado el", o.enviado ? fecha(o.enviado) : "") + fila(inc ? "" : "Cerrada el", !inc && o.cerrada ? fecha(o.cerrada) : "") + fila("Nota de cierre", o.nota_cierre) +
        "</table>" + fotosInforme(o, "del trabajo") + "</section>";
    }).join("");
    const bloquesHal = hals.map(o => {
      return '<section class="trabajo hal"><h3>' + esc(numero(o)) + " · Autohallazgo" + ' <span class="est' + (o.estado === "cerrada" ? "" : " pend") + '">' + (o.estado === "cerrada" ? "Revisado" : "Por revisar") + "</span></h3><table>" +
        fila("Técnico", o.trabajador) + fila("Informado el", fecha(o.creada)) + fila("Hallazgo", o.titulo) + fila("Ubicación", o.ubicacion) +
        fila("Código de actividad", o.actividad) + fila("Descripción", o.detalle) + fila("Qué hizo el técnico", o.descripcion_realizada) +
        fila("Revisado el", o.estado === "cerrada" && o.cerrada ? fecha(o.cerrada) : "") + fila("Nota de revisión", o.nota_cierre) + "</table>" +
        fotosInforme(o, "del autohallazgo") + "</section>";
    }).join("");
    const resumen = tecnicos.map(t => {
      const m = ots.filter(o => o.trabajador === t), mi = incs.filter(o => o.trabajador === t);
      return "<tr><td>" + esc(t) + "</td><td>" + m.length + "</td><td>" + m.filter(hecha).length + "</td><td>" + esc(pct(m.filter(hecha).length, m.length)) + "</td><td>" + mi.filter(hecha).length + " de " + mi.length + "</td><td>" + hals.filter(o => o.trabajador === t).length + "</td></tr>";
    }).join("");
    const doc = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Informe ' + (semanal ? "semanal" : "mensual") + " de trabajos · " + esc(periodo) + "</title><style>" +
      "body{font:14px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;color:#002d57;margin:0;background:#fff}main{max-width:820px;margin:0 auto;padding:24px 20px 60px}" +
      "header{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:4px solid #01add3;padding-bottom:12px}header img{height:64px}h1{font-size:22px;margin:0}h2{font-size:17px;margin:26px 0 8px}" +
      "h3{font-size:15px;margin:0 0 8px}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:4px 10px 4px 0;border-top:1px solid #cfdde6}" +
      ".trabajo{border:1px solid #cfdde6;border-left:5px solid #01add3;border-radius:6px;padding:12px 14px;margin:14px 0;break-inside:avoid}.trabajo th{width:170px;font-weight:600;color:#4f6478}.trabajo td{white-space:pre-wrap;overflow-wrap:anywhere}" +
      ".trabajo img{display:block;max-width:100%;max-height:420px;margin-top:10px;border:1px solid #cfdde6;border-radius:4px}.est{font-size:12px;font-weight:600;border:1px solid #1f7a4d;color:#1f7a4d;border-radius:99px;padding:1px 9px;margin-left:6px;white-space:nowrap}.est.no{border-color:#b3261e;color:#b3261e}.est.pend{border-color:#9a6700;color:#9a6700}.trabajo.hal{border-left-color:#7a4fb3}" +
      ".sin,.pie{color:#4f6478}.barra{margin:14px 0}.barra button{font:600 14px system-ui,sans-serif;padding:9px 16px;border-radius:4px;border:1px solid #002d57;background:#002d57;color:#fff;cursor:pointer}" +
      "@media print{.barra{display:none}main{padding:0}.trabajo{border-color:#999}}</style></head><body><main>" +
      "<header><div><h1>Informe " + (semanal ? "semanal" : "mensual") + " de trabajos</h1><p>" + esc(periodo) + " · Mantenimiento</p></div>" + (logo ? '<img src="' + logo + '" alt="Ruta de la Fruta">' : "") + "</header>" +
      '<div class="barra"><button type="button" onclick="window.print()">Imprimir o guardar como PDF</button></div>' +
      "<h2>Resumen</h2><table><tr><th>OT " + (semanal ? "de la semana" : "del mes") + "</th><td>" + ots.length + "</td></tr><tr><th>OT realizadas</th><td>" + ots.filter(hecha).length + " (" + esc(pct(ots.filter(hecha).length, ots.length)) + ")</td></tr>" +
      "<tr><th>Preventivas realizadas</th><td>" + ots.filter(o => o.origen === "plan" && hecha(o)).length + " de " + ots.filter(o => o.origen === "plan").length + "</td></tr>" +
      "<tr><th>Incidencias atendidas</th><td>" + incs.filter(hecha).length + " de " + incs.length + "</td></tr>" +
      "<tr><th>Autohallazgos informados</th><td>" + hals.length + (hals.length ? " (" + hals.filter(o => o.estado === "cerrada").length + " revisados)" : "") + "</td></tr></table>" +
      "<h2>Por técnico</h2><table><tr><th>Técnico</th><th>OT asignadas</th><th>Realizadas</th><th>Cumplimiento</th><th>Incidencias atendidas</th><th>Autohallazgos</th></tr>" + resumen + "</table>" +
      "<h2>Detalle de los trabajos</h2>" + (bloques || '<p class="sin">No hubo OT ni incidencias en el período.</p>') +
      "<h2>Autohallazgos</h2>" + (bloquesHal || '<p class="sin">No hubo autohallazgos en el período.</p>') +
      '<p class="pie">Informe generado el ' + esc(fecha(new Date())) + " por " + esc(S.yo.nombre) + ". Incluye las OT e incidencias programadas o realizadas en " + esc(periodoTxt) + " y los autohallazgos informados en ese período.</p></main></body></html>";
    if (urlInforme) URL.revokeObjectURL(urlInforme);
    urlInforme = URL.createObjectURL(new Blob([doc], {type:"text/html"}));
    const sinFoto = conFoto.filter(([o, n]) => !fotos[o.id + "|" + n]).length;
    est.textContent = "Informe listo: " + trabajos.length + " trabajos, " + hals.length + " autohallazgos, " + (conFoto.length - sinFoto) + " fotos." + (sinFoto ? " " + sinFoto + " fotos no se pudieron cargar." : "");
    // Al abrir o descargar un informe completo queda anotado: así las fotos antiguas de ese período se pueden liberar.
    let registrado = false;
    const registrar = () => {
      if (registrado || sinFoto) return;
      registrado = true;
      rpc("ot_informe_registrar", {p_token:S.token, p_desde:desde, p_hasta:hasta, p_fotos:conFoto.length})
        .then(() => cargarEspacio(true)).catch(() => { registrado = false; });
    };
    if (sinFoto) est.textContent += " Como faltan fotos, este informe no cuenta como respaldo: vuelve a generarlo.";
    enl.append(h("a", {class:"btn wa", href:urlInforme, target:"_blank", rel:"noopener", onclick:registrar}, "Abrir informe"),
      h("a", {class:"btn", onclick:registrar, href:urlInforme, download:(semanal ? "Informe_semana_" + semanaIso(desde) + "_" + desde : "Informe_mensual_" + mes) + ".html"}, "Descargar archivo"));
  } catch (e){ est.textContent = "No se pudo armar el informe. " + (e && e.message ? e.message : ""); }
  btn.disabled = false;
}
$("inf-generar").addEventListener("click", generarInforme);

/* ---------- reporte de flujómetro ---------- */
// El técnico anota lo que marca el medidor (acumulado). El consumo de un día es su lectura menos la lectura anterior.
// Una lectura por día: la última enviada de ese día. El día es la fecha límite de la OT (o el día en que se creó).
// Las lecturas cargadas a mano (días anteriores al sistema) cuentan igual; si un día también tiene la de una OT, vale la de la OT.
function lecturasFlujo(med){
  const porDia = {};
  for (const m of S.flujoManual || [])
    if (Number(m.medidor) === med) porDia[m.fecha] = {dia:m.fecha, m3:Number(m.m3), tecnico:"Carga manual", enviado:m.cargada, manual:true};
  for (const o of S.ordenes){
    if (!esFlujo(o) || medidorDe(o) !== med || o.metros_cubicos == null || !o.enviado) continue;
    const dia = diaRef(o), ant = porDia[dia];
    if (!ant || ant.manual || new Date(o.enviado) > new Date(ant.enviado)) porDia[dia] = {dia, m3:Number(o.metros_cubicos), tecnico:o.trabajador, enviado:o.enviado, numero:o.numero};
  }
  const lect = Object.values(porDia).sort((a, b) => a.dia < b.dia ? -1 : 1);
  lect.forEach((l, i) => {
    const ant = i > 0 ? lect[i - 1] : null;
    l.consumo = ant ? l.m3 - ant.m3 : null;                                   // null = primera lectura, no hay con qué restar
    l.dias = ant ? Math.round((new Date(l.dia + "T12:00:00Z") - new Date(ant.dia + "T12:00:00Z")) / 86400000) : null;
  });
  return lect;
}
function resumenFlujo(lect, desde, hasta, med){
  const hoy = hoyIso(), fin = hasta < hoy ? hasta : hoy, dias = [];
  for (let d = desde; d <= hasta; d = sumarIso(d, 1)) dias.push(d);
  const del = lect.filter(l => l.dia >= desde && l.dia <= hasta), con = del.filter(l => l.consumo != null);
  const transcurridos = dias.filter(d => d <= fin).length;
  const pendientes = S.ordenes.filter(o => esFlujo(o) && medidorDe(o) === med && !hecha(o) && diaRef(o) >= desde && diaRef(o) <= fin).length;
  const max = con.reduce((m, l) => !m || l.consumo > m.consumo ? l : m, null), min = con.reduce((m, l) => !m || l.consumo < m.consumo ? l : m, null);
  const total = con.reduce((a, l) => a + l.consumo, 0), diasCubiertos = con.reduce((a, l) => a + l.dias, 0);
  return {dias, del, con, transcurridos, pendientes, max, min, total, diasCubiertos, promedio:diasCubiertos ? total / diasCubiertos : null};
}
// El reporte cubre el rango que elige el administrador (Desde / Hasta). Por defecto, el mes en curso hasta hoy.
const MAX_DIAS_FLUJO = 366;
function finDeMes(mes){ return mes + "-" + String(new Date(Number(mes.slice(0,4)), Number(mes.slice(5,7)), 0).getDate()).padStart(2,"0"); }
function rangoFlujo(){
  const hoy = hoyIso();
  if (!$("fl-desde").value) $("fl-desde").value = hoy.slice(0,7) + "-01";
  if (!$("fl-hasta").value) $("fl-hasta").value = hoy;
  const desde = $("fl-desde").value, hasta = $("fl-hasta").value;
  if (desde > hasta) return {error:"La fecha Desde tiene que ser anterior o igual a Hasta."};
  const n = Math.round((new Date(hasta + "T12:00:00Z") - new Date(desde + "T12:00:00Z")) / 86400000) + 1;
  if (n > MAX_DIAS_FLUJO) return {error:"Elige un rango de hasta " + MAX_DIAS_FLUJO + " días."};
  return {desde, hasta, n};
}
function periodosFlujo(){
  const g = rangoFlujo();
  if (g.error) return {error:g.error, periodos:[]};
  const med = Number($("fl-medidor").value) === 2 ? 2 : 1;
  const {desde, hasta, n} = g, lect = lecturasFlujo(med), variosMeses = desde.slice(0,7) !== hasta.slice(0,7);
  const rot = n <= 14 ? d => diaTxt(d).slice(0,3) + " " + d.slice(8) : variosMeses ? d => d.slice(8) + "-" + d.slice(5,7) : d => String(Number(d.slice(8)));
  const titulo = desde === hasta ? diaTxt(desde) : "Del " + fechaCorta(desde) + " al " + fechaCorta(hasta) + " (" + n + " días)";
  return {lect, desde, hasta, med, periodos:[{titulo, r:resumenFlujo(lect, desde, hasta, med), cada:n <= 14 ? 1 : Math.ceil(n / 12), rot}]};
}
function promTxt(n){ return Number(n).toLocaleString("es-CL", {maximumFractionDigits:1}); }
function consumoTxt(l){ return l.consumo == null ? "—" : m3Txt(l.consumo) + (l.dias > 1 ? " (en " + l.dias + " días)" : ""); }
function filasFlujo(del){
  return del.slice().reverse().map(l => [diaTxt(l.dia), l.tecnico, m3Txt(l.m3), consumoTxt(l), fecha(l.enviado)]);
}
const CAB_FLUJO = ["Día", "Técnico", "Lectura del medidor (m³)", "Consumo: lectura menos la anterior (m³)", "Informada o cargada el"];
function renderFlujo(){
  if (!S.admin && !S.lector) return;
  if (S.admin) renderFlujoManual();
  const caja = $("fl-cuerpo"); caja.replaceChildren();
  const {periodos, error} = periodosFlujo();
  if (error){ caja.append(h("p", {class:"mensaje"}, error)); return; }
  for (const p of periodos){
    const r = p.r, hay = r.con.length > 0;
    caja.append(h("h3", null, p.titulo));
    caja.append(h("div", {class:"tiles"},
      tile("Consumo promedio por día", hay ? promTxt(r.promedio) + " m³" : "—", hay ? "consumo del período dividido por " + r.diasCubiertos + (r.diasCubiertos === 1 ? " día" : " días") : "faltan lecturas para calcularlo", true),
      tile("Consumo del período", hay ? m3Txt(r.total) + " m³" : "—", "suma de las diferencias entre lecturas"),
      tile("Mayor consumo", r.max ? m3Txt(r.max.consumo) + " m³" : "—", r.max ? diaTxt(r.max.dia).toLowerCase() + (r.max.dias > 1 ? ", en " + r.max.dias + " días" : "") : ""),
      tile("Menor consumo", r.min ? m3Txt(r.min.consumo) + " m³" : "—", r.min ? diaTxt(r.min.dia).toLowerCase() + (r.min.dias > 1 ? ", en " + r.min.dias + " días" : "") : ""),
      tile("Días con lectura", r.del.length + " de " + r.transcurridos, r.pendientes ? r.pendientes + (r.pendientes === 1 ? " lectura asignada sin informar" : " lecturas asignadas sin informar") : "días transcurridos del período")));
    if (hay){
      const porDia = {}; for (const l of r.con) porDia[l.dia] = Math.max(0, l.consumo);
      caja.append(graficoColumnas(r.dias.map(d => ({rotulo:p.rot(d), titulo:diaTxt(d), valores:[porDia[d] || 0]})), [{nombre:"m³ consumidos", clase:"s-real"}], p.cada));
    }
    caja.append(tabla(CAB_FLUJO, filasFlujo(r.del), "No hay lecturas de flujómetro en este período."));
  }
  caja.append(h("p", {class:"nota"}, "El consumo de cada día es su lectura menos la lectura anterior. Si falta la lectura de un día, la diferencia siguiente cubre varios días y así se indica. La primera lectura registrada no tiene consumo porque no hay una anterior. Cada día cuenta con su última lectura enviada, aunque todavía no hayas cerrado la OT."));
}
function cambioFlujo(){ $("fl-enlaces").replaceChildren(); $("fl-estado").textContent = ""; renderFlujo(); }
$("fl-desde").addEventListener("change", cambioFlujo);
$("fl-medidor").addEventListener("change", () => { $("fm-medidor").value = $("fl-medidor").value; $("fm-estado").textContent = ""; cambioFlujo(); });

/* ---------- lecturas anteriores cargadas a mano ---------- */
// Acepta "01-10-2026", "1/10/26", "01.10.2026" y "2026-10-01".
function leerFechaTxt(t){
  t = String(t || "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t), a, me, d;
  if (m){ a = +m[1]; me = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/.exec(t))){ d = +m[1]; me = +m[2]; a = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  else return null;
  const f = new Date(Date.UTC(a, me - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== me - 1 || f.getUTCDate() !== d) return null;
  return f.toISOString().slice(0, 10);
}
// Cada línea: fecha y lectura, separadas por tabulación (copiado de Excel), punto y coma o espacio.
function leerLineasFlujo(texto){
  const filas = [], errores = [], hoy = hoyIso(), vistos = {};
  String(texto || "").split(/\r?\n/).forEach((linea, i) => {
    const t = linea.trim();
    if (!t) return;
    const partes = t.split(/[\t;]+|\s+/).filter(Boolean);
    const fecha = leerFechaTxt(partes[0]), m3 = leerM3(partes.slice(1).join(""));
    if (!fecha) return errores.push("Línea " + (i + 1) + ": no reconozco la fecha \"" + (partes[0] || "") + "\".");
    if (fecha > hoy) return errores.push("Línea " + (i + 1) + ": la fecha " + fechaCorta(fecha) + " es futura.");
    if (m3 == null) return errores.push("Línea " + (i + 1) + ": falta la lectura en m³ o no es un número.");
    if (vistos[fecha]) return errores.push("Línea " + (i + 1) + ": el " + fechaCorta(fecha) + " está repetido.");
    vistos[fecha] = true; filas.push({fecha, m3});
  });
  return {filas, errores};
}
async function guardarFlujoManual(filas){
  const est = $("fm-estado"), med = Number($("fm-medidor").value) === 2 ? 2 : 1;
  $("fm-guardar").disabled = $("fm-agregar").disabled = true; est.textContent = "Guardando…";
  try {
    const n = await rpc("ot_flujo_manual_guardar", {p_token:S.token, p_medidor:med, p_filas:filas});
    est.textContent = n + (n === 1 ? " lectura guardada" : " lecturas guardadas") + " en el " + MEDIDORES[med].charAt(0).toLowerCase() + MEDIDORES[med].slice(1) + ".";
    $("fl-medidor").value = String(med);
    await cargar(); renderFlujo();
    return true;
  } catch (e){ est.textContent = e.message; return false; }
  finally { $("fm-guardar").disabled = $("fm-agregar").disabled = false; }
}
$("fm-agregar").addEventListener("click", async () => {
  const fecha = $("fm-fecha").value, m3 = leerM3($("fm-m3").value), est = $("fm-estado");
  if (!fecha){ est.textContent = "Elige la fecha de la lectura."; return; }
  if (fecha > hoyIso()){ est.textContent = "La fecha no puede ser futura."; return; }
  if (m3 == null){ est.textContent = "Escribe la lectura en m³ solo con números, por ejemplo 1250,5."; return; }
  if (await guardarFlujoManual([{fecha, m3}])){ $("fm-m3").value = ""; $("fm-fecha").value = sumarIso(fecha, 1) <= hoyIso() ? sumarIso(fecha, 1) : ""; }
});
$("fm-guardar").addEventListener("click", async () => {
  const {filas, errores} = leerLineasFlujo($("fm-texto").value), est = $("fm-estado");
  if (errores.length){ est.textContent = "Corrige y vuelve a guardar. " + errores.slice(0, 5).join(" ") + (errores.length > 5 ? " Y " + (errores.length - 5) + " más." : ""); return; }
  if (!filas.length){ est.textContent = "Pega al menos una línea con fecha y lectura."; return; }
  if (await guardarFlujoManual(filas)) $("fm-texto").value = "";
});
$("fm-medidor").addEventListener("change", () => { $("fl-medidor").value = $("fm-medidor").value; $("fm-estado").textContent = ""; cambioFlujo(); });
function renderFlujoManual(){
  const med = Number($("fl-medidor").value) === 2 ? 2 : 1, caja = $("fm-lista");
  $("fm-medidor").value = String(med);
  if (!$("fm-fecha").max) $("fm-fecha").max = hoyIso();
  const lista = (S.flujoManual || []).filter(m => Number(m.medidor) === med).sort((a, b) => a.fecha < b.fecha ? 1 : -1);
  $("fm-titulo").textContent = "Cargar lecturas anteriores" + (lista.length ? " (" + lista.length + " cargadas en el " + MEDIDORES[med].split(" (")[0].toLowerCase() + ")" : "");
  caja.replaceChildren();
  if (!lista.length){ caja.append(h("p", {class:"nota"}, "Todavía no hay lecturas cargadas a mano en el " + MEDIDORES[med].charAt(0).toLowerCase() + MEDIDORES[med].slice(1) + ".")); return; }
  const cuerpo = h("tbody");
  for (const m of lista){
    const k = "fm|" + med + "|" + m.fecha, oc = !!S.ocupado[k];
    cuerpo.append(h("tr", null, h("td", null, diaTxt(m.fecha)), h("td", {class:"num-cel"}, m3Txt(Number(m.m3))),
      h("td", {class:"num-cel"}, fecha(m.cargada)),
      h("td", {class:"num-cel"}, h("button", {class:"btn chico peligro", type:"button", disabled:oc, "aria-label":"Eliminar la lectura del " + fechaCorta(m.fecha),
        onclick: async () => {
          S.ocupado[k] = true; renderFlujoManual();
          try { await rpc("ot_flujo_manual_eliminar", {p_token:S.token, p_medidor:med, p_fecha:m.fecha}); $("fm-estado").textContent = "Lectura del " + fechaCorta(m.fecha) + " eliminada."; }
          catch (e){ $("fm-estado").textContent = e.message; }
          delete S.ocupado[k]; await cargar(); renderFlujo();
        }}, oc ? "Eliminando…" : "Eliminar"))));
  }
  caja.append(h("div", {class:"tabla-caja", style:"max-height:320px;overflow:auto"}, h("table", {class:"rep"},
    h("thead", null, h("tr", null, ["Día", "Lectura (m³)", "Cargada el", ""].map((c, i) => h("th", {class: i ? "num-cel" : null, scope:"col"}, c)))), cuerpo)));
}
$("fl-hasta").addEventListener("change", cambioFlujo);
// Atajos: llenan Desde y Hasta.
for (const [id, f] of [["fl-semana", () => { const l = lunesDe(hoyIso()); return [l, sumarIso(l, 6)]; }],
                       ["fl-mes", () => { const m = hoyIso().slice(0,7); return [m + "-01", finDeMes(m)]; }],
                       ["fl-mes-ant", () => { const m = sumarIso(hoyIso().slice(0,7) + "-01", -1).slice(0,7); return [m + "-01", finDeMes(m)]; }]])
  $(id).addEventListener("click", () => { const [d, h2] = f(); $("fl-desde").value = d; $("fl-hasta").value = h2; cambioFlujo(); });
let urlFlujo = null;
$("fl-generar").addEventListener("click", async () => {
  const {periodos, error, desde, hasta, med} = periodosFlujo(), est = $("fl-estado"), enl = $("fl-enlaces");
  enl.replaceChildren();
  if (error){ est.textContent = error; return; }
  let logo = "";
  try { logo = await aDataUrl(await (await fetch("logo.png")).blob()); } catch (e){}
  const bloque = p => {
    const r = p.r, filas = filasFlujo(r.del), hay = r.con.length > 0;
    return "<h2>" + esc(p.titulo) + "</h2><table class=\"res\">" +
      "<tr><th>Consumo promedio por día</th><td>" + (hay ? esc(promTxt(r.promedio)) + " m³ (consumo dividido por " + r.diasCubiertos + (r.diasCubiertos === 1 ? " día)" : " días)") : "—") + "</td></tr>" +
      "<tr><th>Consumo del período</th><td>" + (hay ? esc(m3Txt(r.total)) + " m³" : "—") + "</td></tr>" +
      "<tr><th>Mayor consumo</th><td>" + (r.max ? esc(m3Txt(r.max.consumo)) + " m³, " + esc(diaTxt(r.max.dia).toLowerCase()) + (r.max.dias > 1 ? ", en " + r.max.dias + " días" : "") : "—") + "</td></tr>" +
      "<tr><th>Menor consumo</th><td>" + (r.min ? esc(m3Txt(r.min.consumo)) + " m³, " + esc(diaTxt(r.min.dia).toLowerCase()) + (r.min.dias > 1 ? ", en " + r.min.dias + " días" : "") : "—") + "</td></tr>" +
      "<tr><th>Días con lectura</th><td>" + r.del.length + " de " + r.transcurridos + " días transcurridos</td></tr></table>" +
      (filas.length ? "<table><tr>" + CAB_FLUJO.map((c, i) => "<th" + (i > 1 && i < 4 ? ' class="n"' : "") + ">" + esc(c) + "</th>").join("") + "</tr>" +
        filas.map(f => "<tr>" + f.map((c, i) => "<td" + (i > 1 && i < 4 ? ' class="n"' : "") + ">" + esc(c) + "</td>").join("") + "</tr>").join("") + "</table>"
        : '<p class="pie">No hay lecturas en este período.</p>');
  };
  const doc = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Reporte ' + esc(MEDIDORES[med]) + " " + esc(fechaCorta(desde)) + " al " + esc(fechaCorta(hasta)) + "</title><style>" +
    "body{font:14px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;color:#002d57;margin:0;background:#fff}main{max-width:820px;margin:0 auto;padding:24px 20px 60px}" +
    "header{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:4px solid #01add3;padding-bottom:12px}header img{height:64px}h1{font-size:22px;margin:0}h2{font-size:17px;margin:26px 0 8px}" +
    "table{border-collapse:collapse;width:100%;margin-bottom:12px}th,td{text-align:left;vertical-align:top;padding:4px 10px 4px 0;border-top:1px solid #cfdde6}.n{text-align:right;white-space:nowrap}.res th{width:200px;font-weight:600;color:#4f6478}" +
    ".pie{color:#4f6478}.barra{margin:14px 0}.barra button{font:600 14px system-ui,sans-serif;padding:9px 16px;border-radius:4px;border:1px solid #002d57;background:#002d57;color:#fff;cursor:pointer}" +
    "@media print{.barra{display:none}main{padding:0}}</style></head><body><main>" +
    "<header><div><h1>Reporte de flujómetro</h1><p><b>" + esc(MEDIDORES[med]) + "</b></p><p>Del " + esc(fechaCorta(desde)) + " al " + esc(fechaCorta(hasta)) + " · Mantenimiento</p></div>" + (logo ? '<img src="' + logo + '" alt="Ruta de la Fruta">' : "") + "</header>" +
    '<div class="barra"><button type="button" onclick="window.print()">Imprimir o guardar como PDF</button></div>' + periodos.map(bloque).join("") +
    '<p class="pie">Reporte generado el ' + esc(fecha(new Date())) + " por " + esc(S.yo.nombre) + ". El consumo de cada día es su lectura del medidor menos la lectura anterior.</p></main></body></html>";
  if (urlFlujo) URL.revokeObjectURL(urlFlujo);
  urlFlujo = URL.createObjectURL(new Blob([doc], {type:"text/html"}));
  est.textContent = "Reporte listo.";
  enl.replaceChildren(h("a", {class:"btn wa", href:urlFlujo, target:"_blank", rel:"noopener"}, "Abrir reporte"),
    h("a", {class:"btn", href:urlFlujo, download:"Reporte_flujometro" + med + "_" + desde + "_al_" + hasta + ".html"}, "Descargar archivo"));
});

/* ---------- horas extras ---------- */
// Los períodos van del día 11 de un mes al día 10 del siguiente.
function periodoDe(iso){
  let a = Number(iso.slice(0,4)), m = Number(iso.slice(5,7));
  if (Number(iso.slice(8,10)) < 11){ m--; if (m < 1){ m = 12; a--; } }
  const p = n => String(n).padStart(2,"0"), m2 = m === 12 ? 1 : m + 1, a2 = m === 12 ? a + 1 : a;
  return {desde:a + "-" + p(m) + "-11", hasta:a2 + "-" + p(m2) + "-10"};
}
function periodoTxt(p){ return fechaCorta(p.desde) + " al " + fechaCorta(p.hasta); }
function prepararHoras(){
  const sel = $("he-periodo"); sel.replaceChildren();
  let p = periodoDe(hoyIso());
  for (let i = 0; i < 12; i++){
    sel.append(h("option", {value:p.desde}, periodoTxt(p) + (i === 0 ? " (en curso)" : "")));
    p = periodoDe(sumarIso(p.desde, -1));
  }
  $("he-fecha").value = hoyIso(); $("he-fecha").max = hoyIso();
  if (!S.admin) $("he-fecha").min = periodoDe(hoyIso()).desde;
  else $("he-fecha").removeAttribute("min");
  $("he-estado").textContent = "";
  renderHoras();
  if (!S.admin && !S.control) cargarHoras();
}
async function cargarHoras(){
  const desde = $("he-periodo").value; if (!desde || !S.token) return;
  const p = periodoDe(desde);
  try {
    const d = await rpc("ot_horas_listar", {p_token:S.token, p_desde:p.desde, p_hasta:p.hasta});
    if ($("he-periodo").value !== desde) return;      // cambió el período mientras cargaba
    S.horas = d || []; S.hePeriodo = desde; S.heError = "";
  } catch (e){ S.horas = null; S.heError = e.message; }
  renderHoras();
}
function renderHoras(){
  const caja = $("he-cuerpo"); caja.replaceChildren();
  if (S.heError){ caja.append(h("p", {class:"mensaje"}, S.heError)); return; }
  if (!S.horas){ caja.append(h("p", {class:"nota"}, "Cargando…")); return; }
  const p = periodoDe($("he-periodo").value), enCurso = p.desde === periodoDe(hoyIso()).desde;
  const suma = (l, tipo) => l.filter(x => !tipo || x.tipo === tipo).reduce((a, x) => a + Number(x.horas), 0);
  caja.append(h("div", {class:"tiles"},
    tile("Total del período", cantTxt(suma(S.horas)) + " h", periodoTxt(p), true),
    tile("Horas de turno", cantTxt(suma(S.horas, "turno")) + " h", "2 h por día de semana, 6 h por sábado, domingo o feriado"),
    tile("Otros trabajos", cantTxt(suma(S.horas, "manual")) + " h", "agregadas a mano, fuera del horario hábil")));
  if (S.admin){
    const nombres = [...new Set(S.horas.map(x => x.trabajador))].sort();
    caja.append(h("h3", null, "Resumen por técnico"));
    caja.append(tabla(["Técnico", "Horas de turno", "Otros trabajos", "Total"], nombres.map(n => {
      const m = S.horas.filter(x => x.trabajador === n);
      return [n, cantTxt(suma(m, "turno")), cantTxt(suma(m, "manual")), cantTxt(suma(m))];
    }), "No hay horas extras en este período."));
  }
  caja.append(h("h3", null, "Detalle"));
  if (!S.horas.length){ caja.append(h("p", {class:"nota"}, "No hay horas extras en este período.")); return; }
  const puedeQuitar = x => S.admin || (x.tipo === "manual" && enCurso);
  caja.append(h("div", {class:"tabla-caja"}, h("table", {class:"rep"},
    h("thead", null, h("tr", null, h("th", {scope:"col"}, "Día"), S.admin ? h("th", {scope:"col"}, "Técnico") : null, h("th", {scope:"col"}, "Tipo"),
      h("th", {scope:"col", class:"num-cel"}, "Horas"), h("th", {scope:"col"}, "Descripción"), h("th", {scope:"col"}, ""))),
    h("tbody", null, S.horas.slice().reverse().map(x => h("tr", null,
      h("td", null, diaTxt(x.fecha)), S.admin ? h("td", null, x.trabajador) : null, h("td", null, x.tipo === "turno" ? "Turno" : "Otro trabajo"),
      h("td", {class:"num-cel"}, cantTxt(x.horas)), h("td", {style:"white-space:pre-wrap;overflow-wrap:anywhere"}, x.descripcion),
      h("td", null, puedeQuitar(x) ? h("button", {class:"btn chico", type:"button", onclick: async ev => {
        if (ev.target.dataset.ok !== "1"){ ev.target.dataset.ok = "1"; ev.target.textContent = "¿Quitar? Presiona otra vez"; return; }
        ev.target.disabled = true;
        try { await rpc("ot_horas_quitar", {p_token:S.token, p_id:x.id}); $("he-estado").textContent = "Registro quitado."; await cargarHoras(); }
        catch (e){ $("he-estado").textContent = e.message; ev.target.disabled = false; }
      }}, "Quitar") : null)))))));
}
$("he-periodo").addEventListener("change", () => { S.horas = null; S.heError = ""; renderHoras(); cargarHoras(); });
$("form-he").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("he-estado"), f = $("he-fecha").value, horas = Number(String($("he-horas").value).replace(",", "."));
  if (S.admin && !$("he-trab").value){ est.textContent = "Elige al técnico."; return; }
  if (!f){ est.textContent = "Elige la fecha del trabajo."; return; }
  if (!(horas > 0 && horas <= 24)){ est.textContent = "Escribe las horas trabajadas: un número mayor que 0 y hasta 24."; return; }
  if (!$("he-desc").value.trim()){ est.textContent = "Describe el trabajo que hiciste."; return; }
  $("he-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_horas_agregar", Object.assign({p_token:S.token, p_fecha:f, p_horas:horas, p_descripcion:$("he-desc").value}, S.admin ? {p_trabajador:$("he-trab").value} : {}));
    est.textContent = "Listo: " + cantTxt(horas) + " h agregadas el " + fechaCorta(f) + ".";
    $("he-horas").value = ""; $("he-desc").value = "";
    const per = periodoDe(f).desde;
    if ([...$("he-periodo").options].some(o => o.value === per)) $("he-periodo").value = per;
    await cargarHoras();
  } catch (e){ est.textContent = e.message; }
  $("he-enviar").disabled = false;
});
// Excel del período: una hoja de resumen y una hoja por técnico con el detalle de cada día del período.
$("he-excel").addEventListener("click", () => {
  const est = $("he-estado");
  if (!window.XLSX){ est.textContent = "No se pudo cargar el generador de Excel. Revisa tu conexión y recarga la página."; return; }
  if (!S.horas || !S.horas.length){ est.textContent = "No hay horas extras en este período para descargar."; return; }
  const p = periodoDe($("he-periodo").value), DIAS = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
  const serie = iso => Date.UTC(Number(iso.slice(0,4)), Number(iso.slice(5,7)) - 1, Number(iso.slice(8,10))) / 86400000 + 25569;
  const fechaCel = iso => ({t:"n", v:serie(iso), z:"dd-mm-yyyy"});
  const suma = (l, tipo) => l.filter(x => !tipo || x.tipo === tipo).reduce((a, x) => a + Number(x.horas), 0);
  const red = n => Math.round(n * 100) / 100;
  const num = v => ({t:"n", v:red(v)});
  const formula = (f, v) => ({t:"n", f, v:red(v)});
  const nombres = [...new Set(S.horas.map(x => x.trabajador))].sort((a, b) => a.localeCompare(b, "es"));
  const dias = []; for (let d = p.desde; d <= p.hasta; d = sumarIso(d, 1)) dias.push(d);
  const wb = XLSX.utils.book_new();

  // Hoja 1: resumen del período por técnico.
  const resumen = [["Horas extras · Ruta de la Fruta"], ["Período", fechaCel(p.desde), "al", fechaCel(p.hasta)], [],
    ["Técnico", "Horas de turno", "Otros trabajos", "Total de horas"]]
    .concat(nombres.map(n => { const m = S.horas.filter(x => x.trabajador === n); return [n, num(suma(m, "turno")), num(suma(m, "manual")), num(suma(m))]; }));
  const ult = resumen.length;
  resumen.push(["Total", formula("SUM(B5:B" + ult + ")", suma(S.horas, "turno")), formula("SUM(C5:C" + ult + ")", suma(S.horas, "manual")), formula("SUM(D5:D" + ult + ")", suma(S.horas))]);
  const h1 = XLSX.utils.aoa_to_sheet(resumen); h1["!cols"] = [{wch:26},{wch:16},{wch:16},{wch:16}];
  XLSX.utils.book_append_sheet(wb, h1, "Resumen");

  // Una hoja por técnico: todos los días del período, con lo que hizo cada día.
  const usados = new Set(["Resumen"]);
  for (const n of nombres){
    const m = S.horas.filter(x => x.trabajador === n);
    const filas = [["Horas extras · " + n], ["Período", fechaCel(p.desde), "al", fechaCel(p.hasta)], [],
      ["Fecha", "Día", "Horas de turno", "Otros trabajos", "Total del día", "Detalle"]];
    for (const d of dias){
      const del = m.filter(x => x.fecha === d), r = filas.length + 1;
      const det = del.map(x => (x.tipo === "turno" ? "Turno de emergencia" : x.descripcion || "Otro trabajo") + " (" + cantTxt(x.horas) + " h)").join(" | ");
      filas.push([fechaCel(d), DIAS[new Date(d + "T12:00:00").getDay()],
        del.some(x => x.tipo === "turno") ? num(suma(del, "turno")) : "", del.some(x => x.tipo === "manual") ? num(suma(del, "manual")) : "",
        del.length ? formula("SUM(C" + r + ":D" + r + ")", suma(del)) : "", det]);
    }
    const u = filas.length;
    filas.push(["Total del período", "", formula("SUM(C5:C" + u + ")", suma(m, "turno")), formula("SUM(D5:D" + u + ")", suma(m, "manual")), formula("SUM(E5:E" + u + ")", suma(m)), ""]);
    filas.push([], ["Días con horas extras", {t:"n", v:new Set(m.map(x => x.fecha)).size}]);
    const hoja = XLSX.utils.aoa_to_sheet(filas);
    hoja["!cols"] = [{wch:12},{wch:11},{wch:15},{wch:15},{wch:13},{wch:80}];
    hoja["!autofilter"] = {ref:"A4:F" + u};
    let nom = n.replace(/[\\\/?*\[\]:]/g, " ").slice(0, 31).trim() || "Técnico", k = 2;
    while (usados.has(nom)) nom = nom.slice(0, 28) + " " + k++;
    usados.add(nom);
    XLSX.utils.book_append_sheet(wb, hoja, nom);
  }
  XLSX.writeFile(wb, "Horas_extras_" + p.desde + "_al_" + p.hasta + ".xlsx");
  est.textContent = "Excel descargado: resumen y una hoja por técnico.";
});

/* ---------- menú del administrador ---------- */
const VISTAS = {ordenes:["cola","buscador","filtros","nueva","lista"], panel:["reportes"], flujo:["flujo"], horas:["horas"], plan:["plan"], equipo:["equipo"], ajustes:["feriados","cuenta"]};
function mostrarVista(v){
  S.vista = VISTAS[v] ? v : "ordenes";
  for (const k in VISTAS) for (const id of VISTAS[k]){
    const el = $(id); el.hidden = k !== S.vista;
    const d = el.querySelector("details"); if (d && k === S.vista) d.open = true;
  }
  for (const b of $("nav").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.v === S.vista));
  if (S.vista === "horas") cargarHoras();
  if (S.lector){ $("cuenta").hidden = false; $("fm-caja").hidden = true; }
  $("tip").hidden = true;
}
for (const b of $("nav").querySelectorAll("button")) b.addEventListener("click", () => mostrarVista(b.dataset.v));

/* ---------- feriados ---------- */
function renderFeriados(){
  if (!S.admin) return;
  $("fer-titulo").textContent = "Feriados (" + S.feriados.length + " próximos)";
  const lista = $("fer-lista"); lista.replaceChildren();
  if (!S.feriados.length) lista.append(h("p", {class:"nota"}, "No hay feriados cargados de hoy en adelante."));
  for (const f of S.feriados){
    lista.append(h("div", {class:"acciones"},
      h("b", null, diaTxt(f.fecha)), h("span", null, f.nombre || ""),
      h("button", {class:"btn chico", type:"button", id:"fq-"+f.fecha, onclick: async ev => {
        ev.target.disabled = true;
        try { await rpc("ot_feriado_quitar", {p_token:S.token, p_fecha:f.fecha}); await cargar(); }
        catch (e){ $("fer-estado").textContent = e.message; ev.target.disabled = false; }
      }}, "Quitar")));
  }
}
$("form-fer").addEventListener("submit", async ev => {
  ev.preventDefault();
  const est = $("fer-estado");
  $("fer-enviar").disabled = true; est.textContent = "Guardando…";
  try {
    await rpc("ot_feriado_agregar", {p_token:S.token, p_fecha:$("fer-fecha").value, p_nombre:$("fer-nombre").value});
    est.textContent = "Feriado agregado."; $("fer-fecha").value = $("fer-nombre").value = "";
    await cargar();
  } catch (e){ est.textContent = e.message; }
  $("fer-enviar").disabled = false;
});

/* ---------- plan preventivo ---------- */
function cantTxt(n){ return String(Number(n)).replace(".", ","); }
function diaTxt(iso){
  const d = new Date(iso + "T12:00:00"), dias = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
  return dias[d.getDay()] + " " + fechaCorta(iso);
}
function tablaPlan(filas, conQuitar){
  const caja = h("div", {class:"lista"});
  let dia = null, cuerpo = null;
  for (const p of filas){
    if (p.fecha !== dia){
      dia = p.fecha;
      cuerpo = h("tbody");
      caja.append(h("div", {class:"bloque"}, h("span", {class:"rot"}, diaTxt(dia)),
        h("div", {class:"tabla-caja"}, h("table", {class:"plan"}, cuerpo))));
    }
    cuerpo.append(h("tr", null,
      h("td", null, p.tecnico), h("td", null, p.actividad), h("td", {class:"num-cel"}, cantTxt(p.cantidad) + " " + (p.unidad || "UN")),
      conQuitar ? h("td", null, h("button", {class:"btn chico", type:"button", id:"pq-"+p.id, onclick: async ev => {
        ev.target.disabled = true;
        try { await rpc("ot_plan_eliminar", {p_token:S.token, p_id:p.id}); await cargar(); }
        catch (e){ $("p-estado").textContent = e.message; ev.target.disabled = false; }
      }}, "Quitar")) : null));
  }
  return caja;
}
function renderPlan(){
  if (!S.admin) return;
  $("plan-titulo").textContent = "Plan preventivo (" + S.plan.length + " por generar)";
  const lista = $("plan-lista"); lista.replaceChildren();
  if (!S.plan.length) lista.append(h("p", {class:"nota"}, "No hay actividades programadas pendientes. Carga un calendario semanal para programarlas."));
  else lista.append(tablaPlan(S.plan, true));
}
function renderImportar(){
  const v = $("p-vista"); v.replaceChildren();
  const imp = S.importar;
  $("p-cargar").hidden = !(imp && imp.plan.length && !imp.avisos.length);
  if (!imp) return;
  for (const a of imp.avisos) v.append(h("p", {class:"mensaje"}, a));
  if (!imp.plan.length){ v.append(h("p", {class:"nota"}, "No encontré actividades con técnico asignado en este archivo.")); return; }
  const total = imp.plan.reduce((s, p) => s + p.cantidad, 0);
  v.append(h("p", {class:"nota"}, imp.plan.length + " órdenes de trabajo, " + cantTxt(total) + " unidades en total. Revisa el reparto antes de cargar."));
  v.append(tablaPlan(imp.plan, false));
}
$("p-archivo").addEventListener("change", async ev => {
  const file = ev.target.files && ev.target.files[0], est = $("p-estado");
  S.importar = null; est.textContent = ""; renderImportar();
  if (!file) return;
  if (!window.XLSX || !window.leerCalendario){ est.textContent = "No se pudo cargar el lector de Excel. Revisa tu conexión y recarga la página."; return; }
  try {
    const wb = XLSX.read(await file.arrayBuffer());
    let plan = [], avisos = [];
    for (const nombre of wb.SheetNames){
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], {header:1, raw:true, defval:null});
      const r = leerCalendario(filas, ACTIVIDADES, S.trabajadores.filter(t => t.activo && t.rol !== "control"));
      plan = plan.concat(r.plan); avisos = avisos.concat(r.avisos);
    }
    plan.sort((x, y) => x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : x.tecnico.localeCompare(y.tecnico));
    S.importar = {plan, avisos};
    if (avisos.length) est.textContent = "Corrige el archivo o el nombre del técnico en Equipo y vuelve a elegirlo.";
  } catch (e){ est.textContent = "No se pudo leer el archivo. Tiene que ser un Excel (.xlsx) con el formato del calendario semanal."; }
  renderImportar();
});
$("p-cargar").addEventListener("click", async ev => {
  const est = $("p-estado");
  if (!S.importar) return;
  ev.target.disabled = true; est.textContent = "Cargando…";
  try {
    const n = await rpc("ot_plan_cargar", {p_token:S.token, p_filas:S.importar.plan.map(p => ({fecha:p.fecha, trabajador_id:p.trabajador_id,
      actividad:p.actividad, titulo:p.titulo, cantidad:p.cantidad, unidad:p.unidad}))});
    est.textContent = n + " actividades programadas. Cada una se convertirá en OT el día que corresponde.";
    S.importar = null; $("p-archivo").value = ""; renderImportar(); await cargar();
  } catch (e){ est.textContent = e.message; }
  ev.target.disabled = false;
});

/* ---------- inicio ---------- */
async function iniciar(){
  const cfg = window.OT_CONFIG || {};
  if (!cfg.url || !cfg.key || !window.supabase){
    aviso(!window.supabase ? "No se pudo cargar la página completa. Revisa tu conexión y recarga."
      : "Falta conectar la base de datos: completa la dirección y la clave del proyecto de Supabase en el archivo config.js.");
    return;
  }
  S.sb = window.supabase.createClient(cfg.url, cfg.key, {auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
  const t = leerToken();
  if (t){
    S.token = t;
    try {
      S.yo = await rpc("ot_yo", {p_token:t});
      if (S.yo.debe_cambiar) mostrarCambio(); else abrirApp();
      return;
    } catch (e){
      if (S.token){ aviso(e.message); return; }   // sin conexión: no se borra la sesión
    }
  }
  try {
    const e = await rpc("ot_estado");
    vista(e.admin_pendiente ? "v-activar" : "v-login");
  } catch (e){ aviso(e.message); }
}
iniciar();
})();
