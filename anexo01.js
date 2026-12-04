/**
 * Generador Oficial de Impresión / PDF — ANEXO N° 01 UNAC
 * "ORDEN DE SALIDA, REINGRESO Y DESPLAZAMIENTO INTERNO Y EXTERNO DE BIENES MUEBLES PATRIMONIALES"
 * Soporta 1 papeleta o un lote completo (1 hoja A4 por cada papeleta, máx. 7 ítems por hoja).
 */
(function () {
  function esc(v) {
    return String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatFechaEs(isoStr) {
    const s = String(isoStr || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return s || '____ / ____ / ______';
    const meses = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const mes = meses[parseInt(m[2], 10) - 1] || m[2];
    return 'Bellavista, ' + m[3] + ' de ' + mes + ' de ' + m[1];
  }

  function renderCheckbox(checked) {
    return '<span class="chk">' + (checked ? 'X' : '&nbsp;') + '</span>';
  }

  function renderPageHtml(pap, pageIndex, totalPages) {
    const tipo = String(pap.tipo || '').toUpperCase();
    const motivo = String(pap.motivo || '').toUpperCase();
    const items = Array.isArray(pap.items) ? pap.items : [];

    let rowsHtml = '';
    for (let i = 0; i < 7; i++) {
      const it = items[i] || null;
      rowsHtml +=
        '<tr>' +
          '<td class="c-item">' + (i + 1) + '</td>' +
          '<td class="c-sbn">' + (it ? esc(it.codigoSbn) : '&nbsp;') + '</td>' +
          '<td class="c-desc">' + (it ? esc(it.descripcionSbn) : '&nbsp;') + '</td>' +
          '<td class="c-det">' + (it ? esc(it.detalleAnexo01) : '&nbsp;') + '</td>' +
          '<td class="c-est">' + (it ? esc(it.estadoUnac) : '&nbsp;') + '</td>' +
        '</tr>';
    }

    const obsExtra = [];
    if (pap.observacion) obsExtra.push(pap.observacion);
    if (pap.nroPapeleta) obsExtra.push('Ref. OTI-FCS: ' + pap.nroPapeleta);
    const obsTexto = obsExtra.join(' — ');

    return (
      '<div class="sheet">' +
        '<div class="hdr">' +
          '<div class="hdr-crest">' +
            '<svg viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">' +
              '<circle cx="32" cy="32" r="29" fill="#0d4a7a" stroke="#1e3a5f" stroke-width="2.5"/>' +
              '<circle cx="32" cy="32" r="23" fill="#ffffff" stroke="#c9a227" stroke-width="1.8"/>' +
              '<text x="32" y="29" text-anchor="middle" font-family="Georgia,serif" font-size="11" font-weight="bold" fill="#0d4a7a">UNAC</text>' +
              '<text x="32" y="42" text-anchor="middle" font-family="Arial,sans-serif" font-size="8" font-weight="bold" fill="#8b6914">1966</text>' +
            '</svg>' +
          '</div>' +
          '<div class="hdr-title">' +
            '<div class="uni">Universidad Nacional del Callao</div>' +
            '<div class="ufgp">UNIDAD FUNCIONAL DE GESTIÓN PATRIMONIAL</div>' +
          '</div>' +
          '<div class="hdr-reg">' +
            '<div class="reg-label">N° REG.:</div>' +
            '<div class="reg-val">' + esc(pap.nroRegPatrimonio || '') + '</div>' +
            '<div class="ref-oti">' + esc(pap.nroPapeleta || '') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="hdr-bar"></div>' +

        '<div class="doc-title">' +
          '<div class="anexo">ANEXO N° 01</div>' +
          '<div class="sub">ORDEN DE SALIDA, REINGRESO Y DESPLAZAMIENTO INTERNO Y EXTERNO DE BIENES MUEBLES PATRIMONIALES</div>' +
        '</div>' +

        '<div class="fecha-line">' +
          '<strong>FECHA:</strong> <span class="dotted wide">' + esc(formatFechaEs(pap.fechaEmision)) + '</span>' +
        '</div>' +

        '<table class="checks-table">' +
          '<tr>' +
            '<td class="lbl"><strong>TIPO:</strong></td>' +
            '<td>SALIDA ' + renderCheckbox(tipo === 'SALIDA') + '</td>' +
            '<td>REINGRESO ' + renderCheckbox(tipo === 'REINGRESO') + '</td>' +
            '<td>DESPLAZAMIENTO INTERNO ' + renderCheckbox(tipo === 'DESPLAZAMIENTO INTERNO') + '</td>' +
          '</tr>' +
          '<tr>' +
            '<td class="lbl"><strong>MOTIVO:</strong></td>' +
            '<td>MANTENIMIENTO ' + renderCheckbox(motivo === 'MANTENIMIENTO') + '</td>' +
            '<td>EVENTO ' + renderCheckbox(motivo === 'EVENTO') + '</td>' +
            '<td>PARA BAJA ' + renderCheckbox(motivo === 'PARA BAJA') + '</td>' +
          '</tr>' +
        '</table>' +

        '<div class="auth-line">' +
          '<strong><u>DOCUMENTO QUE AUTORIZA EL TRASLADO</u>:</strong> ' +
          '<span class="dotted wide">' + esc(pap.docAutoriza || '') + '</span>' +
        '</div>' +

        '<table class="parties-table">' +
          '<tr>' +
            '<td class="party-col">' +
              '<div class="sec-head">1.- DATOS DEL RESPONSABLE:</div>' +
              '<div class="field-row"><span class="fl">Nombres y Apellidos:</span><span class="fv">' + esc(pap.responsableOrigen) + '</span></div>' +
              '<div class="field-row"><span class="fl">DNI:</span><span class="fv">' + esc(pap.dniOrigen) + '</span></div>' +
              '<div class="field-row"><span class="fl">Correo electrónico:</span><span class="fv">' + esc(pap.correoOrigen) + '</span></div>' +
              '<div class="field-row"><span class="fl">Unidad u oficina:</span><span class="fv">' + esc(pap.oficinaOrigen) + '</span></div>' +
              '<div class="field-row"><span class="fl">Local o Sede:</span><span class="fv">' + esc(pap.sedeOrigen) + '</span></div>' +
            '</td>' +
            '<td class="party-col">' +
              '<div class="sec-head">DESTINO:</div>' +
              '<div class="field-row"><span class="fl">Usuario:</span><span class="fv">' + esc(pap.usuarioDestino) + '</span></div>' +
              '<div class="field-row"><span class="fl">DNI:</span><span class="fv">' + esc(pap.dniDestino) + '</span></div>' +
              '<div class="field-row"><span class="fl">Dirección:</span><span class="fv">' + esc(pap.direccionDestino) + '</span></div>' +
              '<div class="field-row"><span class="fl">Unidad u oficina:</span><span class="fv">' + esc(pap.oficinaDestino) + '</span></div>' +
              '<div class="field-row"><span class="fl">Local o Sede:</span><span class="fv">' + esc(pap.sedeDestino) + '</span></div>' +
            '</td>' +
          '</tr>' +
        '</table>' +

        '<div class="sec-head" style="margin:10px 0 5px;">2.- DE LOS BIENES MUEBLES Y EQUIPOS:</div>' +

        '<table class="items-table">' +
          '<thead>' +
            '<tr>' +
              '<th style="width:6%;">ÍTEM</th>' +
              '<th style="width:17%;">CÓDIGO PATRIMONIAL</th>' +
              '<th style="width:27%;">DESCRIPCIÓN</th>' +
              '<th style="width:39%;">MARCA / MODELO / SERIE / TIPO / COLOR / OTROS</th>' +
              '<th style="width:11%;">ESTADO<br><span style="font-size:7.5pt;font-weight:normal;">(N.B.R.M.X.Y)</span></th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +

        '<table class="sign-table">' +
          '<tr class="sign-space">' +
            '<td></td><td></td><td></td><td></td>' +
          '</tr>' +
          '<tr class="sign-labels">' +
            '<td>Responsable del bien</td>' +
            '<td>Receptor del bien</td>' +
            '<td>Decano/Director/Jefe</td>' +
            '<td>Jefe(a) de la Unidad Funcional de Gestión Patrimonial</td>' +
          '</tr>' +
        '</table>' +

        '<div class="obs-line">' +
          '<strong>Observación:</strong> <span class="dotted wide">' + esc(obsTexto) + '</span>' +
        '</div>' +

        '<div class="notas">' +
          '<div><strong>NOTA:</strong> 1.- Estado del Bien: Nuevo (N), Bueno (B), Malo (M), Regular (R), RAEE (X), Chatarra (Y).</div>' +
          '<div style="padding-left:38px;">2.- La papeleta de traslado es provisional, se regulariza con el cargo personal con sus respectivas firmas del usuario.</div>' +
          '<div style="padding-left:38px;">3.- Desplazamiento externo adjuntar copia de consulta RUC/DNI/Carnet de trabajador.</div>' +
        '</div>' +

        '<div class="footer">' +
          '<div class="footer-left">' +
            '<div>http://www.unac.edu.pe/oficina-de-gestión-patrimonial.html</div>' +
            '<div>Av. Juan Pablo II 306, Bellavista – Callao &nbsp;|&nbsp; E-mail: ogp@unac.edu.pe</div>' +
          '</div>' +
          '<div class="footer-right">Página ' + (pageIndex + 1) + ' de ' + totalPages + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function printPapeletas(papeletasList) {
    const lista = Array.isArray(papeletasList) ? papeletasList : [papeletasList];
    if (!lista.length) return;

    let pagesHtml = '';
    for (let i = 0; i < lista.length; i++) {
      pagesHtml += renderPageHtml(lista[i], i, lista.length);
    }

    const docTitle = lista.length === 1
      ? ('Anexo01_' + (lista[0].nroPapeleta || 'OTI'))
      : ('Anexo01_Lote_' + lista.length + '_Papeletas');

    const fullHtml =
      '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">' +
      '<title>' + esc(docTitle) + '</title>' +
      '<style>' +
        '@page { size: A4 portrait; margin: 10mm 12mm; }' +
        '* { box-sizing: border-box; }' +
        'body { margin: 0; padding: 0; font-family: "Times New Roman", Georgia, serif; color: #111; background: #e2e8f0; }' +
        '.toolbar { position: sticky; top: 0; z-index: 50; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-family: system-ui, -apple-system, sans-serif; box-shadow: 0 2px 10px rgba(0,0,0,0.25); }' +
        '.toolbar-title { font-size: 14px; font-weight: 700; }' +
        '.toolbar-actions { display: flex; gap: 8px; }' +
        '.tbtn { border: none; border-radius: 8px; padding: 9px 16px; font-size: 13px; font-weight: 700; cursor: pointer; }' +
        '.tbtn-print { background: #2563eb; color: #fff; }' +
        '.tbtn-close { background: #334155; color: #e2e8f0; }' +
        '.sheet { width: 210mm; min-height: 277mm; margin: 12px auto; padding: 10mm 12mm; background: #fff; box-shadow: 0 4px 20px rgba(0,0,0,0.18); page-break-after: always; display: flex; flex-direction: column; }' +
        '.sheet:last-child { page-break-after: auto; }' +
        '.hdr { display: flex; align-items: center; gap: 10px; }' +
        '.hdr-crest { flex-shrink: 0; }' +
        '.hdr-title { flex: 1; text-align: center; }' +
        '.hdr-title .uni { font-size: 20pt; font-weight: bold; color: #1b6091; line-height: 1.05; }' +
        '.hdr-title .ufgp { font-size: 11.5pt; color: #2b5c82; letter-spacing: 0.4px; margin-top: 2px; }' +
        '.hdr-reg { width: 115px; text-align: right; font-family: Arial, sans-serif; }' +
        '.reg-label { font-size: 8.5pt; font-weight: bold; color: #64748b; }' +
        '.reg-val { min-height: 16px; border-bottom: 1px solid #94a3b8; font-size: 9pt; font-weight: bold; color: #0f172a; }' +
        '.ref-oti { font-size: 8pt; color: #1e40af; font-weight: bold; margin-top: 2px; }' +
        '.hdr-bar { height: 4px; background: linear-gradient(90deg, #1b6091 0%, #5b9bd5 60%, #94a3b8 100%); margin: 6px 0 8px; }' +
        '.doc-title { text-align: center; margin-bottom: 10px; }' +
        '.doc-title .anexo { font-size: 10.5pt; font-weight: bold; }' +
        '.doc-title .sub { font-size: 10.5pt; font-weight: bold; line-height: 1.25; margin-top: 2px; }' +
        '.fecha-line { font-size: 10pt; margin-bottom: 10px; display: flex; align-items: baseline; gap: 6px; }' +
        '.dotted { border-bottom: 1px dotted #333; display: inline-block; padding: 0 4px; min-height: 15px; }' +
        '.dotted.wide { flex: 1; }' +
        '.checks-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 9.5pt; }' +
        '.checks-table td { padding: 4px 6px; vertical-align: middle; }' +
        '.checks-table td.lbl { width: 14%; }' +
        '.chk { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 17px; border: 1.3px solid #111; font-family: Arial, sans-serif; font-size: 10.5pt; font-weight: 800; margin-left: 5px; vertical-align: middle; }' +
        '.auth-line { font-size: 9.5pt; margin-bottom: 10px; display: flex; align-items: baseline; gap: 6px; }' +
        '.parties-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 6px; }' +
        '.party-col { width: 50%; vertical-align: top; padding-right: 10px; }' +
        '.party-col:last-child { padding-right: 0; padding-left: 10px; }' +
        '.sec-head { font-size: 10pt; font-weight: bold; margin-bottom: 5px; }' +
        '.field-row { display: flex; align-items: baseline; gap: 4px; margin-bottom: 4px; font-size: 9.2pt; }' +
        '.field-row .fl { font-weight: bold; white-space: nowrap; }' +
        '.field-row .fv { flex: 1; border-bottom: 1px dotted #333; min-height: 14px; padding: 0 3px; font-family: Arial, sans-serif; font-size: 8.6pt; word-break: break-word; }' +
        '.items-table { width: 100%; border-collapse: collapse; margin-bottom: 0; font-family: Arial, sans-serif; }' +
        '.items-table th, .items-table td { border: 1px solid #111; padding: 5px 5px; }' +
        '.items-table th { font-size: 8.2pt; font-weight: bold; text-align: center; background: #f8fafc; }' +
        '.items-table td { font-size: 8.3pt; height: 30px; vertical-align: middle; }' +
        '.items-table .c-item { text-align: center; font-weight: bold; }' +
        '.items-table .c-sbn { text-align: center; font-weight: bold; white-space: nowrap; }' +
        '.items-table .c-desc { text-align: left; }' +
        '.items-table .c-det { text-align: left; font-size: 7.8pt; }' +
        '.items-table .c-est { text-align: center; font-weight: bold; font-size: 9.5pt; }' +
        '.sign-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: -1px; }' +
        '.sign-table td { border: 1px solid #111; text-align: center; }' +
        '.sign-space td { height: 74px; }' +
        '.sign-labels td { padding: 5px 4px; font-size: 8.8pt; font-weight: bold; line-height: 1.15; }' +
        '.obs-line { font-size: 9.2pt; margin-top: 10px; display: flex; align-items: baseline; gap: 6px; }' +
        '.notas { margin-top: 8px; font-size: 8pt; line-height: 1.35; }' +
        '.footer { margin-top: auto; padding-top: 10px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 8pt; color: #334155; font-family: Arial, sans-serif; }' +
        '.footer-right { font-weight: bold; white-space: nowrap; }' +
        '@media print {' +
          'body { background: #fff; }' +
          '.toolbar { display: none !important; }' +
          '.sheet { width: auto; min-height: 274mm; margin: 0; padding: 0; box-shadow: none; }' +
        '}' +
      '</style>' +
      '</head><body>' +
        '<div class="toolbar">' +
          '<div class="toolbar-title">ANEXO N° 01 UNAC — ' + lista.length + (lista.length === 1 ? ' papeleta' : ' papeletas') + '</div>' +
          '<div class="toolbar-actions">' +
            '<button class="tbtn tbtn-print" onclick="window.print()">Imprimir / Guardar PDF</button>' +
            '<button class="tbtn tbtn-close" onclick="window.close()">Cerrar</button>' +
          '</div>' +
        '</div>' +
        pagesHtml +
      '</body></html>';

    const win = window.open('', '_blank');
    if (!win) {
      alert('El navegador bloqueó la ventana emergente de impresión. Permite ventanas emergentes para este sitio e intenta de nuevo.');
      return;
    }
    win.document.open();
    win.document.write(fullHtml);
    win.document.close();
  }

  window.Anexo01Printer = {
    printPapeletas: printPapeletas
  };
})();
