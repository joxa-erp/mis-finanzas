/** @OnlyCurrentDoc */

/**
 * Mis finanzas
 *
 * App web personal para anotar gastos, ingresos, deudas, inversiones y tareas, en pesos y en
 * dólares, y saber cuánta plata hay en cada cuenta. Los datos viven en esta planilla; la app
 * los lee y los escribe. Los vencimientos se agendan en Google Calendar con aviso.
 *
 * Instalación (una sola vez):
 * 1. En la planilla: Extensiones > Apps Script.
 * 2. Pegar este archivo en Code.gs y crear un archivo HTML llamado "Index" con el otro archivo.
 * 3. Implementar > Nueva implementación > Aplicación web.
 *    Ejecutar como: yo. Quién tiene acceso: cualquier persona.
 * 4. Abrir el link y elegir la clave. Sin la clave, la app no muestra nada.
 * 5. Para los avisos: en la planilla, menú Finanzas > Activar avisos en Google Calendar.
 *
 * Cada vez que se cambie el código: Implementar > Administrar implementaciones > lápiz >
 * Versión: "Nueva versión" > Implementar. El link no cambia.
 */

const HOJA = {
  resumen: 'Resumen',
  mov: 'Movimientos',
  cuentas: 'Cuentas',
  categorias: 'Categorías',
  deudas: 'Deudas',
  inversiones: 'Inversiones',
  agenda: 'Agenda'
};

// Columnas que escribe la app en cada pestaña. Las que vienen después (saldo, pagado, etc.)
// son fórmulas de la planilla y la app no las toca.
const COLUMNAS = {
  mov: ['ID', 'Fecha', 'Tipo', 'Categoría', 'Detalle', 'Monto', 'Cuenta', 'Destino', 'Deuda', 'Cargado', 'Monto destino'],
  cuentas: ['Cuenta', 'Tipo', 'Moneda', 'Saldo inicial', 'Archivada'],
  categorias: ['Tipo', 'Categoría', 'Oculta'],
  deudas: ['ID', 'Tipo', 'Concepto', 'Moneda', 'Monto', 'Vence', 'Saldada', 'Nota', 'Creada', 'Hora', 'Aviso', 'Evento'],
  inversiones: ['Inversión', 'Moneda', 'Nota', 'Valor actual', 'Actualizado', 'Archivada'],
  agenda: ['ID', 'Tarea', 'Etiqueta', 'Fecha', 'Hora', 'Aviso', 'Hecha', 'Nota', 'Creada', 'Evento']
};

const TIPOS_MOV = ['Gasto', 'Ingreso', 'Transferencia', 'Inversión', 'Rescate', 'Ajuste'];
const TIPOS_CUENTA = ['Banco', 'Billetera virtual', 'Efectivo', 'Otra'];
const TIPOS_DEUDA = ['Debo', 'Me deben'];
const MONEDAS = ['ARS', 'USD'];
const NOMBRE_MONEDA = { ARS: 'pesos', USD: 'dólares' };
// Cuánto antes avisa Google Calendar (por notificación y por mail), en minutos.
const AVISOS = {
  'Sin aviso': null,
  'A la hora': 0,
  '1 hora antes': 60,
  '3 horas antes': 180,
  '1 día antes': 1440,
  '2 días antes': 2880,
  '1 semana antes': 10080
};
const HORA_POR_DEFECTO = '09:00';   // si un vencimiento no tiene hora, se agenda a esta
const LIMITE_MONTO = 1e12;
const MAX_INTENTOS = 8;             // claves equivocadas seguidas antes de bloquear un rato
const MINUTOS_BLOQUEO = 15;

// ─────────────────────────────── Entrada a la app ───────────────────────────────

function doGet() {
  guardarLinkApp_();
  const pagina = HtmlService.createTemplateFromFile('Index');
  pagina.inicial = JSON.stringify({ tieneClave: tieneClave_() });
  return pagina.evaluate()
    .setTitle('Mis finanzas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Finanzas')
    .addItem('Abrir la app', 'menuAbrirApp')
    .addItem('Activar avisos en Google Calendar', 'menuActivarAvisos')
    .addSeparator()
    .addItem('Borrar la clave de la app', 'menuBorrarClave')
    .addToUi();
}

/** La primera vez: elige la clave. Solo funciona si todavía no hay ninguna. */
function crearClave(clave) {
  return conCandado_(() => {
    if (tieneClave_()) throw new Error('CLAVE: Ya hay una clave. Entrá con esa.');
    validarClaveNueva_(clave);
    const token = fijarClave_(String(clave));
    return { token: token, datos: datos_() };
  });
}

/** Entra con la clave y devuelve el permiso que queda guardado en el celular. */
function entrar(clave) {
  const cache = CacheService.getScriptCache();
  const fallos = Number(cache.get('fallos') || 0);
  if (fallos >= MAX_INTENTOS) {
    throw new Error('Pusiste mal la clave muchas veces. Probá de nuevo en ' + MINUTOS_BLOQUEO + ' minutos.');
  }
  const guardada = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!guardada) throw new Error('SIN_CLAVE: Todavía no hay clave. Elegí una.');
  const partes = guardada.split(':');
  if (hash_(partes[0], String(clave || '')) !== partes[1]) {
    cache.put('fallos', String(fallos + 1), MINUTOS_BLOQUEO * 60);
    throw new Error('CLAVE: La clave no es correcta.');
  }
  cache.remove('fallos');
  return { token: token_(partes[0], String(clave)), datos: datos_() };
}

function datos(token) {
  verificar_(token);
  return datos_();
}

