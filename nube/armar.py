"""Arma la versión con cuenta de Google en nube/sitio/:
   index.html (envoltorio instalable que además recibe la respuesta de Google),
   app.html (la interfaz de siempre + nube.js + Code.gs), manifest e íconos.

   Uso: python3 armar.py [ID_DE_CLIENTE] [URL_DE_LA_APP]
"""
import json, pathlib, shutil, sys

AQUI = pathlib.Path(__file__).parent
APP = AQUI.parent / 'app'
PWA = AQUI.parent / 'pwa'
SITIO = AQUI / 'sitio'

archivo_id = AQUI / 'client_id.txt'
client_id = sys.argv[1] if len(sys.argv) > 1 else (archivo_id.read_text().strip() if archivo_id.exists() else '')
app_url = sys.argv[2] if len(sys.argv) > 2 else 'https://joxa-erp.github.io/mis-finanzas/app/'


def reemplazar(s, viejo, nuevo, cuantas=1):
    n = s.count(viejo)
    assert n == cuantas, f'Se esperaba {cuantas} vez/veces y hay {n}: {viejo[:70]!r}'
    return s.replace(viejo, nuevo)


# ─────────────── app.html ───────────────
index = (APP / 'Index.html').read_text()
code = (APP / 'Code.gs').read_text()
nube = (AQUI / 'fuente' / 'nube.js').read_text()
nube_gs = (AQUI / 'fuente' / 'nube_gs.js').read_text()
for js in (code, nube, nube_gs):
    assert '</script' not in js.lower()

s = index
s = reemplazar(s, 'window.INICIAL = <?!= inicial ?>;', 'window.INICIAL = { tieneClave: true };')
s = reemplazar(s, """conectar();
if (token) { $('#sub').textContent = 'Cargando…'; cargar(true); }
else mostrarEntrar(!(window.INICIAL && window.INICIAL.tieneClave));""",
"""conectar();
NUBE.arrancar(function () { token = 'nube'; $('#sub').textContent = 'Cargando…'; cargar(true); });""")
s = reemplazar(s, """  errorEn($('#f-entrar'), mensaje || '');
  avisarMarco();""", """  errorEn($('#f-entrar'), mensaje || '');
  if (window.NUBE) NUBE.ajustarEntrar(mensaje);
  avisarMarco();""")
s = reemplazar(s, """function entrarEnviar(ev) {
  ev.preventDefault();""", """function entrarEnviar(ev) {
  ev.preventDefault();
  if (window.NUBE) { NUBE.entrar(); return; }""")
s = reemplazar(s, """function salir(crear, mensaje) {
  token = null;""", """function salir(crear, mensaje) {
  if (window.NUBE) NUBE.olvidarSesion();
  token = null;""")
s = reemplazar(s, '<h2 id="t-cfg-clave">Clave y planilla</h2>', '<h2 id="t-cfg-clave">Cuenta y planilla</h2>')
s = reemplazar(s, '<li><button class="item" type="button" id="cfg-clave">',
               '<li><div class="item"><span class="t" id="cfg-cuenta">Cuenta de Google</span>'
               '<span class="m">Tus datos están en una planilla de tu Google Drive. Nadie más los ve.</span><span class="der"></span></div></li>\n'
               '          <li hidden><button class="item" type="button" id="cfg-clave">')
s = reemplazar(s, '<li><a class="item" id="cfg-planilla"',
               '<li><a class="item" href="privacidad.html" target="_top"><span class="t">Privacidad y términos</span>'
               '<span class="m">Qué datos usa la app y dónde quedan.</span><span class="der flecha">›</span></a></li>\n'
               '          <li><a class="item" id="cfg-planilla"')
s = reemplazar(s, '<span class="t">Salir en este celular</span><span class="m">La próxima vez te pide la clave.</span>',
               '<span class="t">Salir de tu cuenta en este celular</span><span class="m">La próxima vez te pide entrar con Google.</span>')
s = reemplazar(s, "'Saliste. Para volver a entrar, poné la clave.'", "'Saliste. Para volver a entrar, tocá Entrar con Google.'")
s = reemplazar(s, """'<p>Para activarlos, abrí la planilla y en el menú <b>Finanzas</b> tocá <b>Activar avisos en Google Calendar</b>. Google te pide permiso una sola vez.</p></div>' +
      '<a class="btn sec chico" href="' + esc(D.planilla || '#') + '" target="_blank" rel="noopener">Abrir la planilla</a>';""",
"""'<p>Google te pide permiso una sola vez para crear el calendario “Mis finanzas”. La app solo puede tocar ese calendario.</p></div>' +
      '<button class="btn sec chico" type="button" id="activar-avisos">Activar avisos en Google Calendar</button>';""")

