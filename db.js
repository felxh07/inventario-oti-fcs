/**
 * Capa de persistencia local IndexedDB + Índices en RAM (< 1 ms)
 * Sistema de Inventario OTI - FCS (UNAC)
 */
(function () {
  const DB_NAME = 'InventarioOTI_FCS_DB';
  const DB_VERSION = 2;
  const STORES = [
    { name: 'bienes', keyPath: 'codigoSbn' },
    { name: 'usuarios', keyPath: 'idUsuario' },
    { name: 'ubicaciones', keyPath: 'idUbicacion' },
    { name: 'catalogoBienes', keyPath: 'idCatalogo' },
    { name: 'papeletas', keyPath: 'nroPapeleta' },
    { name: 'ingresos', keyPath: 'idIngreso' },
    { name: 'verificaciones', keyPath: 'idVerif' },
    { name: 'operadores', keyPath: 'idOperador' },
    { name: 'borradores', keyPath: 'operadorKey' },
    { name: 'colaSync', keyPath: 'localId', autoIncrement: true },
    { name: 'meta', keyPath: 'key' }
  ];

  let dbInstance = null;

  // Espejo en memoria para búsquedas instantáneas (0 ms al escanear)
  const cache = {
    bienes: [],
    usuarios: [],
    ubicaciones: [],
    catalogoBienes: [],
    papeletas: [],
    ingresos: [],
    verificaciones: [],
    operadores: [],
    colaSync: [],
    config: {
      campanaActiva: 'INV-2026',
      localSedeDefecto: 'Sede Bellavista - FCS (Av. Juan Pablo II 306)',
      prefijoPapeleta: 'OTI-2026',
      prefijoIngreso: 'ING-2026',
      prefijoTempSbn: 'PEND-2026',
      versionCatalogo: 0
    },
    lastSync: '',
    // Índices O(1)
    bySbn: Object.create(null),
    bySbnClean: Object.create(null), // Sin guiones ni espacios (para códigos de barras SBN continuos)
    byCodInt: Object.create(null),
    bySerie: Object.create(null),
    marcasUnicas: [],
    categoriasUnicas: []
  };

  function norm(s) {
    return String(s || '').trim().toUpperCase();
  }

  function stripDashes(s) {
    return norm(s).replace(/[-\s]/g, '');
  }

  function openDb() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        const db = ev.target.result;
        STORES.forEach(function (st) {
          if (!db.objectStoreNames.contains(st.name)) {
            const opts = { keyPath: st.keyPath };
            if (st.autoIncrement) opts.autoIncrement = true;
            db.createObjectStore(st.name, opts);
          }
        });
      };
      req.onsuccess = function (ev) {
        dbInstance = ev.target.result;
        resolve(dbInstance);
      };
      req.onerror = function (ev) {
        reject(ev.target.error || new Error('No se pudo abrir IndexedDB.'));
      };
    });
  }

  function readAllFromStore(storeName) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function replaceStore(storeName, items) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.clear();
        const arr = Array.isArray(items) ? items : [];
        for (let i = 0; i < arr.length; i++) {
          store.put(arr[i]);
        }
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function putMeta(key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({ key: key, value: value });
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function getMeta(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('meta', 'readonly');
        const req = tx.objectStore('meta').get(key);
        req.onsuccess = function () { resolve(req.result ? req.result.value : null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function deleteMeta(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').delete(key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  async function saveOperadores(list) {
    const arr = Array.isArray(list) ? list : [];
    cache.operadores = arr;
    await replaceStore('operadores', arr);
    return arr;
  }

  function getBorrador(operadorKey) {
    const k = String(operadorKey || '').trim().toUpperCase();
    if (!k) return Promise.resolve(null);
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('borradores', 'readonly');
        const req = tx.objectStore('borradores').get(k);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function saveBorrador(doc) {
    if (!doc || !doc.operadorKey) return Promise.resolve();
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('borradores', 'readwrite');
        tx.objectStore('borradores').put(doc);
        tx.oncomplete = function () { resolve(doc); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function rebuildIndexes() {
    cache.bySbn = Object.create(null);
    cache.bySbnClean = Object.create(null);
    cache.byCodInt = Object.create(null);
    cache.bySerie = Object.create(null);

    const marcasSet = Object.create(null);
    const catsSet = Object.create(null);

    for (let i = 0; i < cache.bienes.length; i++) {
      const b = cache.bienes[i];
      const sbn = norm(b.codigoSbn);
      if (sbn) {
        cache.bySbn[sbn] = b;
        const clean = stripDashes(sbn);
        if (clean && !cache.bySbnClean[clean]) cache.bySbnClean[clean] = b;
      }
      const ci = norm(b.codigoInterno);
      if (ci && !cache.byCodInt[ci]) cache.byCodInt[ci] = b;
      const ser = norm(b.serie);
      if (ser && ser.length >= 4) {
        if (!cache.bySerie[ser]) cache.bySerie[ser] = b;
        if (ser.indexOf('||') !== -1) {
          ser.split('||').forEach(function (part) {
            const p = part.trim();
            if (p.length >= 4 && !cache.bySerie[p]) cache.bySerie[p] = b;
          });
        }
      }

      if (b.marca) marcasSet[b.marca.trim().toUpperCase()] = true;
      if (b.categoriaTi) catsSet[b.categoriaTi.trim()] = true;
    }

    for (let i = 0; i < cache.catalogoBienes.length; i++) {
      if (cache.catalogoBienes[i].categoriaTi) {
        catsSet[cache.catalogoBienes[i].categoriaTi.trim()] = true;
      }
    }

    cache.marcasUnicas = Object.keys(marcasSet).sort();
    cache.categoriasUnicas = Object.keys(catsSet).sort();
  }

  async function hydrateFromLocal() {
    await openDb();
    const [bienes, usuarios, ubicaciones, catalogoBienes, papeletas, ingresos, verificaciones, operadores, colaSync, metaRows] =
      await Promise.all([
        readAllFromStore('bienes'),
        readAllFromStore('usuarios'),
        readAllFromStore('ubicaciones'),
        readAllFromStore('catalogoBienes'),
        readAllFromStore('papeletas'),
        readAllFromStore('ingresos'),
        readAllFromStore('verificaciones'),
        readAllFromStore('operadores'),
        readAllFromStore('colaSync'),
        readAllFromStore('meta')
      ]);

    cache.bienes = bienes;
    cache.usuarios = usuarios;
    cache.ubicaciones = ubicaciones;
    cache.catalogoBienes = catalogoBienes;
    cache.papeletas = papeletas;
    cache.ingresos = ingresos;
    cache.verificaciones = verificaciones;
    cache.operadores = operadores;
    cache.colaSync = colaSync;

    metaRows.forEach(function (m) {
      if (m.key === 'config' && m.value) cache.config = Object.assign({}, cache.config, m.value);
      if (m.key === 'lastSync') cache.lastSync = m.value || '';
    });

    rebuildIndexes();
    return cache;
  }

  async function saveSnapshot(snap) {
    if (!snap || snap.upToDate) {
      const nowStr = new Date().toLocaleString('es-PE');
      cache.lastSync = nowStr;
      const tasks = [putMeta('lastSync', nowStr)];
      if (snap && Array.isArray(snap.operadores)) {
        cache.operadores = snap.operadores;
        tasks.push(replaceStore('operadores', cache.operadores));
      }
      await Promise.all(tasks);
      return cache;
    }

    cache.bienes = snap.bienes || [];
    cache.usuarios = snap.usuarios || [];
    cache.ubicaciones = snap.ubicaciones || [];
    cache.catalogoBienes = snap.catalogoBienes || [];
    cache.papeletas = snap.papeletas || [];
    cache.ingresos = snap.ingresos || [];
    cache.verificaciones = snap.verificacionesCampana || [];
    if (Array.isArray(snap.operadores)) cache.operadores = snap.operadores;
    if (snap.config) cache.config = Object.assign({}, cache.config, snap.config);
    cache.lastSync = new Date().toLocaleString('es-PE');

    await Promise.all([
      replaceStore('bienes', cache.bienes),
      replaceStore('usuarios', cache.usuarios),
      replaceStore('ubicaciones', cache.ubicaciones),
      replaceStore('catalogoBienes', cache.catalogoBienes),
      replaceStore('papeletas', cache.papeletas),
      replaceStore('ingresos', cache.ingresos),
      replaceStore('verificaciones', cache.verificaciones),
      replaceStore('operadores', cache.operadores),
      putMeta('config', cache.config),
      putMeta('lastSync', cache.lastSync)
    ]);

    rebuildIndexes();
    return cache;
  }

  async function addToSyncQueue(item) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction('colaSync', 'readwrite');
      const req = tx.objectStore('colaSync').add(item);
      req.onsuccess = function () {
        item.localId = req.result;
        cache.colaSync.push(item);
        resolve(item);
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function clearSyncQueueIds(localIds) {
    if (!localIds || !localIds.length) return;
    const db = await openDb();
    await new Promise(function (resolve, reject) {
      const tx = db.transaction('colaSync', 'readwrite');
      const store = tx.objectStore('colaSync');
      localIds.forEach(function (id) { store.delete(id); });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
    const setIds = new Set(localIds);
    cache.colaSync = cache.colaSync.filter(function (x) { return !setIds.has(x.localId); });
  }

  async function updateLocalBien(bien) {
    if (!bien || !bien.codigoSbn) return;
    const db = await openDb();
    await new Promise(function (resolve, reject) {
      const tx = db.transaction('bienes', 'readwrite');
      tx.objectStore('bienes').put(bien);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
    const idx = cache.bienes.findIndex(function (x) { return norm(x.codigoSbn) === norm(bien.codigoSbn); });
    if (idx >= 0) cache.bienes[idx] = bien;
    else cache.bienes.push(bien);
    rebuildIndexes();
  }

  /**
   * Búsqueda instantánea (< 1 ms) por Código SBN (con o sin guiones),
   * Código Interno o Número de Serie.
   */
  function findBienByCode(rawCode) {
    const q = norm(rawCode);
    if (!q) return null;
    if (cache.bySbn[q]) return { bien: cache.bySbn[q], matchBy: 'SBN' };
    const clean = stripDashes(q);
    if (clean && cache.bySbnClean[clean]) return { bien: cache.bySbnClean[clean], matchBy: 'SBN' };
    if (cache.byCodInt[q]) return { bien: cache.byCodInt[q], matchBy: 'COD_INT' };
    if (cache.bySerie[q]) return { bien: cache.bySerie[q], matchBy: 'SERIE' };
    return null;
  }

  window.InventoryDB = {
    cache: cache,
    hydrateFromLocal: hydrateFromLocal,
    saveSnapshot: saveSnapshot,
    saveOperadores: saveOperadores,
    getBorrador: getBorrador,
    saveBorrador: saveBorrador,
    getMeta: getMeta,
    putMeta: putMeta,
    deleteMeta: deleteMeta,
    addToSyncQueue: addToSyncQueue,
    clearSyncQueueIds: clearSyncQueueIds,
    updateLocalBien: updateLocalBien,
    findBienByCode: findBienByCode,
    rebuildIndexes: rebuildIndexes
  };
})();