function cambiarClave(token, actual, nueva) {
  verificar_(token);
  return conCandado_(() => {
    const guardada = PropertiesService.getScriptProperties().getProperty('CLAVE');
    const partes = guardada.split(':');
    if (hash_(partes[0], String(actual || '')) !== partes[1]) throw new Error('La clave actual no es correcta.');
    validarClaveNueva_(nueva);
    return { token: fijarClave_(String(nueva)) };
  });
}

// ─────────────────────────────── Movimientos ───────────────────────────────

/** Agrega un movimiento (sin id) o cambia uno existente (con id). */
function guardarMovimiento(token, m) {
  verificar_(token);
  m = m || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const fila = valoresMovimiento_(ss, m);
    const hoja = hoja_(ss, 'mov');
    let deudaAnterior = '';
    if (m.id) {
      const n = filaPorClave_(hoja, 1, m.id);
      if (!n) throw new Error('CAMBIO: Ese movimiento ya no está en la planilla. Ya traje los datos nuevos.');
      deudaAnterior = String(hoja.getRange(n, 9).getValue() || '');
      fila[0] = String(m.id);
      fila[9] = hoja.getRange(n, 10).getValue() || new Date();
      hoja.getRange(n, 1, 1, fila.length).setValues([fila]);
    } else {
      fila[0] = nuevoId_('M');
      fila[9] = new Date();
      escribirAlFinal_(hoja, fila);
    }
    SpreadsheetApp.flush();
    // Un pago puede saldar la deuda: se actualiza su aviso en el calendario.
    [deudaAnterior, fila[8]].filter((x, i, a) => x && a.indexOf(x) === i).forEach((id) => sincronizar_(ss, 'deudas', id));
    return datos_();
  });
}

function borrarMovimiento(token, id) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'mov');
    const n = filaPorClave_(hoja, 1, id);
    let deuda = '';
    if (n) {
      deuda = String(hoja.getRange(n, 9).getValue() || '');
      hoja.deleteRow(n);
    }
    SpreadsheetApp.flush();
    if (deuda) sincronizar_(ss, 'deudas', deuda);
    return datos_();
  });
}

/** Carga un ajuste para que el saldo de la cuenta quede igual al que se ve en el banco o la billetera. */
function ajustarSaldo(token, cuenta, saldoReal) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const c = leerCuentas_(ss).find((x) => x.nombre === cuenta);
    if (!c) throw new Error('CAMBIO: No encuentro esa cuenta. Ya traje los datos nuevos.');
    const real = monto_(saldoReal, 'el saldo real', { negativo: true, cero: true });
    const diferencia = redondear_(real - saldoDe_(c, leerMovimientos_(ss)));
    if (diferencia !== 0) {
      escribirAlFinal_(hoja_(ss, 'mov'), [
        nuevoId_('M'), hoyFecha_(ss), 'Ajuste', '', 'Ajuste al saldo real', diferencia, celda_(c.nombre), '', '', new Date(), ''
      ]);
      SpreadsheetApp.flush();
    }
    return datos_();
  });
}

// ─────────────────────────────── Cuentas ───────────────────────────────

function guardarCuenta(token, c) {
  verificar_(token);
  c = c || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'cuentas');
    const nombre = nombre_(c.nombre, 'la cuenta');
    const original = String(c.original || '');
    nombreLibre_(ss, nombre, original);
    const moneda = moneda_(c.moneda);
    const fila = [
      celda_(nombre),
      TIPOS_CUENTA.indexOf(c.tipo) >= 0 ? c.tipo : 'Otra',
      moneda,
      monto_(c.saldoInicial || 0, 'el saldo inicial', { negativo: true, cero: true }),
      c.archivada === true
    ];
    if (original) {
      const n = filaPorClave_(hoja, 1, original);
      if (!n) throw new Error('CAMBIO: Esa cuenta ya no está. Ya traje los datos nuevos.');
      const antes = leerCuentas_(ss).find((x) => x.nombre === original);
      if (antes && antes.moneda !== moneda && cuentaUsada_(ss, original)) {
        throw new Error('Esta cuenta ya tiene movimientos: no se le puede cambiar la moneda. Creá otra cuenta en ' + NOMBRE_MONEDA[moneda] + '.');
      }
      hoja.getRange(n, 1, 1, fila.length).setValues([fila]);
      if (original !== nombre) {
        renombrarEnMovimientos_(ss, 7, original, celda_(nombre), null);
        renombrarEnMovimientos_(ss, 8, original, celda_(nombre), ['Transferencia']);
      }
    } else {
      escribirAlFinal_(hoja, fila);
    }
    SpreadsheetApp.flush();
    return datos_();
  });
}

function borrarCuenta(token, nombre) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    if (cuentaUsada_(ss, nombre)) throw new Error('Esta cuenta tiene movimientos. Archivala para que no aparezca más.');
    const hoja = hoja_(ss, 'cuentas');
    const n = filaPorClave_(hoja, 1, nombre);
    if (n) hoja.deleteRow(n);
    SpreadsheetApp.flush();
    return datos_();
  });
}

function cuentaUsada_(ss, nombre) {
  return leerMovimientos_(ss).some((m) => m.cuenta === nombre || (m.tipo === 'Transferencia' && m.destino === nombre));
}

// ─────────────────────────────── Categorías ───────────────────────────────

