# Mis finanzas

App web personal para anotar gastos, ingresos, deudas, inversiones y tareas, en **pesos y dólares por separado**, y saber cuánta plata hay en cada cuenta.

Los datos viven en una planilla de Google Sheets. La app es un proyecto de Apps Script publicado como aplicación web, protegido con clave. Esta página (GitHub Pages) la envuelve para poder instalarla en el celular como una app: ícono propio, pantalla de carga y sin zoom.

**Abrir:** https://joxa-erp.github.io/mis-finanzas/

## Qué hace

- **Resumen:** disponible por cuenta y por moneda, inversiones, patrimonio (sin restar deudas), lo que debo y me deben, el mes por categoría y lo próximo de la agenda.
- **Movimientos:** gastos, ingresos, transferencias entre cuentas, compra de dólares, pasar plata a inversiones y pagos de deudas. Filtros con chips.
- **Deudas:** lo que debo y lo que me deben, en ARS o USD, con vencimiento opcional. Van aparte del patrimonio.
- **Agenda:** tareas y notas del día (pagos, estudio, lo que sea), con fecha, hora y aviso.
- **Avisos:** los vencimientos de deudas y tareas se agendan en un calendario "Mis finanzas" de Google Calendar, con notificación y mail (1 hora, 1 día, 1 semana antes, etc.).

## Versión con cuenta de Google (prueba)

**Abrir:** https://joxa-erp.github.io/mis-finanzas/app/

Cada persona entra con su cuenta de Google y la app le crea una planilla "Mis finanzas" en su propio Drive. No hay servidor ni clave: los datos van directo del navegador a la planilla de cada uno.

- Permisos: el mail y `drive.file` (solo los archivos que crea la app). Para los avisos, aparte y solo si los activa, `calendar.app.created` (solo el calendario que crea la app).
- `app/app.html` es la misma interfaz y el mismo `Code.gs`, corriendo en el navegador sobre una copia en memoria de la planilla. Después de cada cambio se escriben en Google solo las filas que cambiaron.
- `nube/` tiene las fuentes (`nube.js`, `nube_gs.js`), el armado y una prueba completa contra un Google de mentira.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | Envoltorio instalable: carga la app de Apps Script, con la pantalla de carga del billete con alas |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png` | Datos e íconos para instalarla |
| `apps-script/Code.gs` | El servidor (lee y escribe la planilla, agenda los avisos) |
| `apps-script/Index.html` | La interfaz de la app |

## Instalar en el celular

- **iPhone:** abrir el link en Safari → Compartir → *Agregar a inicio*.
- **Android:** abrir el link en Chrome → menú → *Instalar app*.

## Actualizar el código

1. En la planilla: Extensiones → Apps Script.
2. Pegar `apps-script/Code.gs` en `Código.gs` y `apps-script/Index.html` en `Index`.
3. Implementar → Administrar implementaciones → lápiz → *Nueva versión*. El link no cambia.
