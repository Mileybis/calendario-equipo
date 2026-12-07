/* =====================================================================
   Hybrid Work Planner — REPORTE DE HORAS (PDF y Excel)
   El botón lo ven quienes administran y los roles de Gerente en adelante.
   Las librerías se descargan solo al generar un reporte, para no hacer
   más lenta la aplicación: jsPDF (PDF) y ExcelJS (Excel).
   ===================================================================== */
const LIB_PDF = ['https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js', 'sha384-qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3'];
const LIB_EXCEL = ['https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'];
// Colores del modo claro: [fondo, texto]
const COLOR_REP = {
  O: ['#E8ECFA', '#3A4A96'], R: ['#E4F2EC', '#2E6A55'], X: ['#F8E4F1', '#8A3D6B'], V: ['#FBF0DC', '#8A5A1E'], I: ['#F9E6E8', '#9A3B4A'],
  E: ['#EFE8FA', '#5E3E96'], P: ['#E0F1F4', '#1F6573'], VL: ['#FDE7DC', '#A2461E'], F: ['#ECEEF1', '#566070'], N: ['#FFFFFF', '#98A2AE']
};

function cargarLib([src, integrity]){
  return new Promise((ok, mal) => {
    if (document.querySelector(`script[src="${src}"][data-lista]`)) return ok();
    const s = document.createElement('script');
    Object.assign(s, { src, integrity, crossOrigin: 'anonymous' });
    s.onload = () => { s.dataset.lista = '1'; ok(); };
    s.onerror = () => { s.remove(); mal(new Error('No se pudo descargar la librería')); };
    document.head.append(s);
  });
}