function guardarCategoria(token, c) {
  verificar_(token);
  c = c || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const tipo = c.tipo === 'Ingreso' ? 'Ingreso' : 'Gasto';
    const nombre = nombre_(c.nombre, 'la categoría');
    const original = String(c.original || '');
    const otras = leerCategorias_(ss).filter((x) => x.tipo === tipo && x.nombre !== original);
    if (otras.some((x) => igual_(x.nombre, nombre))) throw new Error('Ya hay una categoría de ' + tipo.toLowerCase() + 's con ese nombre.');
    const hoja = hoja_(ss, 'categorias');
    const fila = [tipo, celda_(nombre), c.oculta === true];
    if (original) {
      const n = filaCategoria_(hoja, tipo, original);
      if (!n) throw new Error('CAMBIO: Esa categoría ya no está. Ya traje los datos nuevos.');
      hoja.getRange(n, 1, 1, fila.length).setValues([fila]);
      if (original !== nombre) renombrarEnMovimientos_(ss, 4, original, celda_(nombre), [tipo]);
    } else {
      escribirAlFinal_(hoja, fila, 2);
    }
    SpreadsheetApp.flush();
    return datos_();
  });
}

function borrarCategoria(token, tipo, nombre) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    if (leerMovimientos_(ss).some((m) => m.tipo === tipo && m.categoria === nombre)) {
      throw new Error('Esta categoría tiene movimientos. Ocultala para que no aparezca al cargar.');
    }
    const hoja = hoja_(ss, 'categorias');
    const n = filaCategoria_(hoja, tipo, nombre);
    if (n) hoja.deleteRow(n);
    SpreadsheetApp.flush();
    return datos_();
  });
}

// ─────────────────────────────── Inversiones ───────────────────────────────

function guardarInversion(token, i) {
  verificar_(token);
  i = i || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'inversiones');
    const nombre = nombre_(i.nombre, 'la inversión');
    const original = String(i.original || '');
    nombreLibre_(ss, nombre, original);
    const moneda = moneda_(i.moneda);
    const nota = celda_(textoSeguro_(i.nota, 80));
    if (original) {
      const n = filaPorClave_(hoja, 1, original);
      if (!n) throw new Error('CAMBIO: Esa inversión ya no está. Ya traje los datos nuevos.');
      const antes = leerInversiones_(ss).find((x) => x.nombre === original);
      if (antes && antes.moneda !== moneda && inversionUsada_(ss, original)) {
        throw new Error('Esta inversión ya tiene movimientos: no se le puede cambiar la moneda. Creá otra en ' + NOMBRE_MONEDA[moneda] + '.');
      }
      hoja.getRange(n, 1, 1, 3).setValues([[celda_(nombre), moneda, nota]]);
      hoja.getRange(n, 6).setValue(i.archivada === true);
      if (original !== nombre) renombrarEnMovimientos_(ss, 8, original, celda_(nombre), ['Inversión', 'Rescate']);
    } else {
      escribirAlFinal_(hoja, [celda_(nombre), moneda, nota, '', '', i.archivada === true]);
    }
    SpreadsheetApp.flush();
    return datos_();
  });
}

/** Anota cuánto vale hoy la inversión, en su moneda. Vacío: vuelve a contar solo lo que se puso. */
function actualizarValor(token, nombre, valor) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'inversiones');
    const n = filaPorClave_(hoja, 1, nombre);
    if (!n) throw new Error('CAMBIO: Esa inversión ya no está. Ya traje los datos nuevos.');
    if (vacio_(valor)) {
      hoja.getRange(n, 4, 1, 2).setValues([['', '']]);
    } else {
      hoja.getRange(n, 4, 1, 2).setValues([[monto_(valor, 'el valor', { cero: true }), new Date()]]);
    }
    SpreadsheetApp.flush();
    return datos_();
  });
}

function borrarInversion(token, nombre) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    if (inversionUsada_(ss, nombre)) throw new Error('Esta inversión tiene movimientos. Archivala para que no aparezca más.');
    const hoja = hoja_(ss, 'inversiones');
    const n = filaPorClave_(hoja, 1, nombre);
    if (n) hoja.deleteRow(n);
    SpreadsheetApp.flush();
    return datos_();
  });
}

function inversionUsada_(ss, nombre) {
  return leerMovimientos_(ss).some((m) => (m.tipo === 'Inversión' || m.tipo === 'Rescate') && m.destino === nombre);
}

// ─────────────────────────────── Deudas ───────────────────────────────

function guardarDeuda(token, d) {
  verificar_(token);
  d = d || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'deudas');
    const concepto = textoSeguro_(d.concepto, 80);
    if (!concepto) throw new Error('Poné qué es la deuda o con quién.');
    const moneda = moneda_(d.moneda);
    const vence = vacio_(d.vence) ? '' : fecha_(ss, d.vence, 'la fecha límite');
    const fila = [
      '',
      TIPOS_DEUDA.indexOf(d.tipo) >= 0 ? d.tipo : 'Debo',
      celda_(concepto),
      moneda,
      monto_(d.monto, 'el monto'),
      vence,
      d.saldada === true,
      celda_(textoSeguro_(d.nota, 160)),
      '',
      vence ? hora_(d.hora) : '',
      vence ? aviso_(d.aviso, '1 día antes') : ''
    ];
    if (d.id) {
      const n = filaPorClave_(hoja, 1, d.id);
      if (!n) throw new Error('CAMBIO: Esa deuda ya no está. Ya traje los datos nuevos.');
      const antes = leerDeudas_(ss).find((x) => x.id === String(d.id));
      if (antes && antes.moneda !== moneda && leerMovimientos_(ss).some((m) => m.deuda === antes.id)) {
        throw new Error('Esta deuda ya tiene pagos: no se le puede cambiar la moneda.');
      }
      fila[0] = String(d.id);
      fila[8] = hoja.getRange(n, 9).getValue() || hoyFecha_(ss);
      hoja.getRange(n, 1, 1, fila.length).setValues([fila]);
    } else {
      fila[0] = nuevoId_('D');
      fila[8] = hoyFecha_(ss);
      escribirAlFinal_(hoja, fila);
    }
    SpreadsheetApp.flush();
    sincronizar_(ss, 'deudas', fila[0]);
    return datos_();
  });
}

