// Ajustes de Code.gs para la versión con cuenta de Google (se carga justo después de Code.gs).

// La cuenta de Google reemplaza a la clave: no hay sesión propia que verificar.
verificar_ = function () {};
tieneClave_ = function () { return true; };

// Los avisos solo se agendan si el usuario los activó (hay calendario creado y permiso).
const sincronizarConCalendario_ = sincronizar_;
sincronizar_ = function (ss, que, id) {
  if (!PropertiesService.getScriptProperties().getProperty('CALENDARIO')) return;
  return sincronizarConCalendario_(ss, que, id);
};
const quitarEventoDeCalendario_ = quitarEvento_;
quitarEvento_ = function (id) {
  if (!PropertiesService.getScriptProperties().getProperty('CALENDARIO')) return;
  return quitarEventoDeCalendario_(id);
};