estilo_nube = """
<style>
  #nube-vencida { position: fixed; left: 12px; right: 12px; top: 12px; z-index: 90; display: flex; align-items: center; gap: 12px;
    justify-content: space-between; padding: 10px 12px 10px 16px; border-radius: 12px; background: #2A1C13; color: #FBF4EA;
    font: 500 14px/1.35 Poppins, system-ui, sans-serif; box-shadow: 0 8px 24px rgba(42,28,19,.3); }
  #nube-vencida[hidden] { display: none; }
  #nube-vencida button { flex: none; border: 0; border-radius: 8px; padding: 9px 12px; background: #FBF4EA; color: #6B4630;
    font: 600 13px Poppins, system-ui, sans-serif; cursor: pointer; }
</style>
"""
config = 'window.MF_CONFIG = ' + json.dumps({'clientId': client_id, 'appUrl': app_url}) + ';'
cabeza = ('<script>' + config + '</script>\n<script>' + nube + '</script>\n<script>' + code +
          '</script>\n<script>' + nube_gs + '</script>\n' + estilo_nube)
s = reemplazar(s, '<meta charset="utf-8">', '<meta charset="utf-8">\n' + cabeza)
s = reemplazar(s, '<base target="_top">\n', '')
assert '<?' not in s

SITIO.mkdir(exist_ok=True)
(SITIO / 'app.html').write_text(s)
import hashlib
version = hashlib.sha256(s.encode()).hexdigest()[:10]   # así el navegador no usa un app.html viejo guardado

# ─────────────── index.html (envoltorio) ───────────────
w = (PWA / 'index.html').read_text()
w = reemplazar(w, "    // Link de la aplicación web de Apps Script (Implementar > Administrar implementaciones).\n"
                  "    var APP_URL = 'https://script.google.com/macros/s/AKfycbxy10z7L0GDP7YXq3SUeQI178uLO9lmIg05zvZgl2hIpfnP9ROI9I8D99lFx0xOgxCy/exec';",
               "    // Al volver de Google, la respuesta viene después del #: se le pasa a la app y se limpia la dirección.\n"
               "    if (/(^|[#&])(access_token|error)=/.test(location.hash)) {\n"
               "      try { localStorage.setItem('mf.respuesta', location.hash.slice(1)); } catch (e) { /* sin almacenamiento */ }\n"
               "      history.replaceState(null, '', location.pathname + location.search);\n"
               "    }\n"
               "    var APP_URL = 'app.html?v=" + version + "';")
w = reemplazar(w, """      if (ev.data && ev.data.misFinanzas === 'listo') listo();""",
               """      if (ev.origin !== location.origin || !ev.data) return;
      if (ev.data.misFinanzas === 'listo') listo();
      if (ev.data.misFinanzas === 'cargando' && ev.data.texto) msj.textContent = String(ev.data.texto).slice(0, 80);""")
w = reemplazar(w, 'respaldo = setTimeout(listo, 6000);', 'respaldo = setTimeout(listo, 15000);')
w = reemplazar(w, '    abrir();\n  </script>',
               "    abrir();\n"
               "    // Copia de la app para abrir sin conexión.\n"
               "    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});\n"
               "  </script>")
w = reemplazar(w, '<meta name="description" content="Gastos, ingresos, deudas, inversiones y agenda, en pesos y en dólares.">',
               '<meta name="description" content="Gastos, ingresos, deudas, inversiones y agenda, en pesos y en dólares. Tus datos quedan en tu Google Drive.">')
(SITIO / 'index.html').write_text(w)

manifest = json.loads((PWA / 'manifest.webmanifest').read_text())
manifest['description'] = 'Gastos, ingresos, deudas, inversiones y agenda, en pesos y en dólares. Tus datos quedan en tu Google Drive.'
manifest['id'] = './'
manifest['categories'] = ['finance', 'productivity']
(SITIO / 'manifest.webmanifest').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
for f in ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.png']:
    shutil.copy(PWA / f, SITIO / f)
for f in ['privacidad.html', 'terminos.html', 'sw.js']:
    shutil.copy(AQUI / 'fuente' / f, SITIO / f)
print('ok', SITIO, 'client_id', 'sí' if client_id else 'FALTA')