/** Borra la deuda y su aviso. Los pagos que tenía quedan como movimientos comunes. */
function borrarDeuda(token, id) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'deudas');
    const n = filaPorClave_(hoja, 1, id);
    if (n) {
      quitarEvento_(String(hoja.getRange(n, COLUMNAS.deudas.indexOf('Evento') + 1).getValue() || ''));
      hoja.deleteRow(n);
    }
    renombrarEnMovimientos_(ss, 9, String(id), '', null);
    SpreadsheetApp.flush();
    return datos_();
  });
}

// ─────────────────────────────── Agenda ───────────────────────────────

function guardarTarea(token, t) {
  verificar_(token);
  t = t || {};
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'agenda');
    const tarea = textoSeguro_(t.tarea, 120);
    if (!tarea) throw new Error('Escribí qué tenés que hacer.');
    const fecha = vacio_(t.fecha) ? '' : fecha_(ss, t.fecha, 'la fecha');
    const fila = [
      '',
      celda_(tarea),
      celda_(textoSeguro_(t.etiqueta, 30)),
      fecha,
      fecha ? hora_(t.hora) : '',
      fecha ? aviso_(t.aviso, '1 día antes') : '',
      t.hecha === true,
      celda_(textoSeguro_(t.nota, 200)),
      ''
    ];
    if (t.id) {
      const n = filaPorClave_(hoja, 1, t.id);
      if (!n) throw new Error('CAMBIO: Esa tarea ya no está. Ya traje los datos nuevos.');
      fila[0] = String(t.id);
      fila[8] = hoja.getRange(n, 9).getValue() || new Date();
      hoja.getRange(n, 1, 1, fila.length).setValues([fila]);
    } else {
      fila[0] = nuevoId_('T');
      fila[8] = new Date();
      escribirAlFinal_(hoja, fila);
    }
    SpreadsheetApp.flush();
    sincronizar_(ss, 'agenda', fila[0]);
    return datos_();
  });
}

/** Tilda o destilda una tarea. Hecha, se saca su aviso del calendario. */
function marcarTarea(token, id, hecha) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'agenda');
    const n = filaPorClave_(hoja, 1, id);
    if (!n) throw new Error('CAMBIO: Esa tarea ya no está. Ya traje los datos nuevos.');
    hoja.getRange(n, 7).setValue(hecha === true);
    SpreadsheetApp.flush();
    sincronizar_(ss, 'agenda', String(id));
    return datos_();
  });
}

function borrarTarea(token, id) {
  verificar_(token);
  return conCandado_(() => {
    const ss = SpreadsheetApp.getActive();
    const hoja = hoja_(ss, 'agenda');
    const n = filaPorClave_(hoja, 1, id);
    if (n) {
      quitarEvento_(String(hoja.getRange(n, COLUMNAS.agenda.indexOf('Evento') + 1).getValue() || ''));
      hoja.deleteRow(n);
    }
    SpreadsheetApp.flush();
    return datos_();
  });
}

/** Vuelve a armar en el calendario todos los avisos de deudas y tareas. */
function reagendarAvisos(token) {
  verificar_(token);
  return conCandado_(() => {
    sincronizarTodo_(SpreadsheetApp.getActive());
    return datos_();
  });
}

// ─────────────────────────────── Avisos en Google Calendar ───────────────────────────────

function calendario_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CALENDARIO');
  let cal = null;
  if (id) {
    try { cal = CalendarApp.getCalendarById(id); } catch (err) { cal = null; }
  }
  if (!cal) {
    cal = CalendarApp.createCalendar('Mis finanzas', {
      color: CalendarApp.Color.BROWN,
      summary: 'Vencimientos y tareas de la app Mis finanzas.'
    });
    props.setProperty('CALENDARIO', cal.getId());
  }
  return cal;
}

/**
 * Deja el evento de una deuda o tarea igual a lo que dice la planilla: borra el que tenía y,
 * si sigue pendiente y tiene fecha futura, crea uno nuevo con su aviso. Si Calendar falla
 * (por ejemplo, porque todavía no se autorizó), lo que se guardó en la planilla queda igual.
 */
function sincronizar_(ss, que, id) {
  try {
    const hoja = hoja_(ss, que);
    const n = filaPorClave_(hoja, 1, id);
    const col = COLUMNAS[que].indexOf('Evento') + 1;
    const viejo = n ? String(hoja.getRange(n, col).getValue() || '') : '';
    const lista = que === 'deudas' ? leerDeudas_(ss) : leerTareas_(ss);
    const r = n ? lista.find((x) => x.id === String(id)) : null;
    const plan = r ? planEvento_(ss, que, r) : null;
    let nuevo = '';
    if (viejo || plan) {
      const cal = calendario_();
      if (viejo) borrarEvento_(cal, viejo);
      if (plan) {
        const ev = cal.createEvent(plan.titulo, plan.inicio, plan.fin, { description: plan.descripcion });
        ev.removeAllReminders();
        if (plan.minutos !== null) {
          ev.addPopupReminder(plan.minutos);
          ev.addEmailReminder(plan.minutos);
        }
        nuevo = ev.getId();
      }
      estadoAvisos_(true, '');
    }
    if (n && nuevo !== viejo) hoja.getRange(n, col).setValue(nuevo);
  } catch (err) {
    estadoAvisos_(false, mensaje_(err));
  }
}

function sincronizarTodo_(ss) {
  leerDeudas_(ss).forEach((d) => sincronizar_(ss, 'deudas', d.id));
  leerTareas_(ss).forEach((t) => sincronizar_(ss, 'agenda', t.id));
}

