"""Google de mentira para probar la app sin cuenta real: login (OAuth), Drive, Sheets y Calendar.
Imita lo que la app usa, con los mismos errores que da Google (por ejemplo, escribir fuera de la grilla)."""
import json, re, itertools
from urllib.parse import urlparse, parse_qs, unquote

ALC_CAL = 'https://www.googleapis.com/auth/calendar.app.created'


def col_num(letras):
    n = 0
    for ch in letras:
        n = n * 26 + ord(ch) - 64
    return n


def partir_rango(rango):
    m = re.match(r"^'((?:[^']|'')+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$", rango)
    if not m:
        raise ValueError('rango raro: ' + rango)
    hoja = m.group(1).replace("''", "'")
    c1, f1 = col_num(m.group(2)), int(m.group(3))
    c2 = col_num(m.group(4)) if m.group(4) else c1
    f2 = int(m.group(5)) if m.group(5) else None
    return hoja, f1, c1, f2, c2


class GoogleFalso:
    def __init__(self, email='prueba@gmail.com'):
        self.email = email
        self.planillas = {}
        self.drive = {}
        self.calendarios = {}
        self.tokens = {}
        self.consentido = set()
        self.ids = itertools.count(1)
        self.fallar_escritura = 0
        self.pedidos = []
        self.ultima_auth = None

    # ── utilidades ──
    def resp(self, route, cuerpo=None, estado=200):
        if estado == 204:
            return route.fulfill(status=204, headers={'Access-Control-Allow-Origin': '*'})
        route.fulfill(status=estado, content_type='application/json', body=json.dumps(cuerpo if cuerpo is not None else {}),
                      headers={'Access-Control-Allow-Origin': '*'})

    def error(self, route, estado, msj):
        self.resp(route, {'error': {'code': estado, 'message': msj}}, estado)

    def token_de(self, req):
        h = req.headers.get('authorization', '')
        t = h[7:] if h.startswith('Bearer ') else ''
        return t if t in self.tokens else None

    def cors(self, route):
        route.fulfill(status=204, headers={
            'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type',
            'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE'})

    # ── OAuth ──
    def auth(self, route):
        req = route.request
        q = {k: v[0] for k, v in parse_qs(urlparse(req.url).query).items()}
        self.ultima_auth = q
        redir, estado = q['redirect_uri'], q.get('state', '')
        pedidos = set(q.get('scope', '').split())
        if q.get('prompt') == 'none' and not pedidos <= self.consentido:
            frag = 'error=interaction_required&state=' + estado
        else:
            self.consentido |= pedidos
            dados = (self.consentido if q.get('include_granted_scopes') == 'true' else pedidos)
            tok = 'tok-%d' % next(self.ids)
            self.tokens[tok] = set(dados)
            frag = 'access_token=%s&token_type=Bearer&expires_in=3599&scope=%s&state=%s' % (
                tok, '%20'.join(sorted(dados)), estado)
        route.fulfill(status=302, headers={'Location': redir + '#' + frag})

    def userinfo(self, route):
        if route.request.method == 'OPTIONS':
            return self.cors(route)
        if not self.token_de(route.request):
            return self.error(route, 401, 'sin token')
        self.resp(route, {'sub': '1', 'email': self.email, 'email_verified': True})

    # ── Sheets ──
    def sheets(self, route):
        req = route.request
        if req.method == 'OPTIONS':
            return self.cors(route)
        if not self.token_de(req):
            return self.error(route, 401, 'Request had invalid authentication credentials.')
        u = urlparse(req.url)
        camino = unquote(u.path)
        q = parse_qs(u.query)
        self.pedidos.append((req.method, camino))
        if req.method == 'POST' and camino == '/v4/spreadsheets':
            return self.crear(route, json.loads(req.post_data))
        m = re.match(r'^/v4/spreadsheets/([^/:]+)(.*)$', camino)
        if not m or m.group(1) not in self.planillas:
            return self.error(route, 404, 'Requested entity was not found.')
        p = self.planillas[m.group(1)]
        resto = m.group(2)
        if req.method == 'GET' and resto == '':
            return self.resp(route, {
                'spreadsheetId': m.group(1), 'properties': p['properties'],
                'sheets': [{'properties': {'sheetId': h['id'], 'title': n, 'gridProperties': {'rowCount': h['filas'], 'columnCount': h['cols']}}}
                           for n, h in p['hojas'].items()]})
        if req.method == 'GET' and resto == '/values:batchGet':
            vrs = []
            for r in q.get('ranges', []):
                hoja, f1, c1, f2, c2 = partir_rango(r)
                h = p['hojas'][hoja]
                filas = []
                ultima = max([f for (f, c) in h['celdas'] if c1 <= c <= c2] or [0])
                for f in range(f1, (f2 or ultima) + 1):
                    fila = [h['celdas'].get((f, c), '') for c in range(c1, c2 + 1)]
                    while fila and fila[-1] == '':
                        fila.pop()
                    filas.append(fila)
                while filas and not filas[-1]:
                    filas.pop()
                vrs.append({'range': r, 'majorDimension': 'ROWS', 'values': filas})
            return self.resp(route, {'spreadsheetId': m.group(1), 'valueRanges': vrs})
        if req.method == 'POST' and resto == '/values:batchUpdate':
            if self.fallar_escritura > 0:
                self.fallar_escritura -= 1
                return self.error(route, 500, 'Internal error encountered.')
            cuerpo = json.loads(req.post_data)
            assert cuerpo['valueInputOption'] == 'RAW'
            for d in cuerpo['data']:
                hoja, f1, c1, f2, c2 = partir_rango(d['range'])
                h = p['hojas'][hoja]
                if (f2 or f1) > h['filas']:
                    return self.error(route, 400, 'Range (%s) exceeds grid limits. Max rows: %d' % (d['range'], h['filas']))
            for d in cuerpo['data']:
                hoja, f1, c1, f2, c2 = partir_rango(d['range'])
                h = p['hojas'][hoja]
                for i, fila in enumerate(d['values']):
                    for j, v in enumerate(fila):
                        k = (f1 + i, c1 + j)
                        if v == '' or v is None:
                            h['celdas'].pop(k, None)
                        else:
                            h['celdas'][k] = v
            return self.resp(route, {'totalUpdatedCells': 1})
        if req.method == 'POST' and resto == ':batchUpdate':
            replies = []
            for r in json.loads(req.post_data)['requests']:
                if 'addSheet' in r:
                    pr = r['addSheet']['properties']
                    sid = max(h['id'] for h in p['hojas'].values()) + 1
                    gp = pr.get('gridProperties', {})
                    p['hojas'][pr['title']] = {'id': sid, 'filas': gp.get('rowCount', 1000), 'cols': gp.get('columnCount', 26), 'celdas': {}}
                    replies.append({'addSheet': {'properties': {'sheetId': sid, 'title': pr['title'], 'gridProperties': {'rowCount': gp.get('rowCount', 1000), 'columnCount': gp.get('columnCount', 26)}}}})
                elif 'appendDimension' in r:
                    a = r['appendDimension']
                    h = next(h for h in p['hojas'].values() if h['id'] == a['sheetId'])
                    h['filas'] += a['length']
                    replies.append({})
                else:
                    p.setdefault('formatos', []).append(list(r.keys())[0])
                    replies.append({})
            return self.resp(route, {'replies': replies})
        return self.error(route, 400, 'no imitado: %s %s' % (req.method, camino))

    def crear(self, route, cuerpo):
        sid = 'planilla-%d' % next(self.ids)
        hojas = {}
        for s in cuerpo['sheets']:
            pr = s['properties']
            celdas = {}
            for bloque in s.get('data', []):
                for i, fila in enumerate(bloque.get('rowData', [])):
                    for j, celda in enumerate(fila.get('values', [])):
                        v = celda.get('userEnteredValue')
                        if v:
                            celdas[(bloque.get('startRow', 0) + i + 1, bloque.get('startColumn', 0) + j + 1)] = list(v.values())[0]
            hojas[pr['title']] = {'id': pr['sheetId'], 'filas': pr['gridProperties']['rowCount'], 'cols': pr['gridProperties']['columnCount'],
                                  'celdas': celdas, 'oculta': pr.get('hidden', False)}
        self.planillas[sid] = {'properties': cuerpo['properties'], 'hojas': hojas}
        self.drive[sid] = {'id': sid, 'name': cuerpo['properties']['title'], 'appProperties': {}, 'createdTime': '2026-12-02T00:00:00Z', 'trashed': False}
        self.resp(route, {'spreadsheetId': sid, 'properties': cuerpo['properties']})

    # ── Drive y Calendar ──
    def googleapis(self, route):
        req = route.request
        if req.method == 'OPTIONS':
            return self.cors(route)
        tok = self.token_de(req)
        if not tok:
            return self.error(route, 401, 'Request had invalid authentication credentials.')
        u = urlparse(req.url)
        camino = unquote(u.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        self.pedidos.append((req.method, camino))
        if camino == '/drive/v3/files' and req.method == 'GET':
            m = re.search(r"key='(\w+)' and value='(\w+)'", q.get('q', ''))
            fs = [f for f in self.drive.values() if not f['trashed'] and (not m or f['appProperties'].get(m.group(1)) == m.group(2))]
            return self.resp(route, {'files': [{'id': f['id'], 'name': f['name'], 'createdTime': f['createdTime']} for f in fs]})
        m = re.match(r'^/drive/v3/files/([^/]+)$', camino)
        if m and req.method == 'PATCH':
            f = self.drive.get(m.group(1))
            if not f:
                return self.error(route, 404, 'File not found')
            f['appProperties'].update(json.loads(req.post_data).get('appProperties', {}))
            return self.resp(route, {'id': f['id']})
        if camino.startswith('/calendar/v3/'):
            if ALC_CAL not in self.tokens[tok]:
                return self.error(route, 403, 'Request had insufficient authentication scopes.')
            if camino == '/calendar/v3/calendars' and req.method == 'POST':
                cid = 'cal%d@group.calendar.google.com' % next(self.ids)
                self.calendarios[cid] = {'datos': json.loads(req.post_data), 'eventos': {}}
                return self.resp(route, {'id': cid})
            m = re.match(r'^/calendar/v3/calendars/([^/]+)(?:/events(?:/([^/]+))?)?$', camino)
            if m:
                cal = self.calendarios.get(m.group(1))
                if not cal:
                    return self.error(route, 404, 'Not Found')
                if req.method == 'GET' and not camino.endswith('/events'):
                    return self.resp(route, {'id': m.group(1)})
                if req.method == 'POST':
                    ev = json.loads(req.post_data)
                    if not re.match(r'^[a-v0-9]{5,1024}$', ev['id']):
                        return self.error(route, 400, 'Invalid resource id value.')
                    if ev['id'] in cal['eventos']:
                        return self.error(route, 409, 'The requested identifier already exists.')
                    cal['eventos'][ev['id']] = ev
                    return self.resp(route, ev)
                if req.method == 'DELETE':
                    if m.group(2) not in cal['eventos']:
                        return self.error(route, 404, 'Not Found')
                    del cal['eventos'][m.group(2)]
                    return self.resp(route, None, 204)
        return self.error(route, 400, 'no imitado: %s %s' % (req.method, camino))

    def conectar(self, ctx):
        ctx.route('https://accounts.google.com/**', self.auth)
        ctx.route('https://openidconnect.googleapis.com/**', self.userinfo)
        ctx.route('https://sheets.googleapis.com/**', self.sheets)
        ctx.route('https://www.googleapis.com/**', self.googleapis)

    # ── para mirar desde la prueba ──
    def hoja(self, nombre, planilla=None):
        p = self.planillas[planilla or next(iter(self.planillas))]
        h = p['hojas'][nombre]
        if not h['celdas']:
            return []
        ultima = max(f for f, c in h['celdas'])
        return [[h['celdas'].get((f, c), '') for c in range(1, h['cols'] + 1)] for f in range(1, ultima + 1)]

    def eventos(self):
        return [e for c in self.calendarios.values() for e in c['eventos'].values()]