/* ---------- Datos ---------- */
// Días guardados del período y primer día marcado de cada persona (antes de ese día no estaba en el equipo)
async function datosReporte(desde, hasta){
  const primero = {};
  if (state.mode === 'live' && sb){
    for (let i = 0; ; i += 1000){
      const { data, error } = await sb.from('schedule').select('person_id,day,status,note,horas_remoto,horas_actividad')
        .gte('day', ymd(desde)).lte('day', ymd(hasta)).order('day').order('person_id').range(i, i + 999);
      if (error) throw error;
      data.forEach(rowToDay);
      if (data.length < 1000) break;
    }
    await Promise.all(state.people.map(async p => {
      const { data, error } = await sb.from('schedule').select('day').eq('person_id', p.id).order('day').limit(1);
      if (error) throw error;
      primero[p.id] = data[0]?.day;
    }));
  } else state.people.forEach(p => { primero[p.id] = Object.keys(state.days[p.id] || {}).sort()[0]; });

  const dias = [];
  for (let d = new Date(desde); d <= hasta; d = addDays(d, 1)) if (isWeekday(d)) dias.push(d);
  const personas = state.people.map(p => {
    const ini = primero[p.id] ? ymd(mondayOf(parseYmd(primero[p.id]))) : null;
    const celdas = dias.map(d => holidayOf(d) ? { s: 'F' } : ini && ymd(d) >= ini ? committedEntry(p.id, d) : { s: 'N' });
    const t = { ofi: 0, rem: 0, act: 0, E: 0, VL: 0, aus: 0, sin: 0 };
    celdas.forEach(e => { const [o, r, a] = horasDe(e); t.ofi += o; t.rem += r; t.act += a; if (a) t[e.s] += a; if (AUSENCIAS.includes(e.s)) t.aus++; if (e.s === 'N') t.sin++; });
    return { p, celdas, ...t };
  });
  const suma = k => personas.reduce((n, x) => n + x[k], 0);
  return { desde, hasta, dias, personas, total: { ofi: suma('ofi'), rem: suma('rem'), act: suma('act'), E: suma('E'), VL: suma('VL'), aus: suma('aus'), sin: suma('sin') } };
}
const pctDe = (a, t) => { const n = t.ofi + t.rem + t.act; return n ? Math.round(a / n * 100) : 0; };
const fechaLarga = d => `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
const mesCompleto = r => r.desde.getDate() === 1 && sameDay(r.hasta, new Date(r.desde.getFullYear(), r.desde.getMonth() + 1, 0));
const periodoTxt = r => mesCompleto(r) ? `${cap(MESES[r.desde.getMonth()])} ${r.desde.getFullYear()}` : sameDay(r.desde, r.hasta) ? fechaLarga(r.desde) : `Del ${fechaLarga(r.desde)} al ${fechaLarga(r.hasta)}`;
const archivoRep = (r, ext) => `Reporte_horas_${mesCompleto(r) ? `${MESES[r.desde.getMonth()]}_${r.desde.getFullYear()}` : `${ymd(r.desde)}_al_${ymd(r.hasta)}`}.${ext}`;
const NOTA_REP = `Según lo marcado en el calendario; los días futuros son lo planificado. Permiso cuenta como remoto. Los feriados no suman horas. Personas en oficina incluye eventos y voluntariado.`;

function bajar(blob, nombre){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// SVG del sitio → PNG, para ponerlo en el PDF
function svgAPng(src, px = 160){
  return new Promise(ok => {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = px;
      c.getContext('2d').drawImage(im, 0, 0, px, px);
      try { ok(c.toDataURL('image/png')); } catch (e) { ok(null); }
    };
    im.onerror = () => ok(null);
    im.src = src;
  });
}

/* ---------- PDF ---------- */
async function reportePDF(r){
  await cargarLib(LIB_PDF);
  const doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 14, A = W - M * 2;
  const logo = await svgAPng('imagenes/logo.svg', 256);
  const fotos = {};
  await Promise.all(r.personas.map(async ({ p }) => { if (ILUS_IDS.includes(p.avatar.icon)) fotos[p.id] = await svgAPng(ilusSrc(p.avatar.icon)); }));

  const txt = (s, x, y, size, color, bold, align) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color);
    doc.text(String(s), x, y, { align: align || 'left' });
  };
  const caja = (x, y, w, h, color, rad = 2) => { doc.setFillColor(color); doc.roundedRect(x, y, w, h, rad, rad, 'F'); };
  const corta = (s, w, size, bold) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    if (doc.getTextWidth(s) <= w) return s;
    while (s.length > 1 && doc.getTextWidth(s + '…') > w) s = s.slice(0, -1);
    return s.trim() + '…';
  };
  const cara = (p, x, y, d) => {
    if (fotos[p.id]) return doc.addImage(fotos[p.id], 'PNG', x, y, d, d, p.id, 'FAST');
    const [bg, fg] = AVATARES[p.avatar.color];
    doc.setFillColor(bg); doc.circle(x + d / 2, y + d / 2, d / 2, 'F');
    txt((p.name.trim()[0] || '?').toUpperCase(), x + d / 2, y + d / 2 + d * .17, d * 1.4, fg, true, 'center');
  };
  const encabezado = () => {
    const h = 30;
    doc.setFillColor('#2A3DB5'); doc.rect(0, 0, W, h, 'F');
    if (logo) doc.addImage(logo, 'PNG', M, (h - 17) / 2, 17, 17, 'logo', 'FAST');
    txt('Reporte de horas', M + 22, 14.5, 20, '#FFFFFF', true);
    txt(periodoTxt(r), M + 22, 21.5, 11, '#D5DCFB');
    txt('Hybrid Work Planner', W - M, 14, 10, '#FFFFFF', true, 'right');
    txt(`Generado el ${fechaLarga(hoyReal())}`, W - M, 20.5, 9, '#D5DCFB', false, 'right');
    return h;
  };
  // Hojas siguientes: título sobre blanco y una línea azul
  const hojaNueva = titulo => {
    doc.addPage();
    txt(titulo, M, 17, 15, '#1D2733', true); txt(periodoTxt(r), W - M, 17, 9.5, '#687383', false, 'right');
    doc.setDrawColor('#2A3DB5'); doc.setLineWidth(.7); doc.line(M, 21, W - M, 21);
    return 21;
  };
  const raya = (x1, yy, x2, color = '#E3E7EC', w = .2) => { doc.setDrawColor(color); doc.setLineWidth(w); doc.line(x1, yy, x2, yy); };

  // Página 1: resumen del equipo
  let y = encabezado() + 8;
  const t = r.total, hayAct = t.act > 0, MORADO = ['#E9E0F7', '#54378A'], gap = 5;
  const kpis =
  [['O', `${t.ofi} h`, 'En oficina', `${pctDe(t.ofi, t)}% de las horas`], ['R', `${t.rem} h`, 'En remoto', `${pctDe(t.rem, t)}% de las horas`],
   ...(hayAct ? [['E', `${t.act} h`, 'Evento y voluntariado', `${pctDe(t.act, t)}% de las horas`]] : []),
   ['V', t.aus, 'Días de ausencia', 'Vacaciones e incapacidad'], ['F', t.sin, 'Días sin definir', 'Todavía sin marcar']];
  const kw = (A - gap * (kpis.length - 1)) / kpis.length, kx = hayAct ? 4.5 : 6;
  kpis.forEach(([k, v, l, s], i) => {
    const x = M + i * (kw + gap), [bg, fg] = COLOR_REP[k];
    caja(x, y, kw, 27, bg, 3);
    txt(l, x + kx, y + 7.5, hayAct ? 9.5 : 10, fg, true); txt(v, x + kx, y + 17.5, 21, fg, true); txt(s, x + kx, y + 23, 8, fg);
  });
  y += 37;
  txt('Horas por persona', M, y, 13, '#1D2733', true);
  const xB = M + (hayAct ? 76 : 88), wB = hayAct ? 66 : 78, xs = hayAct ? [M + 161, M + 182, M + 207, M + 229, W - M - 2] : [M + 186, M + 208, M + 230, W - M - 2];
  const cab = () => {
    y += 8;
    txt('Persona', M, y, 8.5, '#687383'); txt('Reparto', xB, y, 8.5, '#687383');
    ['Oficina', 'Remoto', ...(hayAct ? ['Evento / Vol.'] : []), 'Ausencia', 'Sin definir'].forEach((c, i) => txt(c, xs[i], y, 8.5, '#687383', false, 'right'));
    y += 2.5; doc.setDrawColor('#E3E7EC'); doc.setLineWidth(.3); doc.line(M, y, W - M, y);
  };
  cab();
  const fila = 13;
  r.personas.forEach(({ p, ofi, rem, act, aus, sin }) => {
    if (y + fila > H - 18){ y = hojaNueva('Horas por persona') + 2; cab(); }
    const c = y + fila / 2;
    cara(p, M, c - 4.5, 9);
    txt(corta(p.name, hayAct ? 60 : 70, 10.5, true), M + 12.5, c - .2, 10.5, '#1D2733', true); txt(rolOf(p).label, M + 12.5, c + 3.8, 8, '#687383');
    caja(xB, c - 2.5, wB, 5, '#ECEEF1', 2.5);
    // Cada tramo se dibuja desde la izquierda, del más largo al más corto, y tapa al anterior
    const tot = ofi + rem + act;
    if (tot) [[tot, '#9A7BD0', act], [ofi + rem, '#5FA98C', rem], [ofi, '#5568C4', ofi]].forEach(([n, color, propio]) => {
      if (!propio) return;
      const w = wB * n / tot;
      caja(xB, c - 2.5, w, 5, color, Math.min(2.5, w / 2));
      if (n < tot && w > 5){ doc.setFillColor(color); doc.rect(xB + w - 2.5, c - 2.5, 2.5, 5, 'F'); }
    });
    [[`${ofi} h`, COLOR_REP.O[1]], [`${rem} h`, COLOR_REP.R[1]], ...(hayAct ? [[act ? `${act} h` : '–', MORADO[1]]] : []), [aus ? plural(aus, 'día', 'días') : '–', COLOR_REP.V[1]], [sin ? plural(sin, 'día', 'días') : '–', '#687383']]
      .forEach(([v, col], i) => txt(v, xs[i], c + 1.5, 10.5, col, i < (hayAct ? 3 : 2), 'right'));
    y += fila;
    doc.setDrawColor('#E3E7EC'); doc.line(M, y, W - M, y);
  });
  y += 6;
  if (y < H - 16){
    caja(xB, y - 2.6, 3.2, 3.2, '#5568C4', .8); txt('Oficina', xB + 5, y, 8.5, '#687383');
    caja(xB + 22, y - 2.6, 3.2, 3.2, '#5FA98C', .8); txt('Remoto', xB + 27, y, 8.5, '#687383');
    if (hayAct){ caja(xB + 44, y - 2.6, 3.2, 3.2, '#9A7BD0', .8); txt('Evento y voluntariado', xB + 49, y, 8.5, '#687383'); }
  }

  // Hojas siguientes: por cada mes, una tabla con todos los días y otra con las horas por semana
  const AZUL = ['#DDE3F8', '#2F3F8C'], VERDE = ['#D6ECE2', '#245A47'], AMBAR = ['#F7E8CC', '#7A4E17'];
  const meses = [];
  r.dias.forEach((d, i) => {
    const k = ymd(d).slice(0, 7), lun = ymd(mondayOf(d));
    let m = meses[meses.length - 1];
    if (m?.k !== k) meses.push(m = { k, d, idx: [], sem: [] });
    m.idx.push(i);
    const u = m.sem[m.sem.length - 1];
    u?.lun === lun ? u.idx.push(i) : m.sem.push({ lun, idx: [i] });
  });
  const colN = 48, colT = hayAct ? 14 : 16, nT = hayAct ? 3 : 2, cols = [['Oficina', AZUL[1]], ['Remoto', VERDE[1]], ['Ev./Vol.', MORADO[1]]].slice(0, nT), finP = H - 15;
  const horasEn = (celdas, idx) => idx.reduce((a, i) => { const h = horasDe(celdas[i]); return a.map((v, k) => v + h[k]); }, [0, 0, 0]);
  const suma2 = idx => r.personas.reduce((a, x) => { const h = horasEn(x.celdas, idx); return a.map((v, k) => v + h[k]); }, [0, 0, 0]);
  meses.forEach(m => {
    const nomMes = `${cap(MESES[m.d.getMonth()])} ${m.d.getFullYear()}`;
    // --- Detalle por día ---
    const sep = 2, hf = 8, x0 = M + colN;
    const cw = Math.min(40, (A - colN - colT * nT - 4 - sep * (m.sem.length - 1)) / m.idx.length), largo = cw >= 30;
    const xd = {};
    m.sem.forEach((w, a) => w.idx.forEach(i => { xd[i] = x0 + m.idx.indexOf(i) * cw + a * sep; }));
    const finD = xd[m.idx[m.idx.length - 1]] + cw, xT = finD + 4, xF = xT + colT * nT;
    const totales = (v, yy, color) => cols.forEach(([, c], k) => txt(`${v[k]} h`, xT + colT * (k + 1) - 1, yy, 9, color || c, true, 'right'));
    const cabDias = () => {
      txt(nomMes, M, y + 9, 11, '#2A3DB5', true);
      m.idx.forEach(i => {
        const d = r.dias[i];
        txt(largo ? DIAS_CORTO[d.getDay()] : 'DLMMJVS'[d.getDay()], xd[i] + cw / 2, y + 5, 7.5, '#98A2AE', false, 'center');
        txt(d.getDate(), xd[i] + cw / 2, y + 9.2, 9, '#1D2733', true, 'center');
      });
      cols.forEach(([t], k) => txt(t, xT + colT * (k + 1) - 1, y + 9, 8, '#687383', true, 'right'));
      y += 11.5; raya(M, y, xF, '#1D2733', .35);
    };
    y = hojaNueva('Detalle por día') + 3;
    cabDias();
    r.personas.forEach(({ p, celdas }) => {
      if (y + hf > finP){ y = hojaNueva('Detalle por día') + 3; cabDias(); }
      const c = y + hf / 2 + 1.1;
      txt(corta(p.name, colN - 4, 9), M, c, 9, '#1D2733');
      m.idx.forEach(i => {
        const e = celdas[i], x = xd[i] + .25, w = cw - .5, yy = y + .9, h = hf - 1.8, med = x + w / 2, [o, rm, ac] = horasDe(e);
        const bloque = (xx, ww, [bg, fg], t) => { doc.setFillColor(bg); doc.rect(xx, yy, ww, h, 'F'); txt(t, xx + ww / 2, c, 7.5, fg, false, 'center'); };
        if (e.s === 'N') return txt('–', med, c, 8, '#98A2AE', false, 'center');
        if (e.s === 'F') return bloque(x, w, ['#F0F2F4', '#98A2AE'], largo ? `${HORAS_POR_DIA} h feriado` : 'F');
        if (ac){
          const nom = ESTADOS[e.s].label, sig = largo ? `${ac} h ${ac < HORAS_POR_DIA && e.s === 'VL' ? 'volunt.' : nom.toLowerCase()}` : ac;
          if (ac === HORAS_POR_DIA) return bloque(x, w, MORADO, largo ? sig : e.s);
          bloque(x, w / 2, MORADO, sig);
          return bloque(med, w / 2, o ? AZUL : VERDE, largo ? `${o || rm} h ${o ? 'oficina' : 'remoto'}` : o || rm);
        }
        if (e.s === 'X'){ bloque(x, w / 2, AZUL, largo ? `${o} h oficina` : o); return bloque(med, w / 2, VERDE, largo ? `${rm} h remoto` : rm); }
        const t = largo ? (['O', 'R'].includes(e.s) ? `${HORAS_POR_DIA} h ${ESTADOS[e.s].label.toLowerCase()}` : ESTADOS[e.s].label) : ['O', 'R'].includes(e.s) ? HORAS_POR_DIA : e.s;
        bloque(x, w, AUSENCIAS.includes(e.s) ? AMBAR : esOficina(e.s) ? AZUL : VERDE, t);
      });
      totales(horasEn(celdas, m.idx), c);
      y += hf; raya(M, y, xF);
    });
    // Cuántas personas van a la oficina cada día
    txt('Personas en oficina', M, y + 5.2, 8.5, '#687383', true);
    m.idx.forEach(i => { if (!holidayOf(r.dias[i])) txt(r.personas.filter(x => esOficina(x.celdas[i].s)).length, xd[i] + cw / 2, y + 5.2, 8.5, '#687383', true, 'center'); });
    const tm = suma2(m.idx);
    totales(tm, y + 5.2, '#1D2733');
    y += 8; raya(M, y, xF, '#1D2733', .35);
    // Leyenda
    y += 6;
    let lx = M;
    const ley = (colores, t) => {
      colores.forEach((k, a) => { doc.setFillColor(k); doc.rect(lx + a * 4 / colores.length, y - 2.8, 4 / colores.length, 3.4, 'F'); });
      txt(t, lx + 5.5, y, 8, '#687383'); lx += 5.5 + doc.getTextWidth(t) + 6;
    };
    ley([AZUL[0]], 'Oficina'); ley([VERDE[0]], 'Remoto'); ley([AZUL[0], VERDE[0]], 'Variado'); if (hayAct) ley([MORADO[0]], 'Evento o voluntariado'); ley([AMBAR[0]], 'Ausencia'); ley(['#F0F2F4'], 'Feriado');
    const usados = new Set(r.personas.flatMap(x => m.idx.map(i => x.celdas[i].s)));
    const siglas = largo ? [] : ['V', 'I', 'E', 'P', 'VL'].filter(k => usados.has(k)).map(k => `${k} = ${ESTADOS[k].label}`);
    if (siglas.length) txt(siglas.join('    '), xF, y, 8, '#687383', false, 'right');

    // --- Horas por semana ---
    if (m.sem.length < 2) return;
    const hs = 7, ws = (A - colN) / (m.sem.length + 1);
    const paso = Math.min(ws / nT - .3, 13), xSem = (x, k) => x + ws / 2 + paso * (k + 1 - nT / 2) - 1;
    const cabSem = () => {
      txt('Horas por semana', M, y + 5, 11, '#2A3DB5', true);
      [...m.sem.map(w => { const a = r.dias[w.idx[0]].getDate(), b = r.dias[w.idx[w.idx.length - 1]].getDate(); return a === b ? `${cap(MESES[m.d.getMonth()].slice(0, 3))} ${a}` : `${cap(MESES[m.d.getMonth()].slice(0, 3))} ${a} – ${b}`; }), 'Total'].forEach((t, a) => {
        const x = x0 + a * ws;
        txt(t, x + ws / 2, y + 4, 8.5, '#1D2733', true, 'center');
        cols.forEach(([c], k) => txt(c, xSem(x, k), y + 8.5, hayAct ? 6.5 : 7.5, '#98A2AE', false, 'right'));
      });
      y += 10.5; raya(M, y, W - M, '#1D2733', .35);
    };
    const filaSem = (nombre, valores, fuerte) => {
      txt(corta(nombre, colN - 4, 9, fuerte), M, y + 4.8, 9, '#1D2733', fuerte);
      valores.forEach((v, a) => cols.forEach(([, c], k) => txt(`${v[k]} h`, xSem(x0 + a * ws, k), y + 4.8, hayAct ? 8.5 : 9, c, fuerte || a === valores.length - 1, 'right')));
      y += hs;
    };
    y += 9;
    if (y + 10.5 + hs * (r.personas.length + 1) > finP) y = hojaNueva('Horas por semana') + 4;
    cabSem();
    r.personas.forEach(({ p, celdas }) => {
      if (y + hs > finP){ y = hojaNueva('Horas por semana') + 4; cabSem(); }
      filaSem(p.name, [...m.sem.map(w => horasEn(celdas, w.idx)), horasEn(celdas, m.idx)]); raya(M, y, W - M);
    });
    if (y + hs > finP){ y = hojaNueva('Horas por semana') + 4; cabSem(); }
    raya(M, y, W - M, '#1D2733', .35);
    filaSem('Equipo', [...m.sem.map(w => suma2(w.idx)), tm], true);
  });

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++){
    doc.setPage(i);
    txt(NOTA_REP, M, H - 7, 7.5, '#98A2AE'); txt(`${i} de ${n}`, W - M, H - 7, 8, '#98A2AE', false, 'right');
  }
  doc.setProperties({ title: `Reporte de horas · ${periodoTxt(r)}` });
  return doc.output('blob');
}

/* ---------- Excel ---------- */
async function reporteExcel(r){
  await cargarLib(LIB_EXCEL);
  const wb = new window.ExcelJS.Workbook();
  wb.created = new Date(); wb.calcProperties.fullCalcOnLoad = true;
  const argb = c => ({ argb: 'FF' + c.slice(1) });
  const relleno = c => ({ type: 'pattern', pattern: 'solid', fgColor: argb(c) });
  const linea = { style: 'thin', color: argb('#E3E7EC') }, borde = { top: linea, bottom: linea, left: linea, right: linea };
  const centro = { horizontal: 'center', vertical: 'middle', wrapText: true };
  const pon = (c, v, o = {}) => { c.value = v; c.font = { name: 'Calibri', size: o.size || 11, bold: !!o.bold, color: argb(o.color || '#1D2733') }; if (o.bg) c.fill = relleno(o.bg); if (o.al) c.alignment = o.al; if (o.borde) c.border = borde; if (o.fmt) c.numFmt = o.fmt; return c; };
  const titulo = (ws, t, cols) => {
    for (let i = 1; i <= cols; i++){ ws.getCell(1, i).fill = relleno('#2A3DB5'); ws.getCell(2, i).fill = relleno('#2A3DB5'); }
    pon(ws.getCell(1, 1), t, { size: 18, bold: true, color: '#FFFFFF', bg: '#2A3DB5', al: { vertical: 'middle', indent: 1 } });
    pon(ws.getCell(2, 1), periodoTxt(r), { color: '#D5DCFB', bg: '#2A3DB5', al: { vertical: 'middle', indent: 1 } });
    ws.getRow(1).height = 32; ws.getRow(2).height = 22;
  };
  const hoja = (n, color, vista) => wb.addWorksheet(n, { properties: { tabColor: argb(color) }, views: [{ showGridLines: false, ...vista }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const ws = hoja('Resumen', '#2A3DB5'), cal = hoja('Calendario', '#2E6A55', { state: 'frozen', xSplit: 1, ySplit: 4 }), reg = hoja('Registros', '#8A3D6B', { state: 'frozen', ySplit: 1 });

  // Registros: un renglón por persona y día. De aquí salen los totales del Resumen
  const filas = [];
  r.personas.forEach(({ p, celdas }) => celdas.forEach((e, i) => {
    if (e.s === 'F') return;
    const d = r.dias[i], [o, m, a] = horasDe(e);
    filas.push([new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), cap(DIAS_LARGO[d.getDay()]), p.name, rolOf(p).label, ESTADOS[e.s].label, o, m, e.s === 'E' ? a : 0, e.s === 'VL' ? a : 0, AUSENCIAS.includes(e.s) ? 1 : 0]);
  }));
  ['Fecha', 'Día', 'Persona', 'Rol', 'Estado', 'Horas oficina', 'Horas remoto', 'Horas evento', 'Horas voluntariado', 'Ausencia'].forEach((c, i) => pon(reg.getCell(1, i + 1), c, { bold: true, color: '#FFFFFF', bg: '#2A3DB5', al: centro }));
  const codigoDe = Object.fromEntries(Object.entries(ESTADOS).map(([k, v]) => [v.label, k]));
  filas.forEach((f, j) => f.forEach((v, i) => {
    const [bg, fg] = i === 4 ? COLOR_REP[codigoDe[v]] : [];
    pon(reg.getCell(j + 2, i + 1), v, { borde: true, bg, color: fg, fmt: i === 0 ? 'dd/mm/yyyy' : undefined, al: { horizontal: [2, 3].includes(i) ? 'left' : 'center' } });
  }));
  reg.autoFilter = { from: 'A1', to: { row: filas.length + 1, column: 10 } };
  [13, 13, 26, 18, 16, 15, 15, 15, 20, 12].forEach((w, i) => { reg.getColumn(i + 1).width = w; });
  reg.getRow(1).height = 24;

  // Resumen
  titulo(ws, 'Reporte de horas', 10);
  const fin = filas.length + 1, rango = c => `Registros!$${c}$2:$${c}$${fin}`;
  const f1 = 8, fN = f1 + r.personas.length - 1, fT = fN + 1, t = r.total;
  [['O', 'Horas en oficina', `C${fT}`, t.ofi], ['R', 'Horas en remoto', `D${fT}`, t.rem], ['E', 'Evento y voluntariado', `E${fT}+F${fT}`, t.act], ['V', 'Días de ausencia', `I${fT}`, t.aus], ['F', 'Días sin definir', `J${fT}`, t.sin]].forEach(([k, l, ref, v], i) => {
    const c = [1, 2, 4, 7, 9][i], hasta = [1, 3, 6, 8, 10][i], [bg, fg] = COLOR_REP[k];
    if (hasta > c){ ws.mergeCells(4, c, 4, hasta); ws.mergeCells(5, c, 5, hasta); }
    pon(ws.getCell(4, c), l, { bold: true, color: fg, bg, al: centro });
    pon(ws.getCell(5, c), { formula: ref, result: v }, { size: 22, bold: true, color: fg, bg, al: centro });
  });
  ws.getRow(4).height = 22; ws.getRow(5).height = 36;
  ['Persona', 'Rol', 'Horas oficina', 'Horas remoto', 'Horas evento', 'Horas voluntariado', 'Total horas', '% remoto', 'Días de ausencia', 'Días sin definir'].forEach((c, i) => pon(ws.getCell(7, i + 1), c, { bold: true, color: '#FFFFFF', bg: '#2A3DB5', al: centro, borde: true }));
  ws.getRow(7).height = 24;
  const pctX = n => `IF(G${n}=0,0,D${n}/G${n})`, nTot = x => x.ofi + x.rem + x.act;
  r.personas.forEach(({ p, ofi, rem, act, E, VL, aus, sin }, j) => {
    const n = f1 + j, si = (c, v) => ({ formula: `SUMIFS(${rango(c)},${rango('C')},$A${n})`, result: v });
    [p.name, rolOf(p).label, si('F', ofi), si('G', rem), si('H', E), si('I', VL), { formula: `SUM(C${n}:F${n})`, result: ofi + rem + act }, { formula: pctX(n), result: ofi + rem + act ? rem / (ofi + rem + act) : 0 }, si('J', aus),
      { formula: `COUNTIFS(${rango('C')},$A${n},${rango('E')},"Sin definir")`, result: sin }]
      .forEach((v, i) => pon(ws.getCell(n, i + 1), v, { borde: true, bold: i === 0, fmt: i === 7 ? '0%' : undefined, color: i === 2 ? COLOR_REP.O[1] : i === 3 ? COLOR_REP.R[1] : undefined, al: { vertical: 'middle', horizontal: i < 2 ? 'left' : 'center', indent: i < 2 ? 1 : 0 } }));
    ws.getRow(n).height = 22;
  });
  const sum = (c, v) => ({ formula: `SUM(${c}${f1}:${c}${fN})`, result: v });
  ['Equipo', '', sum('C', t.ofi), sum('D', t.rem), sum('E', t.E), sum('F', t.VL), sum('G', nTot(t)), { formula: pctX(fT), result: nTot(t) ? t.rem / nTot(t) : 0 }, sum('I', t.aus), sum('J', t.sin)]
    .forEach((v, i) => pon(ws.getCell(fT, i + 1), v, { borde: true, bold: true, bg: '#F2F4F6', fmt: i === 7 ? '0%' : undefined, al: { vertical: 'middle', horizontal: i < 2 ? 'left' : 'center', indent: i < 2 ? 1 : 0 } }));
  ws.getRow(fT).height = 24;
  ws.mergeCells(fT + 2, 1, fT + 2, 10);
  pon(ws.getCell(fT + 2, 1), NOTA_REP, { size: 10, color: '#687383', al: { wrapText: true, vertical: 'top' } }); ws.getRow(fT + 2).height = 32;
  [28, 18, 15, 15, 15, 20, 14, 12, 18, 17].forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  // Calendario: personas por días
  titulo(cal, 'Calendario', r.dias.length + 1);
  pon(cal.getCell(4, 1), 'Persona', { bold: true, color: '#FFFFFF', bg: '#2A3DB5', al: { vertical: 'middle', indent: 1 }, borde: true });
  cal.getColumn(1).width = 28; cal.getRow(4).height = 34;
  r.dias.forEach((d, i) => {
    pon(cal.getCell(4, i + 2), `${DIAS_CORTO[d.getDay()]} ${d.getDate()}\n${MESES[d.getMonth()].slice(0, 3)}`, { bold: true, color: '#FFFFFF', bg: '#2A3DB5', al: centro, borde: true });
    cal.getColumn(i + 2).width = 15;
  });
  r.personas.forEach(({ p, celdas }, j) => {
    pon(cal.getCell(5 + j, 1), p.name, { bold: true, borde: true, al: { vertical: 'middle', indent: 1 } });
    cal.getRow(5 + j).height = 34;
    celdas.forEach((e, i) => {
      const [bg, fg] = COLOR_REP[e.s], [o, m, a] = horasDe(e);
      pon(cal.getCell(5 + j, i + 2), e.s === 'X' ? `${o} h oficina\n${m} h remoto` : e.s === 'N' ? '–' : a && a < HORAS_POR_DIA ? `${a} h ${ESTADOS[e.s].label.toLowerCase()}\n${o || m} h ${o ? 'oficina' : 'remoto'}` : a || ['O', 'R', 'F'].includes(e.s) ? `${ESTADOS[e.s].label}\n${HORAS_POR_DIA} h` : ESTADOS[e.s].label, { size: 10, color: fg, bg, al: centro, borde: true });
    });
  });
  return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ---------- Ventana ---------- */
const reportDlg = document.getElementById('reportDlg');
let rep = { periodo: 'mes', formato: 'pdf', lunes: null, mes: 0, anio: 0, desde: '', hasta: '' };
function rangoReporte(){
  if (rep.periodo === 'semana') return [rep.lunes, addDays(rep.lunes, 4)];
  if (rep.periodo === 'mes') return [new Date(rep.anio, rep.mes, 1), new Date(rep.anio, rep.mes + 1, 0)];
  return [rep.desde ? parseYmd(rep.desde) : null, rep.hasta ? parseYmd(rep.hasta) : null];
}
function errorRango([a, b]){
  if (!a || !b) return 'Elige las dos fechas.';
  if (a > b) return 'La fecha "Desde" debe ser antes que "Hasta".';
  if (rep.periodo === 'fechas' && (!inRange(a) || !inRange(b))) return `Elige fechas entre ${AÑO_INICIO} y ${AÑO_FIN}.`;
  if (b - a > 366 * 864e5) return 'Elige un período de un año o menos.';
  for (let d = a; d <= b; d = addDays(d, 1)) if (isWeekday(d)) return '';
  return 'Ese período no tiene días de semana.';
}
function pintarReporte(){
  const [a, b] = rangoReporte();
  document.getElementById('reportBody').innerHTML = `
    <h3>Descargar reporte</h3>
    <p class="hint">Horas en oficina y en remoto de todo el equipo.</p>
    <div class="seg seg3" role="group" aria-label="Período">
      ${[['semana', 'Semana'], ['mes', 'Mes'], ['fechas', 'Fechas']].map(([k, t]) => `<button type="button" data-per="${k}" aria-selected="${rep.periodo === k}" aria-pressed="${rep.periodo === k}">${t}</button>`).join('')}
    </div>
    ${rep.periodo === 'fechas'
      ? `<div class="rep-fechas"><div class="field"><label for="repDesde">Desde</label><input type="date" id="repDesde" value="${rep.desde}"></div><div class="field"><label for="repHasta">Hasta</label><input type="date" id="repHasta" value="${rep.hasta}"></div></div>`
      : rep.periodo === 'mes'
      ? `<div class="rep-fechas"><div class="field"><label for="repMes">Mes</label><select class="select" id="repMes">${MESES.map((m, i) => `<option value="${i}" ${i === rep.mes ? 'selected' : ''}>${cap(m)}</option>`).join('')}</select></div><div class="field"><label for="repAnio">Año</label><select class="select" id="repAnio">${Array.from({ length: AÑO_FIN - AÑO_INICIO + 1 }, (_, i) => AÑO_INICIO + i).map(y => `<option ${y === rep.anio ? 'selected' : ''}>${y}</option>`).join('')}</select></div></div>`
      : `<div class="rep-sem"><button type="button" class="icon-btn" data-sem="-7" aria-label="Semana anterior" ${rep.lunes <= MIN_MON ? 'disabled' : ''}>‹</button><b aria-live="polite">${shortDate(a)} – ${shortDate(b)} ${b.getFullYear()}</b><button type="button" class="icon-btn" data-sem="7" aria-label="Semana siguiente" ${addDays(rep.lunes, 7) > MAX_DAY ? 'disabled' : ''}>›</button></div>`}
    <div class="opts" role="group" aria-label="Formato">
      ${[['pdf', 'I', 'file-text', 'PDF', 'Para presentar'], ['excel', 'R', 'table', 'Excel', 'Para analizar']].map(([k, c, i, t, s]) => `<button type="button" class="opt ${c}" data-fmt="${k}" aria-pressed="${rep.formato === k}"><span class="e">${ic(i)}</span><span>${t}<small>${s}</small></span></button>`).join('')}
    </div>
    <p class="rep-error" id="repError" role="alert"></p>`;
  const body = document.getElementById('reportBody');
  body.querySelectorAll('[data-per]').forEach(x => x.onclick = () => {
    if (x.dataset.per === 'fechas' && !rep.desde){ const [d, h] = rangoReporte(); rep.desde = ymd(d); rep.hasta = ymd(h); }
    rep.periodo = x.dataset.per; pintarReporte(); body.querySelector(`[data-per="${rep.periodo}"]`).focus();
  });
  [['repMes', 'mes'], ['repAnio', 'anio']].forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.onchange = () => { rep[k] = Number(el.value); }; });
  body.querySelectorAll('[data-sem]').forEach(x => x.onclick = () => { rep.lunes = addDays(rep.lunes, Number(x.dataset.sem)); pintarReporte(); body.querySelector(`[data-sem="${x.dataset.sem}"]`).focus(); });
  body.querySelectorAll('[data-fmt]').forEach(x => x.onclick = () => { rep.formato = x.dataset.fmt; body.querySelectorAll('[data-fmt]').forEach(o => o.setAttribute('aria-pressed', o === x)); });
  [['repDesde', 'desde'], ['repHasta', 'hasta']].forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.onchange = () => { rep[k] = el.value; document.getElementById('repError').textContent = ''; }; });
}
async function descargarReporte(){
  const rango = rangoReporte(), err = document.getElementById('repError'), btn = document.getElementById('repGo');
  err.textContent = errorRango(rango);
  if (err.textContent || btn.disabled) return;
  const pdf = rep.formato === 'pdf';
  btn.disabled = true; btn.textContent = 'Preparando…';
  try {
    const r = await datosReporte(...rango);
    bajar(await (pdf ? reportePDF(r) : reporteExcel(r)), archivoRep(r, pdf ? 'pdf' : 'xlsx'));
    reportDlg.close(); toast('Reporte descargado');
  } catch (e) {
    console.error(e);
    document.getElementById('repError').textContent = 'No se pudo crear el reporte. Revisa tu conexión e intenta de nuevo.';
  } finally { btn.disabled = false; btn.innerHTML = `${ic('download')} Descargar`; }
}
// Empieza en el mes y la semana que se están viendo
document.getElementById('reportBtn').onclick = () => { Object.assign(rep, { lunes: state.weekStart, mes: state.month, anio: state.year }); pintarReporte(); openDlg(reportDlg); };
document.getElementById('repCancel').onclick = () => reportDlg.close();
document.getElementById('repGo').onclick = descargarReporte;