/** Qué evento le corresponde (o null si no hay que agendar nada). */
function planEvento_(ss, que, r) {
  const fecha = que === 'deudas' ? r.vence : r.fecha;
  if (!fecha) return null;
  let titulo;
  let detalle = r.nota ? [r.nota] : [];
  if (que === 'deudas') {
    if (r.saldada) return null;
    const pendiente = pendienteDeuda_(ss, r);
    if (pendiente <= 0.004) return null;
    titulo = (r.tipo === 'Debo' ? 'Pagar: ' : 'Cobrar: ') + r.concepto + ' (' + plataTexto_(pendiente, r.moneda) + ')';
  } else {
    if (r.hecha) return null;
    titulo = r.tarea;
    if (r.etiqueta) detalle.unshift(r.etiqueta);
  }
  const tz = ss.getSpreadsheetTimeZone();
  const inicio = Utilities.parseDate(fecha + ' ' + (r.hora || HORA_POR_DEFECTO), tz, 'yyyy-MM-dd HH:mm');
  if (inicio.getTime() < Date.now()) return null;
  const link = linkApp_();
  if (link) detalle.push('Abrir Mis finanzas: ' + link);
  return {
    titulo: titulo,
    inicio: inicio,
    fin: new Date(inicio.getTime() + 30 * 60 * 1000),
    descripcion: detalle.join('\n'),
    minutos: Object.prototype.hasOwnProperty.call(AVISOS, r.aviso) ? AVISOS[r.aviso] : AVISOS['1 día antes']
  };
}

function borrarEvento_(cal, id) {
  try {
    const ev = cal.getEventById(id);
    if (ev) ev.deleteEvent();
  } catch (err) {
    // Si ya lo borraron a mano, no pasa nada.
  }
}

function quitarEvento_(id) {
  if (!id) return;
  try {
    borrarEvento_(calendario_(), id);
  } catch (err) {
    estadoAvisos_(false, mensaje_(err));
  }
}

function estadoAvisos_(ok, mensaje) {
  const props = PropertiesService.getScriptProperties();
  const valor = JSON.stringify({ ok: ok, mensaje: String(mensaje || '').slice(0, 300) });
  if (props.getProperty('AVISOS') !== valor) props.setProperty('AVISOS', valor);
}

function leerEstadoAvisos_() {
  const props = PropertiesService.getScriptProperties();
  let e = null;
  try { e = JSON.parse(props.getProperty('AVISOS') || 'null'); } catch (err) { e = null; }
  return {
    activos: !!props.getProperty('CALENDARIO'),
    ok: e ? e.ok === true : null,
    mensaje: e && !e.ok ? e.mensaje : ''
  };
}

function pendienteDeuda_(ss, d) {
  if (d.saldada) return 0;
  const pagado = leerMovimientos_(ss)
    .filter((m) => m.deuda === d.id)
    .reduce((a, m) => a + (m.montoDestino !== null ? m.montoDestino : m.monto), 0);
  return Math.max(redondear_(d.monto - pagado), 0);
}

// ─────────────────────────────── Lectura ───────────────────────────────

function datos_() {
  const ss = SpreadsheetApp.getActive();
  const tz = ss.getSpreadsheetTimeZone();
  return {
    cuentas: leerCuentas_(ss),
    categorias: leerCategorias_(ss),
    inversiones: leerInversiones_(ss),
    deudas: leerDeudas_(ss),
    movimientos: leerMovimientos_(ss),
    tareas: leerTareas_(ss),
    avisos: leerEstadoAvisos_(),
    hoy: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'),
    ahora: Utilities.formatDate(new Date(), tz, 'HH:mm'),
    leido: Utilities.formatDate(new Date(), tz, 'HH:mm'),
    planilla: ss.getUrl()
  };
}

function filas_(ss, que) {
  const hoja = hoja_(ss, que);
  const ultima = ultimaFila_(hoja);
  if (ultima < 2) return [];
  return hoja.getRange(2, 1, ultima - 1, COLUMNAS[que].length).getValues();
}

function leerMovimientos_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  return filas_(ss, 'mov')
    .filter((f) => !vacio_(f[0]) && TIPOS_MOV.indexOf(String(f[2]).trim()) >= 0)
    .map((f) => ({
      id: String(f[0]).trim(),
      fecha: fechaTexto_(f[1], tz),
      tipo: String(f[2]).trim(),
      categoria: String(f[3]).trim(),
      detalle: String(f[4]).trim(),
      monto: numero_(f[5]),
      cuenta: String(f[6]).trim(),
      destino: String(f[7]).trim(),
      deuda: String(f[8]).trim(),
      cargado: f[9] instanceof Date ? f[9].getTime() : 0,
      montoDestino: typeof f[10] === 'number' && isFinite(f[10]) ? f[10] : null
    }));
}

function leerCuentas_(ss) {
  return filas_(ss, 'cuentas')
    .filter((f) => !vacio_(f[0]))
    .map((f) => ({
      nombre: String(f[0]).trim(),
      tipo: TIPOS_CUENTA.indexOf(String(f[1])) >= 0 ? String(f[1]) : 'Otra',
      moneda: moneda_(f[2]),
      saldoInicial: numero_(f[3]),
      archivada: f[4] === true
    }));
}

function leerCategorias_(ss) {
  return filas_(ss, 'categorias')
    .filter((f) => !vacio_(f[1]))
    .map((f) => ({
      tipo: String(f[0]).trim() === 'Ingreso' ? 'Ingreso' : 'Gasto',
      nombre: String(f[1]).trim(),
      oculta: f[2] === true
    }));
}

function leerInversiones_(ss) {
  return filas_(ss, 'inversiones')
    .filter((f) => !vacio_(f[0]))
    .map((f) => ({
      nombre: String(f[0]).trim(),
      moneda: moneda_(f[1]),
      nota: String(f[2]).trim(),
      valor: typeof f[3] === 'number' && isFinite(f[3]) ? f[3] : null,
      actualizado: f[4] instanceof Date ? f[4].getTime() : null,
      archivada: f[5] === true
    }));
}

