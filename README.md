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
