/**
 * Motor de Escáner de Códigos de Barras Full-HD (reutilizable en todos los módulos).
 * Basado en el motor validado en producción:
 *  - Nativo Google ML Kit (window.BarcodeDetector) a 1920x1080 / 1280x720
 *  - Auto-selección de lente trasero principal con autoenfoque continuo (camera2 0)
 *  - Selector manual de lentes traseros + Linterna + Toque para enfocar
 *  - Respaldo automático con html5-qrcode para iOS/Firefox
 *  - Feedback sonoro (Web Audio API) y vibración
 */
(function () {
  const STORAGE_KEY_CAM = 'oti_inv_camera_id_v1';
  const COOLDOWN_MS = 1800;

  let audioCtx = null;

  function initAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    } catch (e) {}
  }

  function beep(freq, durationMs, type, gainVal) {
    try {
      initAudio();
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type || 'sine';
      osc.frequency.value = freq || 880;
      gain.gain.setValueAtTime(gainVal || 0.16, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + (durationMs / 1000));
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + (durationMs / 1000));
    } catch (e) {}
  }

  function feedback(kind) {
    if (kind === 'ok') {
      beep(980, 95, 'sine', 0.18);
      if (navigator.vibrate) navigator.vibrate(45);
    } else if (kind === 'warn') {
      beep(540, 120, 'triangle', 0.18);
      setTimeout(function () { beep(420, 140, 'triangle', 0.18); }, 135);
      if (navigator.vibrate) navigator.vibrate([70, 50, 70]);
    } else {
      beep(240, 220, 'sawtooth', 0.16);
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    }
  }

  function createScanner(opts) {
    const videoEl = opts.videoEl;
    const readerId = opts.readerId;
    const guideEl = opts.guideEl;
    const statusEl = opts.statusEl;
    const dotEl = opts.dotEl;
    const btnLens = opts.btnLens;
    const btnTorch = opts.btnTorch;
    const onCode = opts.onCode;
    const onError = opts.onError;

    const st = {
      running: false,
      paused: false,
      useNative: false,
      nativeStream: null,
      nativeDetector: null,
      nativeTimer: null,
      nativeBusy: false,
      html5Qr: null,
      rearCameras: [],
      camIdx: 0,
      selectedCamId: (function () { try { return localStorage.getItem(STORAGE_KEY_CAM) || ''; } catch (e) { return ''; } })(),
      autoSwitched: false,
      torchSupported: false,
      torchOn: false,
      lastCode: '',
      lastCodeAt: 0,
      lastStatus: 'Listo — Escaneo HD'
    };

    function setStatus(txt, tone) {
      if (statusEl) statusEl.textContent = txt;
      if (dotEl) {
        dotEl.className = 'status-dot' + (tone ? (' ' + tone) : '');
      }
    }

    function getActiveTrack() {
      try {
        if (st.nativeStream) {
          const t = st.nativeStream.getVideoTracks();
          if (t && t.length) return t[0];
        }
        const reader = document.getElementById(readerId);
        const v = reader ? reader.querySelector('video') : null;
        if (v && v.srcObject && v.srcObject.getVideoTracks) {
          const t = v.srcObject.getVideoTracks();
          if (t && t.length) return t[0];
        }
      } catch (e) {}
      return null;
    }

    function applyContinuousAF() {
      try {
        const tr = getActiveTrack();
        if (!tr || !tr.getCapabilities || !tr.applyConstraints) return;
        const caps = tr.getCapabilities();
        if (caps && Array.isArray(caps.focusMode) && caps.focusMode.indexOf('continuous') !== -1) {
          tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
        }
      } catch (e) {}
    }

    function refocus() {
      try {
        if (!st.running || st.paused) return;
        const tr = getActiveTrack();
        if (!tr || !tr.getCapabilities || !tr.applyConstraints) return;
        const caps = tr.getCapabilities();
        if (!caps || !Array.isArray(caps.focusMode)) return;
        if (caps.focusMode.indexOf('single-shot') !== -1) {
          setStatus('Enfocando...', 'busy');
          tr.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] })
            .then(function () {
              setTimeout(function () {
                applyContinuousAF();
                if (st.running && !st.paused) setStatus(st.lastStatus, 'ok');
              }, 420);
            }).catch(function () {});
        } else {
          applyContinuousAF();
        }
      } catch (e) {}
    }

    function checkTorch() {
      try {
        const tr = getActiveTrack();
        if (!tr || !tr.getCapabilities) return;
        const caps = tr.getCapabilities();
        if (caps && caps.torch) {
          st.torchSupported = true;
          if (btnTorch) {
            btnTorch.classList.remove('hidden');
            btnTorch.textContent = st.torchOn ? 'Linterna: ON' : 'Linterna: OFF';
            btnTorch.classList.toggle('active', st.torchOn);
          }
        }
      } catch (e) {}
    }

    function toggleTorch() {
      if (!st.running || !st.torchSupported) return;
      const tr = getActiveTrack();
      if (!tr || !tr.applyConstraints) return;
      const next = !st.torchOn;
      tr.applyConstraints({ advanced: [{ torch: next }] })
        .then(function () {
          st.torchOn = next;
          if (btnTorch) {
            btnTorch.textContent = st.torchOn ? 'Linterna: ON' : 'Linterna: OFF';
            btnTorch.classList.toggle('active', st.torchOn);
          }
        }).catch(function () {});
    }

    function enumerateRearLenses(hadSavedCam) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      navigator.mediaDevices.enumerateDevices().then(function (devices) {
        const cams = (devices || [])
          .filter(function (d) { return d.kind === 'videoinput'; })
          .map(function (d) { return { id: d.deviceId, label: d.label || '' }; });
        if (!cams.length) return;
        const rear = cams.filter(function (c) { return !/front|user|selfie|frontal/i.test(c.label); });
        st.rearCameras = rear.length ? rear : cams;

        const tr = getActiveTrack();
        let activeId = st.selectedCamId;
        let hasAF = true;
        let hasTorch = false;
        try {
          if (tr && tr.getSettings) {
            const s = tr.getSettings();
            if (s && s.deviceId) activeId = s.deviceId;
          }
          if (tr && tr.getCapabilities) {
            const caps = tr.getCapabilities();
            if (caps) {
              hasAF = Array.isArray(caps.focusMode) && caps.focusMode.indexOf('continuous') !== -1;
              hasTorch = Boolean(caps.torch);
            }
          }
        } catch (e) {}

        const idx = st.rearCameras.findIndex(function (c) { return c.id === activeId; });
        st.camIdx = idx >= 0 ? idx : 0;

        if (!hadSavedCam && !st.autoSwitched && st.rearCameras.length > 1) {
          let preferred = st.rearCameras.find(function (c) { return /camera2\s*0\b/i.test(c.label); }) || null;
          if (!preferred && (!hasAF || !hasTorch)) {
            preferred = st.rearCameras.find(function (c) { return c.id !== activeId; }) || null;
          }
          if (!preferred && st.camIdx === 0) {
            preferred = st.rearCameras[st.rearCameras.length - 1];
          }
          if (preferred && preferred.id && preferred.id !== activeId) {
            st.autoSwitched = true;
            st.selectedCamId = preferred.id;
            try { localStorage.setItem(STORAGE_KEY_CAM, preferred.id); } catch (e) {}
            stop().then(function () { start(preferred.id); });
            return;
          }
        }

        if (st.rearCameras[st.camIdx]) st.selectedCamId = st.rearCameras[st.camIdx].id;
        if (btnLens) {
          if (st.rearCameras.length > 1) {
            btnLens.textContent = 'Lente ' + (st.camIdx + 1) + '/' + st.rearCameras.length;
            btnLens.classList.remove('hidden');
          } else {
            btnLens.classList.add('hidden');
          }
        }
      }).catch(function () {});
    }

    function switchLens() {
      if (!st.rearCameras || st.rearCameras.length < 2) return;
      st.camIdx = (st.camIdx + 1) % st.rearCameras.length;
      const nextCam = st.rearCameras[st.camIdx];
      if (!nextCam) return;
      st.autoSwitched = true;
      st.selectedCamId = nextCam.id;
      try { localStorage.setItem(STORAGE_KEY_CAM, nextCam.id); } catch (e) {}
      if (btnLens) btnLens.textContent = 'Lente ' + (st.camIdx + 1) + '/' + st.rearCameras.length;
      stop().then(function () { start(nextCam.id); });
    }

    function handleDetected(raw) {
      if (st.paused) return;
      const code = String(raw || '').trim();
      if (!code) return;
      const now = Date.now();
      if (code === st.lastCode && (now - st.lastCodeAt) < COOLDOWN_MS) return;
      st.lastCode = code;
      st.lastCodeAt = now;
      if (typeof onCode === 'function') onCode(code);
    }

    function stopNative() {
      clearInterval(st.nativeTimer);
      st.nativeTimer = null;
      st.nativeBusy = false;
      st.nativeDetector = null;
      if (st.nativeStream) {
        try { st.nativeStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        st.nativeStream = null;
      }
      if (videoEl) {
        videoEl.srcObject = null;
        videoEl.classList.add('hidden');
      }
      if (guideEl) guideEl.classList.add('hidden');
      const rEl = document.getElementById(readerId);
      if (rEl) rEl.classList.remove('hidden');
      st.useNative = false;
    }

    async function tryNative(savedCamId) {
      try {
        if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
        const wanted = ['code_128', 'code_39', 'code_93', 'codabar', 'ean_13', 'ean_8', 'itf', 'pdf417', 'qr_code'];
        let supported = wanted;
        if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
          const avail = await window.BarcodeDetector.getSupportedFormats();
          supported = wanted.filter(function (f) { return avail.indexOf(f) !== -1; });
          if (!supported.length) return false;
        }
        const detector = new window.BarcodeDetector({ formats: supported });
        const constraintsList = [
          savedCamId ? { deviceId: { exact: savedCamId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
                     : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          savedCamId ? { deviceId: { exact: savedCamId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                     : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          { facingMode: 'environment' }
        ];
        let stream = null;
        for (let i = 0; i < constraintsList.length; i++) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: constraintsList[i] });
            if (i === 2 && savedCamId) {
              st.selectedCamId = '';
              try { localStorage.removeItem(STORAGE_KEY_CAM); } catch (e) {}
            }
            break;
          } catch (e) {}
        }
        if (!stream) return false;

        st.useNative = true;
        st.nativeStream = stream;
        st.nativeDetector = detector;
        st.nativeBusy = false;

        const rEl = document.getElementById(readerId);
        if (rEl) rEl.classList.add('hidden');
        if (videoEl) {
          videoEl.classList.remove('hidden');
          videoEl.srcObject = stream;
          await videoEl.play();
        }
        if (guideEl) guideEl.classList.remove('hidden');

        st.running = true;
        st.paused = false;

        const tr = getActiveTrack();
        const cfg = tr && tr.getSettings ? tr.getSettings() : null;
        const res = (cfg && cfg.width && cfg.height) ? (cfg.width + '×' + cfg.height) : 'HD';
        st.lastStatus = 'Cámara HD (' + res + ')';
        setStatus(st.lastStatus, 'ok');

        applyContinuousAF();
        checkTorch();
        enumerateRearLenses(Boolean(savedCamId));

        clearInterval(st.nativeTimer);
        st.nativeTimer = setInterval(function () {
          if (!st.useNative || !st.running || st.paused || st.nativeBusy) return;
          if (!st.nativeDetector || !videoEl || videoEl.readyState < 2) return;
          st.nativeBusy = true;
          st.nativeDetector.detect(videoEl)
            .then(function (barcodes) {
              st.nativeBusy = false;
              if (barcodes && barcodes.length) handleDetected(barcodes[0].rawValue);
            })
            .catch(function () { st.nativeBusy = false; });
        }, 75);
        return true;
      } catch (e) {
        stopNative();
        return false;
      }
    }

    async function startHtml5Fallback(savedCamId) {
      stopNative();
      if (typeof Html5Qrcode === 'undefined') {
        setStatus('Cámara no disponible', 'error');
        if (onError) onError('No se cargó la librería de cámara. Use el ingreso manual.');
        return;
      }
      const cfg = { verbose: false };
      if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        const F = Html5QrcodeSupportedFormats;
        cfg.formatsToSupport = [F.CODE_128, F.CODE_39, F.CODE_93, F.CODABAR, F.EAN_13, F.EAN_8, F.ITF, F.PDF_417, F.QR_CODE]
          .filter(function (x) { return x !== undefined; });
      }
      st.html5Qr = new Html5Qrcode(readerId, cfg);
      const qrbox = function (w, h) {
        return { width: Math.max(200, Math.min(340, Math.floor(w * 0.88))), height: Math.max(95, Math.min(150, Math.floor(h * 0.62))) };
      };
      const target = savedCamId ? savedCamId : { facingMode: 'environment' };
      const scanCfg = { fps: 18, qrbox: qrbox, experimentalFeatures: { useBarCodeDetectorIfSupported: true } };

      try {
        await st.html5Qr.start(target, scanCfg, handleDetected, function () {});
        st.running = true;
        st.paused = false;
        st.lastStatus = 'Escáner activo';
        setStatus(st.lastStatus, 'ok');
        applyContinuousAF();
        checkTorch();
        enumerateRearLenses(Boolean(savedCamId));
      } catch (err) {
        setStatus('Sin acceso a cámara', 'error');
        if (onError) onError('No se pudo abrir la cámara trasera. Verifique permisos o use búsqueda manual.');
      }
    }

    async function start(camIdOverride) {
      initAudio();
      await stop();
      const camId = camIdOverride !== undefined ? camIdOverride : st.selectedCamId;
      setStatus('Iniciando cámara HD...', 'busy');
      const ok = await tryNative(camId);
      if (!ok) {
        await startHtml5Fallback(camId);
      }
    }

    async function stop() {
      if (btnTorch) btnTorch.classList.add('hidden');
      st.torchSupported = false;
      st.torchOn = false;
      if (st.useNative || st.nativeStream) {
        stopNative();
        st.running = false;
        return;
      }
      if (st.html5Qr && st.running) {
        const qr = st.html5Qr;
        st.running = false;
        st.html5Qr = null;
        try { await qr.stop(); qr.clear(); } catch (e) {}
      } else {
        st.running = false;
        st.html5Qr = null;
      }
    }

    return {
      start: start,
      stop: stop,
      refocus: refocus,
      switchLens: switchLens,
      toggleTorch: toggleTorch,
      setPaused: function (v) { st.paused = Boolean(v); },
      isRunning: function () { return st.running; },
      resetCooldown: function () { st.lastCode = ''; st.lastCodeAt = 0; }
    };
  }

  window.BarcodeEngine = {
    createScanner: createScanner,
    feedback: feedback,
    initAudio: initAudio
  };
})();