function leerDeudas_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  return filas_(ss, 'deudas')
    .filter((f) => !vacio_(f[0]))
    .map((f) => ({
      id: String(f[0]).trim(),
      tipo: String(f[1]).trim() === 'Me deben' ? 'Me deben' : 'Debo',
      concepto: String(f[2]).trim(),
      moneda: moneda_(f[3]),
      monto: numero_(f[4]),
      vence: fechaTexto_(f[5], tz),
      saldada: f[6] === true,
      nota: String(f[7]).trim(),
      creada: fechaTexto_(f[8], tz),
      hora: horaTexto_(f[9], tz),
      aviso: avisoLeido_(f[10], f[5])
    }));
}

function leerTareas_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  return filas_(ss, 'agenda')
    .filter((f) => !vacio_(f[0]) && !vacio_(f[1]))
    .map((f) => ({
      id: String(f[0]).trim(),
      tarea: String(f[1]).trim(),
      etiqueta: String(f[2]).trim(),
      fecha: fechaTexto_(f[3], tz),
      hora: horaTexto_(f[4], tz),
      aviso: avisoLeido_(f[5], f[3]),
      hecha: f[6] === true,
      nota: String(f[7]).trim(),
      creada: f[8] instanceof Date ? f[8].getTime() : 0
    }));
}

/** Saldo de una cuenta: el inicial más lo que suman y restan los movimientos (igual que la planilla). */
function saldoDe_(cuenta, movimientos) {
  let s = cuenta.saldoInicial;
  movimientos.forEach((m) => {
    if (m.cuenta === cuenta.nombre) {
      s += (m.tipo === 'Ingreso' || m.tipo === 'Rescate' || m.tipo === 'Ajuste') ? m.monto : -m.monto;
    }
    if (m.tipo === 'Transferencia' && m.destino === cuenta.nombre) s += m.montoDestino !== null ? m.montoDestino : m.monto;
  });
  return redondear_(s);
}

// ─────────────────────────────── Validación de lo que llega de la app ───────────────────────────────

function valoresMovimiento_(ss, m) {
  const tipo = String(m.tipo || '');
  if (TIPOS_MOV.indexOf(tipo) < 0) throw new Error('Elegí si es gasto, ingreso, transferencia o inversión.');
  const fecha = fecha_(ss, m.fecha, 'la fecha');
  const monto = tipo === 'Ajuste'
    ? monto_(m.monto, 'el monto', { negativo: true })
    : monto_(m.monto, 'el monto');
  const cuentas = leerCuentas_(ss);
  const cuenta = cuentas.find((c) => c.nombre === String(m.cuenta || ''));
  if (!cuenta) throw new Error(tipo === 'Ingreso' ? 'Elegí a qué cuenta entró.' : 'Elegí de qué cuenta sale.');
  // Si la plata cambia de moneda (compra de dólares, pago de una deuda en dólares con pesos),
  // hace falta el monto en la otra moneda.
  const segundoMonto = (monedaOtra, que) => (monedaOtra === cuenta.moneda ? '' : monto_(m.montoDestino, que));
  let categoria = '';
  let destino = '';
  let deuda = '';
  let montoDestino = '';
  if (tipo === 'Gasto' || tipo === 'Ingreso') {
    categoria = String(m.categoria || '');
    const existe = leerCategorias_(ss).some((c) => c.tipo === tipo && c.nombre === categoria);
    if (!existe) throw new Error('Elegí una categoría.');
    if (!vacio_(m.deuda)) {
      const d = leerDeudas_(ss).find((x) => x.id === String(m.deuda));
      if (!d) throw new Error('CAMBIO: Esa deuda ya no está. Ya traje los datos nuevos.');
      deuda = d.id;
      montoDestino = segundoMonto(d.moneda, 'cuánto se descuenta de la deuda, en ' + NOMBRE_MONEDA[d.moneda]);
    }
  } else if (tipo === 'Transferencia') {
    const dest = cuentas.find((c) => c.nombre === String(m.destino || ''));
    if (!dest) throw new Error('Elegí a qué cuenta va la plata.');
    if (dest.nombre === cuenta.nombre) throw new Error('La cuenta de origen y la de destino son la misma.');
    destino = dest.nombre;
    montoDestino = segundoMonto(dest.moneda, 'cuánto entra en ' + dest.nombre);
  } else if (tipo === 'Inversión' || tipo === 'Rescate') {
    const inv = leerInversiones_(ss).find((i) => i.nombre === String(m.destino || ''));
    if (!inv) throw new Error('Elegí la inversión.');
    destino = inv.nombre;
    montoDestino = segundoMonto(inv.moneda, (tipo === 'Inversión' ? 'cuánto entra en ' : 'cuánto sale de ') + inv.nombre);
  }
  return [
    '', fecha, tipo, celda_(categoria), celda_(textoSeguro_(m.detalle, 80)), monto,
    celda_(cuenta.nombre), celda_(destino), deuda, '', montoDestino
  ];
}

function nombre_(v, que) {
  const s = textoSeguro_(v, 40);
  if (!s) throw new Error('Poné un nombre para ' + que + '.');
  return s;
}

/** Los nombres de cuentas e inversiones no se pueden repetir: las dos van en la columna Destino. */
function nombreLibre_(ss, nombre, original) {
  const usados = leerCuentas_(ss).map((c) => c.nombre).concat(leerInversiones_(ss).map((i) => i.nombre));
  if (usados.some((u) => u !== original && igual_(u, nombre))) {
    throw new Error('Ya hay una cuenta o una inversión que se llama "' + nombre + '".');
  }
}

