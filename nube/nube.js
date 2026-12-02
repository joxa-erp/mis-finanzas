// Mis finanzas en la nube.
// Corre Code.gs en el navegador, contra una copia en memoria de la planilla que cada usuario tiene
// en su propio Google Drive. Después de cada cambio, escribe en esa planilla solo las filas que
// cambiaron (Sheets API) y agenda o borra los avisos en su Google Calendar.
// Permisos que pide: su mail y "drive.file" (solo los archivos que crea esta app). Calendar, aparte
// y solo si activa los avisos: "calendar.app.created" (solo el calendario que crea esta app).
(function () {
  'use strict';

  const CONFIG = window.MF_CONFIG || {};
  const REDIRECCION = new URL('./', location.href).href;          // la carpeta de la app, con barra final
  const ALCANCE_BASE = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'];
  const ALCANCE_CAL = 'https://www.googleapis.com/auth/calendar.app.created';
  const K = {
    auth: 'mf.auth', estado: 'mf.estadoOauth', respuesta: 'mf.respuesta',
    pendiente: 'mf.pendiente', silencioso: 'mf.silencioso', planilla: 'mf.planilla.'
  };
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  const DRIVE = 'https://www.googleapis.com/drive/v3/files';
  const CAL = 'https://www.googleapis.com/calendar/v3';
  const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';
  const HOJA_AJUSTES = 'Ajustes';
  const MARCA_DRIVE = 'misFinanzas';
  const FECHAS = ['Fecha', 'Vence'];
  const FECHAS_HORA = ['Cargado', 'Creada', 'Actualizado'];
  const CASILLAS = ['Archivada', 'Oculta', 'Saldada', 'Hecha'];
  const NUMEROS = ['Monto', 'Saldo inicial', 'Monto destino', 'Valor actual'];
  const TEXTOS = ['Hora', 'Evento', 'ID'];
  const NO_PUBLICAS = /^(doGet|onOpen|crearClave|entrar|cambiarClave|menu[A-Z].*)$/;

  // ─────────────────────────────── Utilidades ───────────────────────────────
  const leer = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } };
  const borrar = (k) => { try { localStorage.removeItem(k); } catch (e) { /* idem */ } };
  const vacio = (v) => v === '' || v === null || v === undefined;
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const mensajeDe = (e) => String(e && e.message ? e.message : e || 'error desconocido');

  function aleatorio(n, alfabeto) {
    alfabeto = alfabeto || 'abcdefghijklmnopqrstuvwxyz0123456789';
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => alfabeto[x % alfabeto.length]).join('');
  }
  function letraCol(n) {
    let s = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }
  const comillas = (nombre) => "'" + String(nombre).replace(/'/g, "''") + "'";

  // Fechas: la planilla guarda "número de serie" (días desde el 30/12/1899, en la hora de su zona).
  function partes(d, tz) {
    const f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    const o = {};
    f.formatToParts(d).forEach((p) => { o[p.type] = p.value; });
    return o;
  }
  function desfase(ms, tz) {
    const p = partes(new Date(ms), tz);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
  }
  /** Hora de reloj en la zona tz → instante real. */
  function enZona(paredUtc, tz) {
    let t = paredUtc - desfase(paredUtc, tz);
    const otro = desfase(t, tz);
    if (paredUtc - otro !== t) t = paredUtc - otro;
    return new Date(t);
  }
  const BASE_SERIE = Date.UTC(1899, 11, 30);
  function serieAFecha(n, tz) { return enZona(BASE_SERIE + Math.round(n * 86400000), tz); }
  function fechaASerie(d, tz) {
    const p = partes(d, tz);
    return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - BASE_SERIE) / 86400000;
  }

  // ─────────────────────────────── Cuenta de Google ───────────────────────────────
  function leerAuth() {
    try { const a = JSON.parse(leer(K.auth) || 'null'); return a && a.token ? a : null; } catch (e) { return null; }
  }
  function tokenVigente(margen) {
    const a = leerAuth();
    return a && a.vence - (margen || 0) > Date.now() ? a : null;
  }
  function tieneCalendario() {
    const a = leerAuth();
    return !!(a && (a.alcances || []).indexOf(ALCANCE_CAL) >= 0);
  }

  function irAGoogle(op) {
    op = op || {};
    if (!CONFIG.clientId) { avisarCliente('Falta configurar el ID de cliente de Google.', true); return; }
    const estado = aleatorio(24);
    guardar(K.estado, estado);
    const p = new URLSearchParams({
      client_id: CONFIG.clientId,
      redirect_uri: REDIRECCION,
      response_type: 'token',
      scope: (op.alcances || ALCANCE_BASE).join(' '),
      include_granted_scopes: 'true',
      state: estado
    });
    if (op.silencioso) p.set('prompt', 'none');
    else if (op.elegir) p.set('prompt', 'select_account');
    if (op.cuenta) p.set('login_hint', op.cuenta);
    mensajeCarga(op.silencioso ? 'Conectando con Google…' : 'Abriendo Google…');
    window.top.location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
  }

  /** Lee lo que devolvió Google (la página de arriba lo deja guardado al volver). */
  async function procesarRespuesta() {
    let frag = leer(K.respuesta);
    borrar(K.respuesta);
    if (!frag && /(^|[#&])(access_token|error)=/.test(location.hash)) {
      frag = location.hash.slice(1);
      history.replaceState(null, '', location.pathname + location.search);
    }
    if (!frag) return null;
    const p = new URLSearchParams(frag);
    const estado = leer(K.estado);
    borrar(K.estado);
    if (!estado || p.get('state') !== estado) return { error: 'estado' };
    if (p.get('error')) return { error: p.get('error') };
    const token = p.get('access_token');
    if (!token) return { error: 'sin_token' };
    const vence = Date.now() + (Number(p.get('expires_in')) || 3600) * 1000;
    const alcances = (p.get('scope') || '').split(/\s+/).filter(Boolean);
    let email = '';
    try {
      const u = await api('GET', USERINFO, null, token);
      email = (u && u.email) || '';
    } catch (e) { /* sin mail: igual se puede usar */ }
    const previo = leerAuth();
    guardar(K.auth, JSON.stringify({ token: token, vence: vence, alcances: alcances, email: email || (previo && previo.email) || '' }));
    borrar(K.silencioso);
    return { ok: true };
  }

  function textoErrorGoogle(cod) {
    if (cod === 'access_denied') return 'No se dio el permiso. La app necesita poder guardar tu planilla en tu Google Drive.';
    if (cod === 'estado') return 'La respuesta de Google no coincidió. Probá entrar de nuevo.';
    if (/^(interaction|login|consent|account_selection)_required$/.test(cod)) return '';
    return 'Google no dejó entrar (' + cod + '). Probá de nuevo.';
  }

  function errorSesion() {
    const e = new Error('Tu sesión de Google venció. Tocá “Volver a entrar” arriba.');
    e.sesion = true;
    return e;
  }

  async function api(metodo, url, cuerpo, tokenFijo) {
    for (let intento = 0; ; intento++) {
      const a = tokenFijo ? { token: tokenFijo } : tokenVigente(20000);
      if (!a) { mostrarVencida(); throw errorSesion(); }
      const op = { method: metodo, headers: { Authorization: 'Bearer ' + a.token } };
      if (cuerpo !== null && cuerpo !== undefined) {
        op.headers['Content-Type'] = 'application/json';
        op.body = JSON.stringify(cuerpo);
      }
      let r;
      try {
        r = await fetch(url, op);
      } catch (e) {
        if (intento < 1) { await esperar(800); continue; }
        throw new Error(navigator.onLine === false ? 'no hay conexión a internet' : 'no se pudo conectar con Google');
      }
      if (r.status === 401 && !tokenFijo) {
        const a2 = leerAuth();
        if (a2) { a2.vence = 0; guardar(K.auth, JSON.stringify(a2)); }
        mostrarVencida();
        throw errorSesion();
      }
      if ((r.status === 429 || r.status >= 500) && intento < 2) { await esperar(700 * (intento + 1)); continue; }
      if (r.status === 204) return null;
      const txt = await r.text();
      let j = null;
      try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
      if (!r.ok) {
        const e = new Error((j && j.error && (j.error.message || j.error)) || ('Google respondió ' + r.status));
        e.status = r.status;
        throw e;
      }
      return j;
    }
  }

  // ─────────────────────────────── Apps Script de mentira ───────────────────────────────
  // Algunos navegadores dan los nombres viejos de las zonas de Argentina: se pasan al nombre actual.
  const ZONAS_VIEJAS = { 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'America/Cordoba': 'America/Argentina/Cordoba',
    'America/Catamarca': 'America/Argentina/Catamarca', 'America/Jujuy': 'America/Argentina/Jujuy', 'America/Mendoza': 'America/Argentina/Mendoza' };
  const zonaNav = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Argentina/Buenos_Aires';
  let TZ = ZONAS_VIEJAS[zonaNav] || zonaNav;
  let planillaId = null;
  let props = {};

  function convertir(v) {
    if (typeof v === 'string') {
      if (v.charAt(0) === "'") return v.slice(1);
      if (/^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
      return v;
    }
    if (v === null || v === undefined) return '';
    if (typeof v === 'number' && !isFinite(v)) return '';
    return v;
  }

  class Rango {
    constructor(hoja, fila, col, nf, nc) { Object.assign(this, { hoja: hoja, fila: fila, col: col, nf: nf, nc: nc }); }
    getValues() {
      const out = [];
      for (let r = 0; r < this.nf; r++) {
        const fila = [];
        for (let c = 0; c < this.nc; c++) {
          const v = (this.hoja.datos[this.fila - 1 + r] || [])[this.col - 1 + c];
          fila.push(v instanceof Date ? new Date(v.getTime()) : vacio(v) ? '' : v);
        }
        out.push(fila);
      }
      return out;
    }
    getValue() { return this.getValues()[0][0]; }
    setValues(vals) {
      if (vals.length !== this.nf || vals.some((f) => f.length !== this.nc)) throw new Error('Tamaño incorrecto al escribir en la planilla.');
      vals.forEach((f, r) => f.forEach((v, c) => {
        const i = this.fila - 1 + r;
        while (this.hoja.datos.length <= i) this.hoja.datos.push([]);
        this.hoja.datos[i][this.col - 1 + c] = v instanceof Date ? new Date(v.getTime()) : convertir(v);
      }));
      if (this.fila - 1 + this.nf > this.hoja.maxFilas) this.hoja.maxFilas = this.fila - 1 + this.nf;
      return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    setFontWeight() { return this; }
    getRow() { return this.fila; }
  }

  class Hoja {
    constructor(nombre, datos, maxFilas) { this.nombre = nombre; this.datos = datos || []; this.maxFilas = maxFilas || 1000; }
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const m = /^([A-Z]+)(\d+)$/.exec(a);
        if (!m) throw new Error('Rango no soportado: ' + a);
        let col = 0;
        for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
        return new Rango(this, Number(m[2]), col, 1, 1);
      }
      return new Rango(this, a, b, c || 1, d || 1);
    }
    getLastRow() {
      for (let i = this.datos.length - 1; i >= 0; i--) if ((this.datos[i] || []).some((v) => !vacio(v))) return i + 1;
      return 0;
    }
    getMaxRows() { return this.maxFilas; }
    insertRowsAfter(_, n) { this.maxFilas += n; }
    deleteRow(n) { this.datos.splice(n - 1, 1); }
    setFrozenRows() { return this; }
    getSheetName() { return this.nombre; }
  }

  const libro = {
    hojas: {},
    getSheetByName(n) { return this.hojas[n] || null; },
    insertSheet(n) { this.hojas[n] = new Hoja(n, [], 1000); return this.hojas[n]; },
    getSpreadsheetTimeZone() { return TZ; },
    getUrl() { return planillaId ? 'https://docs.google.com/spreadsheets/d/' + planillaId + '/edit' : ''; }
  };

  window.SpreadsheetApp = {
    getActive: () => libro,
    flush() {},
    getUi() { throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); }
  };
  window.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      setProperties: (o) => { Object.keys(o).forEach((k) => { props[k] = String(o[k]); }); },
      deleteProperty: (k) => { delete props[k]; }
    })
  };
  const cache = {};
  window.CacheService = { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); }, remove: (k) => { delete cache[k]; } }) };
  window.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  window.ScriptApp = { getService: () => ({ getUrl: () => CONFIG.appUrl || REDIRECCION }) };
  window.Utilities = {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    Charset: { UTF_8: 'UTF_8' },
    getUuid: () => (crypto.randomUUID ? crypto.randomUUID() : aleatorio(32, '0123456789abcdef')),
    computeDigest: (_, texto) => Array.from(String(texto), (ch) => ch.charCodeAt(0) & 0x7f),
    base64Encode: (bytes) => btoa(String.fromCharCode.apply(null, bytes.map((b) => b & 0xff))),
    formatDate(d, tz, fmt) {
      const p = partes(d, tz);
      return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
    },
    parseDate(s, tz, fmt) {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(String(s));
      if (!m || (fmt === 'yyyy-MM-dd HH:mm') !== !!m[4]) throw new Error('Fecha no válida: ' + s);
      return enZona(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)), tz);
    }
  };

  // Google Calendar: lo que pide Code.gs se anota y se hace después de guardar en la planilla.
  // Los eventos llevan un ID elegido acá (Calendar lo permite), así Code.gs lo puede anotar en la fila enseguida.
  let calOps = [];
  window.CalendarApp = {
    Color: { BROWN: 'BROWN' },
    getCalendarById(id) {
      if (!tieneCalendario()) throw new Error('Falta el permiso de Google Calendar. Tocá “Activar avisos” en Ajustes.');
      return calendarioFalso(id);
    },
    createCalendar() {
      throw new Error('Los avisos no están activados. Tocá “Activar avisos” en Ajustes.');
    }
  };
  function calendarioFalso(calId) {
    return {
      getId: () => calId,
      getEventById: (evId) => ({ deleteEvent: () => { calOps.push({ tipo: 'borrar', cal: calId, id: String(evId) }); } }),
      createEvent(titulo, inicio, fin, op) {
        const ev = {
          id: aleatorio(26, '0123456789abcdefghijklmnopqrstuv'),
          titulo: titulo, inicio: new Date(inicio.getTime()), fin: new Date(fin.getTime()),
          descripcion: (op || {}).description || '', recordatorios: []
        };
        calOps.push({ tipo: 'crear', cal: calId, ev: ev });
        return {
          removeAllReminders() { ev.recordatorios = []; },
          addPopupReminder(m) { ev.recordatorios.push({ method: 'popup', minutes: m }); },
          addEmailReminder(m) { ev.recordatorios.push({ method: 'email', minutes: m }); },
          getId: () => ev.id,
          deleteEvent() { calOps.push({ tipo: 'borrar', cal: calId, id: ev.id }); }
        };
      }
    };
  }

  // ─────────────────────────────── Esquema de la planilla ───────────────────────────────
  /** Pestañas que maneja la app: nombre → columnas. */
  function esquema() {
    const out = {};
    Object.keys(COLUMNAS).forEach((que) => { out[HOJA[que]] = COLUMNAS[que]; });
    out[HOJA_AJUSTES] = ['Clave', 'Valor'];
    return out;
  }
  const esFecha = (col) => FECHAS.indexOf(col) >= 0 || FECHAS_HORA.indexOf(col) >= 0;

  // ─────────────────────────────── Leer y guardar en Google ───────────────────────────────
  let base = {};          // cómo está cada pestaña en Google (la última vez que se leyó o escribió)
  let enGoogle = {};      // nombre → { id, filas }
  let cargadoEn = 0;
  let sucio = false;      // algo salió mal: antes de seguir, se vuelve a leer todo

  function normal(v) {
    if (v instanceof Date) return 'F' + v.getTime();
    if (vacio(v)) return '';
    return v;
  }
  function aGoogle(v) {
    if (v instanceof Date) return fechaASerie(v, TZ);
    if (vacio(v)) return '';
    return v;
  }
  function copiar(filas) {
    return filas.map((f) => (f || []).map((v) => (v instanceof Date ? new Date(v.getTime()) : v)));
  }

  async function leerMeta(id) {
    return api('GET', SHEETS + '/' + encodeURIComponent(id) +
      '?fields=spreadsheetId,properties(title,timeZone),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))');
  }

  async function cargarTodo() {
    const meta = await leerMeta(planillaId);
    TZ = (meta.properties && meta.properties.timeZone) || TZ;
    const esq = esquema();
    enGoogle = {};
    (meta.sheets || []).forEach((s) => {
      enGoogle[s.properties.title] = { id: s.properties.sheetId, filas: s.properties.gridProperties.rowCount };
    });
    const nombres = Object.keys(esq).filter((n) => enGoogle[n]);
    const p = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER', majorDimension: 'ROWS' });
    nombres.forEach((n) => p.append('ranges', comillas(n) + '!A1:' + letraCol(esq[n].length)));
    const r = nombres.length ? await api('GET', SHEETS + '/' + encodeURIComponent(planillaId) + '/values:batchGet?' + p.toString()) : { valueRanges: [] };
    const hojas = {};
    nombres.forEach((n, i) => {
      const cols = esq[n];
      const filas = ((r.valueRanges[i] || {}).values || []).map((f, nf) => cols.map((col, c) => {
        const v = f[c];
        if (vacio(v)) return '';
        if (nf > 0 && esFecha(col) && typeof v === 'number') return serieAFecha(v, TZ);
        return v;
      }));
      hojas[n] = new Hoja(n, filas, enGoogle[n].filas);
    });
    // Ajustes → propiedades
    props = {};
    const aj = hojas[HOJA_AJUSTES];
    if (aj) aj.datos.slice(1).forEach((f) => { if (!vacio(f[0])) props[String(f[0])] = vacio(f[1]) ? '' : String(f[1]); });
    delete hojas[HOJA_AJUSTES];
    libro.hojas = hojas;
    base = {};
    Object.keys(hojas).forEach((n) => { base[n] = copiar(hojas[n].datos); });
    base[HOJA_AJUSTES] = filasAjustes();
    if (!enGoogle[HOJA_AJUSTES]) base[HOJA_AJUSTES] = [];
    cargadoEn = Date.now();
    sucio = false;
  }

  function filasAjustes() {
    return [['Clave', 'Valor']].concat(Object.keys(props).filter((k) => k !== 'CLAVE' && k !== 'SESION').sort().map((k) => [k, props[k]]));
  }

  /** Escribe en Google solo las filas que cambiaron desde la última lectura. */
  async function sincronizar() {
    const esq = esquema();
    const actual = {};
    Object.keys(libro.hojas).forEach((n) => { if (esq[n]) actual[n] = libro.hojas[n].datos; });
    actual[HOJA_AJUSTES] = filasAjustes();

    const estructura = [];
    const datos = [];
    const nuevas = [];
    Object.keys(actual).forEach((n) => {
      const cols = esq[n].length;
      const ahora = actual[n];
      const antes = base[n] || [];
      const total = Math.max(ahora.length, antes.length);
      if (!enGoogle[n]) {
        nuevas.push(n);
        estructura.push({ addSheet: { properties: { title: n, hidden: n === HOJA_AJUSTES, gridProperties: { rowCount: Math.max(1000, total + 200), columnCount: cols, frozenRowCount: 1 } } } });
      } else if (total > enGoogle[n].filas) {
        estructura.push({ appendDimension: { sheetId: enGoogle[n].id, dimension: 'ROWS', length: total - enGoogle[n].filas + 200 } });
      }
      let tramo = null;
      const cerrar = () => {
        if (!tramo) return;
        datos.push({ range: comillas(n) + '!A' + (tramo.ini + 1) + ':' + letraCol(cols) + (tramo.ini + tramo.valores.length), values: tramo.valores });
        tramo = null;
      };
      for (let i = 0; i < total; i++) {
        const fa = ahora[i] || [], fb = antes[i] || [];
        let igual = true;
        for (let c = 0; c < cols; c++) if (normal(fa[c]) !== normal(fb[c])) { igual = false; break; }
        if (igual) { cerrar(); continue; }
        const valores = [];
        for (let c = 0; c < cols; c++) valores.push(aGoogle(fa[c]));
        if (tramo && tramo.ini + tramo.valores.length === i) tramo.valores.push(valores);
        else { cerrar(); tramo = { ini: i, valores: [valores] }; }
      }
      cerrar();
    });
    if (!datos.length && !estructura.length) return false;

    const id = encodeURIComponent(planillaId);
    if (estructura.length) {
      const r = await api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: estructura });
      let k = 0;
      estructura.forEach((req, i) => {
        if (req.addSheet) {
          const pr = r.replies[i].addSheet.properties;
          enGoogle[nuevas[k++]] = { id: pr.sheetId, filas: pr.gridProperties.rowCount };
        } else {
          const e = Object.keys(enGoogle).find((n) => enGoogle[n].id === req.appendDimension.sheetId);
          enGoogle[e].filas += req.appendDimension.length;
        }
      });
    }
    if (datos.length) await api('POST', SHEETS + '/' + id + '/values:batchUpdate', { valueInputOption: 'RAW', data: datos });
    Object.keys(actual).forEach((n) => { base[n] = copiar(actual[n]); });
    return true;
  }

  /** Hace en Calendar lo que quedó anotado. Si algo falla, queda el aviso en Ajustes. */
  async function hacerCalendario() {
    const ops = calOps;
    calOps = [];
    if (!ops.length) return;
    let error = '';
    for (const op of ops) {
      const url = CAL + '/calendars/' + encodeURIComponent(op.cal) + '/events';
      try {
        if (op.tipo === 'crear') {
          const ev = op.ev;
          await api('POST', url, {
            id: ev.id,
            summary: ev.titulo,
            description: ev.descripcion,
            start: { dateTime: ev.inicio.toISOString(), timeZone: TZ },
            end: { dateTime: ev.fin.toISOString(), timeZone: TZ },
            reminders: { useDefault: false, overrides: ev.recordatorios.slice(0, 5) }
          });
        } else {
          await api('DELETE', url + '/' + encodeURIComponent(op.id));
        }
      } catch (e) {
        if (op.tipo === 'borrar' && (e.status === 404 || e.status === 410)) continue;
        if (op.tipo === 'crear' && e.status === 409) continue;
        if (op.tipo === 'crear' && e.status === 404) {
          // Borraron el calendario a mano: hay que volver a activar los avisos.
          delete props.CALENDARIO;
          error = 'El calendario “Mis finanzas” ya no está. Tocá “Activar avisos” para crearlo de nuevo.';
          break;
        }
        error = mensajeDe(e);
        if (e.sesion) break;
      }
    }
    if (error) {
      props.AVISOS = JSON.stringify({ ok: false, mensaje: error.slice(0, 300) });
      try { await sincronizar(); } catch (e) { sucio = true; }
    }
  }

  // ─────────────────────────────── Primera vez: buscar o crear la planilla ───────────────────────────────
  async function buscarOCrearPlanilla() {
    const a = leerAuth();
    const clave = K.planilla + ((a && a.email) || 'yo');
    let id = leer(clave);
    if (id) {
      try { await leerMeta(id); } catch (e) { if (e.status === 404 || e.status === 403) id = null; else throw e; }
    }
    if (!id) {
      const q = "appProperties has { key='" + MARCA_DRIVE + "' and value='1' } and trashed = false";
      const l = await api('GET', DRIVE + '?' + new URLSearchParams({ q: q, spaces: 'drive', fields: 'files(id,name,createdTime)', orderBy: 'createdTime', pageSize: '10' }).toString());
      if (l && l.files && l.files.length) id = l.files[0].id;
    }
    if (!id) {
      mensajeCarga('Creando tu planilla en Google Drive…');
      id = await crearPlanilla();
    }
    guardar(clave, id);
    planillaId = id;
  }

  function celdaNueva(v, estilo) {
    const c = {};
    if (typeof v === 'number') c.userEnteredValue = { numberValue: v };
    else if (typeof v === 'boolean') c.userEnteredValue = { boolValue: v };
    else if (!vacio(v)) c.userEnteredValue = { stringValue: String(v) };
    if (estilo) c.userEnteredFormat = estilo;
    return c;
  }

  async function crearPlanilla() {
    const esq = esquema();
    const semillas = {};
    semillas[HOJA.cuentas] = [['Efectivo', 'Efectivo', 'ARS', 0, false], ['Banco', 'Banco', 'ARS', 0, false], ['Mercado Pago', 'Billetera virtual', 'ARS', 0, false]];
    semillas[HOJA.categorias] = [
      ['Ingreso', 'Sueldo', false], ['Ingreso', 'Recupero de gastos', false], ['Ingreso', 'Otros ingresos', false],
      ['Gasto', 'Personales', false], ['Gasto', 'Hogar', false], ['Gasto', 'Social', false],
      ['Gasto', 'Tarjeta de crédito', false], ['Gasto', 'Deudas', false], ['Gasto', 'Otros gastos', false]];
    semillas[HOJA.inversiones] = [['Plazo fijo', 'ARS', '', '', '', false], ['Dólares', 'USD', '', '', '', false]];
    const titulo = {
      textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
      backgroundColor: { red: 0.42, green: 0.275, blue: 0.188 }, verticalAlignment: 'MIDDLE'
    };
    const orden = [HOJA.mov, HOJA.cuentas, HOJA.categorias, HOJA.deudas, HOJA.agenda, HOJA.inversiones, HOJA_AJUSTES];
    const sheets = orden.map((n, i) => ({
      properties: { sheetId: i, title: n, index: i, hidden: n === HOJA_AJUSTES, gridProperties: { rowCount: 1000, columnCount: esq[n].length, frozenRowCount: 1 } },
      data: [{ startRow: 0, startColumn: 0, rowData: [{ values: esq[n].map((t) => celdaNueva(t, titulo)) }].concat((semillas[n] || []).map((f) => ({ values: f.map((v) => celdaNueva(v)) }))) }]
    }));
    const nueva = await api('POST', SHEETS, {
      properties: { title: 'Mis finanzas', locale: 'es_AR', timeZone: TZ },
      sheets: sheets
    });
    const id = nueva.spreadsheetId;

    // Formatos: fechas, montos, casillas y anchos.
    const reqs = [];
    orden.forEach((n, sheetId) => {
      esq[n].forEach((col, c) => {
        const rango = { sheetId: sheetId, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 };
        let formato = null;
        if (FECHAS.indexOf(col) >= 0) formato = { type: 'DATE', pattern: 'dd/mm/yyyy' };
        else if (FECHAS_HORA.indexOf(col) >= 0) formato = { type: 'DATE_TIME', pattern: 'dd/mm/yyyy hh:mm' };
        else if (NUMEROS.indexOf(col) >= 0) formato = { type: 'NUMBER', pattern: '#,##0.##;-#,##0.##;"-"' };
        else if (TEXTOS.indexOf(col) >= 0) formato = { type: 'TEXT', pattern: '@' };
        if (formato) reqs.push({ repeatCell: { range: rango, cell: { userEnteredFormat: { numberFormat: formato } }, fields: 'userEnteredFormat.numberFormat' } });
        if (CASILLAS.indexOf(col) >= 0) reqs.push({ setDataValidation: { range: rango, rule: { condition: { type: 'BOOLEAN' } } } });
      });
      reqs.push({ updateDimensionProperties: { range: { sheetId: sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: esq[n].length }, properties: { pixelSize: 125 }, fields: 'pixelSize' } });
    });
    await api('POST', SHEETS + '/' + encodeURIComponent(id) + ':batchUpdate', { requests: reqs });
    // Marca para encontrarla desde otro celular (la app solo ve los archivos que creó ella).
    await api('PATCH', DRIVE + '/' + encodeURIComponent(id) + '?fields=id', {
      appProperties: { misFinanzas: '1' },
      description: 'Datos de la app Mis finanzas. Se pueden mirar acá; para cargar, usá la app.'
    });
    return id;
  }

  // ─────────────────────────────── google.script.run ───────────────────────────────
  let listoPlanilla = false;
  let cola = Promise.resolve();

  function foto() {
    const h = {};
    Object.keys(libro.hojas).forEach((n) => { h[n] = { datos: copiar(libro.hojas[n].datos), max: libro.hojas[n].maxFilas }; });
    return { hojas: h, props: Object.assign({}, props) };
  }
  function volver(f) {
    const hojas = {};
    Object.keys(f.hojas).forEach((n) => { hojas[n] = new Hoja(n, copiar(f.hojas[n].datos), f.hojas[n].max); });
    libro.hojas = hojas;
    props = Object.assign({}, f.props);
    calOps = [];
  }

  function enCola(fn) {
    const p = cola.then(fn);
    cola = p.catch(() => {});
    return p;
  }

  async function ejecutar(nombre, args) {
    if (/_$/.test(nombre) || NO_PUBLICAS.test(nombre) || typeof window[nombre] !== 'function') {
      throw new Error('Función desconocida: ' + nombre);
    }
    if (!listoPlanilla) { await buscarOCrearPlanilla(); await cargarTodo(); listoPlanilla = true; }
    else if (sucio || (nombre === 'datos' && Date.now() - cargadoEn > 15000)) await cargarTodo();
    const antes = foto();
    let r;
    try {
      r = window[nombre].apply(null, JSON.parse(JSON.stringify(args)));
    } catch (e) {
      volver(antes);
      throw e;
    }
    try {
      await sincronizar();
    } catch (e) {
      volver(antes);
      sucio = true;
      throw e.sesion ? e : new Error('No se pudo guardar en tu Google Drive (' + mensajeDe(e) + ').');
    }
    const habiaCal = calOps.length > 0;
    await hacerCalendario();
    if (habiaCal && r && r.avisos && typeof leerEstadoAvisos_ === 'function') r.avisos = leerEstadoAvisos_();
    return r === undefined ? undefined : JSON.parse(JSON.stringify(r));
  }

  function crearRun(ok, mal) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') return (f) => crearRun(f, mal);
        if (prop === 'withFailureHandler') return (f) => crearRun(ok, f);
        if (prop === 'withUserObject') return () => crearRun(ok, mal);
        return (...args) => {
          enCola(() => ejecutar(String(prop), args)).then(
            (r) => { if (ok) ok(r); },
            (e) => { if (mal) mal(new Error(mensajeDe(e))); else console.error(e); }
          );
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = { get run() { return crearRun(null, null); } };

  // ─────────────────────────────── Pantallas ───────────────────────────────
  function mensajeCarga(t) {
    try { window.top.postMessage({ misFinanzas: 'cargando', texto: t }, location.origin); } catch (e) { /* sin marco */ }
    const s = document.getElementById('sub');
    if (s) s.textContent = t;
  }
  function avisarCliente(t, error) {
    if (typeof window.avisar === 'function') window.avisar(t, error);
  }

  function mostrarVencida() {
    let b = document.getElementById('nube-vencida');
    if (!b) {
      b = document.createElement('div');
      b.id = 'nube-vencida';
      b.setAttribute('role', 'alert');
      b.innerHTML = '<span>Tu sesión de Google venció.</span><button type="button">Volver a entrar</button>';
      b.querySelector('button').addEventListener('click', () => {
        const a = leerAuth();
        irAGoogle({ silencioso: false, cuenta: a && a.email });
      });
      document.body.appendChild(b);
    }
    b.hidden = false;
  }

  const LOGO_G = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" style="flex:none;background:#fff;border-radius:50%;padding:2px">' +
    '<path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z"/>' +
    '<path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.9-6.2z"/>' +
    '<path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>';

  /** La pantalla de la clave se convierte en "Entrar con Google". */
  function ajustarEntrar() {
    const $ = (s) => document.querySelector(s);
    $('#entrar-titulo').textContent = 'Entrá con tu cuenta de Google';
    $('#entrar-nota').textContent = 'Tus números se guardan en una planilla “Mis finanzas” en tu propio Google Drive: solo vos los ves. ' +
      'La app solo puede tocar los archivos que crea ella.';
    const campo = $('#clave') && $('#clave').closest('label');
    if (campo) campo.hidden = true;
    if ($('#clave2-campo')) $('#clave2-campo').hidden = true;
    const b = $('#entrar-btn');
    b.innerHTML = LOGO_G + '<span>Entrar con Google</span>';
    b.style.display = 'inline-flex';
    b.style.alignItems = 'center';
    b.style.justifyContent = 'center';
    b.style.gap = '10px';
    if (!document.getElementById('nube-legal')) {
      const l = document.createElement('p');
      l.id = 'nube-legal';
      l.className = 'nota';
      l.style.marginTop = '14px';
      l.innerHTML = 'Al entrar aceptás los <a href="terminos.html" target="_top">términos</a> y la ' +
        '<a href="privacidad.html" target="_top">política de privacidad</a>.';
      b.insertAdjacentElement('afterend', l);
    }
  }

  function entrar() {
    const a = leerAuth();
    irAGoogle({ elegir: true, cuenta: a && a.email });
  }

  function olvidarSesion() {
    borrar(K.auth);
    borrar(K.silencioso);
    listoPlanilla = false;
    planillaId = null;
    libro.hojas = {};
    props = {};
    base = {};
  }

  async function activarAvisos() {
    const a = tokenVigente(60000);
    if (!a || !tieneCalendario()) {
      guardar(K.pendiente, 'avisos');
      irAGoogle({ alcances: ALCANCE_BASE.concat(ALCANCE_CAL), cuenta: a && a.email });
      return;
    }
    try {
      await enCola(async () => {
        if (!listoPlanilla) { await buscarOCrearPlanilla(); await cargarTodo(); listoPlanilla = true; }
        if (sucio) await cargarTodo();
        let ok = false;
        if (props.CALENDARIO) {
          try { await api('GET', CAL + '/calendars/' + encodeURIComponent(props.CALENDARIO)); ok = true; } catch (e) { if (e.sesion) throw e; }
        }
        if (!ok) {
          const c = await api('POST', CAL + '/calendars', { summary: 'Mis finanzas', description: 'Vencimientos y tareas de la app Mis finanzas.', timeZone: TZ });
          props.CALENDARIO = c.id;
        }
      });
    } catch (e) {
      avisarCliente('No se pudo crear el calendario: ' + mensajeDe(e), true);
      return;
    }
    window.servidor('reagendarAvisos', ['nube'], (d) => {
      window.recibir(d);
      const mal = d && d.avisos && d.avisos.ok === false;
      avisarCliente(mal ? 'No se pudieron agendar: mirá Avisos' : 'Avisos activados en Google Calendar', mal);
    }, (msg) => avisarCliente('No se pudo: ' + msg, true));
  }

  function mostrarCuenta() {
    const a = leerAuth();
    const el = document.getElementById('cfg-cuenta');
    if (el) el.textContent = a && a.email ? a.email : 'Cuenta de Google';
  }

  /** Arranque: lee la respuesta de Google, renueva el permiso si venció y prepara la planilla. */
  async function arrancar(seguir) {
    document.addEventListener('click', (ev) => {
      if (ev.target.closest && ev.target.closest('#activar-avisos')) { ev.preventDefault(); activarAvisos(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !listoPlanilla) return;
      const a = leerAuth();
      const abierta = typeof window.hojaAbierta === 'function' && window.hojaAbierta();
      if (a && a.email && a.vence - Date.now() < 5 * 60 * 1000 && !abierta) {
        guardar(K.silencioso, String(Date.now()));
        irAGoogle({ silencioso: true, cuenta: a.email });
      }
    });

    const resp = await procesarRespuesta();
    const a = tokenVigente(2 * 60 * 1000);
    if (!a) {
      const previo = leerAuth();
      const intento = Number(leer(K.silencioso) || 0);
      if (previo && previo.email && !(resp && resp.error) && Date.now() - intento > 2 * 60 * 1000) {
        guardar(K.silencioso, String(Date.now()));
        irAGoogle({ silencioso: true, cuenta: previo.email });
        return;
      }
      window.mostrarEntrar(false, resp && resp.error ? textoErrorGoogle(resp.error) : '');
      return;
    }
    mostrarCuenta();
    try {
      mensajeCarga('Buscando tu planilla…');
      await enCola(async () => { await buscarOCrearPlanilla(); await cargarTodo(); listoPlanilla = true; });
    } catch (e) {
      if (e.sesion) { window.mostrarEntrar(false, 'Tu sesión de Google venció. Entrá de nuevo.'); return; }
      window.mostrarError(mensajeDe(e));
      return;
    }
    seguir();
    if (leer(K.pendiente) === 'avisos') {
      borrar(K.pendiente);
      if (tieneCalendario()) setTimeout(activarAvisos, 400);
      else avisarCliente('No se dio el permiso de Google Calendar.', true);
    }
  }

  window.NUBE = {
    arrancar: arrancar,
    ajustarEntrar: ajustarEntrar,
    entrar: entrar,
    olvidarSesion: olvidarSesion,
    activarAvisos: activarAvisos,
    // Para las pruebas.
    _estado: () => ({ planillaId: planillaId, props: Object.assign({}, props), TZ: TZ, base: base })
  };
})();
