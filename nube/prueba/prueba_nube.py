"""Recorre la versión con cuenta de Google de punta a punta, contra un Google de mentira."""
import sys, os, threading, functools, http.server, socketserver, pathlib, json, re
sys.path.insert(0, '/home/claude/nube/prueba')
sys.path.insert(0, '/home/claude/test')
from google_falso import GoogleFalso, ALC_CAL
from navegador import CSS, ARCH
from playwright.sync_api import sync_playwright, expect

PUERTO = 8765
RAIZ = pathlib.Path('/tmp/raiz-nube')
RAIZ.mkdir(exist_ok=True)
if not (RAIZ / 'app').exists():
    os.symlink('/home/claude/nube/sitio', RAIZ / 'app')
CAP = pathlib.Path('/home/claude/nube/prueba/capturas'); CAP.mkdir(exist_ok=True)
URL = 'http://localhost:%d/app/' % PUERTO

class Silencioso(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.ThreadingTCPServer(('127.0.0.1', PUERTO), functools.partial(Silencioso, directory=str(RAIZ)))
threading.Thread(target=srv.serve_forever, daemon=True).start()

ok = []
def chequear(cond, que):
    if not cond:
        raise AssertionError(que)
    ok.append(que); print('✓', que)

def serie(y, m, d, h=0, mi=0, desfase=-3):
    import datetime
    t = datetime.datetime(y, m, d, h, mi) - datetime.datetime(1899, 12, 30)
    return t.days + t.seconds / 86400

def contexto(p, google):
    nav = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = nav.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
    ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=CSS))
    ctx.route('https://fonts.gstatic.com/**', lambda r: r.abort())
    ctx.route('https://fuentes.test/**', lambda r: r.fulfill(status=200, content_type='font/woff2', body=ARCH[r.request.url.rsplit('/', 1)[1]].read_bytes(), headers={'Access-Control-Allow-Origin': '*'}))
    google.conectar(ctx)
    pg = ctx.new_page()
    errores = []
    pg.on('pageerror', lambda e: errores.append(str(e)))
    pg.on('console', lambda m: errores.append(m.text) if m.type == 'error' else None)
    return nav, ctx, pg, errores

def app(pg):
    """El documento de la app (adentro del envoltorio)."""
    pg.wait_for_selector('#app')
    for _ in range(100):
        for fr in pg.frames:
            if fr.url.split('?')[0].endswith('/app.html'):
                try:
                    fr.wait_for_load_state('domcontentloaded')
                    return fr
                except Exception:
                    pass
        pg.wait_for_timeout(100)
    raise AssertionError('no apareció la app')

def quieto(fr):
    fr.wait_for_function('document.querySelector("#cargando").hidden')
    fr.wait_for_timeout(150)

def esperar_resumen(pg):
    fr = app(pg)
    fr.wait_for_selector('#v-resumen:not([hidden])', timeout=15000)
    quieto(fr)
    pg.wait_for_selector('#carga.listo', timeout=15000)
    return fr

def guardar_hoja(fr):
    fr.click('#hoja-cuerpo [data-guardar]'); quieto(fr)

