/**
 * Configuración central de conexión con Google Apps Script (Backend).
 * Sistema de Inventario de Equipos Informáticos — OTI (FCS - UNAC)
 */
window.APP_CONFIG = {
  APP_VERSION: '1.4',
  API_URL: 'https://script.google.com/macros/s/AKfycbykuA6HIwyN-rUQNwGXn67r4bl9dibkn-l_aQGLk5gH_OEQMz7devCymRX3TCUh7Vi0Ag/exec'
};

/**
 * Cliente universal para comunicarse con Google Apps Script desde GitHub Pages
 * usando POST con text/plain;charset=utf-8 (sin preflight CORS).
 */
window.callApi = async function (action, params) {
  const apiUrl = String((window.APP_CONFIG && window.APP_CONFIG.API_URL) || '').trim();
  if (!apiUrl || !/^https:\/\/script\.google\.com\//i.test(apiUrl)) {
    throw new Error('Falta configurar la URL /exec de Google Apps Script en config.js.');
  }

  const response = await fetch(apiUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: action,
      params: params || {}
    })
  });

  if (!response.ok) {
    throw new Error('Error HTTP ' + response.status + ' al conectar con Google Apps Script.');
  }

  const rawText = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    throw new Error(
      'Google Apps Script devolvió una respuesta no válida (no JSON). ' +
      'Verifica que la implementación esté activa con acceso "Cualquier persona".'
    );
  }

  if (parsed && parsed.ok === false) {
    throw new Error(parsed.error || parsed.mensaje || 'Error desconocido en el servidor.');
  }
  return parsed;
};
