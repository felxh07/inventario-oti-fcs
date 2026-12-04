/**
 * Aplicación Principal — Sistema de Inventario OTI (FCS - UNAC)
 * 7 Módulos integrados con IndexedDB + Escáner Full-HD + Anexo N° 01 UNAC
 */
(function () {
  const SESSION_KEY = 'oti_inv_session_v1';
  const PERSIST_SESSION_KEY = 'oti_inv_session_persist_v1';
  const TRAY_KEY = 'oti_inv_tray_v1';
  const DRAFT_KEY_PREFIX = 'oti_inv_draft_v1_';
  const OP_KEY = 'oti_inv_last_op_v1';

  const state = {
    password: '',
    operador: '',
    rememberSession: true,
    activeTab: 'verificar',
    verifSubTab: 'faltantes',
    invFilter: 'ALL',
    papFilter: 'PENDIENTE_FIRMA',
    dirTab: 'usuarios',
    tray: [], // [{ codigoSbn, estadoUnac }]
    papeletaFormDraft: {},
    ingresoCabeceraDraft: {},
    ingresoRows: [], // [{ uid, descripcionSbn, categoriaTi, isNewDesc, marca, modelo, serie, detalleTecnico, estadoUnac, codigoSbn }]
    verifOficinaDraft: '',
    activeFichaSbn: '',
    activeRegPapeleta: '',
    activeEditPapeleta: '',
    editPapItems: [],
    userModalCallback: null,
    scanner: null,
    scannerMode: null, // 'VERIF' | 'FICHA' | 'TRAY' | 'SINGLE_INPUT'
    scannerTargetCallback: null,
    flushTimer: null,
    draftPushTimer: null,
    draftPushing: false,
    draftPulling: false,
    syncing: false,
    operadoresActivos: [],
    draftMeta: {
      ambTs: 0, ambDevice: '',
      papTs: 0, papDevice: '',
      ingTs: 0, ingDevice: '',
      pendingAmb: false, pendingPap: false, pendingIng: false,
      forceAmb: false, forcePap: false, forceIng: false,
      cloudStatus: 'idle',
      lastCloudPullAt: 0
    }
  };

  /* ==================== UTILIDADES ==================== */
  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function norm(v) { return String(v || '').trim().toUpperCase(); }

  function normOperador(v) {
    return String(v || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  function getDeviceLabel() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Celular Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
    if (/Mobile/i.test(ua)) return 'Celular';
    return 'PC / Escritorio';
  }

  function formatTimeShort(tsMs) {
    if (!tsMs) return '';
    try {
      const d = new Date(tsMs);
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) { return ''; }
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function nowDateTime() {
    const d = new Date();
    return todayIso() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0') + ':' +
      String(d.getSeconds()).padStart(2, '0');
  }

  function toast(msg, type) {
    const c = $('toastContainer');
    const div = document.createElement('div');
    div.className = 'toast ' + (type || 'info');
    div.textContent = msg;
    c.appendChild(div);
    setTimeout(function () { div.remove(); }, 3400);
  }

  function setLoading(show, text) {
    $('loadingText').textContent = text || 'Procesando...';
    $('loadingOverlay').classList.toggle('hidden', !show);
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve('');
      if (file.size > 15 * 1024 * 1024) {
        return reject(new Error('El archivo supera 15 MB. Comprímelo antes de subir.'));
      }
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('No se pudo leer el archivo seleccionado.')); };
      reader.readAsDataURL(file);
    });
  }

  function buildDetalleAnexo(b) {
    const p = [];
    if (b.marca) p.push('M:' + b.marca);
    if (b.modelo) p.push('Mod:' + b.modelo);
    if (b.serie) p.push('S/N:' + b.serie);
    if (b.detalleTecnico) p.push(b.detalleTecnico);
    return p.join(' / ');
  }

  function findUserByName(name) {
    const k = norm(name);
    if (!k) return null;
    return InventoryDB.cache.usuarios.find(function (u) { return norm(u.apellidosNombres) === k; }) || null;
  }

  function getDraftStorageKey() {
    return DRAFT_KEY_PREFIX + (normOperador(state.operador) || 'DEFAULT');
  }

  function capturePapeletaFormFromDom() {
    state.papeletaFormDraft = {
      fechaEmision: $('papFecha') ? $('papFecha').value : '',
      tipo: $('papTipo') ? $('papTipo').value : 'DESPLAZAMIENTO INTERNO',
      motivo: $('papMotivo') ? $('papMotivo').value : 'REASIGNACION',
      docAutoriza: $('papDocAutoriza') ? $('papDocAutoriza').value : '',
      observacion: $('papObservacion') ? $('papObservacion').value : '',
      usuarioDestino: $('papDestinoSelect') ? $('papDestinoSelect').value : '',
      dniDestino: $('papDestDni') ? $('papDestDni').value : '',
      direccionDestino: $('papDestDir') ? $('papDestDir').value : '',
      oficinaDestino: $('papDestOfi') ? $('papDestOfi').value : '',
      sedeDestino: $('papDestSede') ? $('papDestSede').value : '',
      splitByCat: $('papSplitByCat') ? Boolean($('papSplitByCat').checked) : false
    };
    return state.papeletaFormDraft;
  }

  function applyPapeletaFormToDom(form) {
    if (!form || typeof form !== 'object') return;
    state.papeletaFormDraft = Object.assign({}, form);
    if (form.fechaEmision && $('papFecha')) $('papFecha').value = form.fechaEmision;
    if (form.tipo && $('papTipo')) $('papTipo').value = form.tipo;
    if (form.motivo && $('papMotivo')) $('papMotivo').value = form.motivo;
    if ($('papDocAutoriza')) $('papDocAutoriza').value = form.docAutoriza || '';
    if ($('papObservacion')) $('papObservacion').value = form.observacion || '';
    if ($('papDestinoSelect') && form.usuarioDestino !== undefined) $('papDestinoSelect').value = form.usuarioDestino || '';
    if ($('papDestDni')) $('papDestDni').value = form.dniDestino || '';
    if ($('papDestDir')) $('papDestDir').value = form.direccionDestino || '';
    if ($('papDestOfi')) $('papDestOfi').value = form.oficinaDestino || '';
    if ($('papDestSede') && form.sedeDestino) $('papDestSede').value = form.sedeDestino;
    if ($('papSplitByCat')) $('papSplitByCat').checked = Boolean(form.splitByCat);
  }

  function captureIngresoCabeceraFromDom() {
    state.ingresoCabeceraDraft = {
      fechaIngreso: $('ingFecha') ? $('ingFecha').value : '',
      proveedor: $('ingProveedor') ? $('ingProveedor').value : '',
      nroOrdenCompra: $('ingOrdenCompra') ? $('ingOrdenCompra').value : '',
      nroExpedienteSgd: $('ingExpedienteSgd') ? $('ingExpedienteSgd').value : '',
      usuarioCargo: $('ingUsuarioSelect') ? $('ingUsuarioSelect').value : '',
      oficinaInicial: $('ingOficinaSelect') ? $('ingOficinaSelect').value : '',
      observacion: $('ingObservacion') ? $('ingObservacion').value : ''
    };
    return state.ingresoCabeceraDraft;
  }

  function applyIngresoCabeceraToDom(cab) {
    if (!cab || typeof cab !== 'object') return;
    state.ingresoCabeceraDraft = Object.assign({}, cab);
    if ($('ingFecha') && cab.fechaIngreso) $('ingFecha').value = cab.fechaIngreso;
    if ($('ingProveedor')) $('ingProveedor').value = cab.proveedor || '';
    if ($('ingOrdenCompra')) $('ingOrdenCompra').value = cab.nroOrdenCompra || '';
    if ($('ingExpedienteSgd')) $('ingExpedienteSgd').value = cab.nroExpedienteSgd || '';
    if ($('ingUsuarioSelect') && cab.usuarioCargo !== undefined) $('ingUsuarioSelect').value = cab.usuarioCargo || '';
    if ($('ingOficinaSelect') && cab.oficinaInicial !== undefined) $('ingOficinaSelect').value = cab.oficinaInicial || '';
    if ($('ingObservacion')) $('ingObservacion').value = cab.observacion || '';
  }

  function applyVerifOficinaToDom(oficina) {
    state.verifOficinaDraft = oficina || '';
    if ($('verifOficinaSelect')) $('verifOficinaSelect').value = state.verifOficinaDraft;
    if ($('verifOficinaSearch')) $('verifOficinaSearch').value = state.verifOficinaDraft;
    if ($('btnClearVerifOfi')) $('btnClearVerifOfi').classList.toggle('hidden', !state.verifOficinaDraft);
  }

  function saveLocalDraftStorage() {
    const opKey = normOperador(state.operador) || 'DEFAULT';
    const doc = {
      operadorKey: opKey,
      operadorNombre: state.operador || '',
      ambienteVerificacion: {
        oficina: state.verifOficinaDraft || '',
        updatedAtMs: state.draftMeta.ambTs || 0,
        dispositivo: state.draftMeta.ambDevice || ''
      },
      bandejaPapeleta: {
        items: state.tray || [],
        form: state.papeletaFormDraft || {},
        updatedAtMs: state.draftMeta.papTs || 0,
        dispositivo: state.draftMeta.papDevice || ''
      },
      borradorIngreso: {
        cabecera: state.ingresoCabeceraDraft || {},
        rows: state.ingresoRows || [],
        updatedAtMs: state.draftMeta.ingTs || 0,
        dispositivo: state.draftMeta.ingDevice || ''
      },
      pending: {
        amb: Boolean(state.draftMeta.pendingAmb),
        pap: Boolean(state.draftMeta.pendingPap),
        ing: Boolean(state.draftMeta.pendingIng)
      }
    };
    InventoryDB.saveBorrador(doc).catch(function () {});
    updateBadges();
    updateCloudDraftBars();
  }

  async function loadLocalDraftStorage() {
    const opKey = normOperador(state.operador) || 'DEFAULT';
    let loaded = null;
    try {
      loaded = await InventoryDB.getBorrador(opKey);
    } catch (e) { loaded = null; }

    // Migración única y silenciosa si existía un borrador previo en localStorage (v1.2 / v1.3)
    if (!loaded) {
      try {
        const rawLegacyDraft = localStorage.getItem(getDraftStorageKey());
        if (rawLegacyDraft) {
          loaded = JSON.parse(rawLegacyDraft);
          localStorage.removeItem(getDraftStorageKey());
        } else {
          const legacyTray = localStorage.getItem(TRAY_KEY);
          if (legacyTray) {
            const arr = JSON.parse(legacyTray);
            if (Array.isArray(arr) && arr.length) {
              loaded = {
                bandejaPapeleta: { items: arr, form: {}, updatedAtMs: Date.now(), dispositivo: getDeviceLabel() },
                pending: { pap: true }
              };
            }
            localStorage.removeItem(TRAY_KEY);
          }
        }
      } catch (e) {}
    }

    if (loaded && typeof loaded === 'object') {
      const amb = loaded.ambienteVerificacion || {};
      const pap = loaded.bandejaPapeleta || {};
      const ing = loaded.borradorIngreso || {};
      const pend = loaded.pending || {};

      state.verifOficinaDraft = amb.oficina || '';
      state.draftMeta.ambTs = parseInt(amb.updatedAtMs, 10) || 0;
      state.draftMeta.ambDevice = amb.dispositivo || '';

      state.tray = Array.isArray(pap.items) ? pap.items : [];
      state.papeletaFormDraft = (pap.form && typeof pap.form === 'object') ? pap.form : {};
      state.draftMeta.papTs = parseInt(pap.updatedAtMs, 10) || 0;
      state.draftMeta.papDevice = pap.dispositivo || '';

      state.ingresoCabeceraDraft = (ing.cabecera && typeof ing.cabecera === 'object') ? ing.cabecera : {};
      state.ingresoRows = Array.isArray(ing.rows) && ing.rows.length ? ing.rows : [];
      state.draftMeta.ingTs = parseInt(ing.updatedAtMs, 10) || 0;
      state.draftMeta.ingDevice = ing.dispositivo || '';

      state.draftMeta.pendingAmb = Boolean(pend.amb);
      state.draftMeta.pendingPap = Boolean(pend.pap);
      state.draftMeta.pendingIng = Boolean(pend.ing);
      saveLocalDraftStorage();
    } else {
      state.tray = [];
      state.papeletaFormDraft = {};
      state.ingresoCabeceraDraft = {};
      state.ingresoRows = [];
      state.verifOficinaDraft = '';
      state.draftMeta.ambTs = 0;
      state.draftMeta.papTs = 0;
      state.draftMeta.ingTs = 0;
      state.draftMeta.pendingAmb = false;
      state.draftMeta.pendingPap = false;
      state.draftMeta.pendingIng = false;
    }

    applyVerifOficinaToDom(state.verifOficinaDraft);
    applyPapeletaFormToDom(state.papeletaFormDraft);
    applyIngresoCabeceraToDom(state.ingresoCabeceraDraft);
    updateBadges();
    updateCloudDraftBars();
  }

  function saveTrayStorage(forceCloud) {
    capturePapeletaFormFromDom();
    markDraftDirty('pap', Boolean(forceCloud));
  }

  function markDraftDirty(section, forceCloud) {
    const now = Date.now();
    const disp = getDeviceLabel();
    if (section === 'amb') {
      state.draftMeta.ambTs = now;
      state.draftMeta.ambDevice = disp;
      state.draftMeta.pendingAmb = true;
      if (forceCloud) state.draftMeta.forceAmb = true;
    } else if (section === 'pap') {
      state.draftMeta.papTs = now;
      state.draftMeta.papDevice = disp;
      state.draftMeta.pendingPap = true;
      if (forceCloud) state.draftMeta.forcePap = true;
    } else if (section === 'ing') {
      state.draftMeta.ingTs = now;
      state.draftMeta.ingDevice = disp;
      state.draftMeta.pendingIng = true;
      if (forceCloud) state.draftMeta.forceIng = true;
    }
    state.draftMeta.cloudStatus = navigator.onLine ? 'saving' : 'offline';
    saveLocalDraftStorage();
    scheduleDraftPush(forceCloud ? 80 : 900);
  }

  function updateCloudDraftBars() {
    const st = state.draftMeta.cloudStatus;
    const papBar = $('trayCloudBar');
    const papLbl = $('trayCloudStatus');
    const ingBar = $('ingCloudBar');
    const ingLbl = $('ingCloudStatus');

    const opName = state.operador || 'Operador';
    if (papBar && papLbl) {
      papBar.classList.remove('saving', 'synced');
      if (state.draftMeta.pendingPap && !navigator.onLine) {
        papBar.classList.add('saving');
        papLbl.textContent = '📴 Sin red: ' + state.tray.length + ' bien(es) guardados en IndexedDB (se subirán al volver la red).';
      } else if (state.draftMeta.pendingPap || st === 'saving') {
        papBar.classList.add('saving');
        papLbl.textContent = '⏳ Guardando bandeja de ' + opName + ' en la nube...';
      } else if (state.draftMeta.papTs > 0) {
        papBar.classList.add('synced');
        papLbl.textContent = '☁️ Sesión sincronizada (' + opName + ') · ' + state.tray.length + ' bien(es) · Último cambio: ' +
          (state.draftMeta.papDevice || 'Nube') + (state.draftMeta.papTs ? ' (' + formatTimeShort(state.draftMeta.papTs) + ')' : '');
      } else {
        papLbl.textContent = '☁️ Bandeja sincronizada para ' + opName + ' (escanea en celular → imprime en PC).';
      }
    }

    if (ingBar && ingLbl) {
      ingBar.classList.remove('saving', 'synced');
      const validRows = state.ingresoRows.filter(function (r) { return r && (r.descripcionSbn || r.serie || r.marca); }).length;
      if (state.draftMeta.pendingIng && !navigator.onLine) {
        ingBar.classList.add('saving');
        ingLbl.textContent = '📴 Sin red: borrador guardado en IndexedDB (' + validRows + ' bien(es)).';
      } else if (state.draftMeta.pendingIng || st === 'saving') {
        ingBar.classList.add('saving');
        ingLbl.textContent = '⏳ Guardando borrador de ingreso de ' + opName + ' en la nube...';
      } else if (state.draftMeta.ingTs > 0) {
        ingBar.classList.add('synced');
        ingLbl.textContent = '☁️ Borrador sincronizado (' + opName + ') · ' + validRows + ' bien(es) · Último cambio: ' +
          (state.draftMeta.ingDevice || 'Nube') + (state.draftMeta.ingTs ? ' (' + formatTimeShort(state.draftMeta.ingTs) + ')' : '');
      } else {
        ingLbl.textContent = '☁️ Borrador sincronizado para ' + opName + ' (escanea series en celular → adjunta PDF en PC).';
      }
    }
  }

  function scheduleDraftPush(delayMs) {
    clearTimeout(state.draftPushTimer);
    state.draftPushTimer = setTimeout(function () { pushCloudDraft(true); }, delayMs || 900);
  }

  async function pushCloudDraft(silent) {
    if (state.draftPushing || !state.password || !state.operador) return;
    const anyPending = state.draftMeta.pendingAmb || state.draftMeta.pendingPap || state.draftMeta.pendingIng;
    if (!anyPending) return;
    if (!navigator.onLine) {
      state.draftMeta.cloudStatus = 'offline';
      updateCloudDraftBars();
      return;
    }

    state.draftPushing = true;
    state.draftMeta.cloudStatus = 'saving';
    updateCloudDraftBars();

    const snapAmbTs = state.draftMeta.ambTs;
    const snapPapTs = state.draftMeta.papTs;
    const snapIngTs = state.draftMeta.ingTs;

    const datos = { tabActiva: state.activeTab };
    if (state.draftMeta.pendingAmb) {
      datos.ambienteVerificacion = {
        oficina: state.verifOficinaDraft || '',
        updatedAtMs: snapAmbTs || Date.now(),
        forzar: Boolean(state.draftMeta.forceAmb)
      };
    }
    if (state.draftMeta.pendingPap) {
      datos.bandejaPapeleta = {
        items: state.tray || [],
        form: state.papeletaFormDraft || {},
        updatedAtMs: snapPapTs || Date.now(),
        forzar: Boolean(state.draftMeta.forcePap)
      };
    }
    if (state.draftMeta.pendingIng) {
      datos.borradorIngreso = {
        cabecera: state.ingresoCabeceraDraft || {},
        rows: state.ingresoRows || [],
        updatedAtMs: snapIngTs || Date.now(),
        forzar: Boolean(state.draftMeta.forceIng)
      };
    }

    try {
      const res = await window.callApi('guardarBorradorOperador', {
        password: state.password,
        operador: state.operador,
        dispositivo: getDeviceLabel(),
        datos: datos
      });
      if (state.draftMeta.ambTs === snapAmbTs) { state.draftMeta.pendingAmb = false; state.draftMeta.forceAmb = false; }
      if (state.draftMeta.papTs === snapPapTs) { state.draftMeta.pendingPap = false; state.draftMeta.forcePap = false; }
      if (state.draftMeta.ingTs === snapIngTs) { state.draftMeta.pendingIng = false; state.draftMeta.forceIng = false; }
      state.draftMeta.cloudStatus = 'synced';
      state.draftMeta.lastCloudPullAt = Date.now();
      if (res && res.borrador) {
        applyCloudDraft(res.borrador, false);
      } else {
        saveLocalDraftStorage();
      }
    } catch (err) {
      state.draftMeta.cloudStatus = 'error';
      updateCloudDraftBars();
      if (!silent) toast('No se pudo subir borrador a la nube: ' + err.message, 'warn');
    } finally {
      state.draftPushing = false;
      // Si hubo ediciones mientras subía, programar nuevo envío
      if (state.draftMeta.pendingAmb || state.draftMeta.pendingPap || state.draftMeta.pendingIng) {
        scheduleDraftPush(900);
      }
    }
  }

  function applyCloudDraft(borrador, notifyUser) {
    if (!borrador || typeof borrador !== 'object') return false;
    let changedAny = false;
    const changesMsg = [];

    // 1. Ambiente de Verificación
    const cAmb = borrador.ambienteVerificacion || {};
    const cAmbTs = parseInt(cAmb.updatedAtMs, 10) || 0;
    if (cAmbTs > (state.draftMeta.ambTs || 0) && !state.draftMeta.pendingAmb) {
      state.draftMeta.ambTs = cAmbTs;
      state.draftMeta.ambDevice = cAmb.dispositivo || borrador.dispositivo || '';
      applyVerifOficinaToDom(cAmb.oficina || '');
      changedAny = true;
      if (cAmb.oficina) changesMsg.push('Ambiente: ' + cAmb.oficina);
    }

    // 2. Bandeja de Papeleta
    const cPap = borrador.bandejaPapeleta || {};
    const cPapTs = parseInt(cPap.updatedAtMs, 10) || 0;
    if (cPapTs > (state.draftMeta.papTs || 0) && !state.draftMeta.pendingPap) {
      const prevCount = state.tray.length;
      state.tray = Array.isArray(cPap.items) ? cPap.items : [];
      state.draftMeta.papTs = cPapTs;
      state.draftMeta.papDevice = cPap.dispositivo || borrador.dispositivo || '';
      applyPapeletaFormToDom(cPap.form || {});
      changedAny = true;
      if (state.tray.length !== prevCount || state.tray.length > 0) {
        changesMsg.push('Papeleta: ' + state.tray.length + ' bien(es)');
      }
    }

    // 3. Borrador de Ingreso de Bienes
    const cIng = borrador.borradorIngreso || {};
    const cIngTs = parseInt(cIng.updatedAtMs, 10) || 0;
    if (cIngTs > (state.draftMeta.ingTs || 0) && !state.draftMeta.pendingIng) {
      state.ingresoRows = (Array.isArray(cIng.rows) && cIng.rows.length) ? cIng.rows : [createEmptyIngresoRow()];
      state.draftMeta.ingTs = cIngTs;
      state.draftMeta.ingDevice = cIng.dispositivo || borrador.dispositivo || '';
      applyIngresoCabeceraToDom(cIng.cabecera || {});
      changedAny = true;
      const validRows = state.ingresoRows.filter(function (r) { return r && (r.descripcionSbn || r.serie || r.marca); }).length;
      if (validRows > 0) changesMsg.push('Ingresos: ' + validRows + ' bien(es)');
    }

    if (changedAny) {
      state.draftMeta.cloudStatus = 'synced';
      saveLocalDraftStorage();
      if (state.activeTab === 'verificar') renderVerifRoom();
      if (state.activeTab === 'armar') renderTrayAndPreview();
      if (state.activeTab === 'ingresos') renderIngresoRows();
      if ((notifyUser || (borrador.dispositivo && borrador.dispositivo !== getDeviceLabel())) && changesMsg.length) {
        const origen = borrador.dispositivo ? (' desde ' + borrador.dispositivo) : '';
        toast('☁️ Sesión actualizada' + origen + ': ' + changesMsg.join(' · '), 'ok');
      }
    } else {
      state.draftMeta.cloudStatus = 'synced';
      updateCloudDraftBars();
    }
    return changedAny;
  }

  async function pullCloudSession(manual) {
    if (state.draftPulling || !state.password || !state.operador) return;
    if (!navigator.onLine) {
      if (manual) toast('Sin conexión a internet.', 'warn');
      return;
    }
    state.draftPulling = true;
    try {
      // Subir primero cualquier cambio local pendiente
      await pushCloudDraft(true);

      const res = await window.callApi('obtenerBorradorOperador', {
        password: state.password,
        operador: state.operador
      });
      state.draftMeta.lastCloudPullAt = Date.now();
      if (Array.isArray(res.operadoresActivos)) state.operadoresActivos = res.operadoresActivos;

      const changed = applyCloudDraft(res.borrador, true);

      // Si cambió Version_Catalogo en Sheets (ej. verificaciones hechas desde el celular), sincronizar snapshot
      const verRemota = parseInt(res.versionCatalogo, 10) || 0;
      const verLocal = InventoryDB.cache.config.versionCatalogo || 0;
      if (verRemota > verLocal) {
        await syncWithServer(false);
      } else if (manual && !changed) {
        toast('Tu sesión (' + state.operador + ') ya está al día con la nube.', 'info');
      }
    } catch (err) {
      if (manual) toast('Error al consultar la nube: ' + err.message, 'err');
    } finally {
      state.draftPulling = false;
    }
  }

  /* ==================== SESIÓN Y SINCRONIZACIÓN ==================== */
  async function syncWithServer(forzar) {
    if (state.syncing || !state.password) return;
    if (!navigator.onLine) {
      updateSyncPill();
      return;
    }
    state.syncing = true;
    updateSyncPill('Sincronizando...');
    try {
      // Guardar versión ANTES de subir cola local para no perder cambios hechos desde otro dispositivo
      const verAntesDeFlush = InventoryDB.cache.config.versionCatalogo || 0;

      // 1. Subir primero cola offline de verificaciones y borradores locales pendientes
      await flushOfflineQueue(true);
      await pushCloudDraft(true);

      // 2. Descargar snapshot + borrador del operador (Celular <-> PC)
      const snap = await window.callApi('obtenerSnapshotCompleto', {
        password: state.password,
        operador: state.operador,
        versionCliente: verAntesDeFlush,
        forzar: Boolean(forzar)
      });
      await InventoryDB.saveSnapshot(snap);
      if (Array.isArray(snap.operadoresActivos)) state.operadoresActivos = snap.operadoresActivos;
      state.draftMeta.lastCloudPullAt = Date.now();
      if (snap.borradorOperador) {
        applyCloudDraft(snap.borradorOperador, Boolean(forzar));
      }
      refreshAllViews();
      if (forzar) toast('Sincronizado (' + InventoryDB.cache.bienes.length + ' bienes + sesión en la nube).', 'ok');
    } catch (err) {
      toast('Error sincronizando: ' + err.message, 'err');
    } finally {
      state.syncing = false;
      updateSyncPill();
    }
  }

  async function flushOfflineQueue(silent) {
    const q = InventoryDB.cache.colaSync.slice();
    if (!q.length || !navigator.onLine || !state.password) return;
    try {
      const res = await window.callApi('registrarVerificacionesLote', {
        password: state.password,
        operador: state.operador,
        verificaciones: q
      });
      const ids = q.map(function (x) { return x.localId; });
      await InventoryDB.clearSyncQueueIds(ids);
      if (res && res.versionCatalogo) {
        InventoryDB.cache.config.versionCatalogo = res.versionCatalogo;
      }
      if (!silent) toast('Se subieron ' + ids.length + ' verificaciones a Sheets.', 'ok');
      updateSyncPill();
    } catch (err) {
      if (!silent) toast('Pendiente de red: ' + err.message, 'warn');
    }
  }

  function scheduleQueueFlush() {
    clearTimeout(state.flushTimer);
    state.flushTimer = setTimeout(function () { flushOfflineQueue(true); }, 2500);
  }

  function updateSyncPill(customLabel) {
    const pill = $('btnSyncTop');
    const dot = $('syncDot');
    const lbl = $('syncLabel');
    const qLen = InventoryDB.cache.colaSync.length;
    pill.classList.remove('has-queue', 'offline');
    dot.className = 'status-dot';

    if (customLabel) {
      dot.classList.add('busy');
      lbl.textContent = customLabel;
      return;
    }
    if (!navigator.onLine) {
      pill.classList.add('offline');
      dot.classList.add('error');
      lbl.textContent = 'Sin red' + (qLen ? ' (' + qLen + ' cola)' : '');
      return;
    }
    if (qLen > 0) {
      pill.classList.add('has-queue');
      dot.classList.add('busy');
      lbl.textContent = 'Subir (' + qLen + ')';
      return;
    }
    lbl.textContent = 'IDB v' + (InventoryDB.cache.config.versionCatalogo || 1) + ' (' + InventoryDB.cache.bienes.length + ')';
  }

  function updateBadges() {
    const trayCount = state.tray.length;
    const bTray = $('badgeTray');
    bTray.textContent = trayCount;
    bTray.classList.toggle('hidden', trayCount === 0);

    const pendPap = InventoryDB.cache.papeletas.filter(function (p) { return p.estadoPapeleta === 'PENDIENTE_FIRMA'; }).length;
    const bPap = $('badgePendPap');
    bPap.textContent = pendPap;
    bPap.classList.toggle('hidden', pendPap === 0);
    $('cntPapPend').textContent = pendPap;
  }

  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('#mainNav .nav-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach(function (sec) {
      sec.classList.toggle('hidden', sec.id !== ('tab-' + tabId));
    });
    if (tabId === 'verificar') renderVerifRoom();
    if (tabId === 'inventario') renderInventarioList();
    if (tabId === 'ingresos') renderIngresosView();
    if (tabId === 'armar') renderTrayAndPreview();
    if (tabId === 'papeletas') renderPapeletasList();
    if (tabId === 'directorio') renderDirectorio();
    if (tabId === 'resumen') renderDashboard();

    // Al entrar a módulos de trabajo colaborativo Celular <-> PC, comprobar novedades si pasaron >10s
    if ((tabId === 'armar' || tabId === 'ingresos' || tabId === 'verificar') && navigator.onLine && state.password) {
      if (Date.now() - (state.draftMeta.lastCloudPullAt || 0) > 10000) {
        pullCloudSession(false);
      }
    }
  }

  function refreshAllViews() {
    $('topbarSub').textContent = 'Operador: ' + state.operador + ' · Campaña ' + (InventoryDB.cache.config.campanaActiva || 'INV-2026');
    populateSelectors();
    updateBadges();
    updateSyncPill();
    switchTab(state.activeTab);
  }

  function populateSelectors() {
    // Datalist marcas
    $('datalistMarcas').innerHTML = InventoryDB.cache.marcasUnicas
      .map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join('');

    // Oficinas
    const ubis = InventoryDB.cache.ubicaciones.slice().sort(function (a, b) {
      return (a.oficina || '').localeCompare(b.oficina || '');
    });
    const ofiOpts = '<option value="">-- Seleccione oficina / ambiente --</option>' +
      ubis.map(function (u) {
        return '<option value="' + esc(u.oficina) + '" data-sub="' + esc(u.subArea) + '">' +
          esc(u.oficina) + ' (' + esc(u.subArea) + ')</option>';
      }).join('');

    const curIngOfi = $('ingOficinaSelect').value || (state.ingresoCabeceraDraft && state.ingresoCabeceraDraft.oficinaInicial) || '';
    $('ingOficinaSelect').innerHTML = ofiOpts;
    if (curIngOfi) $('ingOficinaSelect').value = curIngOfi;

    // Usuarios
    const usrs = InventoryDB.cache.usuarios.slice().sort(function (a, b) {
      return (a.apellidosNombres || '').localeCompare(b.apellidosNombres || '');
    });
    const usrOpts = '<option value="">-- Seleccione usuario --</option>' +
      usrs.map(function (u) {
        return '<option value="' + esc(u.apellidosNombres) + '">' +
          esc(u.apellidosNombres) + (u.dni ? ' · DNI ' + esc(u.dni) : '') + '</option>';
      }).join('');

    const curIngUsr = $('ingUsuarioSelect').value || (state.ingresoCabeceraDraft && state.ingresoCabeceraDraft.usuarioCargo) || '';
    $('ingUsuarioSelect').innerHTML = usrOpts;
    if (curIngUsr) $('ingUsuarioSelect').value = curIngUsr;

    const curDest = $('papDestinoSelect').value || (state.papeletaFormDraft && state.papeletaFormDraft.usuarioDestino) || '';
    $('papDestinoSelect').innerHTML = usrOpts;
    if (curDest) $('papDestinoSelect').value = curDest;

    if ($('epDestSelect')) {
      const curEpDest = $('epDestSelect').value;
      $('epDestSelect').innerHTML = usrOpts;
      if (curEpDest) $('epDestSelect').value = curEpDest;
    }
  }

  /* ==================== ESCÁNER MODAL UNIVERSAL ==================== */
  function openScanner(mode, title, singleCallback) {
    state.scannerMode = mode;
    state.scannerTargetCallback = singleCallback || null;
    $('scannerModalTitle').textContent = title || 'Escáner HD';
    $('scannerLiveFeedback').classList.add('hidden');
    $('scannerLiveFeedback').innerHTML = '';
    $('scannerModal').classList.remove('hidden');

    if (!state.scanner) {
      state.scanner = BarcodeEngine.createScanner({
        videoEl: $('nativeVideo'),
        readerId: 'reader',
        guideEl: $('nativeGuide'),
        statusEl: $('scanStatusText'),
        dotEl: $('scanDot'),
        btnLens: $('btnSwitchLens'),
        btnTorch: $('btnTorch'),
        onCode: handleScannedCode,
        onError: function (msg) { toast(msg, 'err'); }
      });
    }
    state.scanner.resetCooldown();
    state.scanner.start();
  }

  async function closeScanner() {
    $('scannerModal').classList.add('hidden');
    if (state.scanner) await state.scanner.stop();
    state.scannerMode = null;
    state.scannerTargetCallback = null;
  }

  function handleScannedCode(rawCode) {
    const mode = state.scannerMode;
    if (mode === 'SINGLE_INPUT') {
      BarcodeEngine.feedback('ok');
      const cb = state.scannerTargetCallback;
      closeScanner();
      if (cb) cb(rawCode);
      return;
    }
    if (mode === 'FICHA') {
      const found = InventoryDB.findBienByCode(rawCode);
      if (found) {
        BarcodeEngine.feedback('ok');
        closeScanner();
        openFichaModal(found.bien.codigoSbn);
      } else {
        BarcodeEngine.feedback('err');
        showScannerBanner('err', 'NO ENCONTRADO', 'Código "' + rawCode + '" no existe en los ' + InventoryDB.cache.bienes.length + ' bienes.');
      }
      return;
    }
    if (mode === 'VERIF') {
      const res = processVerificationScan(rawCode);
      showScannerBanner(res.tone, res.badge, res.detailHtml, true);
      return;
    }
    if (mode === 'TRAY') {
      const res = addCodeToTray(rawCode);
      showScannerBanner(res.tone, res.badge, res.detailHtml, true);
    }
  }

  function showScannerBanner(tone, badge, detailHtml, allowHtml) {
    const el = $('scannerLiveFeedback');
    el.className = 'scan-feedback-card ' + tone;
    el.innerHTML = '<div style="font-size:0.74rem;font-weight:900;letter-spacing:0.06em;opacity:0.9;">' + esc(badge) + '</div>' +
      '<div style="font-size:0.88rem;margin-top:3px;">' + (allowHtml ? detailHtml : esc(detailHtml)) + '</div>';
    el.classList.remove('hidden');
  }

  /* ==================== MÓDULO 1: VERIFICACIÓN POR AMBIENTE ==================== */
  function processVerificationScan(rawCode) {
    const ofiActual = $('verifOficinaSelect').value;
    if (!ofiActual) {
      BarcodeEngine.feedback('warn');
      toast('Primero selecciona la oficina donde estás verificando.', 'warn');
      return { tone: 'warn', badge: 'FALTA OFICINA', detailHtml: 'Selecciona primero el ambiente actual.' };
    }

    const found = InventoryDB.findBienByCode(rawCode);
    const fechaHora = nowDateTime();
    const campana = InventoryDB.cache.config.campanaActiva || 'INV-2026';

    if (!found) {
      BarcodeEngine.feedback('err');
      const rec = {
        fechaHora: fechaHora, campana: campana, codigoSbn: rawCode.trim(),
        descripcionSbn: 'NO REGISTRADO EN PADRÓN OTI', oficinaEsperada: '',
        oficinaEncontrada: ofiActual, usuarioEsperado: '',
        resultado: 'NO_ENCONTRADO', operador: state.operador, observacion: ''
      };
      InventoryDB.addToSyncQueue(rec).then(function () { updateSyncPill(); scheduleQueueFlush(); });
      InventoryDB.cache.verificaciones.push(Object.assign({ idVerif: 'LOC-' + Date.now() }, rec));
      renderVerifFeedback('err', 'NO ENCONTRADO EN PADRÓN OTI', 'Código: <strong>' + esc(rawCode) + '</strong> — Registrado como hallazgo.');
      renderVerifRoom();
      return { tone: 'err', badge: 'NO ENCONTRADO', detailHtml: 'Código <strong>' + esc(rawCode) + '</strong> no figura en los ' + InventoryDB.cache.bienes.length + ' bienes OTI.' };
    }

    const b = found.bien;
    const esConforme = norm(b.oficina) === norm(ofiActual);
    const resultado = esConforme ? 'CONFORME' : 'DESPLAZADO';
    BarcodeEngine.feedback(esConforme ? 'ok' : 'warn');

    // Actualizar solo estado de verificación local (NUNCA Usuario_Final ni Oficina patrimonial)
    b.verificacion = 'Verificado';
    b.ubicacionFisicaReal = ofiActual;
    b.ultimaVerificacion = fechaHora;
    InventoryDB.updateLocalBien(b);

    const rec = {
      fechaHora: fechaHora, campana: campana, codigoSbn: b.codigoSbn,
      descripcionSbn: b.descripcionSbn, oficinaEsperada: b.oficina,
      oficinaEncontrada: ofiActual, usuarioEsperado: b.usuarioFinal,
      resultado: resultado, operador: state.operador, observacion: ''
    };
    InventoryDB.addToSyncQueue(rec).then(function () { updateSyncPill(); scheduleQueueFlush(); });
    InventoryDB.cache.verificaciones.push(Object.assign({ idVerif: 'LOC-' + Date.now() }, rec));

    const detailHtml =
      '<strong>' + esc(b.codigoSbn) + '</strong> · ' + esc(b.descripcionSbn) +
      '<br><span style="opacity:0.92;">' + esc(b.marca || '-') + ' ' + esc(b.modelo || '') +
      ' · Resp: ' + esc(b.usuarioFinal || '-') + '</span>' +
      (esConforme
        ? '<br>Ubicación correcta en <strong>' + esc(ofiActual) + '</strong>.'
        : '<br>Figura en: <strong>' + esc(b.oficina) + '</strong> (encontrado en ' + esc(ofiActual) + ').');

    const extraBtns =
      '<div class="asset-actions" style="margin-top:8px;">' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="window._appOpenFicha(\'' + esc(b.codigoSbn) + '\')">Ver / Completar Ficha</button>' +
        (!esConforme ? '<button type="button" class="btn btn-primary btn-sm" onclick="window._appSendToTray(\'' + esc(b.codigoSbn) + '\')">+ Enviar a Papeleta</button>' : '') +
      '</div>';

    renderVerifFeedback(esConforme ? 'ok' : 'warn', esConforme ? 'CONFORME — UBICACIÓN CORRECTA' : 'DESPLAZADO DE OTRA OFICINA', detailHtml + extraBtns);
    renderVerifRoom();

    return { tone: esConforme ? 'ok' : 'warn', badge: esConforme ? 'CONFORME' : 'DESPLAZADO', detailHtml: detailHtml };
  }

  function renderVerifFeedback(tone, badge, html) {
    const el = $('verifLastFeedback');
    el.className = 'scan-feedback-card ' + tone;
    el.innerHTML = '<div style="font-size:0.75rem;font-weight:900;letter-spacing:0.06em;">' + esc(badge) + '</div><div style="margin-top:4px;font-size:0.88rem;">' + html + '</div>';
    el.classList.remove('hidden');
  }

  function renderVerifRoom() {
    const ofi = $('verifOficinaSelect').value;
    const container = $('verifListContainer');
    if (!ofi) {
      $('verifRoomTitle').textContent = 'Estado del Ambiente';
      $('verifRoomStats').textContent = 'Selecciona una oficina arriba para ver qué bienes deberían estar ahí.';
      $('cntFaltantes').textContent = '0';
      $('cntConformes').textContent = '0';
      $('cntDesplazados').textContent = '0';
      container.innerHTML = '<div class="alert alert-info">Elige un ambiente para comenzar a verificar.</div>';
      return;
    }

    const expected = InventoryDB.cache.bienes.filter(function (b) {
      return norm(b.oficina) === norm(ofi) && b.estadoOperativoOti !== 'Dado de Baja';
    });

    // Bienes verificados en esta oficina durante la campaña activa
    const verifs = InventoryDB.cache.verificaciones;
    const verifSetAqui = new Set();
    const desplazadosMap = Object.create(null);

    for (let i = 0; i < verifs.length; i++) {
      const v = verifs[i];
      if (norm(v.oficinaEncontrada) === norm(ofi)) {
        if (v.resultado === 'CONFORME') verifSetAqui.add(norm(v.codigoSbn));
        if (v.resultado === 'DESPLAZADO') desplazadosMap[norm(v.codigoSbn)] = v;
      }
    }

    const conformes = expected.filter(function (b) { return verifSetAqui.has(norm(b.codigoSbn)); });
    const faltantes = expected.filter(function (b) { return !verifSetAqui.has(norm(b.codigoSbn)); });
    const desplazados = Object.keys(desplazadosMap).map(function (k) { return desplazadosMap[k]; });

    $('verifRoomTitle').textContent = ofi;
    $('verifRoomStats').textContent = 'Esperados: ' + expected.length + ' · Verificados: ' + conformes.length + ' · Faltan ubicar: ' + faltantes.length;
    $('cntFaltantes').textContent = faltantes.length;
    $('cntConformes').textContent = conformes.length;
    $('cntDesplazados').textContent = desplazados.length;

    if (state.verifSubTab === 'desplazados') {
      if (!desplazados.length) {
        container.innerHTML = '<div class="alert alert-ok">No se han encontrado bienes desplazados en este ambiente.</div>';
        return;
      }
      container.innerHTML = desplazados.map(function (v) {
        return '<div class="asset-card st-warn">' +
          '<div class="asset-main">' +
            '<div class="asset-code">' + esc(v.codigoSbn) + '</div>' +
            '<div class="asset-desc">' + esc(v.descripcionSbn) + '</div>' +
            '<div class="asset-meta">Oficina esperada: <strong>' + esc(v.oficinaEsperada) + '</strong> · Resp: ' + esc(v.usuarioEsperado) + '</div>' +
          '</div>' +
          '<div class="asset-actions">' +
            '<button type="button" class="btn btn-warn btn-sm" onclick="window._appSendToTray(\'' + esc(v.codigoSbn) + '\')">+ Papeleta</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" onclick="window._appOpenFicha(\'' + esc(v.codigoSbn) + '\')">Ficha</button>' +
          '</div>' +
        '</div>';
      }).join('');
      return;
    }

    const list = state.verifSubTab === 'conformes' ? conformes : faltantes;
    if (!list.length) {
      container.innerHTML = state.verifSubTab === 'faltantes'
        ? '<div class="alert alert-ok">¡Excelente! Todos los bienes esperados en este ambiente fueron verificados.</div>'
        : '<div class="alert alert-info">Aún no se han escaneado bienes conformes en este ambiente.</div>';
      return;
    }

    container.innerHTML = list.map(function (b) {
      const cls = state.verifSubTab === 'conformes' ? 'st-ok' : 'st-err';
      return '<div class="asset-card clickable ' + cls + '" onclick="window._appOpenFicha(\'' + esc(b.codigoSbn) + '\')">' +
        '<div class="asset-main">' +
          '<div class="asset-code">' + esc(b.codigoSbn) + ' <span class="badge badge-muted">' + esc(b.estadoUnac || '?') + '</span></div>' +
          '<div class="asset-desc">' + esc(b.descripcionSbn) + '</div>' +
          '<div class="asset-meta">' + esc(b.marca || 'S/M') + ' · ' + esc(b.modelo || 'S/Mod') + ' · Serie: ' + esc(b.serie || 'S/S') + '<br>Resp: ' + esc(b.usuarioFinal) + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* ==================== MÓDULO 2: INVENTARIO Y FICHA SEGURA ==================== */
  function isIncompleteBien(b) {
    return !b.estadoUnac || !b.serie || String(b.serie).indexOf('||') !== -1 || /^(PEND-|i\d+)/i.test(b.codigoSbn);
  }

  function renderInventarioList() {
    const q = norm($('invSearchInput').value);
    const f = state.invFilter;
    const all = InventoryDB.cache.bienes;
    $('invTotalCount').textContent = all.length;

    const filtered = all.filter(function (b) {
      if (f === 'INCOMPLETOS' && !isIncompleteBien(b)) return false;
      if (f === 'POR_VERIFICAR' && b.verificacion !== 'Por verificar') return false;
      if (f === 'PROVISIONAL' && !/^(PEND-|i\d+)/i.test(b.codigoSbn)) return false;
      if (f === 'TRAMITE' && !b.nroPapeletaEnTramite) return false;
      if (f === 'NUEVOS' && b.origenRegistro !== 'Ingreso_Nuevo_OTI') return false;
      if (f === 'BAJA' && b.estadoOperativoOti !== 'Dado de Baja') return false;
      if (!q) return true;
      const hay = (b.codigoSbn + ' ' + b.codigoInterno + ' ' + b.descripcionSbn + ' ' + b.categoriaTi + ' ' +
        b.marca + ' ' + b.modelo + ' ' + b.serie + ' ' + b.usuarioFinal + ' ' + b.oficina).toUpperCase();
      return hay.indexOf(q) !== -1;
    });

    const maxShow = 80;
    $('invListCount').textContent = 'Mostrando ' + Math.min(filtered.length, maxShow) + ' de ' + filtered.length + ' bienes encontrados.';

    if (!filtered.length) {
      $('invListContainer').innerHTML = '<div class="alert alert-info">No se encontraron bienes con ese criterio.</div>';
      return;
    }

    $('invListContainer').innerHTML = filtered.slice(0, maxShow).map(function (b) {
      const badges = [];
      if (b.estadoUnac) badges.push('<span class="badge badge-info">' + esc(b.estadoUnac) + '</span>');
      else badges.push('<span class="badge badge-warn">Sin estado</span>');
      if (b.nroPapeletaEnTramite) badges.push('<span class="badge badge-warn">En ' + esc(b.nroPapeletaEnTramite) + '</span>');
      if (b.estadoOperativoOti === 'Dado de Baja') badges.push('<span class="badge badge-err">Baja</span>');
      if (b.urlDocIngreso) badges.push('<span class="badge badge-ok">PDF OC</span>');
      if (/^(PEND-|i\d+)/i.test(b.codigoSbn)) badges.push('<span class="badge badge-warn">Provisional</span>');

      return '<div class="asset-card clickable" onclick="window._appOpenFicha(\'' + esc(b.codigoSbn) + '\')">' +
        '<div class="asset-main">' +
          '<div class="asset-code">' + esc(b.codigoSbn) + ' ' + badges.join(' ') + '</div>' +
          '<div class="asset-desc">' + esc(b.descripcionSbn) + '</div>' +
          '<div class="asset-meta">' + esc(b.marca || '-') + ' · ' + esc(b.modelo || '-') + ' · Serie: ' + esc(b.serie || 'Sin serie') +
          '<br>Oficina: <strong>' + esc(b.oficina || '-') + '</strong> · Resp: ' + esc(b.usuarioFinal || '-') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function openFichaModal(codigoSbn) {
    const found = InventoryDB.findBienByCode(codigoSbn);
    if (!found) { toast('Bien no encontrado: ' + codigoSbn, 'err'); return; }
    const b = found.bien;
    state.activeFichaSbn = b.codigoSbn;

    $('fichaTitle').textContent = b.codigoSbn + ' — ' + b.descripcionSbn;
    $('fichaSubtitle').textContent = b.categoriaTi + (b.fechaRegistro ? ' · Reg: ' + b.fechaRegistro : '');

    // Alertas de calidad
    const alerts = [];
    if (!b.estadoUnac) alerts.push('Falta definir Estado UNAC (N/B/R/M/X/Y).');
    if (!b.serie) alerts.push('Falta número de serie.');
    if (String(b.serie || '').indexOf('||') !== -1) alerts.push('Doble serie detectada (||): verificar etiqueta física.');
    if (b.nroPapeletaEnTramite) alerts.push('Este bien está en trámite en la papeleta ' + b.nroPapeletaEnTramite + '.');
    $('fichaAlerts').innerHTML = alerts.length
      ? '<div class="alert alert-warn">' + alerts.map(esc).join('<br>') + '</div>' : '';

    // Enlace PDF Guía / Orden de Compra
    if (b.urlDocIngreso) {
      $('fichaPdfLink').href = b.urlDocIngreso;
      $('fichaPdfBox').classList.remove('hidden');
    } else {
      $('fichaPdfBox').classList.add('hidden');
    }

    // Regularización SBN provisional
    const esProv = /^(PEND-|i\d+)/i.test(b.codigoSbn);
    $('fichaProvisionalBox').classList.toggle('hidden', !esProv);
    $('fichaNuevoSbn').value = '';

    // Custodia bloqueada 🔒
    $('fichaUsuarioLock').textContent = b.usuarioFinal || '-';
    $('fichaOficinaLock').textContent = (b.oficina || '-') + (b.subArea ? ' (' + b.subArea + ')' : '');

    // Campos editables
    $('fichaMarca').value = b.marca || '';
    $('fichaModelo').value = b.modelo || '';
    $('fichaSerie').value = b.serie || '';
    $('fichaCodInt').value = b.codigoInterno || '';
    $('fichaEstadoUnac').value = b.estadoUnac || '';
    $('fichaEstadoOti').value = b.estadoOperativoOti || 'Operativo';
    $('fichaDetalle').value = b.detalleTecnico || '';
    $('fichaObs').value = b.observacion || '';

    $('fichaSerie').classList.toggle('warn-missing', !b.serie || String(b.serie).indexOf('||') !== -1);
    $('fichaEstadoUnac').classList.toggle('warn-missing', !b.estadoUnac);

    $('fichaHistoryDetails').open = false;
    $('fichaHistoryBody').innerHTML = '<div class="card-sub">Abre para cargar historial desde Google Sheets...</div>';

    $('fichaModal').classList.remove('hidden');
  }

  async function loadFichaHistory() {
    if (!state.activeFichaSbn) return;
    $('fichaHistoryBody').innerHTML = '<div class="card-sub">Consultando historial...</div>';
    try {
      const res = await window.callApi('obtenerHistorialBien', {
        password: state.password,
        codigoSbn: state.activeFichaSbn
      });
      const movs = res.movimientos || [];
      const vers = res.verificaciones || [];
      let html = '';
      if (movs.length) {
        html += '<div style="font-size:0.78rem;font-weight:800;color:#93c5fd;">PAPELETAS (' + movs.length + ')</div>';
        html += movs.map(function (m) {
          return '<div class="asset-card">' +
            '<div class="asset-main">' +
              '<div class="asset-code">' + esc(m.nroPapeleta) + ' <span class="badge badge-muted">' + esc(m.estadoPapeleta) + '</span></div>' +
              '<div class="asset-meta">' + esc(m.fechaEmision) + ' · ' + esc(m.tipo) + ' / ' + esc(m.motivo) +
              '<br>' + esc(m.usuarioAnterior) + ' → ' + esc(m.usuarioDestino || '-') + ' (' + esc(m.oficinaDestino || '-') + ')</div>' +
            '</div>' +
            (m.urlPdfFirmadoDrive ? '<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="' + esc(m.urlPdfFirmadoDrive) + '">PDF Firmado</a>' : '') +
          '</div>';
        }).join('');
      }
      if (vers.length) {
        html += '<div style="font-size:0.78rem;font-weight:800;color:#6ee7b7;margin-top:6px;">VERIFICACIONES RECIENTES (' + vers.length + ')</div>';
        html += vers.slice(0, 6).map(function (v) {
          return '<div class="asset-card"><div class="asset-meta"><strong>' + esc(v.fechaHora) + '</strong> · ' + esc(v.resultado) + ' en ' + esc(v.oficinaEncontrada) + ' (por ' + esc(v.operador) + ')</div></div>';
        }).join('');
      }
      $('fichaHistoryBody').innerHTML = html || '<div class="card-sub">Sin movimientos ni verificaciones registradas aún.</div>';
    } catch (err) {
      $('fichaHistoryBody').innerHTML = '<div class="alert alert-err">' + esc(err.message) + '</div>';
    }
  }

  async function saveFichaBien() {
    if (!state.activeFichaSbn) return;
    setLoading(true, 'Guardando ficha en Google Sheets...');
    try {
      const datos = {
        nuevoCodigoSbn: $('fichaNuevoSbn').value.trim(),
        marca: $('fichaMarca').value.trim(),
        modelo: $('fichaModelo').value.trim(),
        serie: $('fichaSerie').value.trim(),
        codigoInterno: $('fichaCodInt').value.trim(),
        estadoUnac: $('fichaEstadoUnac').value,
        estadoOperativoOti: $('fichaEstadoOti').value,
        detalleTecnico: $('fichaDetalle').value.trim(),
        observacion: $('fichaObs').value.trim()
      };
      await window.callApi('actualizarFichaBien', {
        password: state.password,
        operador: state.operador,
        codigoSbn: state.activeFichaSbn,
        datos: datos
      });
      $('fichaModal').classList.add('hidden');
      toast('Ficha actualizada correctamente.', 'ok');
      await syncWithServer(true);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== MÓDULO 3: INGRESO DE BIENES NUEVOS ==================== */
  function createEmptyIngresoRow(cloneFrom) {
    return {
      uid: 'row-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      descripcionSbn: cloneFrom ? cloneFrom.descripcionSbn : '',
      categoriaTi: cloneFrom ? cloneFrom.categoriaTi : '',
      isNewDesc: cloneFrom ? cloneFrom.isNewDesc : false,
      marca: cloneFrom ? cloneFrom.marca : '',
      modelo: cloneFrom ? cloneFrom.modelo : '',
      serie: '', // Siempre limpio al duplicar!
      detalleTecnico: cloneFrom ? cloneFrom.detalleTecnico : '',
      estadoUnac: cloneFrom ? cloneFrom.estadoUnac : 'N',
      codigoSbn: '' // Siempre limpio al duplicar!
    };
  }

  function renderIngresosView() {
    if (!$('ingFecha').value) $('ingFecha').value = todayIso();
    if (!state.ingresoRows.length) state.ingresoRows.push(createEmptyIngresoRow());
    renderIngresoRows();
    renderIngresosHistory();
  }

  function renderIngresoRows() {
    const cats = InventoryDB.cache.categoriasUnicas.length
      ? InventoryDB.cache.categoriasUnicas
      : ['Cómputo y Servidores','Monitores y Pantallas','Periféricos y Cámaras Web','Protección Eléctrica','Redes y Telefonía IP','Proyección y Audiovisual','CCTV y Control Biométrico','Impresión y Digitalización','Soportes AV/TI','Otros TI'];

    const catOptions = function (sel) {
      return '<option value="">-- Elegir categoría --</option>' +
        cats.map(function (c) {
          return '<option value="' + esc(c) + '"' + (c === sel ? ' selected' : '') + '>' + esc(c) + '</option>';
        }).join('');
    };

    $('ingresoRowsContainer').innerHTML = state.ingresoRows.map(function (r, idx) {
      return '<div class="ingreso-row-card" data-uid="' + r.uid + '">' +
        '<div class="ingreso-row-head">' +
          '<strong>Bien #' + (idx + 1) + (r.categoriaTi ? ' · <span style="color:#38bdf8;">' + esc(r.categoriaTi) + '</span>' : '') + '</strong>' +
          '<div class="asset-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" onclick="window._ingDup(\'' + r.uid + '\', 1)">Duplicar (+1)</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" onclick="window._ingDupN(\'' + r.uid + '\')">Duplicar ×N</button>' +
            (state.ingresoRows.length > 1 ? '<button type="button" class="btn btn-err btn-sm" onclick="window._ingDel(\'' + r.uid + '\')">Quitar</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="grid-2">' +
          '<div class="form-group ac-wrap">' +
            '<label class="form-label">Buscar Bien (autocompleta categoría) *</label>' +
            '<input type="text" class="form-control ing-desc-input" data-uid="' + r.uid + '" value="' + esc(r.descripcionSbn) + '" placeholder="Ej. impresora, estabilizador, cpu, rack...">' +
            '<div class="ac-list hidden" id="ac-' + r.uid + '"></div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Categoría TI (ligada) *</label>' +
            '<select class="form-control ing-cat-select" data-uid="' + r.uid + '">' + catOptions(r.categoriaTi) + '</select>' +
          '</div>' +
        '</div>' +
        '<div class="grid-4">' +
          '<div class="form-group">' +
            '<label class="form-label">Marca</label>' +
            '<input type="text" class="form-control ing-field" data-uid="' + r.uid + '" data-f="marca" list="datalistMarcas" value="' + esc(r.marca) + '" placeholder="Ej. HP, EPSON">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Modelo</label>' +
            '<input type="text" class="form-control ing-field" data-uid="' + r.uid + '" data-f="modelo" value="' + esc(r.modelo) + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Serie</label>' +
            '<div class="input-row">' +
              '<input type="text" class="form-control ing-field" data-uid="' + r.uid + '" data-f="serie" value="' + esc(r.serie) + '" placeholder="N° Serie">' +
              '<button type="button" class="btn btn-ghost btn-sm" onclick="window._ingScanSerie(\'' + r.uid + '\')">Scan</button>' +
            '</div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Estado</label>' +
            '<select class="form-control ing-field" data-uid="' + r.uid + '" data-f="estadoUnac">' +
              ['N','B','R','M','X','Y'].map(function (code) {
                return '<option value="' + code + '"' + (r.estadoUnac === code ? ' selected' : '') + '>' + code + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="grid-2">' +
          '<div class="form-group">' +
            '<label class="form-label">Detalle / Tipo / Color (para Anexo 01)</label>' +
            '<input type="text" class="form-control ing-field" data-uid="' + r.uid + '" data-f="detalleTecnico" value="' + esc(r.detalleTecnico) + '" placeholder="Ej. Color Negro, Láser Monocromática">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Código SBN (opcional — dejar vacío si aún no etiqueta Patrimonio)</label>' +
            '<input type="text" class="form-control ing-field" data-uid="' + r.uid + '" data-f="codigoSbn" value="' + esc(r.codigoSbn) + '" placeholder="Auto: PEND-2026-XXXX">' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    // Wire events on dynamic rows
    document.querySelectorAll('.ing-field').forEach(function (inp) {
      inp.addEventListener('input', function () {
        const r = state.ingresoRows.find(function (x) { return x.uid === inp.dataset.uid; });
        if (r) {
          r[inp.dataset.f] = inp.value;
          captureIngresoCabeceraFromDom();
          markDraftDirty('ing', false);
        }
      });
    });

    document.querySelectorAll('.ing-cat-select').forEach(function (sel) {
      sel.addEventListener('change', function () {
        const r = state.ingresoRows.find(function (x) { return x.uid === sel.dataset.uid; });
        if (r) {
          r.categoriaTi = sel.value;
          captureIngresoCabeceraFromDom();
          markDraftDirty('ing', false);
        }
      });
    });

    document.querySelectorAll('.ing-desc-input').forEach(function (inp) {
      const uid = inp.dataset.uid;
      const box = $('ac-' + uid);
      function showMatches() {
        const q = norm(inp.value);
        const r = state.ingresoRows.find(function (x) { return x.uid === uid; });
        if (r) {
          r.descripcionSbn = inp.value;
          captureIngresoCabeceraFromDom();
          markDraftDirty('ing', false);
        }

        const matches = InventoryDB.cache.catalogoBienes.filter(function (c) {
          if (!q) return true;
          return norm(c.descripcionSbn).indexOf(q) !== -1 || norm(c.categoriaTi).indexOf(q) !== -1;
        }).slice(0, 12);

        let html = matches.map(function (c) {
          return '<div class="ac-item" data-desc="' + esc(c.descripcionSbn) + '" data-cat="' + esc(c.categoriaTi) + '">' +
            '<strong>' + esc(c.descripcionSbn) + '</strong><span>Categoría: ' + esc(c.categoriaTi) + '</span></div>';
        }).join('');

        if (inp.value.trim().length >= 2) {
          html += '<div class="ac-item" data-desc="' + esc(inp.value.trim()) + '" data-cat="">' +
            '<strong>+ Usar "' + esc(inp.value.trim()) + '" como nuevo bien</strong><span>Luego elige su categoría al costado</span></div>';
        }
        box.innerHTML = html;
        box.classList.toggle('hidden', !html);

        box.querySelectorAll('.ac-item').forEach(function (item) {
          item.addEventListener('mousedown', function (ev) {
            ev.preventDefault();
            const rObj = state.ingresoRows.find(function (x) { return x.uid === uid; });
            if (rObj) {
              rObj.descripcionSbn = item.dataset.desc;
              if (item.dataset.cat) rObj.categoriaTi = item.dataset.cat;
              captureIngresoCabeceraFromDom();
              markDraftDirty('ing', false);
            }
            box.classList.add('hidden');
            renderIngresoRows();
          });
        });
      }
      inp.addEventListener('focus', showMatches);
      inp.addEventListener('input', showMatches);
      inp.addEventListener('blur', function () { setTimeout(function () { box.classList.add('hidden'); }, 180); });
    });
  }

  function renderIngresosHistory() {
    const list = InventoryDB.cache.ingresos.slice().reverse();
    if (!list.length) {
      $('ingresosHistoryContainer').innerHTML = '<div class="card-sub">Aún no hay ingresos registrados desde la app.</div>';
      return;
    }
    $('ingresosHistoryContainer').innerHTML = list.slice(0, 25).map(function (ing) {
      return '<div class="asset-card st-ok">' +
        '<div class="asset-main">' +
          '<div class="asset-code">' + esc(ing.idIngreso) + ' <span class="badge badge-info">' + ing.cantidadBienes + ' bienes</span></div>' +
          '<div class="asset-desc">' + esc(ing.proveedor || 'Sin proveedor') + ' · OC: ' + esc(ing.nroOrdenCompra || '-') + '</div>' +
          '<div class="asset-meta">Fecha: ' + esc(ing.fechaIngreso) + ' · SGD: ' + esc(ing.nroExpedienteSgd || '-') +
          ' · A cargo: ' + esc(ing.usuarioCargoInicial) + ' (' + esc(ing.oficinaInicial) + ')</div>' +
        '</div>' +
        '<div class="asset-actions">' +
          (ing.urlPdfDrive ? '<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="' + esc(ing.urlPdfDrive) + '">Ver PDF (Drive)</a>' : '<span class="badge badge-muted">Sin PDF</span>') +
        '</div>' +
      '</div>';
    }).join('');
  }

  async function submitIngresoBienes() {
    const usuarioCargo = $('ingUsuarioSelect').value;
    const ofiSel = $('ingOficinaSelect');
    const oficinaInicial = ofiSel.value;
    const subAreaInicial = (ofiSel.selectedOptions[0] && ofiSel.selectedOptions[0].dataset.sub) || 'CTIC';

    if (!usuarioCargo) { toast('Selecciona el Usuario a cargo inicial.', 'warn'); return; }
    if (!oficinaInicial) { toast('Selecciona la Oficina / Ambiente inicial.', 'warn'); return; }

    for (let i = 0; i < state.ingresoRows.length; i++) {
      const r = state.ingresoRows[i];
      if (!r.descripcionSbn.trim() || !r.categoriaTi.trim()) {
        toast('Completa el nombre del bien y su categoría en el Bien #' + (i + 1) + '.', 'warn');
        return;
      }
    }

    const fileInput = $('ingPdfFile');
    const file = fileInput.files && fileInput.files[0];

    setLoading(true, file ? 'Subiendo PDF a Drive y registrando bienes...' : 'Registrando bienes en Google Sheets...');
    try {
      const pdfBase64 = file ? await readFileAsBase64(file) : '';
      const res = await window.callApi('registrarIngresoBienes', {
        password: state.password,
        operador: state.operador,
        cabecera: {
          fechaIngreso: $('ingFecha').value || todayIso(),
          proveedor: $('ingProveedor').value.trim(),
          nroOrdenCompra: $('ingOrdenCompra').value.trim(),
          nroExpedienteSgd: $('ingExpedienteSgd').value.trim(),
          usuarioCargo: usuarioCargo,
          subAreaInicial: subAreaInicial,
          oficinaInicial: oficinaInicial,
          observacion: $('ingObservacion').value.trim()
        },
        bienes: state.ingresoRows.map(function (r) {
          return {
            descripcionSbn: r.descripcionSbn.trim(),
            categoriaTi: r.categoriaTi.trim(),
            marca: r.marca.trim(),
            modelo: r.modelo.trim(),
            serie: r.serie.trim(),
            detalleTecnico: r.detalleTecnico.trim(),
            estadoUnac: r.estadoUnac || 'N',
            codigoSbn: r.codigoSbn.trim()
          };
        }),
        pdfBase64: pdfBase64,
        pdfNombre: file ? file.name : ''
      });

      toast('Ingreso ' + res.idIngreso + ' registrado (' + res.cantidadCreada + ' bienes).', 'ok');
      // Limpiar formulario local y borrador en la nube
      $('ingProveedor').value = '';
      $('ingOrdenCompra').value = '';
      $('ingExpedienteSgd').value = '';
      $('ingObservacion').value = '';
      $('ingPdfFile').value = '';
      state.ingresoRows = [createEmptyIngresoRow()];
      captureIngresoCabeceraFromDom();
      markDraftDirty('ing', true);
      await pushCloudDraft(true);
      await syncWithServer(true);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== MÓDULO 4: ARMADOR INTELIGENTE DE PAPELETAS ==================== */
  function addCodeToTray(rawCode) {
    const found = InventoryDB.findBienByCode(rawCode);
    if (!found) {
      BarcodeEngine.feedback('err');
      return { tone: 'err', badge: 'NO ENCONTRADO', detailHtml: 'Código <strong>' + esc(rawCode) + '</strong> no existe en inventario.' };
    }
    const b = found.bien;
    if (b.nroPapeletaEnTramite) {
      BarcodeEngine.feedback('warn');
      return { tone: 'warn', badge: 'EN TRÁMITE', detailHtml: '<strong>' + esc(b.codigoSbn) + '</strong> ya está en la papeleta ' + esc(b.nroPapeletaEnTramite) + '.' };
    }
    if (state.tray.some(function (t) { return norm(t.codigoSbn) === norm(b.codigoSbn); })) {
      BarcodeEngine.feedback('warn');
      return { tone: 'warn', badge: 'YA AGREGADO', detailHtml: '<strong>' + esc(b.codigoSbn) + '</strong> ya está en la bandeja.' };
    }

    const defaultEstado = $('papMotivo').value === 'PARA BAJA' ? 'X' : (b.estadoUnac || 'R');
    state.tray.push({ codigoSbn: b.codigoSbn, estadoUnac: defaultEstado });
    saveTrayStorage();
    BarcodeEngine.feedback('ok');
    if (state.activeTab === 'armar') renderTrayAndPreview();

    return {
      tone: 'ok',
      badge: 'AGREGADO (' + state.tray.length + ' EN BANDEJA)',
      detailHtml: '<strong>' + esc(b.codigoSbn) + '</strong> · ' + esc(b.descripcionSbn) + '<br>Resp: ' + esc(b.usuarioFinal)
    };
  }

  function computePapeletaPlan() {
    // 1. Agrupar obligatoriamente por Responsable actual (requisito del Anexo N° 01)
    const byResp = Object.create(null);
    state.tray.forEach(function (t) {
      const found = InventoryDB.findBienByCode(t.codigoSbn);
      if (!found) return;
      const b = found.bien;
      const resp = b.usuarioFinal || 'SIN RESPONSABLE';
      if (!byResp[resp]) byResp[resp] = [];
      byResp[resp].push({ bien: b, estadoUnac: t.estadoUnac || b.estadoUnac || 'R' });
    });

    const splitByCat = $('papSplitByCat').checked;
    const plan = [];

    Object.keys(byResp).sort().forEach(function (resp) {
      const itemsResp = byResp[resp];
      if (splitByCat) {
        // Sub-agrupar por Descripción SBN (ej. solo CPUs, solo Teclados, solo Monitores)
        const byDesc = Object.create(null);
        itemsResp.forEach(function (entry) {
          const dKey = entry.bien.descripcionSbn || 'OTROS';
          if (!byDesc[dKey]) byDesc[dKey] = [];
          byDesc[dKey].push(entry);
        });
        Object.keys(byDesc).sort().forEach(function (desc) {
          const list = byDesc[desc];
          for (let i = 0; i < list.length; i += 7) {
            plan.push({
              responsable: resp,
              grupoLabel: desc + (list.length > 7 ? ' (Parte ' + (Math.floor(i / 7) + 1) + ')' : ''),
              entries: list.slice(i, i + 7)
            });
          }
        });
      } else {
        // Agrupados juntos (ej. 1 CPU + 1 Monitor + 1 Teclado en 1 sola hoja, máx. 7 por hoja)
        for (let i = 0; i < itemsResp.length; i += 7) {
          plan.push({
            responsable: resp,
            grupoLabel: itemsResp.length > 7 ? ('Bienes combinados (Parte ' + (Math.floor(i / 7) + 1) + ')') : 'Bienes combinados',
            entries: itemsResp.slice(i, i + 7)
          });
        }
      }
    });
    return plan;
  }

  function renderTrayAndPreview() {
    if (!$('papFecha').value) $('papFecha').value = todayIso();
    if (!$('papDestSede').value) $('papDestSede').value = InventoryDB.cache.config.localSedeDefecto || 'Sede Bellavista - FCS';

    $('trayCountHeader').textContent = state.tray.length;
    $('trayBulkBar').classList.toggle('hidden', state.tray.length === 0);

    if (!state.tray.length) {
      $('trayItemsContainer').innerHTML = '<div class="alert alert-info">Bandeja vacía. Usa <strong>Pistolear Equipos (HD)</strong> o agrega un código manualmente.</div>';
      $('papPreviewSummary').textContent = 'Agrega bienes en el Paso 1 para ver cómo se agruparán automáticamente.';
      $('papPreviewContainer').innerHTML = '';
      $('btnGeneratePapeletas').disabled = true;
      return;
    }

    $('trayItemsContainer').innerHTML = state.tray.map(function (t, idx) {
      const f = InventoryDB.findBienByCode(t.codigoSbn);
      const b = f ? f.bien : { codigoSbn: t.codigoSbn, descripcionSbn: 'Desconocido', usuarioFinal: '-', oficina: '-' };
      return '<div class="asset-card">' +
        '<div class="asset-main">' +
          '<div class="asset-code">#' + (idx + 1) + ' · ' + esc(b.codigoSbn) + '</div>' +
          '<div class="asset-desc">' + esc(b.descripcionSbn) + '</div>' +
          '<div class="asset-meta">Resp actual: <strong>' + esc(b.usuarioFinal) + '</strong> · Ofi: ' + esc(b.oficina) + '</div>' +
        '</div>' +
        '<div class="asset-actions">' +
          '<select class="form-control" style="min-height:34px;width:90px;padding:4px 6px;" onchange="window._traySetEstado(\'' + esc(b.codigoSbn) + '\', this.value)">' +
            ['N','B','R','M','X','Y'].map(function (c) {
              return '<option value="' + c + '"' + (t.estadoUnac === c ? ' selected' : '') + '>' + c + '</option>';
            }).join('') +
          '</select>' +
          '<button type="button" class="btn btn-err btn-sm" onclick="window._trayRemove(\'' + esc(b.codigoSbn) + '\')">Quitar</button>' +
        '</div>' +
      '</div>';
    }).join('');

    // Render Paso 3 Preview
    const plan = computePapeletaPlan();
    const uniqueResp = new Set(plan.map(function (p) { return p.responsable; })).size;
    $('papPreviewSummary').textContent =
      'Se generarán ' + plan.length + (plan.length === 1 ? ' papeleta' : ' papeletas') +
      ' (Anexo N° 01) correspondientes a ' + uniqueResp + (uniqueResp === 1 ? ' responsable' : ' responsables distintos') + '.';

    $('papPreviewContainer').innerHTML = plan.map(function (g, i) {
      const u = findUserByName(g.responsable);
      const faltaDni = !u || !u.dni;
      return '<div class="asset-card ' + (faltaDni ? 'st-warn' : 'st-ok') + '">' +
        '<div class="asset-main">' +
          '<div class="asset-code">Papeleta #' + (i + 1) + ' — ' + g.entries.length + ' ítem(s) · ' + esc(g.grupoLabel) + '</div>' +
          '<div class="asset-desc">Responsable origen: ' + esc(g.responsable) + '</div>' +
          '<div class="asset-meta">DNI: ' + esc(u && u.dni ? u.dni : 'Sin DNI') + ' · Correo: ' + esc(u && u.correo ? u.correo : 'Sin correo') +
          '<br>Equipos: ' + g.entries.map(function (e) { return esc(e.bien.codigoSbn) + ' (' + esc(e.estadoUnac) + ')'; }).join(', ') + '</div>' +
        '</div>' +
        '<div class="asset-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="window._editUserByName(\'' + esc(g.responsable) + '\')">Editar DNI/Correo</button>' +
        '</div>' +
      '</div>';
    }).join('');

    $('btnGeneratePapeletas').disabled = plan.length === 0;
  }

  async function generatePapeletasBatch() {
    const plan = computePapeletaPlan();
    if (!plan.length) return;

    const usrDest = $('papDestinoSelect').value;
    if (!usrDest) {
      toast('Selecciona el Usuario Destino en el Paso 2.', 'warn');
      return;
    }

    const defaultSede = InventoryDB.cache.config.localSedeDefecto || 'Sede Bellavista - FCS';
    const payload = plan.map(function (g) {
      const uOrig = findUserByName(g.responsable) || {};
      const ofiOrig = uOrig.unidadOficina || (g.entries[0] && g.entries[0].bien.oficina) || '';
      return {
        fechaEmision: $('papFecha').value || todayIso(),
        tipo: $('papTipo').value,
        motivo: $('papMotivo').value,
        docAutoriza: $('papDocAutoriza').value.trim(),
        observacion: $('papObservacion').value.trim(),
        responsableOrigen: g.responsable,
        dniOrigen: uOrig.dni || '',
        correoOrigen: uOrig.correo || '',
        oficinaOrigen: ofiOrig,
        sedeOrigen: uOrig.localSede || defaultSede,
        usuarioDestino: usrDest,
        dniDestino: $('papDestDni').value.trim(),
        direccionDestino: $('papDestDir').value.trim(),
        oficinaDestino: $('papDestOfi').value.trim(),
        sedeDestino: $('papDestSede').value.trim() || defaultSede,
        items: g.entries.map(function (e) {
          return {
            codigoSbn: e.bien.codigoSbn,
            estadoUnac: e.estadoUnac,
            detalleAnexo01: buildDetalleAnexo(e.bien)
          };
        })
      };
    });

    setLoading(true, 'Generando ' + payload.length + ' papeleta(s) en Google Sheets...');
    try {
      const res = await window.callApi('crearPapeletasLote', {
        password: state.password,
        operador: state.operador,
        papeletas: payload
      });
      state.tray = [];
      if ($('papObservacion')) $('papObservacion').value = '';
      saveTrayStorage(true);
      await pushCloudDraft(true);
      toast('Se generaron ' + res.cantidadPapeletas + ' papeleta(s) (PENDIENTE DE FIRMA).', 'ok');
      await syncWithServer(true);
      switchTab('papeletas');
      Anexo01Printer.printPapeletas(res.papeletasCreadas);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== MÓDULO 5: SEGUIMIENTO Y REGULARIZACIÓN ==================== */
  function renderPapeletasList() {
    const f = state.papFilter;
    const all = InventoryDB.cache.papeletas.slice().reverse();
    const list = all.filter(function (p) { return f === 'ALL' || p.estadoPapeleta === f; });

    if (!list.length) {
      $('papeletasListContainer').innerHTML = '<div class="alert alert-info">No hay papeletas en esta vista.</div>';
      return;
    }

    $('papeletasListContainer').innerHTML = list.map(function (p) {
      const stCls = p.estadoPapeleta === 'FIRMADA_REGULARIZADA' ? 'st-ok' : (p.estadoPapeleta === 'ANULADA' ? 'st-err' : 'st-warn');
      const stBadge = p.estadoPapeleta === 'FIRMADA_REGULARIZADA'
        ? '<span class="badge badge-ok">FIRMADA / REGULARIZADA</span>'
        : (p.estadoPapeleta === 'ANULADA' ? '<span class="badge badge-err">ANULADA</span>' : '<span class="badge badge-warn">PENDIENTE DE FIRMA</span>');

      const itemsSummary = (p.items || []).map(function (it) {
        return esc(it.codigoSbn) + ' (' + esc(it.descripcionSbn) + ' · ' + esc(it.estadoUnac) + ')';
      }).join('<br>');

      return '<div class="asset-card ' + stCls + '">' +
        '<div class="asset-main">' +
          '<div class="asset-code">' + esc(p.nroPapeleta) + ' ' + stBadge + ' <span class="badge badge-muted">' + p.cantidadBienes + ' bienes</span></div>' +
          '<div class="asset-desc">' + esc(p.tipo) + ' · ' + esc(p.motivo) + ' (' + esc(p.fechaEmision) + ')</div>' +
          '<div class="asset-meta">' +
            '<strong>Origen:</strong> ' + esc(p.responsableOrigen) + ' (' + esc(p.oficinaOrigen) + ')<br>' +
            '<strong>Destino:</strong> ' + esc(p.usuarioDestino) + ' (' + esc(p.oficinaDestino) + ')' +
            (p.nroRegPatrimonio ? '<br><strong>N° REG. Patrimonio:</strong> ' + esc(p.nroRegPatrimonio) : '') +
            '<details style="margin-top:6px;"><summary style="cursor:pointer;color:#38bdf8;font-weight:700;">Ver bienes (' + p.cantidadBienes + ')</summary><div style="margin-top:4px;">' + itemsSummary + '</div></details>' +
          '</div>' +
        '</div>' +
        '<div class="asset-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="window._printPap(\'' + esc(p.nroPapeleta) + '\')">Imprimir Anexo 01</button>' +
          (p.estadoPapeleta === 'PENDIENTE_FIRMA'
            ? '<button type="button" class="btn btn-primary btn-sm" onclick="window._openEditPapModal(\'' + esc(p.nroPapeleta) + '\')">Editar</button>' +
              '<button type="button" class="btn btn-ok btn-sm" onclick="window._openRegModal(\'' + esc(p.nroPapeleta) + '\')">Subir PDF Firmado</button>' +
              '<button type="button" class="btn btn-err btn-sm" onclick="window._anularPap(\'' + esc(p.nroPapeleta) + '\')">Anular</button>'
            : '') +
          (p.urlPdfFirmadoDrive ? '<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="' + esc(p.urlPdfFirmadoDrive) + '">Ver PDF Firmado</a>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  function openRegularizarModal(nroPapeleta) {
    const pap = InventoryDB.cache.papeletas.find(function (p) { return p.nroPapeleta === nroPapeleta; });
    if (!pap) return;
    state.activeRegPapeleta = nroPapeleta;
    $('regModalTitle').textContent = 'Regularizar ' + nroPapeleta;
    $('regSummaryBox').innerHTML =
      '<strong>' + esc(pap.tipo) + ' · ' + esc(pap.motivo) + '</strong> (' + pap.cantidadBienes + ' bienes)<br>' +
      esc(pap.responsableOrigen) + ' → <strong>' + esc(pap.usuarioDestino) + '</strong> (' + esc(pap.oficinaDestino) + ')<br>' +
      '<small>Al subir el PDF firmado, el archivo se guardará en Drive y el inventario actualizará automáticamente responsable/oficina/baja.</small>';
    $('regNroPatrimonio').value = pap.nroRegPatrimonio || '';
    $('regPdfFile').value = '';
    $('regObs').value = '';
    $('regularizarModal').classList.remove('hidden');
  }

  async function confirmRegularizar() {
    const fileInput = $('regPdfFile');
    const file = fileInput.files && fileInput.files[0];
    if (!file) { toast('Debes adjuntar el PDF escaneado con las firmas.', 'warn'); return; }

    setLoading(true, 'Subiendo PDF firmado a Drive y actualizando inventario...');
    try {
      const pdfBase64 = await readFileAsBase64(file);
      const res = await window.callApi('regularizarPapeletaFirmada', {
        password: state.password,
        operador: state.operador,
        nroPapeleta: state.activeRegPapeleta,
        nroRegPatrimonio: $('regNroPatrimonio').value.trim(),
        pdfBase64: pdfBase64,
        pdfNombre: file.name,
        observacion: $('regObs').value.trim()
      });
      $('regularizarModal').classList.add('hidden');
      toast('Papeleta ' + res.nroPapeleta + ' regularizada (' + res.bienesActualizados + ' bienes actualizados).', 'ok');
      await syncWithServer(true);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  function openEditPapModal(nroPapeleta) {
    const pap = InventoryDB.cache.papeletas.find(function (p) { return p.nroPapeleta === nroPapeleta; });
    if (!pap) return;
    if (pap.estadoPapeleta !== 'PENDIENTE_FIRMA') {
      toast('Esta papeleta ya está cerrada y no puede editarse.', 'warn');
      return;
    }
    state.activeEditPapeleta = pap.nroPapeleta;
    state.editPapItems = (pap.items || []).map(function (it) {
      return {
        codigoSbn: it.codigoSbn,
        descripcionSbn: it.descripcionSbn,
        detalleAnexo01: it.detalleAnexo01 || '',
        estadoUnac: it.estadoUnac || 'R'
      };
    });

    $('editPapModalTitle').textContent = 'Editar Papeleta ' + pap.nroPapeleta;
    $('epFecha').value = pap.fechaEmision || todayIso();
    $('epTipo').value = pap.tipo || 'DESPLAZAMIENTO INTERNO';
    $('epMotivo').value = pap.motivo || 'REASIGNACION';
    $('epNroReg').value = pap.nroRegPatrimonio || '';
    $('epDocAutoriza').value = pap.docAutoriza || '';
    $('epObservacion').value = pap.observacion || '';

    $('epRespOrig').value = pap.responsableOrigen || '';
    $('epDniOrig').value = pap.dniOrigen || '';
    $('epCorreoOrig').value = pap.correoOrigen || '';
    $('epOfiOrig').value = pap.oficinaOrigen || '';
    $('epSedeOrig').value = pap.sedeOrigen || InventoryDB.cache.config.localSedeDefecto || '';

    $('epDestSelect').value = pap.usuarioDestino || '';
    $('epUsrDest').value = pap.usuarioDestino || '';
    $('epDniDest').value = pap.dniDestino || '';
    $('epDirDest').value = pap.direccionDestino || '';
    $('epOfiDest').value = pap.oficinaDestino || '';
    $('epSedeDest').value = pap.sedeDestino || InventoryDB.cache.config.localSedeDefecto || '';

    $('epAddCodeInput').value = '';
    renderEditPapItems();
    $('editPapModal').classList.remove('hidden');
  }

  function renderEditPapItems() {
    const items = state.editPapItems || [];
    $('epItemsCount').textContent = items.length;
    $('epAddRowBox').classList.toggle('hidden', items.length >= 7);

    if (!items.length) {
      $('epItemsContainer').innerHTML = '<div class="alert alert-warn">Agrega al menos 1 bien a la papeleta.</div>';
      return;
    }

    $('epItemsContainer').innerHTML = items.map(function (it, idx) {
      return '<div class="asset-card">' +
        '<div class="asset-main">' +
          '<div class="asset-code">#' + (idx + 1) + ' · ' + esc(it.codigoSbn) + '</div>' +
          '<div class="asset-desc">' + esc(it.descripcionSbn) + '</div>' +
          '<input type="text" class="form-control" style="min-height:34px;font-size:0.8rem;margin-top:6px;" value="' + esc(it.detalleAnexo01) + '" placeholder="Marca / Modelo / Serie / Otros" oninput="window._epSetDetalle(' + idx + ', this.value)">' +
        '</div>' +
        '<div class="asset-actions">' +
          '<select class="form-control" style="min-height:34px;width:76px;padding:4px 6px;" onchange="window._epSetEstado(' + idx + ', this.value)">' +
            ['N','B','R','M','X','Y'].map(function (c) {
              return '<option value="' + c + '"' + (it.estadoUnac === c ? ' selected' : '') + '>' + c + '</option>';
            }).join('') +
          '</select>' +
          (items.length > 1 ? '<button type="button" class="btn btn-err btn-sm" onclick="window._epRemoveItem(' + idx + ')">Quitar</button>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  function addBienToEditPap(rawCode) {
    if (state.editPapItems.length >= 7) {
      toast('El Anexo N° 01 admite máximo 7 ítems por papeleta.', 'warn');
      return;
    }
    const found = InventoryDB.findBienByCode(rawCode);
    if (!found) {
      toast('Código "' + rawCode + '" no encontrado en el inventario.', 'err');
      return;
    }
    const b = found.bien;
    if (state.editPapItems.some(function (it) { return norm(it.codigoSbn) === norm(b.codigoSbn); })) {
      toast('El bien ' + b.codigoSbn + ' ya está en esta papeleta.', 'warn');
      return;
    }
    if (b.nroPapeletaEnTramite && norm(b.nroPapeletaEnTramite) !== norm(state.activeEditPapeleta)) {
      toast('El bien ' + b.codigoSbn + ' ya está en trámite en ' + b.nroPapeletaEnTramite + '.', 'warn');
      return;
    }
    const defEst = $('epMotivo').value === 'PARA BAJA' ? 'X' : (b.estadoUnac || 'R');
    state.editPapItems.push({
      codigoSbn: b.codigoSbn,
      descripcionSbn: b.descripcionSbn,
      detalleAnexo01: buildDetalleAnexo(b),
      estadoUnac: defEst
    });
    renderEditPapItems();
    toast('Bien agregado: ' + b.codigoSbn, 'ok');
  }

  async function saveEditPapeleta(andPrint) {
    if (!state.activeEditPapeleta) return;
    if (!state.editPapItems.length) {
      toast('La papeleta debe tener al menos 1 bien.', 'warn');
      return;
    }
    if (!$('epUsrDest').value.trim()) {
      toast('Indica el Usuario Destino.', 'warn');
      return;
    }

    setLoading(true, 'Guardando cambios en ' + state.activeEditPapeleta + '...');
    try {
      const res = await window.callApi('actualizarPapeletaPendiente', {
        password: state.password,
        operador: state.operador,
        nroPapeleta: state.activeEditPapeleta,
        datos: {
          nroRegPatrimonio: $('epNroReg').value.trim(),
          fechaEmision: $('epFecha').value || todayIso(),
          tipo: $('epTipo').value,
          motivo: $('epMotivo').value,
          docAutoriza: $('epDocAutoriza').value.trim(),
          observacion: $('epObservacion').value.trim(),
          responsableOrigen: $('epRespOrig').value.trim(),
          dniOrigen: $('epDniOrig').value.trim(),
          correoOrigen: $('epCorreoOrig').value.trim(),
          oficinaOrigen: $('epOfiOrig').value.trim(),
          sedeOrigen: $('epSedeOrig').value.trim(),
          usuarioDestino: $('epUsrDest').value.trim(),
          dniDestino: $('epDniDest').value.trim(),
          direccionDestino: $('epDirDest').value.trim(),
          oficinaDestino: $('epOfiDest').value.trim(),
          sedeDestino: $('epSedeDest').value.trim(),
          items: state.editPapItems.map(function (it) {
            return {
              codigoSbn: it.codigoSbn,
              estadoUnac: it.estadoUnac || 'R',
              detalleAnexo01: it.detalleAnexo01 || ''
            };
          })
        }
      });
      $('editPapModal').classList.add('hidden');
      toast('Papeleta ' + res.nroPapeleta + ' actualizada correctamente.', 'ok');
      await syncWithServer(true);
      if (andPrint && res.papeleta) {
        Anexo01Printer.printPapeletas([res.papeleta]);
      }
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== MÓDULO 6: DIRECTORIO USUARIOS Y UBICACIONES ==================== */
  function renderDirectorio() {
    const q = norm($('dirSearchInput').value);
    $('cntDirUsers').textContent = InventoryDB.cache.usuarios.length;
    $('cntDirUbis').textContent = InventoryDB.cache.ubicaciones.length;

    if (state.dirTab === 'usuarios') {
      const list = InventoryDB.cache.usuarios.filter(function (u) {
        if (!q) return true;
        return (u.apellidosNombres + ' ' + u.dni + ' ' + u.correo + ' ' + u.unidadOficina).toUpperCase().indexOf(q) !== -1;
      });
      $('dirListContainer').innerHTML = list.map(function (u) {
        return '<div class="asset-card">' +
          '<div class="asset-main">' +
            '<div class="asset-code">' + esc(u.idUsuario) + ' <span class="badge badge-info">' + u.bienesACargo + ' bienes</span> ' +
            (!u.dni ? '<span class="badge badge-warn">Sin DNI</span>' : '') + '</div>' +
            '<div class="asset-desc">' + esc(u.apellidosNombres) + '</div>' +
            '<div class="asset-meta">DNI: ' + esc(u.dni || '-') + ' · Correo: ' + esc(u.correo || '-') + '<br>Oficina: ' + esc(u.unidadOficina || '-') + '</div>' +
          '</div>' +
          '<div class="asset-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" onclick="window._editUserById(\'' + esc(u.idUsuario) + '\')">Editar</button>' +
          '</div>' +
        '</div>';
      }).join('') || '<div class="alert alert-info">Sin resultados.</div>';
    } else {
      const list = InventoryDB.cache.ubicaciones.filter(function (u) {
        if (!q) return true;
        return (u.oficina + ' ' + u.subArea).toUpperCase().indexOf(q) !== -1;
      });
      $('dirListContainer').innerHTML = list.map(function (u) {
        return '<div class="asset-card">' +
          '<div class="asset-main">' +
            '<div class="asset-code">' + esc(u.idUbicacion) + ' <span class="badge badge-info">' + u.bienesRegistrados + ' bienes</span></div>' +
            '<div class="asset-desc">' + esc(u.oficina) + '</div>' +
            '<div class="asset-meta">Sub-Área: ' + esc(u.subArea) + ' · Sede: ' + esc(u.localSede) + '</div>' +
          '</div>' +
        '</div>';
      }).join('') || '<div class="alert alert-info">Sin resultados.</div>';
    }
  }

  function openUserModal(userObj, onSaved) {
    const u = userObj || {};
    state.userModalCallback = onSaved || null;
    $('userModalTitle').textContent = u.idUsuario ? ('Editar Usuario ' + u.idUsuario) : 'Nuevo Usuario';
    $('usrEditId').value = u.idUsuario || '';
    $('usrNombre').value = u.apellidosNombres || '';
    $('usrDni').value = u.dni || '';
    $('usrCorreo').value = u.correo || '';
    $('usrSubArea').value = u.subArea || '';
    $('usrOficina').value = u.unidadOficina || '';
    $('usrSede').value = u.localSede || InventoryDB.cache.config.localSedeDefecto || '';
    $('usrDireccion').value = u.direccion || '';
    $('userModal').classList.remove('hidden');
  }

  async function saveUserModal() {
    const nombre = $('usrNombre').value.trim();
    if (!nombre) { toast('Ingresa Apellidos y Nombres.', 'warn'); return; }
    setLoading(true, 'Guardando usuario...');
    try {
      const res = await window.callApi('guardarUsuario', {
        password: state.password,
        datos: {
          idUsuario: $('usrEditId').value.trim(),
          apellidosNombres: nombre,
          dni: $('usrDni').value.trim(),
          correo: $('usrCorreo').value.trim(),
          subArea: $('usrSubArea').value.trim(),
          unidadOficina: $('usrOficina').value.trim(),
          localSede: $('usrSede').value.trim(),
          direccion: $('usrDireccion').value.trim()
        }
      });
      $('userModal').classList.add('hidden');
      toast('Usuario guardado.', 'ok');
      await syncWithServer(true);
      if (state.userModalCallback) state.userModalCallback(res.usuario);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== MÓDULO 7: RESUMEN Y CONFIGURACIÓN ==================== */
  function renderDashboard() {
    const bienes = InventoryDB.cache.bienes;
    const total = bienes.length;
    const verif = bienes.filter(function (b) { return b.verificacion === 'Verificado'; }).length;
    const pct = total ? Math.round((verif / total) * 100) : 0;
    const pendPap = InventoryDB.cache.papeletas.filter(function (p) { return p.estadoPapeleta === 'PENDIENTE_FIRMA'; }).length;
    const prov = bienes.filter(function (b) { return /^(PEND-|i\d+)/i.test(b.codigoSbn); }).length;
    const incomp = bienes.filter(isIncompleteBien).length;
    const desplaz = bienes.filter(function (b) { return b.ubicacionFisicaReal && norm(b.ubicacionFisicaReal) !== norm(b.oficina); }).length;
    const baja = bienes.filter(function (b) { return b.estadoOperativoOti === 'Dado de Baja'; }).length;
    const ingresos = InventoryDB.cache.ingresos.length;

    const kpis = [
      { v: total, l: 'Total Bienes OTI', c: '#38bdf8' },
      { v: pct + '% (' + verif + ')', l: 'Verificados', c: '#10b981' },
      { v: pendPap, l: 'Papeletas por Firmar', c: pendPap ? '#f59e0b' : '#10b981' },
      { v: desplaz, l: 'Desplazados sin Regularizar', c: desplaz ? '#f59e0b' : '#10b981' },
      { v: prov, l: 'Código Provisional (PEND/i)', c: '#fbbf24' },
      { v: incomp, l: 'Con Datos Faltantes', c: '#f87171' },
      { v: ingresos, l: 'Ingresos Nuevos (OC)', c: '#60a5fa' },
      { v: baja, l: 'Dados de Baja', c: '#94a3b8' }
    ];
    $('kpiGrid').innerHTML = kpis.map(function (k) {
      return '<div class="kpi-card"><div class="kpi-val" style="color:' + k.c + ';">' + k.v + '</div><div class="kpi-lbl">' + k.l + '</div></div>';
    }).join('');

    // Barras por categoría
    const counts = Object.create(null);
    bienes.forEach(function (b) { const c = b.categoriaTi || 'Sin categoría'; counts[c] = (counts[c] || 0) + 1; });
    const sorted = Object.keys(counts).map(function (k) { return { k: k, n: counts[k] }; }).sort(function (a, b) { return b.n - a.n; });
    const maxN = sorted.length ? sorted[0].n : 1;
    $('catBarsContainer').innerHTML = sorted.map(function (it) {
      const w = Math.max(4, Math.round((it.n / maxN) * 100));
      return '<div class="bar-item"><div class="bar-head"><span>' + esc(it.k) + '</span><strong>' + it.n + '</strong></div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + w + '%;"></div></div></div>';
    }).join('');

    const sesInfo = state.operadoresActivos.length
      ? '<br>Sesiones en nube: ' + state.operadoresActivos.map(function (o) {
          return '<strong>' + esc(o.operadorNombre) + '</strong> (' + (o.cantPapeleta || 0) + ' pap / ' + (o.cantIngreso || 0) + ' ing)';
        }).join(', ')
      : '';

    $('syncStatusBox').innerHTML =
      '<strong>IndexedDB activo:</strong> Versión ' + (InventoryDB.cache.config.versionCatalogo || 1) + '<br>' +
      'Operador actual: <strong>' + esc(state.operador) + '</strong> (' + esc(getDeviceLabel()) + ')<br>' +
      'Última sincronización: ' + esc(InventoryDB.cache.lastSync || 'Sin sincronizar') + '<br>' +
      'Cola offline pendiente: <strong>' + InventoryDB.cache.colaSync.length + '</strong> registro(s).' + sesInfo;

    $('cfgCampana').value = InventoryDB.cache.config.campanaActiva || 'INV-2026';
    $('cfgSede').value = InventoryDB.cache.config.localSedeDefecto || '';
    $('cfgNewPass').value = '';
    renderOperadoresList();
  }

  function renderOperadoresList() {
    const container = $('operadoresListContainer');
    if (!container) return;
    const ops = InventoryDB.cache.operadores || [];
    if (!ops.length) {
      container.innerHTML = '<div class="alert alert-info">Sincroniza con Google Sheets para ver la hoja Operadores_OTI.</div>';
      return;
    }
    container.innerHTML = ops.map(function (o) {
      const activo = String(o.activo || 'SI').toUpperCase() !== 'NO';
      return '<div class="asset-card ' + (activo ? 'st-ok' : 'st-err') + '">' +
        '<div class="asset-main">' +
          '<div class="asset-code">' + esc(o.idOperador) + ' · ' + esc(o.nombreCorto) + ' ' +
          '<span class="badge ' + (activo ? 'badge-ok' : 'badge-err') + '">' + (activo ? 'ACTIVO' : 'INACTIVO') + '</span></div>' +
          '<div class="asset-desc">' + esc(o.nombreCompleto || o.nombreCorto) + (o.cargoRol ? ' · ' + esc(o.cargoRol) : '') + '</div>' +
          '<div class="asset-meta">DNI: ' + esc(o.dni || '-') + ' · Correo: ' + esc(o.correo || '-') + ' · Tel: ' + esc(o.telefono || '-') + '</div>' +
        '</div>' +
        '<div class="asset-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="window._editOperador(\'' + esc(o.idOperador) + '\')">Editar</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function openOperadorModal(opObj) {
    const o = opObj || {};
    $('operadorModalTitle').textContent = o.idOperador ? ('Editar Operador ' + o.idOperador) : 'Nuevo Operador OTI';
    $('opEditId').value = o.idOperador || '';
    $('opNombreCorto').value = o.nombreCorto || '';
    $('opNombreCompleto').value = o.nombreCompleto || '';
    $('opCargoRol').value = o.cargoRol || 'Operador OTI';
    $('opDni').value = o.dni || '';
    $('opCorreo').value = o.correo || '';
    $('opTelefono').value = o.telefono || '';
    $('opActivo').value = (String(o.activo || 'SI').toUpperCase() === 'NO') ? 'NO' : 'SI';
    $('operadorModal').classList.remove('hidden');
  }

  async function saveOperadorModal() {
    const nombreCorto = $('opNombreCorto').value.trim();
    if (!nombreCorto) { toast('Ingresa el nombre práctico del operador.', 'warn'); return; }
    setLoading(true, 'Guardando operador en Operadores_OTI...');
    try {
      const res = await window.callApi('guardarOperadorOti', {
        password: state.password,
        datos: {
          idOperador: $('opEditId').value.trim(),
          nombreCorto: nombreCorto,
          nombreCompleto: $('opNombreCompleto').value.trim() || nombreCorto,
          cargoRol: $('opCargoRol').value.trim() || 'Operador OTI',
          dni: $('opDni').value.trim(),
          correo: $('opCorreo').value.trim(),
          telefono: $('opTelefono').value.trim(),
          activo: $('opActivo').value
        }
      });
      if (res && Array.isArray(res.operadores)) {
        await InventoryDB.saveOperadores(res.operadores);
        renderLoginOperadoresSelect(res.operadores, state.operador);
      }
      $('operadorModal').classList.add('hidden');
      toast('Operador guardado en Operadores_OTI.', 'ok');
      renderOperadoresList();
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  }

  /* ==================== HANDLERS GLOBALES (INLINE ONCLICK) ==================== */
  window._appOpenFicha = openFichaModal;
  window._appSendToTray = function (sbn) {
    $('fichaModal').classList.add('hidden');
    const r = addCodeToTray(sbn);
    toast(r.badge + ': ' + sbn, r.tone === 'ok' ? 'ok' : 'warn');
  };
  window._ingDup = function (uid, count) {
    const idx = state.ingresoRows.findIndex(function (x) { return x.uid === uid; });
    if (idx === -1) return;
    const base = state.ingresoRows[idx];
    for (let i = 0; i < count; i++) {
      state.ingresoRows.splice(idx + 1 + i, 0, createEmptyIngresoRow(base));
    }
    captureIngresoCabeceraFromDom();
    markDraftDirty('ing', false);
    renderIngresoRows();
  };
  window._ingDupN = function (uid) {
    const n = parseInt(prompt('¿Cuántas copias adicionales deseas crear? (se limpiará solo la Serie)', '4'), 10);
    if (!isNaN(n) && n > 0 && n <= 50) window._ingDup(uid, n);
  };
  window._ingDel = function (uid) {
    state.ingresoRows = state.ingresoRows.filter(function (x) { return x.uid !== uid; });
    captureIngresoCabeceraFromDom();
    markDraftDirty('ing', false);
    renderIngresoRows();
  };
  window._ingScanSerie = function (uid) {
    openScanner('SINGLE_INPUT', 'Escanear N° de Serie del Equipo', function (code) {
      const r = state.ingresoRows.find(function (x) { return x.uid === uid; });
      if (r) {
        r.serie = code;
        captureIngresoCabeceraFromDom();
        markDraftDirty('ing', false);
        renderIngresoRows();
        toast('Serie escaneada y sincronizada: ' + code, 'ok');
      }
    });
  };
  window._traySetEstado = function (sbn, val) {
    const t = state.tray.find(function (x) { return norm(x.codigoSbn) === norm(sbn); });
    if (t) { t.estadoUnac = val; saveTrayStorage(); renderTrayAndPreview(); }
  };
  window._trayRemove = function (sbn) {
    state.tray = state.tray.filter(function (x) { return norm(x.codigoSbn) !== norm(sbn); });
    saveTrayStorage();
    renderTrayAndPreview();
  };
  window._editUserByName = function (name) {
    const u = findUserByName(name) || { apellidosNombres: name };
    openUserModal(u, function () { renderTrayAndPreview(); });
  };
  window._editUserById = function (id) {
    const u = InventoryDB.cache.usuarios.find(function (x) { return x.idUsuario === id; });
    if (u) openUserModal(u);
  };
  window._editOperador = function (id) {
    const o = (InventoryDB.cache.operadores || []).find(function (x) { return x.idOperador === id; });
    if (o) openOperadorModal(o);
  };
  window._printPap = function (nro) {
    const p = InventoryDB.cache.papeletas.find(function (x) { return x.nroPapeleta === nro; });
    if (p) Anexo01Printer.printPapeletas([p]);
  };
  window._openRegModal = openRegularizarModal;
  window._openEditPapModal = openEditPapModal;
  window._epSetEstado = function (idx, val) {
    if (state.editPapItems[idx]) state.editPapItems[idx].estadoUnac = val;
  };
  window._epSetDetalle = function (idx, val) {
    if (state.editPapItems[idx]) state.editPapItems[idx].detalleAnexo01 = val;
  };
  window._epRemoveItem = function (idx) {
    if (state.editPapItems.length <= 1) return;
    state.editPapItems.splice(idx, 1);
    renderEditPapItems();
  };
  window._anularPap = async function (nro) {
    const motivo = prompt('¿Seguro que deseas ANULAR la papeleta ' + nro + '? Se liberarán sus bienes.\nMotivo (opcional):');
    if (motivo === null) return;
    setLoading(true, 'Anulando papeleta ' + nro + '...');
    try {
      await window.callApi('anularPapeleta', { password: state.password, operador: state.operador, nroPapeleta: nro, motivoAnulacion: motivo });
      toast('Papeleta ' + nro + ' anulada y bienes liberados.', 'ok');
      await syncWithServer(true);
    } catch (err) {
      toast('Error: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  /* ==================== INICIALIZACIÓN Y EVENTOS ==================== */
  const DEFAULT_OPERADORES = [
    { idOperador: 'OP-001', nombreCorto: 'Felix', cargoRol: 'Operador OTI', activo: 'SI' },
    { idOperador: 'OP-002', nombreCorto: 'Lyon', cargoRol: 'Operador OTI', activo: 'SI' }
  ];

  function renderLoginOperadoresSelect(list, preferredName) {
    const sel = $('loginOperador');
    if (!sel) return;
    const activos = (Array.isArray(list) ? list : []).filter(function (o) {
      return o && o.nombreCorto && String(o.activo || 'SI').toUpperCase() !== 'NO';
    });
    const finalList = activos.length ? activos : DEFAULT_OPERADORES;
    const prev = preferredName || sel.value || '';

    sel.innerHTML = finalList.map(function (o) {
      const label = o.nombreCorto + (o.cargoRol ? (' — ' + o.cargoRol) : '');
      return '<option value="' + esc(o.nombreCorto) + '">' + esc(label) + '</option>';
    }).join('');

    if (prev) {
      const match = finalList.find(function (o) { return normOperador(o.nombreCorto) === normOperador(prev); });
      if (match) sel.value = match.nombreCorto;
    }
  }

  async function refreshLoginOperadores(showToast) {
    const hint = $('loginOpHint');
    if (!navigator.onLine) {
      if (showToast) toast('Sin red: mostrando operadores guardados en IndexedDB.', 'warn');
      return;
    }
    try {
      if (hint) hint.textContent = 'Actualizando lista desde Operadores_OTI...';
      const res = await window.callApi('obtenerOperadoresLogin', {});
      if (res && Array.isArray(res.operadores) && res.operadores.length) {
        // Guardar en IndexedDB si aún no tenemos tabla completa o actualizar lista activa
        const merged = res.operadores.map(function (o) {
          const prev = (InventoryDB.cache.operadores || []).find(function (x) { return x.idOperador === o.idOperador; }) || {};
          return Object.assign({}, prev, o, { activo: 'SI' });
        });
        await InventoryDB.saveOperadores(merged);
        const lastOp = await InventoryDB.getMeta('lastOperador');
        renderLoginOperadoresSelect(merged, $('loginOperador').value || lastOp);
        if (hint) hint.textContent = 'Operadores cargados desde Operadores_OTI (' + merged.length + ' activos).';
        if (showToast) toast('Lista de operadores actualizada (' + merged.length + ').', 'ok');
      }
    } catch (err) {
      if (hint) hint.textContent = 'Elige tu usuario en celular y PC para sincronizar tus escaneos automáticamente.';
      if (showToast) toast('Usando operadores en caché: ' + err.message, 'warn');
    }
  }

  async function saveSessionStorage(password, operador, remember) {
    const obj = { password: password, operador: operador, remember: Boolean(remember) };
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(obj));
    } catch (e) {}
    try {
      await InventoryDB.putMeta('lastOperador', operador);
      if (remember) await InventoryDB.putMeta('activeSession', obj);
      else await InventoryDB.deleteMeta('activeSession');
      localStorage.removeItem(PERSIST_SESSION_KEY);
      localStorage.removeItem(OP_KEY);
    } catch (e) {}
  }

  async function clearSessionStorage() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(PERSIST_SESSION_KEY);
    } catch (e) {}
    try {
      await InventoryDB.deleteMeta('activeSession');
    } catch (e) {}
  }

  async function enterApp(password, operador, skipServerCheck, remember, initialCloudDraft) {
    state.password = password;
    state.operador = operador;
    state.rememberSession = remember !== undefined ? Boolean(remember) : true;
    await saveSessionStorage(password, operador, state.rememberSession);

    await InventoryDB.hydrateFromLocal();
    await loadLocalDraftStorage();

    $('loginScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    refreshAllViews();

    if (initialCloudDraft) {
      applyCloudDraft(initialCloudDraft, true);
    }

    if (!skipServerCheck) {
      await syncWithServer(InventoryDB.cache.bienes.length === 0);
    }
  }

  function wireEvents() {
    // Login
    if ($('btnReloadOperadores')) {
      $('btnReloadOperadores').addEventListener('click', function () { refreshLoginOperadores(true); });
    }
    $('loginForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      const op = $('loginOperador').value.trim();
      const pw = $('loginPassword').value.trim();
      const remember = $('loginRemember') ? $('loginRemember').checked : true;
      $('loginError').classList.add('hidden');
      setLoading(true, 'Validando acceso y cargando sesión...');
      try {
        const res = await window.callApi('validarAcceso', { password: pw, operador: op });
        if (res && Array.isArray(res.operadoresActivos)) state.operadoresActivos = res.operadoresActivos;
        if (res && Array.isArray(res.operadores)) await InventoryDB.saveOperadores(res.operadores);
        await enterApp(pw, (res && res.operador) || op, false, remember, res && res.borradorOperador);
      } catch (err) {
        $('loginError').textContent = err.message;
        $('loginError').classList.remove('hidden');
      } finally {
        setLoading(false);
      }
    });

    $('btnLogout').addEventListener('click', async function () {
      await clearSessionStorage();
      location.reload();
    });

    $('btnSyncTop').addEventListener('click', function () { syncWithServer(true); });

    // Navegación principal
    document.querySelectorAll('#mainNav .nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.dataset.tab); });
    });

    // Módulo 1: Verificación (Buscador rápido de Ambiente / Oficina)
    function stripAccents(s) {
      return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    }

    function renderVerifOficinaMatches() {
      const inp = $('verifOficinaSearch');
      const box = $('verifOficinaAcList');
      const q = stripAccents(inp.value);
      const ubis = InventoryDB.cache.ubicaciones.slice().sort(function (a, b) {
        return (a.oficina || '').localeCompare(b.oficina || '');
      });
      const matches = ubis.filter(function (u) {
        if (!q) return true;
        return stripAccents(u.oficina + ' ' + u.subArea).indexOf(q) !== -1;
      });

      if (!matches.length) {
        box.innerHTML = '<div class="ac-item" style="cursor:default;color:var(--text-muted);">No se encontraron ambientes con "' + esc(inp.value) + '"</div>';
        box.classList.remove('hidden');
        return;
      }

      box.innerHTML = matches.slice(0, 30).map(function (u) {
        return '<div class="ac-item" data-ofi="' + esc(u.oficina) + '">' +
          '<strong>' + esc(u.oficina) + '</strong>' +
          '<span>' + esc(u.subArea || '-') + ' · ' + (u.bienesRegistrados || 0) + ' bienes</span>' +
        '</div>';
      }).join('');
      box.classList.remove('hidden');

      box.querySelectorAll('.ac-item[data-ofi]').forEach(function (item) {
        item.addEventListener('mousedown', function (ev) {
          ev.preventDefault();
          seleccionarVerifOficina(item.dataset.ofi);
        });
      });
    }

    function seleccionarVerifOficina(oficina) {
      applyVerifOficinaToDom(oficina || '');
      $('verifOficinaAcList').classList.add('hidden');
      markDraftDirty('amb', !oficina);
      renderVerifRoom();
    }

    $('verifOficinaSearch').addEventListener('focus', renderVerifOficinaMatches);
    $('verifOficinaSearch').addEventListener('input', function () {
      $('verifOficinaSelect').value = '';
      $('btnClearVerifOfi').classList.toggle('hidden', !$('verifOficinaSearch').value.trim());
      renderVerifOficinaMatches();
    });
    $('verifOficinaSearch').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = $('verifOficinaAcList').querySelector('.ac-item[data-ofi]');
        if (first) seleccionarVerifOficina(first.dataset.ofi);
      }
    });
    $('verifOficinaSearch').addEventListener('blur', function () {
      setTimeout(function () { $('verifOficinaAcList').classList.add('hidden'); }, 180);
    });
    $('btnClearVerifOfi').addEventListener('click', function () {
      seleccionarVerifOficina('');
      $('verifOficinaSearch').focus();
    });
    $('btnOpenVerifScanner').addEventListener('click', function () {
      if (!$('verifOficinaSelect').value) { toast('Primero elige la oficina donde estás.', 'warn'); return; }
      openScanner('VERIF', 'Verificando: ' + $('verifOficinaSelect').value);
    });
    if ($('btnPullVerifCloud')) {
      $('btnPullVerifCloud').addEventListener('click', function () { pullCloudSession(true); });
    }
    $('btnVerifManual').addEventListener('click', function () {
      const code = $('verifManualInput').value.trim();
      if (!code) return;
      processVerificationScan(code);
      $('verifManualInput').value = '';
    });
    $('verifManualInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('btnVerifManual').click(); });
    document.querySelectorAll('#verifSubTabs .filter-pill').forEach(function (p) {
      p.addEventListener('click', function () {
        document.querySelectorAll('#verifSubTabs .filter-pill').forEach(function (x) { x.classList.remove('active'); });
        p.classList.add('active');
        state.verifSubTab = p.dataset.vview;
        renderVerifRoom();
      });
    });

    // Módulo 2: Inventario & Ficha
    $('invSearchInput').addEventListener('input', renderInventarioList);
    $('btnScanFicha').addEventListener('click', function () { openScanner('FICHA', 'Escanear Bien para Ver Ficha'); });
    document.querySelectorAll('#invFilterPills .filter-pill').forEach(function (p) {
      p.addEventListener('click', function () {
        document.querySelectorAll('#invFilterPills .filter-pill').forEach(function (x) { x.classList.remove('active'); });
        p.classList.add('active');
        state.invFilter = p.dataset.filter;
        renderInventarioList();
      });
    });
    $('btnCloseFicha').addEventListener('click', function () { $('fichaModal').classList.add('hidden'); });
    $('btnSaveFicha').addEventListener('click', saveFichaBien);
    $('btnFichaToTray').addEventListener('click', function () { window._appSendToTray(state.activeFichaSbn); });
    $('btnScanNuevoSbn').addEventListener('click', function () {
      openScanner('SINGLE_INPUT', 'Escanear Código SBN Oficial', function (code) { $('fichaNuevoSbn').value = code; });
    });
    $('btnScanFichaSerie').addEventListener('click', function () {
      openScanner('SINGLE_INPUT', 'Escanear Número de Serie', function (code) { $('fichaSerie').value = code; });
    });
    $('fichaHistoryDetails').addEventListener('toggle', function () {
      if ($('fichaHistoryDetails').open) loadFichaHistory();
    });

    // Módulo 3: Ingresos
    $('btnAddIngresoRow').addEventListener('click', function () {
      state.ingresoRows.push(createEmptyIngresoRow());
      captureIngresoCabeceraFromDom();
      markDraftDirty('ing', false);
      renderIngresoRows();
    });
    ['ingFecha', 'ingProveedor', 'ingOrdenCompra', 'ingExpedienteSgd', 'ingOficinaSelect', 'ingObservacion'].forEach(function (fid) {
      const el = $(fid);
      if (el) {
        const evt = el.tagName === 'SELECT' || el.type === 'date' ? 'change' : 'input';
        el.addEventListener(evt, function () {
          captureIngresoCabeceraFromDom();
          markDraftDirty('ing', false);
        });
      }
    });
    $('ingUsuarioSelect').addEventListener('change', function () {
      const u = findUserByName($('ingUsuarioSelect').value);
      if (u && u.unidadOficina) $('ingOficinaSelect').value = u.unidadOficina;
      captureIngresoCabeceraFromDom();
      markDraftDirty('ing', false);
    });
    if ($('btnPullIngresoCloud')) {
      $('btnPullIngresoCloud').addEventListener('click', function () { pullCloudSession(true); });
    }
    if ($('btnClearIngresoDraft')) {
      $('btnClearIngresoDraft').addEventListener('click', function () {
        if (!confirm('¿Limpiar el borrador actual de Ingresar Bienes (local y en la nube)?')) return;
        $('ingProveedor').value = '';
        $('ingOrdenCompra').value = '';
        $('ingExpedienteSgd').value = '';
        $('ingObservacion').value = '';
        $('ingPdfFile').value = '';
        state.ingresoRows = [createEmptyIngresoRow()];
        captureIngresoCabeceraFromDom();
        markDraftDirty('ing', true);
        renderIngresoRows();
        toast('Borrador de ingresos limpiado.', 'info');
      });
    }
    $('btnIngNuevoUsuario').addEventListener('click', function () {
      openUserModal({}, function (u) {
        if (u && u.apellidosNombres) {
          $('ingUsuarioSelect').value = u.apellidosNombres;
          if (u.unidadOficina) $('ingOficinaSelect').value = u.unidadOficina;
        }
      });
    });
    $('btnGuardarIngreso').addEventListener('click', submitIngresoBienes);

    // Módulo 4: Armador de Papeletas
    $('btnScanTray').addEventListener('click', function () { openScanner('TRAY', 'Pistolear Equipos para Papeleta'); });
    $('btnTrayManualAdd').addEventListener('click', function () {
      const code = $('trayManualInput').value.trim();
      if (!code) return;
      const r = addCodeToTray(code);
      toast(r.badge + ': ' + code, r.tone === 'ok' ? 'ok' : (r.tone === 'warn' ? 'warn' : 'err'));
      $('trayManualInput').value = '';
    });
    $('trayManualInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('btnTrayManualAdd').click(); });
    $('btnClearTray').addEventListener('click', function () {
      if (!state.tray.length || !confirm('¿Vaciar todos los bienes de la bandeja (en celular y PC)?')) return;
      state.tray = [];
      saveTrayStorage(true);
      renderTrayAndPreview();
    });
    if ($('btnPullTrayCloud')) {
      $('btnPullTrayCloud').addEventListener('click', function () { pullCloudSession(true); });
    }
    ['papFecha', 'papTipo', 'papDocAutoriza', 'papObservacion', 'papDestDni', 'papDestDir', 'papDestOfi', 'papDestSede'].forEach(function (fid) {
      const el = $(fid);
      if (el) {
        const evt = el.tagName === 'SELECT' || el.type === 'date' ? 'change' : 'input';
        el.addEventListener(evt, function () { saveTrayStorage(false); });
      }
    });
    $('btnMarkAllRaee').addEventListener('click', function () { state.tray.forEach(function (t) { t.estadoUnac = 'X'; }); saveTrayStorage(); renderTrayAndPreview(); });
    $('btnMarkAllMalo').addEventListener('click', function () { state.tray.forEach(function (t) { t.estadoUnac = 'M'; }); saveTrayStorage(); renderTrayAndPreview(); });
    $('btnMarkAllRegular').addEventListener('click', function () { state.tray.forEach(function (t) { t.estadoUnac = 'R'; }); saveTrayStorage(); renderTrayAndPreview(); });
    $('papMotivo').addEventListener('change', function () {
      if ($('papMotivo').value === 'PARA BAJA') $('papSplitByCat').checked = true;
      saveTrayStorage(false);
      renderTrayAndPreview();
    });
    $('papSplitByCat').addEventListener('change', function () {
      saveTrayStorage(false);
      renderTrayAndPreview();
    });
    $('papDestinoSelect').addEventListener('change', function () {
      const u = findUserByName($('papDestinoSelect').value);
      if (u) {
        $('papDestDni').value = u.dni || '';
        $('papDestDir').value = u.direccion || '';
        $('papDestOfi').value = u.unidadOficina || '';
        $('papDestSede').value = u.localSede || InventoryDB.cache.config.localSedeDefecto || '';
      }
      saveTrayStorage(false);
    });
    $('btnEditDestino').addEventListener('click', function () {
      const name = $('papDestinoSelect').value;
      if (!name) { toast('Primero elige un usuario destino.', 'warn'); return; }
      openUserModal(findUserByName(name) || { apellidosNombres: name }, function (u) {
        if (u) {
          $('papDestinoSelect').value = u.apellidosNombres;
          $('papDestinoSelect').dispatchEvent(new Event('change'));
        }
      });
    });
    $('btnNewDestino').addEventListener('click', function () {
      openUserModal({}, function (u) {
        if (u) {
          $('papDestinoSelect').value = u.apellidosNombres;
          $('papDestinoSelect').dispatchEvent(new Event('change'));
        }
      });
    });
    $('btnGeneratePapeletas').addEventListener('click', generatePapeletasBatch);

    // Módulo 5: Papeletas
    document.querySelectorAll('#papFilterPills .filter-pill').forEach(function (p) {
      p.addEventListener('click', function () {
        document.querySelectorAll('#papFilterPills .filter-pill').forEach(function (x) { x.classList.remove('active'); });
        p.classList.add('active');
        state.papFilter = p.dataset.pfilter;
        renderPapeletasList();
      });
    });
    $('btnCloseReg').addEventListener('click', function () { $('regularizarModal').classList.add('hidden'); });
    $('btnConfirmRegularizar').addEventListener('click', confirmRegularizar);

    // Modal Editar Papeleta (PENDIENTE_FIRMA)
    $('btnCloseEditPap').addEventListener('click', function () { $('editPapModal').classList.add('hidden'); });
    $('epDestSelect').addEventListener('change', function () {
      const u = findUserByName($('epDestSelect').value);
      if (u) {
        $('epUsrDest').value = u.apellidosNombres || '';
        $('epDniDest').value = u.dni || '';
        $('epDirDest').value = u.direccion || '';
        $('epOfiDest').value = u.unidadOficina || '';
        $('epSedeDest').value = u.localSede || InventoryDB.cache.config.localSedeDefecto || '';
      }
    });
    $('btnEpAddBien').addEventListener('click', function () {
      const code = $('epAddCodeInput').value.trim();
      if (!code) return;
      addBienToEditPap(code);
      $('epAddCodeInput').value = '';
    });
    $('epAddCodeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('btnEpAddBien').click(); });
    $('btnEpScanBien').addEventListener('click', function () {
      openScanner('SINGLE_INPUT', 'Escanear Bien para Agregar a Papeleta', function (code) {
        addBienToEditPap(code);
      });
    });
    $('btnSaveEditPap').addEventListener('click', function () { saveEditPapeleta(false); });
    $('btnSavePrintEditPap').addEventListener('click', function () { saveEditPapeleta(true); });

    // Módulo 6: Directorio
    document.querySelectorAll('#dirTabs .filter-pill').forEach(function (p) {
      p.addEventListener('click', function () {
        document.querySelectorAll('#dirTabs .filter-pill').forEach(function (x) { x.classList.remove('active'); });
        p.classList.add('active');
        state.dirTab = p.dataset.dir;
        renderDirectorio();
      });
    });
    $('dirSearchInput').addEventListener('input', renderDirectorio);
    $('btnAddUserDir').addEventListener('click', function () { openUserModal({}); });
    $('btnAddUbiDir').addEventListener('click', async function () {
      const ofi = prompt('Nombre de la nueva Oficina / Ambiente (ej. FCS·Laboratorio 3):');
      if (!ofi || !ofi.trim()) return;
      const sub = prompt('Sub-Área (ej. Laboratorio, CTIC, Decanato):', 'Oficina') || 'Oficina';
      setLoading(true, 'Creando oficina...');
      try {
        await window.callApi('guardarUbicacion', { password: state.password, datos: { subArea: sub.trim(), oficina: ofi.trim() } });
        toast('Oficina creada.', 'ok');
        await syncWithServer(true);
      } catch (err) { toast('Error: ' + err.message, 'err'); }
      finally { setLoading(false); }
    });
    $('btnCloseUserModal').addEventListener('click', function () { $('userModal').classList.add('hidden'); });
    $('btnSaveUserModal').addEventListener('click', saveUserModal);

    // Módulo 7: Resumen y Config
    $('btnForceSync').addEventListener('click', function () { syncWithServer(true); });
    $('btnFlushQueue').addEventListener('click', function () { flushOfflineQueue(false); });
    $('btnSaveConfig').addEventListener('click', async function () {
      setLoading(true, 'Guardando configuración...');
      try {
        const nuevaPass = $('cfgNewPass').value.trim();
        await window.callApi('guardarConfiguracion', {
          password: state.password,
          nuevaConfig: {
            campanaActiva: $('cfgCampana').value.trim(),
            localSedeDefecto: $('cfgSede').value.trim(),
            passwordAcceso: nuevaPass || undefined
          }
        });
        if (nuevaPass) {
          state.password = nuevaPass;
          saveSessionStorage(state.password, state.operador, state.rememberSession);
        }
        toast('Configuración guardada.', 'ok');
        await syncWithServer(true);
      } catch (err) { toast('Error: ' + err.message, 'err'); }
      finally { setLoading(false); }
    });

    // Operadores OTI modal
    if ($('btnAddOperador')) $('btnAddOperador').addEventListener('click', function () { openOperadorModal({}); });
    if ($('btnCloseOpModal')) $('btnCloseOpModal').addEventListener('click', function () { $('operadorModal').classList.add('hidden'); });
    if ($('btnSaveOpModal')) $('btnSaveOpModal').addEventListener('click', saveOperadorModal);

    // Scanner modal controls
    $('btnCloseScanner').addEventListener('click', closeScanner);
    $('btnSwitchLens').addEventListener('click', function () { if (state.scanner) state.scanner.switchLens(); });
    $('btnTorch').addEventListener('click', function () { if (state.scanner) state.scanner.toggleTorch(); });
    $('scannerTapArea').addEventListener('click', function () { if (state.scanner) state.scanner.refocus(); });

    // Eventos de red y continuidad automática Celular <-> PC al volver a la pestaña
    window.addEventListener('online', function () {
      updateSyncPill();
      flushOfflineQueue(false);
      pushCloudDraft(true);
    });
    window.addEventListener('offline', function () {
      updateSyncPill();
      updateCloudDraftBars();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.password && navigator.onLine) {
        if (Date.now() - (state.draftMeta.lastCloudPullAt || 0) > 8000) {
          pullCloudSession(false);
        }
      }
    });
    window.addEventListener('focus', function () {
      if (state.password && navigator.onLine) {
        if (Date.now() - (state.draftMeta.lastCloudPullAt || 0) > 8000) {
          pullCloudSession(false);
        }
      }
    });
  }

  // Arranque
  document.addEventListener('DOMContentLoaded', async function () {
    const ver = 'v' + ((window.APP_CONFIG && window.APP_CONFIG.APP_VERSION) || '1.5');
    if ($('loginVersionChip')) $('loginVersionChip').textContent = ver;
    if ($('topbarVersionChip')) $('topbarVersionChip').textContent = ver;
    document.title = 'Inventario OTI — FCS UNAC ' + ver;

    wireEvents();

    // 1. Hidratar IndexedDB al arrancar (operadores, sesión guardada, catálogos)
    let savedSession = null;
    let lastOp = '';
    try {
      await InventoryDB.hydrateFromLocal();
      lastOp = (await InventoryDB.getMeta('lastOperador')) || localStorage.getItem(OP_KEY) || '';
      renderLoginOperadoresSelect(InventoryDB.cache.operadores, lastOp);

      const sRaw = sessionStorage.getItem(SESSION_KEY);
      if (sRaw) savedSession = JSON.parse(sRaw);
      if (!savedSession) savedSession = await InventoryDB.getMeta('activeSession');
      if (!savedSession) {
        const legacyPersist = localStorage.getItem(PERSIST_SESSION_KEY);
        if (legacyPersist) savedSession = JSON.parse(legacyPersist);
      }
    } catch (e) {}

    if (savedSession && savedSession.password && savedSession.operador) {
      await enterApp(savedSession.password, savedSession.operador, false, savedSession.remember !== false, null);
      return;
    }

    // 2. En pantalla de login, actualizar lista de Operadores_OTI desde Sheets en segundo plano
    refreshLoginOperadores(false);
  });
})();