function moneda_(v) {
  return String(v || '').trim().toUpperCase() === 'USD' ? 'USD' : 'ARS';
}

function aviso_(v, porDefecto) {
  return Object.prototype.hasOwnProperty.call(AVISOS, v) ? v : porDefecto;
}

/** Lo que dice la columna Aviso; si está vacía pero hay fecha, avisa 1 día antes. */
function avisoLeido_(v, fecha) {
  const s = String(v || '').trim();
  if (Object.prototype.hasOwnProperty.call(AVISOS, s)) return s;
  return vacio_(fecha) ? '' : '1 día antes';
}

function hora_(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error('Revisá la hora.');
  return "'" + s;
}

function horaTexto_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'HH:mm');
  const s = String(v || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
}

function validarClaveNueva_(clave) {
  if (String(clave || '').length < 4) throw new Error('La clave tiene que tener al menos 4 caracteres.');
  if (String(clave).length > 60) throw new Error('La clave es demasiado larga.');
}

// ─────────────────────────────── Clave ───────────────────────────────

function tieneClave_() {
  return !!PropertiesService.getScriptProperties().getProperty('CLAVE');
}

/** Guarda la clave (con sal) y el permiso que la app guarda en el celular. Cambiarla cierra las demás sesiones. */
function fijarClave_(clave) {
  const sal = Utilities.getUuid().replace(/-/g, '');
  const token = token_(sal, clave);
  PropertiesService.getScriptProperties().setProperties({
    CLAVE: sal + ':' + hash_(sal, clave),
    SESION: hash_('sesion', token)
  });
  return token;
}

function token_(sal, clave) {
  return hash_(sal + ':sesion', clave).replace(/[^A-Za-z0-9]/g, '');
}

function verificar_(token) {
  const sesion = PropertiesService.getScriptProperties().getProperty('SESION');
  if (!sesion) throw new Error('SIN_CLAVE: Todavía no hay clave. Elegí una.');
  if (!token || hash_('sesion', String(token)) !== sesion) {
    throw new Error('SESION: Volvé a poner la clave.');
  }
}

function hash_(sal, texto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + '|' + texto, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

// ─────────────────────────────── Menú de la planilla ───────────────────────────────
// Cada función pide la interfaz de la planilla antes de hacer nada: desde la app web eso falla,
// así nadie puede usarlas con el link.

function menuAbrirApp() {
  const ui = SpreadsheetApp.getUi();
  const link = linkApp_();
  if (!link) {
    ui.alert('Todavía no está publicada. En Apps Script: Implementar > Nueva implementación > Aplicación web.');
    return;
  }
  const html = HtmlService.createHtmlOutput(
    '<p style="font-family:Arial,sans-serif">Abrí la app en <a href="' + link.replace(/"/g, '&quot;') +
    '" target="_blank" rel="noopener">este link</a>. Desde el celular, guardalo en la pantalla de inicio.</p>'
  ).setWidth(360).setHeight(120);
  ui.showModalDialog(html, 'Mis finanzas');
}

/** Crea el calendario "Mis finanzas" (si no está) y agenda todos los vencimientos con su aviso. */
function menuActivarAvisos() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActive();
  calendario_();
  sincronizarTodo_(ss);
  const e = leerEstadoAvisos_();
  if (e.ok === false) {
    ui.alert('No se pudieron agendar los avisos: ' + e.mensaje);
    return;
  }
  ui.alert('Listo. Los vencimientos de deudas y tareas quedan en el calendario "Mis finanzas" de Google Calendar, ' +
    'con aviso por notificación y por mail. Si en el celular no lo ves, activalo en la app de Calendar.');
}

function menuBorrarClave() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.alert('Borrar la clave',
    'La app va a pedir una clave nueva la próxima vez que se abra, y todos los celulares tienen que volver a entrar. ' +
    'Abrila apenas la borres para elegir la nueva. ¿Seguís?', ui.ButtonSet.YES_NO);
  if (r !== ui.Button.YES) return;
  PropertiesService.getScriptProperties().deleteProperty('CLAVE');
  PropertiesService.getScriptProperties().deleteProperty('SESION');
  ui.alert('Listo. Abrí la app y elegí la clave nueva.');
}

// ─────────────────────────────── Link de la app ───────────────────────────────

/** Si en Resumen!B2 hay un link (por ejemplo, el de GitHub Pages), se usa ese; si no, el de Apps Script. */
function linkApp_() {
  try {
    const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA.resumen);
    const enHoja = hoja ? String(hoja.getRange('B2').getValue()).trim() : '';
    if (/^https:\/\/[^\s"'<>]+$/.test(enHoja)) return enHoja;
  } catch (err) {
    // Se usa el de Apps Script.
  }
  try {
    return ScriptApp.getService().getUrl() || '';
  } catch (err) {
    return '';
  }
}

/** La primera vez que se abre la app publicada, deja su link en Resumen!B2 (si ahí no hay otro puesto a mano). */
function guardarLinkApp_() {
  try {
    const url = ScriptApp.getService().getUrl();
    if (!/\/exec$/.test(url || '')) return;
    const props = PropertiesService.getScriptProperties();
    const anterior = props.getProperty('LINK_APP');
    if (anterior === url) return;
    const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA.resumen);
    if (!hoja) return;
    const actual = String(hoja.getRange('B2').getValue()).trim();
    if (!actual || actual === anterior) hoja.getRange('B2').setValue(url);
    props.setProperty('LINK_APP', url);
  } catch (err) {
    console.warn('No se pudo guardar el link de la app: ' + err);
  }
}

// ─────────────────────────────── Planilla ───────────────────────────────