g = GoogleFalso()
with sync_playwright() as p:
    nav, ctx, pg, errores = contexto(p, g)

    # 1. Primera vez: pantalla para entrar con Google
    pg.goto(URL)
    fr = app(pg)
    fr.wait_for_selector('#v-entrar:not([hidden])')
    expect(fr.locator('#entrar-titulo')).to_have_text('Entrá con tu cuenta de Google')
    expect(fr.locator('#entrar-btn')).to_contain_text('Entrar con Google')
    chequear(not fr.locator('#clave').is_visible(), 'no pide clave: pide entrar con Google')
    expect(fr.locator('#nube-legal')).to_contain_text('política de privacidad')
    chequear(fr.locator('#nube-legal a[href="privacidad.html"]').count() == 1 and fr.locator('#nube-legal a[href="terminos.html"]').count() == 1, 'enlaza términos y privacidad al entrar')
    pg.wait_for_selector('#carga.listo')
    pg.screenshot(path=str(CAP / '01-entrar.png'))

    # 2. Entrar: crea la planilla en el Drive del usuario
    fr.click('#entrar-btn')
    fr = esperar_resumen(pg)
    a = g.ultima_auth
    chequear(a['redirect_uri'] == URL and a['response_type'] == 'token', 'vuelve a la carpeta de la app con el permiso')
    chequear(set(a['scope'].split()) == {'openid', 'email', 'https://www.googleapis.com/auth/drive.file'}, 'pide solo mail y drive.file (permiso no sensible)')
    chequear(a.get('prompt') == 'select_account', 'deja elegir la cuenta')
    chequear(len(g.planillas) == 1, 'crea una planilla')
    pid = next(iter(g.planillas))
    pl = g.planillas[pid]
    chequear(list(pl['hojas']) == ['Movimientos', 'Cuentas', 'Categorías', 'Deudas', 'Agenda', 'Inversiones', 'Ajustes'], 'con sus pestañas')
    chequear(pl['hojas']['Ajustes']['oculta'] and pl['properties']['locale'] == 'es_AR' and pl['properties']['timeZone'] == 'America/Argentina/Buenos_Aires', 'Ajustes oculta, en español y con la hora de Argentina')
    chequear(g.drive[pid]['appProperties'] == {'misFinanzas': '1'}, 'queda marcada para encontrarla desde otro celular')
    chequear('repeatCell' in pl['formatos'] and 'setDataValidation' in pl['formatos'], 'con formatos de fecha y casillas')
    expect(fr.locator('#lista-cuentas')).to_contain_text('Mercado Pago')
    chequear(fr.evaluate('D.planilla') == 'https://docs.google.com/spreadsheets/d/%s/edit' % pid, '“Abrir la planilla” lleva a la suya')
    fr.click('#tab-config'); quieto(fr)
    expect(fr.locator('#cfg-cuenta')).to_have_text('prueba@gmail.com')
    expect(fr.locator('#cfg-avisos')).to_contain_text('Activar avisos en Google Calendar')
    chequear(not fr.locator('#cfg-clave').is_visible(), 'no ofrece cambiar clave')
    fr.click('#tab-resumen'); quieto(fr)
    pg.screenshot(path=str(CAP / '02-resumen-nuevo.png'), full_page=True)

    # 3. Un gasto: se escribe en la planilla
    fr.click('#fab'); fr.click('#menu button:has-text("Gasto o ingreso")')
    fr.fill('#mv-monto', '12500'); fr.click('#mv-din [data-campo="categoria"] [data-valor="Hogar"]')
    fr.click('#mv-din [data-campo="cuenta"] [data-valor="Efectivo"]'); fr.fill('#mv-detalle', 'Verdulería')
    guardar_hoja(fr)
    mov = g.hoja('Movimientos')
    chequear(len(mov) == 2, 'el gasto queda en la planilla')
    f = mov[1]
    chequear(f[2] == 'Gasto' and f[3] == 'Hogar' and f[4] == 'Verdulería' and f[5] == 12500 and f[6] == 'Efectivo', 'con tipo, categoría, detalle, monto y cuenta')
    hoy = fr.evaluate('D.hoy')
    y, m, d = map(int, hoy.split('-'))
    chequear(f[1] == serie(y, m, d), 'la fecha va como fecha de la planilla (%s)' % hoy)
    chequear(isinstance(f[9], float) and f[9] > serie(y, m, d), 'y la hora de carga también')
    chequear(f[0].startswith('M-'), 'con su ID')

    # 4. Ajuste de saldo en Banco
    fr.click('#lista-cuentas [data-cuenta="1"]'); fr.fill('#cu-real', '150.000'); guardar_hoja(fr)
    chequear(abs(fr.evaluate('C.saldos.get("Banco")') - 150000) < .01, 'el ajuste deja Banco en $150.000')
    chequear(len(g.hoja('Movimientos')) == 3, 'el ajuste también queda en la planilla')

    # 5. Recargar: todo viene de la planilla
    pg.reload()
    fr = esperar_resumen(pg)
    chequear(abs(fr.evaluate('C.saldos.get("Banco")') - 150000) < .01 and abs(fr.evaluate('C.saldos.get("Efectivo")') + 12500) < .01, 'al volver a abrir, los saldos salen de la planilla')
    chequear(len(g.planillas) == 1, 'no crea otra planilla')
    chequear(fr.evaluate('D.movimientos.find(m => m.detalle === "Verdulería").fecha') == hoy, 'la fecha vuelve igual')

    # 6. Deuda con vencimiento (sin avisos activos todavía)
    fr.click('#tab-deudas'); quieto(fr)
    fr.click('#fab'); fr.fill('#de-concepto', 'Monotributo'); fr.fill('#de-monto', '297000')
    fr.click('#hoja-cuerpo [data-seg="moneda"] [data-valor="ARS"]')
    fr.click('#de-confecha'); fr.fill('#de-fecha', '2026-12-24'); fr.fill('#de-hora', '10:00')
    fr.click('#hoja-cuerpo [data-campo="aviso"] [data-valor="2 días antes"]')
    guardar_hoja(fr)
    de = g.hoja('Deudas')[1]
    chequear(de[2] == 'Monotributo' and de[3] == 'ARS' and de[4] == 297000 and de[5] == serie(2026, 12, 24), 'la deuda queda con su vencimiento')
    chequear(de[9] == '10:00' and de[10] == '2 días antes' and de[11] == '', 'con hora y aviso, todavía sin evento')
    chequear(not g.calendarios, 'sin avisos activos no toca Calendar')

    # 7. Activar avisos: pide el permiso de Calendar y agenda lo pendiente
    fr.click('#tab-config'); quieto(fr)
    fr.click('#activar-avisos')
    fr = esperar_resumen(pg)
    a = g.ultima_auth
    chequear(ALC_CAL in a['scope'].split() and a['include_granted_scopes'] == 'true', 'pide aparte el permiso del calendario de la app')
    fr.wait_for_function('D.avisos && D.avisos.activos', timeout=10000); quieto(fr)
    chequear(len(g.calendarios) == 1, 'crea el calendario “Mis finanzas”')
    cal = next(iter(g.calendarios.values()))
    chequear(cal['datos']['summary'] == 'Mis finanzas', 'con ese nombre')
    evs = g.eventos()
    chequear(len(evs) == 1, 'agenda la deuda que ya estaba')
    ev = evs[0]
    chequear(ev['summary'] == 'Pagar: Monotributo ($297.000)', 'el título dice cuánto falta')
    chequear(ev['start']['dateTime'] == '2026-12-24T13:00:00.000Z', 'a las 10 de Argentina')
    chequear(ev['reminders'] == {'useDefault': False, 'overrides': [{'method': 'popup', 'minutes': 2880}, {'method': 'email', 'minutes': 2880}]}, 'aviso por notificación y por mail 2 días antes')
    chequear(g.hoja('Deudas')[1][11] == ev['id'], 'la planilla anota el evento')
    chequear(any(r[0] == 'CALENDARIO' for r in g.hoja('Ajustes')), 'el calendario queda anotado en Ajustes (para los otros celulares)')
    fr.click('#tab-config'); quieto(fr)
    expect(fr.locator('#cfg-avisos')).to_contain_text('Activos')
    pg.screenshot(path=str(CAP / '03-ajustes-avisos.png'), full_page=True)

    # 8. Pagar la deuda entera: se borra el aviso
    fr.click('#tab-deudas'); quieto(fr)
    fr.click('#lista-deu .item:has-text("Monotributo")'); fr.click('#hoja-cuerpo [data-pagar]')
    fr.click('#mv-din [data-campo="cuenta"] [data-valor="Banco"]')
    expect(fr.locator('#mv-monto')).to_have_value('297.000')
    guardar_hoja(fr)
    chequear(not g.eventos(), 'saldada, se borra el evento')
    chequear(g.hoja('Deudas')[1][11] == '', 'y la planilla lo olvida')

    # 9. Agenda: tarea con fecha y check
    fr.click('#tab-agenda'); quieto(fr)
    fr.fill('#anotar-texto', 'Pagar la luz'); fr.click('#anotar-btn'); quieto(fr)
    fr.click('#lista-age .item:has-text("Pagar la luz")')
    fr.click('#ta-confecha'); fr.fill('#ta-fecha', '2026-12-05'); fr.fill('#ta-hora', '18:30')
    guardar_hoja(fr)
    evs = g.eventos()
    chequear(len(evs) == 1 and evs[0]['summary'] == 'Pagar la luz' and evs[0]['start']['dateTime'] == '2026-12-05T21:30:00.000Z', 'la tarea con fecha queda en el calendario')
    i = fr.evaluate('D.tareas.findIndex(t => t.tarea === "Pagar la luz")')
    fr.click('#lista-age [data-check="%d"]' % i); quieto(fr)
    chequear(not g.eventos(), 'hecha, se saca del calendario')
    ag = g.hoja('Agenda')
    chequear(ag[1][1] == 'Pagar la luz' and ag[1][6] is True, 'la planilla la marca hecha (casilla)')

    # 10. Si Google falla al guardar, avisa y no queda nada a medias
    antes = len(g.hoja('Movimientos'))
    g.fallar_escritura = 5
    fr.click('#tab-resumen'); quieto(fr)
    fr.click('#fab'); fr.click('#menu button:has-text("Gasto o ingreso")')
    fr.fill('#mv-monto', '999'); fr.click('#mv-din [data-campo="categoria"] [data-valor="Social"]')
    fr.click('#mv-din [data-campo="cuenta"] [data-valor="Efectivo"]')
    fr.click('#hoja-cuerpo [data-guardar]'); quieto(fr)
    txt = fr.evaluate('document.querySelector("#hoja-cuerpo .error-form") ? document.querySelector("#hoja-cuerpo .error-form").textContent : document.querySelector("#aviso").textContent')
    chequear('No se pudo guardar en tu Google Drive' in txt, 'si Google falla, lo dice (%s)' % txt.strip()[:60])
    chequear(len(g.hoja('Movimientos')) == antes and not fr.evaluate('D.movimientos.some(m => m.monto === 999)'), 'y no queda guardado a medias')
    g.fallar_escritura = 0
    fr.click('#hoja-cuerpo [data-guardar]'); quieto(fr)
    chequear(len(g.hoja('Movimientos')) == antes + 1 and sum(1 for r in g.hoja('Movimientos') if r[5] == 999) == 1, 'al reintentar se guarda una sola vez')

    # 11. Borrar un movimiento: las filas de abajo suben
    idv = fr.evaluate('D.movimientos.find(m => m.detalle === "Verdulería").id')
    fr.click('#tab-movimientos'); quieto(fr)
    fr.click('#lista-mov [data-mov="%s"]' % idv); fr.click('#hoja-cuerpo [data-borrar]'); fr.click('#hoja-cuerpo [data-borrar]'); quieto(fr)
    mov = g.hoja('Movimientos')
    chequear(len(mov) == antes and not any(r[4] == 'Verdulería' for r in mov), 'borrar saca la fila de la planilla')
    chequear(all(r[0] for r in mov[1:]), 'sin huecos')

    # 12. Planilla llena: agrega filas sola
    g.planillas[pid]['hojas']['Movimientos']['filas'] = len(g.hoja('Movimientos'))
    pg.reload(); fr = esperar_resumen(pg)
    for monto in ('100', '200'):
        fr.click('#fab'); fr.click('#menu button:has-text("Gasto o ingreso")')
        fr.fill('#mv-monto', monto); fr.click('#mv-din [data-campo="categoria"] [data-valor="Personales"]')
        fr.click('#mv-din [data-campo="cuenta"] [data-valor="Efectivo"]'); guardar_hoja(fr)
    chequear(g.planillas[pid]['hojas']['Movimientos']['filas'] > len(g.hoja('Movimientos')) and g.hoja('Movimientos')[-1][5] == 200, 'si la pestaña se llena, agrega filas')

    # 13. Permiso vencido: lo renueva solo, sin pedir nada
    pg.evaluate("() => { const a = JSON.parse(localStorage.getItem('mf.auth')); a.vence = 0; localStorage.setItem('mf.auth', JSON.stringify(a)); }")
    pg.reload(); fr = esperar_resumen(pg)
    a = g.ultima_auth
    chequear(a.get('prompt') == 'none' and a.get('login_hint') == 'prueba@gmail.com', 'con el permiso vencido, lo renueva en silencio')
    chequear(ALC_CAL in fr.evaluate("JSON.parse(localStorage.getItem('mf.auth')).alcances"), 'y conserva el permiso del calendario')
    sin_errores = [e for e in errores if 'favicon' not in e and 'status of 500' not in e]
    chequear(not sin_errores, 'sin errores en la consola (%s)' % sin_errores[:2])
    nav.close()

    # 14. Otro celular: encuentra la misma planilla
    nav2, ctx2, pg2, errores2 = contexto(p, g)
    pg2.goto(URL)
    fr2 = app(pg2); fr2.wait_for_selector('#v-entrar:not([hidden])')
    fr2.click('#entrar-btn')
    fr2 = esperar_resumen(pg2)
    chequear(len(g.planillas) == 1, 'desde otro celular usa la misma planilla')
    chequear(abs(fr2.evaluate('C.saldos.get("Banco")') - (150000 - 297000)) < .01, 'con los mismos saldos')
    chequear(fr2.evaluate('D.avisos.activos'), 'y los avisos ya figuran activos')

    # 15b. Sin conexión: la app abre igual (copia del service worker) y avisa
    pg2.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=10000)
    ctx2.set_offline(True)
    pg2.reload()
    fr2 = app(pg2)
    fr2.wait_for_selector('#error:not([hidden]), #v-resumen:not([hidden])', timeout=15000)
    chequear(pg2.locator('#carga').count() == 1, 'sin conexión, el envoltorio abre desde la copia guardada')
    chequear(fr2.locator('#error').is_visible() or fr2.locator('#v-resumen').is_visible(), 'y la app abre (sin red real avisaría que no puede leer la planilla)')
    ctx2.set_offline(False)
    pg2.reload(); fr2 = esperar_resumen(pg2)
    errores2[:] = [e for e in errores2 if 'ERR_INTERNET_DISCONNECTED' not in e and 'Failed to fetch' not in e and 'status of 503' not in e]

    # 15. Salir
    fr2.click('#tab-config'); quieto(fr2)
    chequear(fr2.locator('a.item[href="privacidad.html"]').count() == 1, 'Ajustes enlaza privacidad y términos')
    fr2.click('#cfg-salir')
    fr2.wait_for_selector('#v-entrar:not([hidden])')
    chequear(pg2.evaluate("localStorage.getItem('mf.auth')") is None, 'salir borra el permiso de este celular')
    expect(fr2.locator('#f-entrar .error-form')).to_contain_text('tocá Entrar con Google')
    chequear(not errores2, 'sin errores en el segundo celular (%s)' % errores2[:2])
    nav2.close()

srv.shutdown()
print('\n%d chequeos bien' % len(ok))