/** Devuelve la pestaña; si alguien la borró, la vuelve a crear con sus títulos. */
function hoja_(ss, que) {
  const nombre = HOJA[que];
  let hoja = ss.getSheetByName(nombre);
  if (!hoja) {
    hoja = ss.insertSheet(nombre);
    hoja.getRange(1, 1, 1, COLUMNAS[que].length).setValues([COLUMNAS[que]]).setFontWeight('bold');
    hoja.setFrozenRows(1);
    if (que === 'categorias') {
      hoja.getRange(2, 1, 9, 3).setValues([
        ['Ingreso', 'Sueldo', false], ['Ingreso', 'Recupero de gastos', false], ['Ingreso', 'Otros ingresos', false],
        ['Gasto', 'Personales', false], ['Gasto', 'Hogar', false], ['Gasto', 'Social', false],
        ['Gasto', 'Tarjeta de crédito', false], ['Gasto', 'Deudas', false], ['Gasto', 'Otros gastos', false]
      ]);
    }
    if (que === 'cuentas') hoja.getRange(2, 1, 1, 5).setValues([['Efectivo', 'Efectivo', 'ARS', 0, false]]);
  }
  return hoja;
}

/** Última fila con algo en la columna que identifica cada registro (las fórmulas de al lado no cuentan). */
function ultimaFila_(hoja, columna) {
  const max = hoja.getLastRow();
  if (max < 2) return 1;
  const valores = hoja.getRange(1, columna || 1, max, 1).getValues();
  for (let i = valores.length - 1; i >= 1; i--) {
    if (!vacio_(valores[i][0])) return i + 1;
  }
  return 1;
}

function escribirAlFinal_(hoja, fila, columnaClave) {
  const destino = ultimaFila_(hoja, columnaClave) + 1;
  if (destino > hoja.getMaxRows()) hoja.insertRowsAfter(hoja.getMaxRows(), 200);
  hoja.getRange(destino, 1, 1, fila.length).setValues([fila]);
}

function filaPorClave_(hoja, columna, clave) {
  const ultima = ultimaFila_(hoja, columna);
  if (ultima < 2) return 0;
  const valores = hoja.getRange(2, columna, ultima - 1, 1).getValues();
  const buscada = String(clave).trim();
  const i = valores.findIndex((f) => String(f[0]).trim() === buscada);
  return i < 0 ? 0 : i + 2;
}

function filaCategoria_(hoja, tipo, nombre) {
  const ultima = ultimaFila_(hoja, 2);
  if (ultima < 2) return 0;
  const valores = hoja.getRange(2, 1, ultima - 1, 2).getValues();
  const i = valores.findIndex((f) => String(f[0]).trim() === tipo && String(f[1]).trim() === nombre);
  return i < 0 ? 0 : i + 2;
}

/**
 * Cambia un nombre en una columna de Movimientos (por ejemplo, cuando se renombra una cuenta).
 * Si se pasan tipos, solo toca las filas de esos tipos.
 */
function renombrarEnMovimientos_(ss, columna, viejo, nuevo, tipos) {
  const hoja = hoja_(ss, 'mov');
  const ultima = ultimaFila_(hoja);
  if (ultima < 2) return;
  const tiposCol = hoja.getRange(2, 3, ultima - 1, 1).getValues();
  const rango = hoja.getRange(2, columna, ultima - 1, 1);
  const valores = rango.getValues();
  let cambio = false;
  valores.forEach((f, i) => {
    if (String(f[0]).trim() !== viejo) return;
    if (tipos && tipos.indexOf(String(tiposCol[i][0]).trim()) < 0) return;
    f[0] = nuevo;
    cambio = true;
  });
  if (cambio) rango.setValues(valores);
}

// ─────────────────────────────── Utilidades ───────────────────────────────

function conCandado_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Se está guardando otra cosa. Probá de nuevo en unos segundos.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function nuevoId_(letra) {
  return letra + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function hoyFecha_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  return Utilities.parseDate(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), tz, 'yyyy-MM-dd');
}

/** "2026-12-01" de la app → fecha de la planilla (a las 0 h, en la zona horaria de la planilla). */
function fecha_(ss, v, que) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Revisá ' + que + '.');
  const anio = Number(s.slice(0, 4));
  if (anio < 2000 || anio > 2100) throw new Error('Revisá ' + que + '.');
  return Utilities.parseDate(s, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
}

function fechaTexto_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function vacio_(v) {
  return v === '' || v === null || v === undefined;
}

function numero_(v) {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

function redondear_(n) {
  return Math.round(n * 100) / 100;
}

function monto_(v, que, op) {
  op = op || {};
  const n = Number(v);
  if (vacio_(v) || !isFinite(n) || Math.abs(n) > LIMITE_MONTO) throw new Error('Revisá ' + que + '.');
  if (n < 0 && !op.negativo) throw new Error('Revisá ' + que + ': no puede ser negativo.');
  if (n === 0 && !op.cero) throw new Error('Revisá ' + que + ': no puede ser cero.');
  return redondear_(n);
}

/** $ 1.234 o US$ 1.234, para los títulos del calendario. */
function plataTexto_(n, moneda) {
  const c = Math.round(Math.abs(n) * 100);
  const ent = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = c % 100 ? ',' + String(c % 100).padStart(2, '0') : '';
  return (n < 0 ? '-' : '') + (moneda === 'USD' ? 'US$ ' : '$') + ent + dec;
}

function igual_(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function mensaje_(err) {
  return String(err && err.message ? err.message : err);
}

/** Texto de una línea y corto. */
function textoSeguro_(v, max) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Para escribir texto en la planilla: si empieza como fórmula o parece número o fecha, va con apóstrofo. */
function celda_(s) {
  s = String(s || '');
  return /^[=+\-@]/.test(s) || /^[\d\s.,\/:%$]+$/.test(s) ? "'" + s : s;
}
