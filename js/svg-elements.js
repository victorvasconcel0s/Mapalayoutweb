/* ==========================================================================
   CartoBrasil Studio v3 — Biblioteca de Elementos Cartográficos Vetoriais (SVG)
   --------------------------------------------------------------------------
   • Padrões de preenchimento (hachuras, cruzadas, pontilhado) & filtros SVG
   • Simulação científica de daltonismo / P&B (Viénot 1999 / Machado 2009)
   • 4 sistemas de moldura e gratícula (Zebrada, Dupla, Cruzetas +, Ticks Q1)
     com suporte completo a projeções lineares e curvas (UTM, Albers, Policônica)
     e 4 modos de coordenadas (DMS, DD, UTM métrico e Dupla DMS + UTM)
   • 4 rosas dos ventos com indicador de convergência meridiana (γ)
   • 3 barras de escala gráfica com escala numérica nominal (1 : XXX.XXX)
   • Legenda adaptativa em 1 ou 2 colunas (coroplético, camadas SIG e plugins)
   • Quadro de metadados completo e Carimbo Técnico ABNT NBR 10068
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.elements = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  // Matrizes científicas de simulação de daltonismo (Viénot 1999 / Machado 2009)
  const COLORBLIND_MATRICES = {
    deuteranopia:
      '0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0',
    protanopia:
      '0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0',
    tritanopia:
      '1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0',
    grayscale:
      '0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0',
  };

  function getCB() {
    return (root && root.CartoBrasil) || {};
  }

  function safeNum(v, fallback = 0) {
    return typeof v === 'number' && isFinite(v) ? v : fallback;
  }

  function f(v, dec = 2) {
    return safeNum(v, 0).toFixed(dec);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  /** Trunca texto com reticências caso ultrapasse o limite estimado de largura. */
  function truncateText(str, maxChars) {
    const s = String(str == null ? '' : str);
    const lim = Math.max(2, Math.floor(safeNum(maxChars, 32)));
    return s.length > lim ? s.slice(0, Math.max(1, lim - 1)).trimEnd() + '…' : s;
  }

  function wrapPlainText(str, maxChars, maxLines = 2) {
    const text = String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
    const lim = Math.max(8, Math.floor(safeNum(maxChars, 42)));
    if (!text) return [''];
    if (text.length <= lim) return [text];
    const words = text.split(' ');
    const linesOut = [];
    let cur = '';
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const trial = cur ? cur + ' ' + word : word;
      if (trial.length <= lim || !cur) {
        cur = trial;
      } else {
        linesOut.push(cur);
        cur = word;
        if (linesOut.length >= maxLines) break;
      }
    }
    if (linesOut.length < maxLines && cur) linesOut.push(cur);
    if (!linesOut.length) linesOut.push(text.slice(0, lim));
    const consumed = linesOut.join(' ').length;
    if (consumed < text.length - 2) {
      const last = linesOut.length - 1;
      linesOut[last] = truncateText(linesOut[last], lim);
    }
    return linesOut.slice(0, maxLines);
  }

  /** Formata número com i18n quando disponível, com fallback seguro. */
  function formatLocalizedNumber(val, lang, decimals = 0) {
    if (!isFinite(val)) return '0';
    const cb = getCB();
    if (cb.i18n && typeof cb.i18n.formatNumber === 'function') {
      return cb.i18n.formatNumber(val, lang || 'pt', decimals);
    }
    return Number(val).toFixed(decimals);
  }

  function formatLocalizedDate(lang) {
    const cb = getCB();
    if (cb.i18n && typeof cb.i18n.formatDate === 'function') {
      return cb.i18n.formatDate(lang || 'pt');
    }
    return new Date().toLocaleDateString('pt-BR');
  }

  /**
   * Gera definições SVG (<defs>) de padrões de hachura, filtros de destaque,
   * definições injetadas por plugins e fallback do filtro de daltonismo.
   */
  function buildDefs(theme, accent, extraDefsSvg = '', colorblindMode = 'none') {
    const t = theme || {};
    const acc = accent || t.defaultAccent || '#B8332A';
    const baseFill = t.id === 'pb-hachurado' ? '#FFFFFF' : acc;
    const lineCol = t.id === 'pb-hachurado' ? acc : (t.studyStroke || '#1A1917');
    const bgAlpha = t.id === 'pb-hachurado' ? '1' : '0.24';
    const extra = typeof extraDefsSvg === 'string' ? extraDefsSvg : '';

    let colorblindFallback = '';
    const cbMode = String(colorblindMode || 'none').toLowerCase();
    const hasFilterAlready =
      extra.indexOf('id="flt-colorblind-sim"') !== -1 ||
      extra.indexOf("id='flt-colorblind-sim'") !== -1;

    if (cbMode !== 'none' && !hasFilterAlready && COLORBLIND_MATRICES[cbMode]) {
      colorblindFallback = `\n      <filter id="flt-colorblind-sim"><feColorMatrix type="matrix" values="${COLORBLIND_MATRICES[cbMode]}"/></filter>`;
    }

    return `<defs>
      <pattern id="pat-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="${esc(baseFill)}" fill-opacity="${bgAlpha}"/>
        <line x1="0" y1="0" x2="0" y2="8" stroke="${esc(lineCol)}" stroke-width="2.1"/>
      </pattern>
      <pattern id="pat-crosshatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="9" height="9" fill="${esc(acc)}" fill-opacity="0.22"/>
        <line x1="0" y1="0" x2="0" y2="9" stroke="${esc(acc)}" stroke-width="1.5"/>
        <line x1="0" y1="0" x2="9" y2="0" stroke="${esc(acc)}" stroke-width="1.5"/>
      </pattern>
      <pattern id="pat-dots" width="7" height="7" patternUnits="userSpaceOnUse">
        <rect width="7" height="7" fill="${esc(baseFill)}" fill-opacity="${bgAlpha}"/>
        <circle cx="3.5" cy="3.5" r="1.35" fill="${esc(lineCol)}"/>
      </pattern>
      <pattern id="pat-ocean-waves" width="54" height="28" patternUnits="userSpaceOnUse">
        <path d="M-10 7 C 1 1, 12 13, 25 7 S 45 4, 63 10" fill="none" stroke="${esc(t.oceanStroke || '#8EB8D2')}" stroke-width="0.72" stroke-opacity="0.42" stroke-linecap="round"/>
        <path d="M-8 21 C 4 15, 16 27, 29 20 S 47 18, 62 24" fill="none" stroke="${esc(t.coastHalo1 || t.oceanStroke || '#B9D5E8')}" stroke-width="0.55" stroke-opacity="0.34" stroke-linecap="round"/>
      </pattern>
      <pattern id="pat-neighbor-dots" width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill="${esc(t.munNeighborFill || '#EAE6DD')}"/>
        <circle cx="4" cy="4" r="0.7" fill="${esc(t.munNeighborStroke || '#9E998F')}" opacity="0.65"/>
      </pattern>
      <filter id="flt-study-glow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0" stdDeviation="4.5" flood-color="${esc(acc)}" flood-opacity="0.55"/>
      </filter>
      <filter id="flt-card-shadow" x="-8%" y="-8%" width="116%" height="116%">
        <feDropShadow dx="0" dy="1.5" stdDeviation="2.5" flood-color="#000000" flood-opacity="0.12"/>
      </filter>
      <pattern id="pat-art-contour" width="42" height="42" patternUnits="userSpaceOnUse">
        <path d="M-8 10 C 6 2, 18 18, 31 8 S 49 8, 58 15" fill="none" stroke="#000000" stroke-opacity="0.25" stroke-width="0.78"/>
        <path d="M-10 27 C 5 18, 17 34, 31 25 S 48 24, 59 31" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="0.66"/>
        <path d="M-5 40 C 8 31, 20 47, 34 37 S 50 38, 58 43" fill="none" stroke="#000000" stroke-opacity="0.18" stroke-width="0.60"/>
      </pattern>
      <pattern id="pat-paper-fiber" width="38" height="38" patternUnits="userSpaceOnUse">
        <path d="M3 8 l13 -2 M20 4 l7 1 M6 24 l10 3 M24 19 l11 -2 M12 34 l16 -1" stroke="#000000" stroke-opacity="0.055" stroke-width="0.55" stroke-linecap="round"/>
        <path d="M2 15 l8 1 M17 12 l9 2 M28 30 l8 2 M7 31 l5 -2" stroke="#FFFFFF" stroke-opacity="0.17" stroke-width="0.65" stroke-linecap="round"/>
        <circle cx="31" cy="10" r="0.45" fill="#000000" opacity="0.06"/><circle cx="15" cy="20" r="0.38" fill="#FFFFFF" opacity="0.18"/>
      </pattern>
      <pattern id="pat-satellite-mosaic" width="44" height="44" patternUnits="userSpaceOnUse">
        <rect width="22" height="22" fill="#6E8756" opacity="0.20"/><rect x="22" width="22" height="22" fill="#9BAA70" opacity="0.18"/>
        <rect y="22" width="22" height="22" fill="#596F49" opacity="0.18"/><rect x="22" y="22" width="22" height="22" fill="#7E925D" opacity="0.19"/>
        <path d="M0 22 H44 M22 0 V44" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="0.5"/>
      </pattern>
      <pattern id="pat-night-grid" width="28" height="28" patternUnits="userSpaceOnUse">
        <path d="M0 0 H28 M0 0 V28" stroke="#74D7E8" stroke-opacity="0.12" stroke-width="0.45"/>
        <circle cx="7" cy="8" r="0.55" fill="#C7F8FF" opacity="0.42"/><circle cx="21" cy="19" r="0.42" fill="#8FEAFF" opacity="0.34"/>
      </pattern>
      <filter id="flt-art-study-shadow" x="-18%" y="-18%" width="136%" height="136%">
        <feDropShadow dx="0" dy="7" stdDeviation="7" flood-color="#000000" flood-opacity="0.42"/>
      </filter>
      <filter id="flt-art-inner-depth" x="-8%" y="-8%" width="116%" height="116%">
        <feGaussianBlur in="SourceAlpha" stdDeviation="4" result="blur"/>
        <feOffset in="blur" dx="-2" dy="-3" result="off"/>
        <feComposite in="off" in2="SourceAlpha" operator="out" result="innerLight"/>
        <feFlood flood-color="#FFFFFF" flood-opacity="0.34" result="light"/>
        <feComposite in="light" in2="innerLight" operator="in" result="lightClip"/>
        <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="lightClip"/></feMerge>
      </filter>
      <filter id="flt-art-watercolor" x="-8%" y="-8%" width="116%" height="116%">
        <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="17" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="8.5" xChannelSelector="R" yChannelSelector="G" result="warped"/>
        <feGaussianBlur in="warped" stdDeviation="0.72"/>
      </filter>
      <filter id="flt-art-neon" x="-35%" y="-35%" width="170%" height="170%">
        <feDropShadow dx="0" dy="0" stdDeviation="3.2" flood-color="${esc(acc)}" flood-opacity="0.95"/>
        <feDropShadow dx="0" dy="0" stdDeviation="9" flood-color="${esc(acc)}" flood-opacity="0.44"/>
      </filter>
      <radialGradient id="grad-map-vignette" cx="50%" cy="48%" r="72%">
        <stop offset="58%" stop-color="#FFFFFF" stop-opacity="0"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.20"/>
      </radialGradient>
      <linearGradient id="grad-art-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.32"/>
        <stop offset="0.42" stop-color="#FFFFFF" stop-opacity="0.05"/>
        <stop offset="1" stop-color="#000000" stop-opacity="0.16"/>
      </linearGradient>${colorblindFallback}${extra ? '\n      ' + extra : ''}
    </defs>`;
  }

  /** Retorna atributo fill correspondente ao padrão escolhido. */
  function resolveStudyFill(patternMode, accent) {
    const acc = accent || '#B8332A';
    if (patternMode === 'hatch') return { fill: 'url(#pat-hatch)', opacity: '1' };
    if (patternMode === 'crosshatch') return { fill: 'url(#pat-crosshatch)', opacity: '1' };
    if (patternMode === 'dots') return { fill: 'url(#pat-dots)', opacity: '1' };
    if (patternMode === 'outline') return { fill: acc, opacity: '0.16' };
    return { fill: acc, opacity: '0.9' };
  }

  /* ========================================================================
     Auxiliares Geométricos para Gratículas Curvas e Interseções de Neatline
     ======================================================================== */

  /** Recorta um segmento (ax,ay)->(bx,by) ao retângulo [x0,y0,x1,y1] via Liang-Barsky. */
  function clipSegmentToRect(ax, ay, bx, by, x0, y0, x1, y1) {
    if (!isFinite(ax) || !isFinite(ay) || !isFinite(bx) || !isFinite(by)) return null;
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    const checks = [
      [-dx, ax - x0],
      [dx, x1 - ax],
      [-dy, ay - y0],
      [dy, y1 - ay],
    ];
    for (let i = 0; i < 4; i++) {
      const p = checks[i][0];
      const q = checks[i][1];
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    if (t1 < t0) return null;
    return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
  }

  /** Converte polilinha projetada em string de caminho SVG recortada ao quadro [x0,y0,x1,y1]. */
  function polylineToClippedPath(pts, x0, y0, x1, y1) {
    if (!Array.isArray(pts) || pts.length < 2) return '';
    let d = '';
    let prevEndX = NaN;
    let prevEndY = NaN;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!a || !b) continue;
      const seg = clipSegmentToRect(a[0], a[1], b[0], b[1], x0, y0, x1, y1);
      if (!seg) {
        prevEndX = NaN;
        prevEndY = NaN;
        continue;
      }
      const [sx0, sy0, sx1, sy1] = seg;
      const contiguous =
        isFinite(prevEndX) &&
        Math.abs(sx0 - prevEndX) < 0.25 &&
        Math.abs(sy0 - prevEndY) < 0.25;
      if (contiguous) {
        d += `L${sx1.toFixed(2)} ${sy1.toFixed(2)}`;
      } else {
        d += `M${sx0.toFixed(2)} ${sy0.toFixed(2)}L${sx1.toFixed(2)} ${sy1.toFixed(2)}`;
      }
      prevEndX = sx1;
      prevEndY = sy1;
    }
    return d;
  }

  /** Calcula interseções exatas de uma polilinha com as 4 bordas da neatline. */
  function findPolylineEdgeIntersections(pts, x0, y0, x1, y1) {
    const hits = { top: [], bottom: [], left: [], right: [] };
    if (!Array.isArray(pts) || pts.length < 2) return hits;

    const pushUnique = (arr, pos) => {
      if (!isFinite(pos)) return;
      for (let i = 0; i < arr.length; i++) {
        if (Math.abs(arr[i] - pos) < 1.5) return;
      }
      arr.push(pos);
    };

    const eps = 1e-6;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!a || !b || !isFinite(a[0]) || !isFinite(a[1]) || !isFinite(b[0]) || !isFinite(b[1])) {
        continue;
      }
      const ax = a[0];
      const ay = a[1];
      const bx = b[0];
      const by = b[1];
      const dx = bx - ax;
      const dy = by - ay;

      // Borda superior (y = y0)
      if (Math.abs(dy) > 1e-9 && (ay - y0) * (by - y0) <= 0) {
        const t = (y0 - ay) / dy;
        if (t >= -eps && t <= 1 + eps) {
          const ix = ax + t * dx;
          if (ix >= x0 - 0.5 && ix <= x1 + 0.5) pushUnique(hits.top, clamp(ix, x0, x1));
        }
      }
      // Borda inferior (y = y1)
      if (Math.abs(dy) > 1e-9 && (ay - y1) * (by - y1) <= 0) {
        const t = (y1 - ay) / dy;
        if (t >= -eps && t <= 1 + eps) {
          const ix = ax + t * dx;
          if (ix >= x0 - 0.5 && ix <= x1 + 0.5) pushUnique(hits.bottom, clamp(ix, x0, x1));
        }
      }
      // Borda esquerda (x = x0)
      if (Math.abs(dx) > 1e-9 && (ax - x0) * (bx - x0) <= 0) {
        const t = (x0 - ax) / dx;
        if (t >= -eps && t <= 1 + eps) {
          const iy = ay + t * dy;
          if (iy >= y0 - 0.5 && iy <= y1 + 0.5) pushUnique(hits.left, clamp(iy, y0, y1));
        }
      }
      // Borda direita (x = x1)
      if (Math.abs(dx) > 1e-9 && (ax - x1) * (bx - x1) <= 0) {
        const t = (x1 - ax) / dx;
        if (t >= -eps && t <= 1 + eps) {
          const iy = ay + t * dy;
          if (iy >= y0 - 0.5 && iy <= y1 + 0.5) pushUnique(hits.right, clamp(iy, y0, y1));
        }
      }
    }
    return hits;
  }

  /** Filtra rótulos próximos demais entre si ou colados nos cantos da moldura. */
  function filterSpacedTicks(ticks, minPos, maxPos, minGap) {
    const valid = ticks
      .filter((t) => t && isFinite(t.pos) && t.pos > minPos && t.pos < maxPos)
      .sort((a, b) => a.pos - b.pos);
    const out = [];
    for (let i = 0; i < valid.length; i++) {
      if (out.length === 0 || valid[i].pos - out[out.length - 1].pos >= minGap) {
        out.push(valid[i]);
      }
    }
    return out;
  }

  /** Constrói conjunto de linhas e ticks geográficos (DMS ou DD) para projeções lineares ou curvas. */
  function buildGeographicGrid(pr, x, y, w, h, coordFormat, geo) {
    const x1 = x + w;
    const y1 = y + h;
    const ext = (pr && pr.extent) || { lonMin: -54, latMin: -20, lonMax: -44, latMax: -10 };
    const lonSpan = Math.max(1e-5, safeNum(ext.lonMax - ext.lonMin, 1));
    const latSpan = Math.max(1e-5, safeNum(ext.latMax - ext.latMin, 1));
    let step = geo.graticuleStep(Math.max(lonSpan, latSpan), 4);
    while (Math.max(lonSpan / step, latSpan / step) > 22) step *= 2;

    const includeSec = step < 1 / 60 + 1e-9;
    const ddDecimals = step >= 1 ? 1 : step >= 0.1 ? 2 : 3;
    const formatVal = (val, axis) =>
      coordFormat === 'dd'
        ? geo.formatDD(val, axis, ddDecimals)
        : geo.formatDMS(val, axis, includeSec);

    const lonVals = [];
    const latVals = [];
    const lonStart = Math.ceil((ext.lonMin - step * 0.25) / step) * step;
    const lonEnd = ext.lonMax + step * 0.25;
    for (let lon = lonStart; lon <= lonEnd + 1e-9; lon += step) {
      if (lon >= -180 && lon <= 180) lonVals.push(lon);
    }
    const latStart = Math.ceil((ext.latMin - step * 0.25) / step) * step;
    const latEnd = ext.latMax + step * 0.25;
    for (let lat = latStart; lat <= latEnd + 1e-9; lat += step) {
      if (lat >= -85 && lat <= 85) latVals.push(lat);
    }

    const paths = [];
    const edges = { top: [], bottom: [], left: [], right: [] };
    const crossPoints = [];

    if (!pr.isCurved) {
      for (let i = 0; i < lonVals.length; i++) {
        const lon = lonVals[i];
        const pt = pr.proj([lon, pr.phi0]);
        if (!pt || !isFinite(pt[0])) continue;
        const px = pt[0];
        if (px <= x + 1 || px >= x1 - 1) continue;
        const label = formatVal(lon, 'lon');
        paths.push(`M${px.toFixed(2)} ${y.toFixed(2)}L${px.toFixed(2)} ${y1.toFixed(2)}`);
        edges.top.push({ val: lon, pos: px, label });
        edges.bottom.push({ val: lon, pos: px, label });
      }
      for (let i = 0; i < latVals.length; i++) {
        const lat = latVals[i];
        const pt = pr.proj([pr.lam0, lat]);
        if (!pt || !isFinite(pt[1])) continue;
        const py = pt[1];
        if (py <= y + 1 || py >= y1 - 1) continue;
        const label = formatVal(lat, 'lat');
        paths.push(`M${x.toFixed(2)} ${py.toFixed(2)}L${x1.toFixed(2)} ${py.toFixed(2)}`);
        edges.left.push({ val: lat, pos: py, label });
        edges.right.push({ val: lat, pos: py, label });
      }
      for (let i = 0; i < edges.bottom.length; i++) {
        for (let j = 0; j < edges.left.length; j++) {
          crossPoints.push([edges.bottom[i].pos, edges.left[j].pos]);
        }
      }
    } else {
      const SAMPLES = 24;
      const latPad = latSpan * 0.2;
      const lonPad = lonSpan * 0.2;
      const sampleLatMin = clamp(ext.latMin - latPad, -85, 85);
      const sampleLatMax = clamp(ext.latMax + latPad, -85, 85);
      const sampleLonMin = clamp(ext.lonMin - lonPad, -180, 180);
      const sampleLonMax = clamp(ext.lonMax + lonPad, -180, 180);

      for (let i = 0; i < lonVals.length; i++) {
        const lon = lonVals[i];
        const pts = [];
        for (let k = 0; k <= SAMPLES; k++) {
          const lat = sampleLatMin + ((sampleLatMax - sampleLatMin) * k) / SAMPLES;
          const p = pr.proj([lon, lat]);
          if (p && isFinite(p[0]) && isFinite(p[1])) pts.push(p);
        }
        const d = polylineToClippedPath(pts, x, y, x1, y1);
        if (!d) continue;
        paths.push(d);
        const hits = findPolylineEdgeIntersections(pts, x, y, x1, y1);
        const label = formatVal(lon, 'lon');
        for (const pos of hits.top) edges.top.push({ val: lon, pos, label });
        for (const pos of hits.bottom) edges.bottom.push({ val: lon, pos, label });
      }

      for (let i = 0; i < latVals.length; i++) {
        const lat = latVals[i];
        const pts = [];
        for (let k = 0; k <= SAMPLES; k++) {
          const lon = sampleLonMin + ((sampleLonMax - sampleLonMin) * k) / SAMPLES;
          const p = pr.proj([lon, lat]);
          if (p && isFinite(p[0]) && isFinite(p[1])) pts.push(p);
        }
        const d = polylineToClippedPath(pts, x, y, x1, y1);
        if (!d) continue;
        paths.push(d);
        const hits = findPolylineEdgeIntersections(pts, x, y, x1, y1);
        const label = formatVal(lat, 'lat');
        for (const pos of hits.left) edges.left.push({ val: lat, pos, label });
        for (const pos of hits.right) edges.right.push({ val: lat, pos, label });
      }

      for (let i = 0; i < lonVals.length; i++) {
        for (let j = 0; j < latVals.length; j++) {
          const p = pr.proj([lonVals[i], latVals[j]]);
          if (p && isFinite(p[0]) && isFinite(p[1]) && p[0] > x + 6 && p[0] < x1 - 6 && p[1] > y + 6 && p[1] < y1 - 6) {
            crossPoints.push(p);
          }
        }
      }
    }

    return { paths, edges, crossPoints, step };
  }

  /** Constrói conjunto de linhas e ticks métricos UTM (direto ou reprojetado do fuso central). */
  function buildUTMGrid(pr, x, y, w, h, lang, geo, projections) {
    const x1 = x + w;
    const y1 = y + h;
    const paths = [];
    const edges = { top: [], bottom: [], left: [], right: [] };
    const crossPoints = [];

    const utmZone = (pr && pr.utm && pr.utm.zone) || 23;
    const utmHemi = pr && isFinite(pr.phi0) ? (pr.phi0 < 0 ? 'S' : 'N') : 'S';

    if (pr && pr.projectionId === 'utm-sirgas' && pr.rawExtent && typeof pr.rawToPx === 'function') {
      const { xMin, yMin, xMax, yMax } = pr.rawExtent;
      const xSpan = Math.max(10, safeNum(xMax - xMin, 1000));
      const ySpan = Math.max(10, safeNum(yMax - yMin, 1000));
      let step = geo.metricGridStep(Math.max(xSpan, ySpan), 4);
      while (Math.max(xSpan / step, ySpan / step) > 22) step *= 2;
      const compact = step >= 100000 && w < 700;

      for (let E = Math.ceil(xMin / step) * step; E <= xMax + 1e-6; E += step) {
        const pt = pr.rawToPx([E, (yMin + yMax) / 2]);
        if (!pt || !isFinite(pt[0])) continue;
        const px = pt[0];
        if (px <= x + 1 || px >= x1 - 1) continue;
        const label = geo.formatUTMCoord(E, 'E', { lang, compact });
        paths.push(`M${px.toFixed(2)} ${y.toFixed(2)}L${px.toFixed(2)} ${y1.toFixed(2)}`);
        edges.top.push({ val: E, pos: px, label });
        edges.bottom.push({ val: E, pos: px, label });
      }
      for (let N = Math.ceil(yMin / step) * step; N <= yMax + 1e-6; N += step) {
        const pt = pr.rawToPx([(xMin + xMax) / 2, N]);
        if (!pt || !isFinite(pt[1])) continue;
        const py = pt[1];
        if (py <= y + 1 || py >= y1 - 1) continue;
        const label = geo.formatUTMCoord(N, 'N', { lang, compact });
        paths.push(`M${x.toFixed(2)} ${py.toFixed(2)}L${x1.toFixed(2)} ${py.toFixed(2)}`);
        edges.left.push({ val: N, pos: py, label });
        edges.right.push({ val: N, pos: py, label });
      }
      for (let i = 0; i < edges.bottom.length; i++) {
        for (let j = 0; j < edges.left.length; j++) {
          crossPoints.push([edges.bottom[i].pos, edges.left[j].pos]);
        }
      }
      return { paths, edges, crossPoints, step };
    }

    // Projeção diferente de UTM: amostra a grade métrica no fuso central e reprojeta via utmToLonLat -> pr.proj
    if (!projections || typeof projections.lonLatToUTM !== 'function' || typeof projections.utmToLonLat !== 'function') {
      return { paths, edges, crossPoints, step: 10000 };
    }

    let eMin = Infinity;
    let nMin = Infinity;
    let eMax = -Infinity;
    let nMax = -Infinity;

    for (let ix = 0; ix <= 4; ix++) {
      for (let iy = 0; iy <= 4; iy++) {
        const px = x + (w * ix) / 4;
        const py = y + (h * iy) / 4;
        const ll = pr.inv([px, py]);
        if (!ll || !isFinite(ll[0]) || !isFinite(ll[1])) continue;
        const u = projections.lonLatToUTM(ll[0], ll[1], utmZone, utmHemi);
        if (!u || !isFinite(u.easting) || !isFinite(u.northing)) continue;
        if (u.easting < eMin) eMin = u.easting;
        if (u.northing < nMin) nMin = u.northing;
        if (u.easting > eMax) eMax = u.easting;
        if (u.northing > nMax) nMax = u.northing;
      }
    }

    if (!isFinite(eMin) || !isFinite(nMin) || eMax <= eMin || nMax <= nMin) {
      return { paths, edges, crossPoints, step: 10000 };
    }

    const xSpan = eMax - eMin;
    const ySpan = nMax - nMin;
    let step = geo.metricGridStep(Math.max(xSpan, ySpan), 4);
    while (Math.max(xSpan / step, ySpan / step) > 22) step *= 2;
    const compact = step >= 100000 && w < 700;

    const eVals = [];
    const nVals = [];
    for (let E = Math.ceil((eMin - step * 0.25) / step) * step; E <= eMax + step * 0.25 + 1e-6; E += step) {
      eVals.push(E);
    }
    for (let N = Math.ceil((nMin - step * 0.25) / step) * step; N <= nMax + step * 0.25 + 1e-6; N += step) {
      nVals.push(N);
    }

    const SAMPLES = 24;
    const nPad = ySpan * 0.18;
    const ePad = xSpan * 0.18;

    for (let i = 0; i < eVals.length; i++) {
      const E = eVals[i];
      const pts = [];
      for (let k = 0; k <= SAMPLES; k++) {
        const N = nMin - nPad + ((ySpan + 2 * nPad) * k) / SAMPLES;
        const ll = projections.utmToLonLat(E, N, utmZone, utmHemi);
        if (!ll || !isFinite(ll[0]) || !isFinite(ll[1])) continue;
        const p = pr.proj(ll);
        if (p && isFinite(p[0]) && isFinite(p[1])) pts.push(p);
      }
      const d = polylineToClippedPath(pts, x, y, x1, y1);
      if (!d) continue;
      paths.push(d);
      const hits = findPolylineEdgeIntersections(pts, x, y, x1, y1);
      const label = geo.formatUTMCoord(E, 'E', { lang, compact });
      for (const pos of hits.top) edges.top.push({ val: E, pos, label });
      for (const pos of hits.bottom) edges.bottom.push({ val: E, pos, label });
    }

    for (let i = 0; i < nVals.length; i++) {
      const N = nVals[i];
      const pts = [];
      for (let k = 0; k <= SAMPLES; k++) {
        const E = eMin - ePad + ((xSpan + 2 * ePad) * k) / SAMPLES;
        const ll = projections.utmToLonLat(E, N, utmZone, utmHemi);
        if (!ll || !isFinite(ll[0]) || !isFinite(ll[1])) continue;
        const p = pr.proj(ll);
        if (p && isFinite(p[0]) && isFinite(p[1])) pts.push(p);
      }
      const d = polylineToClippedPath(pts, x, y, x1, y1);
      if (!d) continue;
      paths.push(d);
      const hits = findPolylineEdgeIntersections(pts, x, y, x1, y1);
      const label = geo.formatUTMCoord(N, 'N', { lang, compact });
      for (const pos of hits.left) edges.left.push({ val: N, pos, label });
      for (const pos of hits.right) edges.right.push({ val: N, pos, label });
    }

    for (let i = 0; i < eVals.length; i++) {
      for (let j = 0; j < nVals.length; j++) {
        const ll = projections.utmToLonLat(eVals[i], nVals[j], utmZone, utmHemi);
        if (!ll || !isFinite(ll[0]) || !isFinite(ll[1])) continue;
        const p = pr.proj(ll);
        if (p && isFinite(p[0]) && isFinite(p[1]) && p[0] > x + 6 && p[0] < x1 - 6 && p[1] > y + 6 && p[1] < y1 - 6) {
          crossPoints.push(p);
        }
      }
    }

    return { paths, edges, crossPoints, step };
  }

  /**
   * Renderiza Gratícula Interna + Moldura Cartográfica (Zebrada, Dupla, Cruzetas ou Ticks)
   * com suporte a projeções lineares e curvas e 4 modos de coordenadas (DMS, DD, UTM, Dual).
   */
  function renderFrameAndGraticule(opts) {
    const cb = getCB();
    const geo = cb.geo;
    const projections = cb.projections;
    const {
      x, y, w, h, pr, theme,
      frameStyle = 'zebra',
      showGraticule = true,
      coordMode = 'dms',
      lang = 'pt',
      labelSides = 'all',
      fontSize = 8.7,
    } = opts || {};

    const rx = safeNum(x, 0);
    const ry = safeNum(y, 0);
    const rw = Math.max(10, safeNum(w, 400));
    const rh = Math.max(10, safeNum(h, 300));
    const rx1 = rx + rw;
    const ry1 = ry + rh;

    const mode = String(coordMode || 'dms').toLowerCase();
    const isDual = mode === 'dual';
    const isUtmOnly = mode === 'utm';
    const geoFmt = mode === 'dd' ? 'dd' : 'dms';

    const geoGrid =
      !isUtmOnly && geo && pr ? buildGeographicGrid(pr, rx, ry, rw, rh, geoFmt, geo) : null;
    const utmGrid =
      (isUtmOnly || isDual) && geo && pr ? buildUTMGrid(pr, rx, ry, rw, rh, lang, geo, projections) : null;

    // Cor distinta para grade UTM no modo duplo (padrão carta topográfica IBGE/DSG)
    const isDarkTheme = theme.id === 'sig-escuro' || theme.id === 'blueprint-cad';
    const utmColor =
      theme.id === 'pb-hachurado'
        ? theme.textPrimary
        : isDarkTheme
          ? '#38BDF8'
          : '#1D4ED8';

    // Seleciona ticks de cada borda com espaçamento mínimo anti-colisão
    const minGapX = Math.max(46, fontSize * (isUtmOnly || isDual ? 7.6 : 6.2));
    const minGapY = Math.max(46, fontSize * (isUtmOnly || isDual ? 7.6 : 6.2));
    const edgeMargin = 18;

    const topSource = isUtmOnly || isDual ? (utmGrid ? utmGrid.edges.top : []) : (geoGrid ? geoGrid.edges.top : []);
    const rightSource = isUtmOnly || isDual ? (utmGrid ? utmGrid.edges.right : []) : (geoGrid ? geoGrid.edges.right : []);
    const bottomSource = isUtmOnly ? (utmGrid ? utmGrid.edges.bottom : []) : (geoGrid ? geoGrid.edges.bottom : []);
    const leftSource = isUtmOnly ? (utmGrid ? utmGrid.edges.left : []) : (geoGrid ? geoGrid.edges.left : []);

    const topTicks = filterSpacedTicks(topSource, rx + edgeMargin, rx1 - edgeMargin, minGapX);
    const bottomTicks = filterSpacedTicks(bottomSource, rx + edgeMargin, rx1 - edgeMargin, minGapX);
    const leftTicks = filterSpacedTicks(leftSource, ry + edgeMargin, ry1 - edgeMargin, minGapY);
    const rightTicks = filterSpacedTicks(rightSource, ry + edgeMargin, ry1 - edgeMargin, minGapY);

    // 1. Interior (linhas de gratícula / grade métrica ou cruzetas +)
    let interior = '';
    if (showGraticule) {
      if (frameStyle === 'crosshairs') {
        if (geoGrid && geoGrid.crossPoints.length) {
          interior += `<g stroke="${esc(theme.graticule)}" stroke-width="0.95" opacity="0.8">`;
          for (let i = 0; i < geoGrid.crossPoints.length; i++) {
            const [cx, cy] = geoGrid.crossPoints[i];
            interior += `<line x1="${(cx - 5).toFixed(2)}" y1="${cy.toFixed(2)}" x2="${(cx + 5).toFixed(2)}" y2="${cy.toFixed(2)}"/>`;
            interior += `<line x1="${cx.toFixed(2)}" y1="${(cy - 5).toFixed(2)}" x2="${cx.toFixed(2)}" y2="${(cy + 5).toFixed(2)}"/>`;
          }
          interior += `</g>`;
        }
        if (utmGrid && utmGrid.crossPoints.length) {
          const strokeCol = isDual ? utmColor : theme.graticule;
          const arm = isDual ? 3.8 : 5;
          interior += `<g stroke="${esc(strokeCol)}" stroke-width="${isDual ? '0.85' : '0.95'}" opacity="${isDual ? '0.68' : '0.8'}">`;
          for (let i = 0; i < utmGrid.crossPoints.length; i++) {
            const [cx, cy] = utmGrid.crossPoints[i];
            interior += `<line x1="${(cx - arm).toFixed(2)}" y1="${cy.toFixed(2)}" x2="${(cx + arm).toFixed(2)}" y2="${cy.toFixed(2)}"/>`;
            interior += `<line x1="${cx.toFixed(2)}" y1="${(cy - arm).toFixed(2)}" x2="${cx.toFixed(2)}" y2="${(cy + arm).toFixed(2)}"/>`;
          }
          interior += `</g>`;
        }
      } else {
        if (geoGrid && geoGrid.paths.length) {
          interior += `<g fill="none" stroke="${esc(theme.graticule)}" stroke-width="0.65" stroke-dasharray="2.5 3" opacity="${safeNum(theme.graticuleOpacity, 0.35)}">`;
          interior += `<path d="${geoGrid.paths.join('')}"/>`;
          interior += `</g>`;
        }
        if (utmGrid && utmGrid.paths.length) {
          const strokeCol = isDual ? utmColor : theme.graticule;
          const opacity = isDual ? Math.min(0.32, safeNum(theme.graticuleOpacity, 0.35)) : safeNum(theme.graticuleOpacity, 0.35);
          const dashAttr = isDual ? '' : ' stroke-dasharray="2.5 3"';
          interior += `<g fill="none" stroke="${esc(strokeCol)}" stroke-width="${isDual ? '0.55' : '0.65'}"${dashAttr} opacity="${opacity.toFixed(2)}">`;
          interior += `<path d="${utmGrid.paths.join('')}"/>`;
          interior += `</g>`;
        }
      }
    }

    // 2. Exterior (moldura cartográfica nas 4 opções + ticks)
    let exterior = '';
    const band = frameStyle === 'zebra' ? 5.2 : 0;

    if (frameStyle === 'zebra') {
      const topBreaks = [rx, ...topTicks.map((t) => t.pos), rx1];
      const botBreaks = [rx, ...bottomTicks.map((t) => t.pos), rx1];
      const leftBreaks = [ry, ...leftTicks.map((t) => t.pos), ry1];
      const rightBreaks = [ry, ...rightTicks.map((t) => t.pos), ry1];

      exterior += `<g stroke="${esc(theme.outerStroke)}" stroke-width="0.75">`;
      for (let i = 0; i < topBreaks.length - 1; i++) {
        const segX = topBreaks[i];
        const segW = Math.max(0, topBreaks[i + 1] - segX);
        if (segW < 0.1) continue;
        const fill = i % 2 === 0 ? theme.zebraDark : theme.zebraLight;
        exterior += `<rect x="${segX.toFixed(2)}" y="${(ry - band).toFixed(2)}" width="${segW.toFixed(2)}" height="${band}" fill="${esc(fill)}"/>`;
      }
      for (let i = 0; i < botBreaks.length - 1; i++) {
        const segX = botBreaks[i];
        const segW = Math.max(0, botBreaks[i + 1] - segX);
        if (segW < 0.1) continue;
        const fill = i % 2 === 0 ? theme.zebraDark : theme.zebraLight;
        exterior += `<rect x="${segX.toFixed(2)}" y="${ry1.toFixed(2)}" width="${segW.toFixed(2)}" height="${band}" fill="${esc(fill)}"/>`;
      }
      for (let i = 0; i < leftBreaks.length - 1; i++) {
        const segY = leftBreaks[i];
        const segH = Math.max(0, leftBreaks[i + 1] - segY);
        if (segH < 0.1) continue;
        const fill = i % 2 === 0 ? theme.zebraDark : theme.zebraLight;
        exterior += `<rect x="${(rx - band).toFixed(2)}" y="${segY.toFixed(2)}" width="${band}" height="${segH.toFixed(2)}" fill="${esc(fill)}"/>`;
      }
      for (let i = 0; i < rightBreaks.length - 1; i++) {
        const segY = rightBreaks[i];
        const segH = Math.max(0, rightBreaks[i + 1] - segY);
        if (segH < 0.1) continue;
        const fill = i % 2 === 0 ? theme.zebraDark : theme.zebraLight;
        exterior += `<rect x="${rx1.toFixed(2)}" y="${segY.toFixed(2)}" width="${band}" height="${segH.toFixed(2)}" fill="${esc(fill)}"/>`;
      }
      // Cantos da moldura zebrada
      exterior += `<rect x="${(rx - band).toFixed(2)}" y="${(ry - band).toFixed(2)}" width="${band}" height="${band}" fill="${esc(theme.zebraDark)}"/>`;
      exterior += `<rect x="${rx1.toFixed(2)}" y="${(ry - band).toFixed(2)}" width="${band}" height="${band}" fill="${esc(theme.zebraLight)}"/>`;
      exterior += `<rect x="${(rx - band).toFixed(2)}" y="${ry1.toFixed(2)}" width="${band}" height="${band}" fill="${esc(theme.zebraLight)}"/>`;
      exterior += `<rect x="${rx1.toFixed(2)}" y="${ry1.toFixed(2)}" width="${band}" height="${band}" fill="${esc(theme.zebraDark)}"/>`;
      exterior += `</g>`;
    } else if (frameStyle === 'double') {
      exterior += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rh)}" fill="none" stroke="${esc(theme.outerStroke)}" stroke-width="1.3"/>`;
      exterior += `<rect x="${f(rx - 3.5)}" y="${f(ry - 3.5)}" width="${f(rw + 7)}" height="${f(rh + 7)}" fill="none" stroke="${esc(theme.outerStroke)}" stroke-width="0.6"/>`;
    } else {
      // ticks / crosshairs
      exterior += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rh)}" fill="none" stroke="${esc(theme.outerStroke)}" stroke-width="1.15"/>`;
      if (showGraticule) {
        const tickColorTopRight = isDual ? utmColor : theme.outerStroke;
        exterior += `<g stroke="${esc(tickColorTopRight)}" stroke-width="0.9">`;
        for (const lt of topTicks) {
          exterior += `<line x1="${lt.pos.toFixed(2)}" y1="${ry.toFixed(2)}" x2="${lt.pos.toFixed(2)}" y2="${(ry - 4.5).toFixed(2)}"/>`;
        }
        for (const la of rightTicks) {
          exterior += `<line x1="${rx1.toFixed(2)}" y1="${la.pos.toFixed(2)}" x2="${(rx1 + 4.5).toFixed(2)}" y2="${la.pos.toFixed(2)}"/>`;
        }
        exterior += `</g>`;
        exterior += `<g stroke="${esc(theme.outerStroke)}" stroke-width="0.9">`;
        for (const lt of bottomTicks) {
          exterior += `<line x1="${lt.pos.toFixed(2)}" y1="${ry1.toFixed(2)}" x2="${lt.pos.toFixed(2)}" y2="${(ry1 + 4.5).toFixed(2)}"/>`;
        }
        for (const la of leftTicks) {
          exterior += `<line x1="${rx.toFixed(2)}" y1="${la.pos.toFixed(2)}" x2="${(rx - 4.5).toFixed(2)}" y2="${la.pos.toFixed(2)}"/>`;
        }
        exterior += `</g>`;
      }
    }

    // 3. Rótulos das coordenadas nas bordas
    if (showGraticule) {
      const padOut = band + (frameStyle === 'ticks' || frameStyle === 'crosshairs' ? 6 : 4);
      const sides = String(labelSides || 'all').toLowerCase();
      const showBottomLeft = sides !== 'none' && sides !== 'top-right';
      const showTopRight =
        sides === 'all' ||
        sides === 'top-right' ||
        (isDual && sides !== 'none' && sides !== 'bottom-left');
      const fs = isUtmOnly || isDual ? Math.min(fontSize, 8.2) : fontSize;
      const topRightFill = isDual ? utmColor : theme.textSecondary;

      // Bordas inferior e esquerda (DMS/DD ou UTM exclusivo)
      if (showBottomLeft) {
        exterior += `<g font-family="${esc(theme.fontCoord)}" font-size="${fs}" fill="${esc(theme.textSecondary)}">`;
        for (const lt of bottomTicks) {
          exterior += `<text x="${lt.pos.toFixed(2)}" y="${(ry1 + padOut + fs).toFixed(2)}" text-anchor="middle">${esc(lt.label)}</text>`;
        }
        for (const la of leftTicks) {
          const lx = rx - padOut - 3;
          const ly = la.pos;
          exterior += `<text x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" transform="rotate(-90 ${lx.toFixed(2)} ${ly.toFixed(2)})">${esc(la.label)}</text>`;
        }
        exterior += `</g>`;
      }

      // Bordas superior e direita (UTM no modo duplo, ou espelho no modo simples)
      if (showTopRight) {
        exterior += `<g font-family="${esc(theme.fontCoord)}" font-size="${fs}" fill="${esc(topRightFill)}">`;
        for (const lt of topTicks) {
          exterior += `<text x="${lt.pos.toFixed(2)}" y="${(ry - padOut - 2).toFixed(2)}" text-anchor="middle">${esc(lt.label)}</text>`;
        }
        for (const la of rightTicks) {
          const rxLbl = rx1 + padOut + 3;
          const ly = la.pos;
          exterior += `<text x="${rxLbl.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" transform="rotate(90 ${rxLbl.toFixed(2)} ${ly.toFixed(2)})">${esc(la.label)}</text>`;
        }
        exterior += `</g>`;
      }
    }

    return { interior, exterior };
  }

  /**
   * Renderiza 4 modelos distintos de Rosa dos Ventos / Seta de Norte
   * com indicador opcional de convergência meridiana (γ) para projeções UTM / Albers / Policônica.
   */
  function renderCompass(cx, cy, style, theme, northLabel = 'N', convergenceDeg = 0, showConvergence = false) {
    if (!isFinite(cx) || !isFinite(cy)) return '';
    const dark = theme.textPrimary || '#191816';
    const light = theme.sheetBg || '#FFFFFF';
    const muted = theme.textMuted || '#6E6A63';
    const hasConv = Boolean(showConvergence) && isFinite(convergenceDeg) && Math.abs(convergenceDeg) >= 0.05;
    const convVisualDeg = hasConv ? clamp(convergenceDeg, -22, 22) : 0;

    // Indicador discreto de meridiano verdadeiro / convergência meridiana (γ)
    let convOverlay = '';
    if (hasConv) {
      const sign = convergenceDeg >= 0 ? '+' : '−';
      const absVal = Math.abs(convergenceDeg);
      const degStr = `${sign}${absVal < 1 ? absVal.toFixed(2) : absVal.toFixed(1)}°`;
      const convColor = theme.extentStroke || '#B8332A';
      const badgeCy = style === 'minimal' ? 2 : style === 'needle4' ? 2 : 3;
      const needleLen = style === 'minimal' ? 16 : 21;
      convOverlay = `<g transform="translate(0,${badgeCy}) rotate(${convVisualDeg.toFixed(2)})" opacity="0.88">
        <line x1="0" y1="0" x2="0" y2="${(-needleLen).toFixed(1)}" stroke="${esc(convColor)}" stroke-width="0.95" stroke-dasharray="2 1.2"/>
        <circle cx="0" cy="${(-needleLen).toFixed(1)}" r="1.45" fill="${esc(convColor)}"/>
      </g>
      <rect x="-24" y="30" width="48" height="12.5" rx="2.5" fill="${esc(theme.boxBg)}" fill-opacity="0.92" stroke="${esc(theme.boxBorder)}" stroke-width="0.55"/>
      <text x="0" y="38.8" text-anchor="middle" font-family="${esc(theme.fontCoord)}" font-size="7.1" font-weight="600" fill="${esc(theme.textSecondary)}">γ = ${esc(degStr)}</text>`;
    }

    const tx = `translate(${cx.toFixed(1)},${cy.toFixed(1)})`;

    if (style === 'minimal') {
      return `<g transform="${tx}">
        <circle cx="0" cy="2" r="22" fill="${esc(theme.boxBg)}" fill-opacity="0.9" stroke="${esc(theme.boxBorder)}" stroke-width="0.8"/>
        <text x="0" y="-8" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="10.5" font-weight="700" fill="${esc(dark)}">${esc(northLabel)}</text>
        <path d="M 0 -5 L 7 15 L 0 10.5 L -7 15 Z" fill="${esc(dark)}"/>
        ${convOverlay}
      </g>`;
    }

    if (style === 'needle4') {
      return `<g transform="${tx}">
        <circle cx="0" cy="2" r="25" fill="${esc(theme.boxBg)}" fill-opacity="0.9" stroke="${esc(theme.boxBorder)}" stroke-width="0.8"/>
        <text x="0" y="-12" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="10" font-weight="700" fill="${esc(dark)}">${esc(northLabel)}</text>
        <path d="M 0 -9 L 4.2 2 L 0 2 Z" fill="${esc(dark)}"/>
        <path d="M 0 -9 L -4.2 2 L 0 2 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.7"/>
        <path d="M 0 19 L 4.2 2 L 0 2 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.7"/>
        <path d="M 0 19 L -4.2 2 L 0 2 Z" fill="${esc(dark)}"/>
        <path d="M 14 2 L 0 5.5 L 0 2 Z" fill="${esc(dark)}"/>
        <path d="M 14 2 L 0 -1.5 L 0 2 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.6"/>
        <path d="M -14 2 L 0 -1.5 L 0 2 Z" fill="${esc(dark)}"/>
        <path d="M -14 2 L 0 5.5 L 0 2 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.6"/>
        ${convOverlay}
      </g>`;
    }

    if (style === 'nautical') {
      let s = `<g transform="${tx}">`;
      s += `<circle cx="0" cy="3" r="27" fill="${esc(theme.boxBg)}" fill-opacity="0.92" stroke="${esc(theme.boxBorder)}" stroke-width="0.9"/>`;
      s += `<circle cx="0" cy="3" r="21" fill="none" stroke="${esc(muted)}" stroke-width="0.6" stroke-dasharray="1.5 1.5"/>`;
      s += `<circle cx="0" cy="3" r="14" fill="none" stroke="${esc(muted)}" stroke-width="0.6"/>`;
      s += `<text x="0" y="-13" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="10" font-weight="700" fill="${esc(dark)}">${esc(northLabel)}</text>`;
      for (let a = 45; a < 360; a += 90) {
        s += `<g transform="translate(0,3) rotate(${a})">
          <path d="M 0 -14 L 2.4 0 L 0 0 Z" fill="${esc(muted)}"/>
          <path d="M 0 -14 L -2.4 0 L 0 0 Z" fill="${esc(light)}" stroke="${esc(muted)}" stroke-width="0.5"/>
        </g>`;
      }
      for (let a = 0; a < 360; a += 90) {
        s += `<g transform="translate(0,3) rotate(${a})">
          <path d="M 0 -19 L 3.8 0 L 0 0 Z" fill="${esc(dark)}"/>
          <path d="M 0 -19 L -3.8 0 L 0 0 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.65"/>
        </g>`;
      }
      s += `<circle cx="0" cy="3" r="2" fill="${esc(dark)}"/>`;
      s += convOverlay;
      s += `</g>`;
      return s;
    }

    // Padrão: Rosa dos Ventos 8 pontas acadêmica ('rose8')
    let s = `<g transform="${tx}">`;
    s += `<circle cx="0" cy="3" r="26" fill="${esc(theme.boxBg)}" fill-opacity="0.9" stroke="${esc(theme.boxBorder)}" stroke-width="0.8"/>`;
    s += `<text x="0" y="-12.5" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="10.5" font-weight="700" fill="${esc(dark)}">${esc(northLabel)}</text>`;
    for (let a = 45; a < 360; a += 90) {
      s += `<g transform="translate(0,3) rotate(${a})">
        <path d="M 0 -13 L 2.5 0 L 0 0 Z" fill="${esc(muted)}"/>
        <path d="M 0 -13 L -2.5 0 L 0 0 Z" fill="${esc(light)}" stroke="${esc(muted)}" stroke-width="0.5"/>
      </g>`;
    }
    for (let a = 0; a < 360; a += 90) {
      s += `<g transform="translate(0,3) rotate(${a})">
        <path d="M 0 -18 L 3.8 0 L 0 0 Z" fill="${esc(dark)}"/>
        <path d="M 0 -18 L -3.8 0 L 0 0 Z" fill="${esc(light)}" stroke="${esc(dark)}" stroke-width="0.65"/>
      </g>`;
    }
    s += convOverlay;
    s += `</g>`;
    return s;
  }

  /** Renderiza 3 modelos de Barra de Escala Gráfica (Dupla ABNT, Simples ou Científica) + escala numérica. */
  function renderScaleBar(x, y, kmPerPx, style, theme, lang = 'pt', scaleDenom = 0) {
    const cb = getCB();
    const geo = cb.geo;
    if (!isFinite(x) || !isFinite(y) || !isFinite(kmPerPx) || kmPerPx <= 0 || !geo) return '';

    const totalKm = geo.niceRound(145 * kmPerPx);
    if (!isFinite(totalKm) || totalKm <= 0) return '';

    const useMeters = totalKm < 1;
    const displayTotal = useMeters ? Math.round(totalKm * 1000) : totalKm;
    const unit = useMeters ? 'm' : 'km';
    const barPx = clamp(totalKm / kmPerPx, 48, 220);
    const seg = barPx / 4;
    const dark = theme.textPrimary || '#191816';
    const light = theme.sheetBg || '#FFFFFF';
    const showNumeric = isFinite(scaleDenom) && scaleDenom > 0;
    const boxH = showNumeric ? 45 : 36;
    const boxY = showNumeric ? y - 21 : y - 21;

    const fmt = (val) => {
      const decimals = val < 1 ? 2 : val % 1 !== 0 ? 1 : 0;
      return formatLocalizedNumber(val, lang, decimals);
    };

    let s = `<g>`;
    s += `<rect x="${(x - 10).toFixed(1)}" y="${boxY.toFixed(1)}" width="${(barPx + 46).toFixed(1)}" height="${boxH}" rx="3" fill="${esc(theme.boxBg)}" fill-opacity="0.93" stroke="${esc(theme.boxBorder)}" stroke-width="0.75"/>`;

    if (style === 'scientific') {
      s += `<line x1="${x.toFixed(2)}" y1="${(y + 5).toFixed(2)}" x2="${(x + barPx).toFixed(2)}" y2="${(y + 5).toFixed(2)}" stroke="${esc(dark)}" stroke-width="2"/>`;
      [0, 0.25, 0.5, 1].forEach((t) => {
        const tx = x + barPx * t;
        s += `<line x1="${tx.toFixed(2)}" y1="${y.toFixed(2)}" x2="${tx.toFixed(2)}" y2="${(y + 8).toFixed(2)}" stroke="${esc(dark)}" stroke-width="1.2"/>`;
      });
    } else if (style === 'double') {
      const hHalf = 3.6;
      for (let i = 0; i < 4; i++) {
        const sx = (x + i * seg).toFixed(2);
        const fTop = i % 2 === 0 ? dark : light;
        const fBot = i % 2 === 0 ? light : dark;
        s += `<rect x="${sx}" y="${y.toFixed(2)}" width="${seg.toFixed(2)}" height="${hHalf}" fill="${esc(fTop)}" stroke="${esc(dark)}" stroke-width="0.65"/>`;
        s += `<rect x="${sx}" y="${(y + hHalf).toFixed(2)}" width="${seg.toFixed(2)}" height="${hHalf}" fill="${esc(fBot)}" stroke="${esc(dark)}" stroke-width="0.65"/>`;
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const sx = (x + i * seg).toFixed(2);
        s += `<rect x="${sx}" y="${y.toFixed(2)}" width="${seg.toFixed(2)}" height="6.5" fill="${esc(i % 2 === 0 ? dark : light)}" stroke="${esc(dark)}" stroke-width="0.75"/>`;
      }
    }

    const lbl = (val, px) =>
      `<text x="${px.toFixed(2)}" y="${(y - 5.5).toFixed(2)}" text-anchor="middle" font-family="${esc(theme.fontCoord)}" font-size="8.8" font-weight="600" fill="${esc(theme.textPrimary)}">${esc(val)}</text>`;

    s += lbl('0', x);
    s += lbl(fmt(displayTotal / 4), x + seg);
    s += lbl(fmt(displayTotal / 2), x + seg * 2);
    s += lbl(fmt(displayTotal), x + barPx);
    s += `<text x="${(x + barPx + 7).toFixed(2)}" y="${(y + 6.5).toFixed(2)}" font-family="${esc(theme.fontCoord)}" font-size="9.2" font-weight="700" fill="${esc(theme.textSecondary)}">${unit}</text>`;

    if (showNumeric) {
      const scaleTxt = `1 : ${formatLocalizedNumber(Math.round(scaleDenom), lang, 0)}`;
      s += `<text x="${(x + (barPx + 26) / 2).toFixed(2)}" y="${(y + 19.2).toFixed(2)}" text-anchor="middle" font-family="${esc(theme.fontCoord)}" font-size="7.8" font-weight="600" letter-spacing="0.4" fill="${esc(theme.textMuted)}">${esc(scaleTxt)}</text>`;
    }

    s += `</g>`;
    return s;
  }

  /**
   * Renderiza marcador vetorial para Pontos Amostrais / Capitais / Coleta no mapa e na legenda.
   * Suporta: circle, triangle, square, diamond, crosshair, star.
   */
  function renderPointSymbol(cx, cy, shape, color, strokeColor, size = 5.5) {
    if (!isFinite(cx) || !isFinite(cy)) return '';
    const r = Math.max(1.5, safeNum(size, 5.5));
    const fill = color || '#F59E0B';
    const stroke = strokeColor || '#FFFFFF';

    if (shape === 'star') {
      const innerR = r * 0.44;
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const rad = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 === 0 ? r * 1.15 : innerR * 1.15;
        pts.push(`${(cx + Math.cos(rad) * rr).toFixed(2)},${(cy + Math.sin(rad) * rr).toFixed(2)}`);
      }
      return `<polygon points="${pts.join(' ')}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.15" stroke-linejoin="round"/>`;
    }
    if (shape === 'triangle') {
      return `<polygon points="${cx.toFixed(2)},${(cy - r * 1.15).toFixed(2)} ${(cx + r * 1.05).toFixed(2)},${(cy + r * 0.85).toFixed(2)} ${(cx - r * 1.05).toFixed(2)},${(cy + r * 0.85).toFixed(2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.3"/>`;
    }
    if (shape === 'square') {
      const side = r * 1.65;
      return `<rect x="${(cx - side / 2).toFixed(2)}" y="${(cy - side / 2).toFixed(2)}" width="${side.toFixed(2)}" height="${side.toFixed(2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.3"/>`;
    }
    if (shape === 'diamond') {
      const d = r * 1.25;
      return `<polygon points="${cx.toFixed(2)},${(cy - d).toFixed(2)} ${(cx + d).toFixed(2)},${cy.toFixed(2)} ${cx.toFixed(2)},${(cy + d).toFixed(2)} ${(cx - d).toFixed(2)},${cy.toFixed(2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.3"/>`;
    }
    if (shape === 'crosshair') {
      return `<g stroke="${esc(fill)}" stroke-width="1.8">
        <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.9).toFixed(2)}" fill="none" stroke="${esc(stroke)}" stroke-width="2.6"/>
        <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.9).toFixed(2)}" fill="none" stroke="${esc(fill)}" stroke-width="1.5"/>
        <line x1="${(cx - r * 1.3).toFixed(2)}" y1="${cy.toFixed(2)}" x2="${(cx + r * 1.3).toFixed(2)}" y2="${cy.toFixed(2)}"/>
        <line x1="${cx.toFixed(2)}" y1="${(cy - r * 1.3).toFixed(2)}" x2="${cx.toFixed(2)}" y2="${(cy + r * 1.3).toFixed(2)}"/>
      </g>`;
    }
    return `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.4"/>`;
  }

  function formatClassRange(minVal, maxVal, lang) {
    const absMax = Math.max(Math.abs(safeNum(minVal, 0)), Math.abs(safeNum(maxVal, 0)));
    const dec = absMax >= 100 ? 0 : absMax >= 10 ? 1 : 2;
    return `${formatLocalizedNumber(minVal, lang, dec)} – ${formatLocalizedNumber(maxVal, lang, dec)}`;
  }

  /**
   * Renderiza Quadro de Convenções Cartográficas (Legenda) adaptativo (1 ou 2 colunas).
   * Suporta área de estudo, classes coropléticas, camadas vetoriais customizadas,
   * pontos amostrais e itens de plugins (area, line, point, star, box-dash).
   */
  function renderLegendBox(opts) {
    const {
      x, y, w, h, theme, dict, lang = 'pt',
      studyLabel, accent, patternMode,
      showNeighbors, hasOceanInView,
      samplingPoints, pointsLegendLabel, showInsets,
      choroplethModel = null,
      customLayers = [],
      pluginLegendItems = [],
    } = opts || {};

    const rx = safeNum(x, 0);
    const ry = safeNum(y, 0);
    const rw = Math.max(80, safeNum(w, 260));
    const rh = Math.max(50, safeNum(h, 140));

    const studyStyle = resolveStudyFill(patternMode, accent);
    const hasChoro = Boolean(
      choroplethModel &&
      choroplethModel.enabled &&
      Array.isArray(choroplethModel.classes) &&
      choroplethModel.classes.length > 0
    );

    const choroItems = [];
    if (hasChoro) {
      const varLabel = (choroplethModel.label || (dict && dict.legendChoroplethDefault) || 'Indicador temático').trim();
      const unitStr = choroplethModel.unit ? ` (${choroplethModel.unit})` : '';
      choroItems.push({
        type: 'subheader',
        label: `${varLabel}${unitStr}`,
      });
      for (let i = 0; i < choroplethModel.classes.length; i++) {
        const cls = choroplethModel.classes[i];
        choroItems.push({
          type: 'area',
          fill: cls.color,
          opacity: '1',
          stroke: theme.munOtherStroke || '#CBD5E1',
          sw: 0.65,
          label: formatClassRange(cls.min, cls.max, lang),
        });
      }
      choroItems.push({
        type: 'area',
        fill: choroplethModel.noDataColor || '#E2E8F0',
        opacity: '1',
        stroke: theme.munOtherStroke || '#CBD5E1',
        sw: 0.65,
        label: (dict && dict.legendNoData) || 'Sem dados',
      });
    }

    const baseItems = [];
    // Área de estudo
    if (hasChoro) {
      baseItems.push({
        type: 'area',
        fill: 'none',
        opacity: '1',
        stroke: theme.studyStroke,
        sw: 1.9,
        label: studyLabel || (dict && dict.legendStudyArea) || 'Área de estudo',
      });
    } else {
      baseItems.push({
        type: 'area',
        fill: studyStyle.fill,
        opacity: studyStyle.opacity,
        stroke: theme.studyStroke,
        sw: 1.1,
        label: studyLabel || (dict && dict.legendStudyArea) || 'Área de estudo',
      });
    }

    // Pontos amostrais: agrupa automaticamente por categoria quando houver
    // grupos distintos (CSV coluna grupo/categoria ou entrada manual), preservando
    // símbolo/cor representativos de cada grupo na legenda.
    if (Array.isArray(samplingPoints) && samplingPoints.length > 0) {
      const grouped = new Map();
      for (let i = 0; i < samplingPoints.length; i++) {
        const pt = samplingPoints[i] || {};
        const key = String(pt.group || '').trim();
        if (!grouped.has(key)) grouped.set(key, pt);
      }
      const explicitSingleLabel = String(pointsLegendLabel || '').trim();
      if (explicitSingleLabel || grouped.size <= 1) {
        const firstPt = samplingPoints[0];
        const onlyGroup = grouped.keys().next().value || '';
        baseItems.push({
          type: 'point',
          shape: firstPt.shape || 'circle',
          color: firstPt.color || '#F59E0B',
          stroke: theme.labelHalo,
          label: explicitSingleLabel || onlyGroup || (dict && dict.legendPointsDefault) || 'Pontos amostrais',
        });
      } else {
        for (const [groupName, pt] of grouped.entries()) {
          baseItems.push({
            type: 'point',
            shape: pt.shape || 'circle',
            color: pt.color || '#F59E0B',
            stroke: theme.labelHalo,
            label: groupName || (dict && dict.legendPointsDefault) || 'Pontos amostrais',
          });
        }
      }
    }

    // Camadas vetoriais importadas pelo usuário
    if (Array.isArray(customLayers)) {
      for (let i = 0; i < customLayers.length; i++) {
        const lyr = customLayers[i];
        if (!lyr || lyr.visible === false || lyr.showInLegend === false) continue;
        const st = lyr.style || {};
        const lbl = lyr.legendLabel || lyr.name || (dict && dict.legendCustomLayer) || 'Camada vetorial';
        if (lyr.geometryType === 'point') {
          baseItems.push({
            type: 'point',
            shape: 'circle',
            color: st.fill || '#D97706',
            stroke: st.stroke || theme.labelHalo,
            label: lbl,
          });
        } else if (lyr.geometryType === 'line') {
          baseItems.push({
            type: 'line',
            stroke: st.stroke || '#0284C7',
            sw: clamp(safeNum(st.strokeWidth, 1.6), 1.0, 2.8),
            dash: st.dash || '',
            label: lbl,
          });
        } else {
          baseItems.push({
            type: 'area',
            fill: st.fill || '#059669',
            opacity: String(st.fillOpacity !== undefined ? clamp(safeNum(st.fillOpacity, 0.3), 0, 1) : 0.32),
            stroke: st.stroke || '#047857',
            sw: clamp(safeNum(st.strokeWidth, 1.1), 0.7, 2.2),
            dash: st.dash || '',
            label: lbl,
          });
        }
      }
    }

    // Itens contribuídos por plugins (ex.: Capital estadual ★)
    if (Array.isArray(pluginLegendItems)) {
      for (let i = 0; i < pluginLegendItems.length; i++) {
        const pi = pluginLegendItems[i];
        if (!pi || typeof pi !== 'object' || !pi.label) continue;
        baseItems.push({
          type: pi.type || 'area',
          shape: pi.shape || 'circle',
          fill: pi.fill || pi.color || theme.accentColor || '#B8332A',
          color: pi.color || pi.fill || theme.capitalColor || '#DC2626',
          opacity: pi.opacity !== undefined ? String(pi.opacity) : '1',
          stroke: pi.stroke || theme.studyStroke,
          sw: safeNum(pi.sw, 1.2),
          dash: pi.dash || '',
          label: pi.label,
        });
      }
    }

    // Vizinhos municipais (quando coroplético não substitui toda a malha)
    if (showNeighbors && !hasChoro) {
      baseItems.push({
        type: 'area',
        fill: theme.id === 'pb-hachurado' ? 'url(#pat-neighbor-dots)' : theme.munNeighborFill,
        opacity: '1',
        stroke: theme.munNeighborStroke,
        sw: 0.85,
        label: dict.legendDirectNeighbors,
      });
      baseItems.push({
        type: 'area',
        fill: theme.munOtherFill,
        opacity: '1',
        stroke: theme.munOtherStroke,
        sw: 0.65,
        label: dict.legendOtherMunicipalities,
      });
    }

    baseItems.push({
      type: 'line',
      stroke: theme.stateBorder,
      sw: 1.5,
      dash: '',
      label: dict.legendStateBorder,
    });
    baseItems.push({
      type: 'line',
      stroke: theme.nationalBorder,
      sw: 2.1,
      dash: '6 2.2 1.5 2.2',
      label: dict.legendNationalBorder,
    });

    if (showInsets) {
      baseItems.push({
        type: 'box-dash',
        stroke: theme.extentStroke,
        label: dict.legendExtentBox,
      });
    }
    if (hasOceanInView) {
      baseItems.push({
        type: 'area',
        fill: theme.mapBg,
        opacity: '1',
        stroke: theme.oceanStroke,
        sw: 0.7,
        label: dict.legendOcean,
      });
    }

    const allItems = hasChoro ? [...choroItems, ...baseItems] : baseItems;
    const useTwoCols = allItems.length > 7 && rw >= 290;

    const headerH = 22;
    const hdrFontSize = rw < 250 ? 8.4 : 9.6;
    const hdrTracking = rw < 250 ? 0.5 : 1.0;

    let s = `<g>`;
    s += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rh)}" fill="${esc(theme.boxBg)}" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;
    s += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${headerH}" fill="${esc(theme.boxHeaderBg)}" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;
    s += `<text x="${f(rx + 10)}" y="${f(ry + 14.8)}" font-family="${esc(theme.fontHeading)}" font-size="${hdrFontSize}" font-weight="700" letter-spacing="${hdrTracking}" fill="${esc(theme.textPrimary)}">${esc(dict.legendTitle)}</text>`;

    const renderItemRow = (it, colX, curY, swatchW, itemFontSize, maxChars) => {
      const swatchH = swatchW < 17 ? 8.8 : 10.2;
      const sx = colX + 9;
      const sy = curY - swatchH + 1.8;
      const textX = sx + swatchW + 6;
      const lbl = truncateText(it.label, maxChars);

      if (it.type === 'subheader') {
        return `<text x="${f(sx)}" y="${f(curY + 0.5)}" font-family="${esc(theme.fontHeading)}" font-size="${(itemFontSize * 0.96).toFixed(1)}" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(truncateText(it.label, maxChars + 5))}</text>`;
      }

      let out = '';
      if (it.type === 'area') {
        const dashAttr = it.dash ? ` stroke-dasharray="${esc(it.dash)}"` : '';
        out += `<rect x="${f(sx)}" y="${f(sy)}" width="${swatchW}" height="${swatchH}" fill="${esc(it.fill)}" fill-opacity="${esc(it.opacity || '1')}" stroke="${esc(it.stroke)}" stroke-width="${safeNum(it.sw, 0.9)}"${dashAttr}/>`;
      } else if (it.type === 'box-dash') {
        out += `<rect x="${f(sx)}" y="${f(sy)}" width="${swatchW}" height="${swatchH}" fill="none" stroke="${esc(it.stroke)}" stroke-width="1.2" stroke-dasharray="3 2"/>`;
      } else if (it.type === 'star') {
        out += renderPointSymbol(sx + swatchW / 2, curY - 3.2, 'star', it.color || theme.capitalColor || '#DC2626', it.stroke || theme.labelHalo, swatchW < 17 ? 4.0 : 4.5);
      } else if (it.type === 'point') {
        out += renderPointSymbol(sx + swatchW / 2, curY - 3.2, it.shape || 'circle', it.color || '#F59E0B', it.stroke || theme.labelHalo, swatchW < 17 ? 3.8 : 4.3);
      } else {
        const dashAttr = it.dash ? ` stroke-dasharray="${esc(it.dash)}"` : '';
        out += `<line x1="${f(sx)}" y1="${f(curY - 3)}" x2="${f(sx + swatchW)}" y2="${f(curY - 3)}" stroke="${esc(it.stroke)}" stroke-width="${safeNum(it.sw, 1.5)}"${dashAttr}/>`;
      }
      out += `<text x="${f(textX)}" y="${f(curY + 0.5)}" font-family="${esc(theme.fontBody)}" font-size="${itemFontSize.toFixed(1)}" fill="${esc(theme.textSecondary)}">${esc(lbl)}</text>`;
      return out;
    };

    const availH = Math.max(24, rh - headerH - 8);

    if (useTwoCols) {
      let leftCol;
      let rightCol;
      if (hasChoro && choroItems.length <= Math.ceil(allItems.length * 0.68) && baseItems.length >= 2) {
        leftCol = choroItems;
        rightCol = baseItems;
      } else {
        const mid = Math.ceil(allItems.length / 2);
        leftCol = allItems.slice(0, mid);
        rightCol = allItems.slice(mid);
      }

      const maxRows = Math.max(leftCol.length, rightCol.length, 1);
      const stepY = clamp(availH / maxRows, 9.8, 17.0);
      const itemFontSize = stepY < 11.5 ? 7.3 : stepY < 13.5 ? 7.9 : 8.5;
      const colW = (rw - 8) / 2;
      const swatchW = 14.5;
      const maxChars = Math.max(13, Math.floor((colW - swatchW - 20) / (itemFontSize * 0.54)));
      const startY = ry + headerH + Math.min(13, Math.max(9.5, stepY * 0.78));

      // Linha divisória vertical sutil entre colunas
      const midX = rx + rw / 2;
      s += `<line x1="${f(midX)}" y1="${f(ry + headerH + 5)}" x2="${f(midX)}" y2="${f(ry + rh - 6)}" stroke="${esc(theme.boxBorder)}" stroke-width="0.45" opacity="0.28"/>`;

      for (let i = 0; i < leftCol.length; i++) {
        const cy = startY + i * stepY;
        if (cy > ry + rh - 3.5) break;
        s += renderItemRow(leftCol[i], rx, cy, swatchW, itemFontSize, maxChars);
      }
      for (let i = 0; i < rightCol.length; i++) {
        const cy = startY + i * stepY;
        if (cy > ry + rh - 3.5) break;
        s += renderItemRow(rightCol[i], midX + 2, cy, swatchW, itemFontSize, maxChars);
      }
    } else {
      const count = Math.max(allItems.length, 1);
      const stepY = clamp(availH / count, 10.8, 18.0);
      const itemFontSize = stepY < 12.5 ? 7.9 : rw < 260 ? 8.5 : 9.3;
      const swatchW = rw < 250 ? 16 : 20;
      const maxChars = Math.max(17, Math.floor((rw - swatchW - 26) / (itemFontSize * 0.54)));
      let curY = ry + headerH + Math.min(14.5, Math.max(10.5, stepY * 0.78));

      for (let i = 0; i < allItems.length; i++) {
        if (curY > ry + rh - 4) break;
        s += renderItemRow(allItems[i], rx, curY, swatchW, itemFontSize, maxChars);
        curY += stepY;
      }
    }

    s += `</g>`;
    return s;
  }

  /**
   * Renderiza Quadro de Informações Cartográficas e Estatísticas Territoriais (IBGE),
   * exibindo projeção/EPSG ativa, fuso UTM + convergência meridiana e linhas de plugins.
   */
  function renderMetadataBox(opts) {
    const {
      x, y, w, h, theme, dict, lang = 'pt',
      author, scaleDenom, utm, pr = null,
      ibgeCode, areaKm2, populacao, isMulti, munCount,
      pluginMetadataLines = [],
    } = opts || {};

    const rx = safeNum(x, 0);
    const ry = safeNum(y, 0);
    const rw = Math.max(120, safeNum(w, 300));
    const rh = Math.max(60, safeNum(h, 114));

    const areaVal = safeNum(areaKm2, 0);
    const areaFmt = formatLocalizedNumber(areaVal, lang, areaVal < 100 ? 2 : 1);
    const popFmt = populacao ? formatLocalizedNumber(populacao, lang, 0) : null;
    const scaleFmt = formatLocalizedNumber(safeNum(scaleDenom, 100000), lang, 0);
    const dateFmt = formatLocalizedDate(lang);

    // Linha 1: SRC / Projeção ativa com EPSG sem duplicação
    let crsLine = dict.metaDatum;
    if (pr && pr.crsName && typeof dict.metaProjection === 'function') {
      const numericEpsg = typeof pr.epsg === 'number' && isFinite(pr.epsg) ? pr.epsg : '';
      const alreadyHasEpsg = numericEpsg && String(pr.crsName).indexOf(String(numericEpsg)) !== -1;
      crsLine = dict.metaProjection(pr.crsName, alreadyHasEpsg ? '' : numericEpsg);
    }

    // Linha 2: Fuso UTM + Meridiano Central + Convergência meridiana quando relevante
    const safeUtm = utm || { zone: 23, hemi: 'S', centralMeridian: -45, epsg: 31983 };
    let utmLine = dict.metaUtm(safeUtm.zone, safeUtm.hemi, safeUtm.centralMeridian, safeUtm.epsg);
    if (pr && pr.isCurved && isFinite(safeUtm.convergenceDeg) && Math.abs(safeUtm.convergenceDeg) >= 0.01) {
      const sign = safeUtm.convergenceDeg >= 0 ? '+' : '−';
      utmLine += ` · γ=${sign}${Math.abs(safeUtm.convergenceDeg).toFixed(2)}°`;
    }

    const lines = [
      crsLine,
      utmLine,
      isMulti
        ? dict.metaStatsMulti(munCount, areaFmt, popFmt)
        : dict.metaStats(ibgeCode, areaFmt, popFmt),
      dict.metaSource(new Date().getFullYear()),
      dict.metaAuthor(author),
      `1:${scaleFmt} · ${dateFmt}`,
    ];

    if (Array.isArray(pluginMetadataLines)) {
      for (let i = 0; i < pluginMetadataLines.length; i++) {
        const extraLine = String(pluginMetadataLines[i] || '').trim();
        if (extraLine) lines.push(extraLine);
      }
    }

    const headerH = 22;
    const availH = Math.max(30, rh - headerH - 6);
    const initialFontSize = rw < 320 ? 8.0 : 8.7;
    const maxLineChars = Math.max(42, Math.floor((rw - 22) / (initialFontSize * 0.51)));
    const renderLines = [];
    for (let li = 0; li < lines.length; li++) {
      const wrapped = wrapPlainText(lines[li], maxLineChars, li === lines.length - 2 ? 2 : 1);
      for (let wi = 0; wi < wrapped.length; wi++) renderLines.push(wrapped[wi]);
    }
    const stepY = clamp(availH / Math.max(renderLines.length, 1), 9.2, 14.8);
    const lineFontSize = stepY < 10.8 ? 7.0 : stepY < 12 ? 7.5 : initialFontSize;

    let s = `<g>`;
    s += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rh)}" fill="${esc(theme.boxBg)}" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;
    s += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${headerH}" fill="${esc(theme.boxHeaderBg)}" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;
    s += `<text x="${f(rx + 11)}" y="${f(ry + 15)}" font-family="${esc(theme.fontHeading)}" font-size="${rw < 260 ? '8.6' : '9.6'}" font-weight="700" letter-spacing="0.9" fill="${esc(theme.textPrimary)}">${esc(dict.metaTitle)}</text>`;

    const startY = ry + headerH + Math.min(13.5, Math.max(10.2, stepY * 0.8));
    for (let idx = 0; idx < renderLines.length; idx++) {
      const ly = startY + idx * stepY;
      if (ly <= ry + rh - 3.5) {
        s += `<text x="${f(rx + 11)}" y="${ly.toFixed(1)}" font-family="${esc(theme.fontBody)}" font-size="${lineFontSize.toFixed(1)}" fill="${esc(theme.textSecondary)}">${esc(truncateText(renderLines[idx], maxLineChars))}</text>`;
      }
    }

    s += `</g>`;
    return s;
  }

  /**
   * Renderiza Carimbo Técnico Estruturado (Padrão Engenharia / ABNT NBR 10068)
   * com projeção/EPSG ativa, fuso UTM, escala nominal, IBGE/área, autor, data e folha.
   */
  function renderEngineeringTitleBlock(opts) {
    const {
      x, y, w, h, theme, dict, lang = 'pt',
      title, studyName, author, scaleDenom, utm, pr = null,
      ibgeCode, areaKm2,
    } = opts || {};

    const rx = safeNum(x, 0);
    const ry = safeNum(y, 0);
    const rw = Math.max(180, safeNum(w, 346));
    const rh = Math.max(84, safeNum(h, 112));

    const safeUtm = utm || { zone: 23, hemi: 'S', epsg: 31983 };
    const scaleFmt = `1:${formatLocalizedNumber(safeNum(scaleDenom, 100000), lang, 0)}`;
    const dateFmt = formatLocalizedDate(lang);
    const areaFmt = `${formatLocalizedNumber(safeNum(areaKm2, 0), lang, 1)} km²`;
    const sheetLabel = (dict && dict.sheetOne) || '01/01';

    let projSummary = `SIRGAS 2000 · UTM ${safeUtm.zone}${safeUtm.hemi} (${safeUtm.epsg})`;
    if (pr && pr.projectionId === 'albers-ibge') {
      projSummary = `Albers IBGE · UTM ${safeUtm.zone}${safeUtm.hemi}`;
    } else if (pr && pr.projectionId === 'polyconic-ibge') {
      projSummary = `Policônica (5880) · UTM ${safeUtm.zone}${safeUtm.hemi}`;
    } else if (pr && pr.projectionId === 'utm-sirgas') {
      projSummary = `UTM ${safeUtm.zone}${safeUtm.hemi} (EPSG:${safeUtm.epsg})`;
    } else if (pr && pr.projectionId !== 'geo-sirgas' && pr.crsName) {
      projSummary = `${pr.crsName}${pr.epsg ? ` (${pr.epsg})` : ''}`;
    }

    const r1 = Math.round(rh * 0.35);
    const r2 = Math.round(rh * 0.33);
    const c1 = Math.round(rw * 0.54);
    const c2 = Math.round(rw * 0.77);

    let s = `<g>`;
    s += `<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rh)}" fill="${esc(theme.boxBg)}" stroke="${esc(theme.outerStroke)}" stroke-width="1.3"/>`;
    // Linhas horizontais do carimbo
    s += `<line x1="${f(rx)}" y1="${f(ry + r1)}" x2="${f(rx + rw)}" y2="${f(ry + r1)}" stroke="${esc(theme.outerStroke)}" stroke-width="0.9"/>`;
    s += `<line x1="${f(rx)}" y1="${f(ry + r1 + r2)}" x2="${f(rx + rw)}" y2="${f(ry + r1 + r2)}" stroke="${esc(theme.outerStroke)}" stroke-width="0.9"/>`;
    // Divisórias verticais
    s += `<line x1="${f(rx + c1)}" y1="${f(ry + r1)}" x2="${f(rx + c1)}" y2="${f(ry + rh)}" stroke="${esc(theme.outerStroke)}" stroke-width="0.9"/>`;
    s += `<line x1="${f(rx + c2)}" y1="${f(ry + r1 + r2)}" x2="${f(rx + c2)}" y2="${f(ry + rh)}" stroke="${esc(theme.outerStroke)}" stroke-width="0.9"/>`;

    const cell = (cx, cy, cw, ch, label, value, bold = false, forcedLines = null) => {
      const baseSize = bold ? 9.4 : cw < 95 ? 7.4 : 8.1;
      let fitSize = baseSize;
      let maxCh = Math.max(10, Math.floor((cw - 12) / (fitSize * 0.54)));
      const rawValue = String(value == null ? '' : value);
      const lineLimit = forcedLines ? forcedLines.length : ch >= 30 ? 3 : 2;
      if (!forcedLines && rawValue.length > maxCh * lineLimit) {
        const targetChars = Math.max(12, Math.ceil(rawValue.length / lineLimit));
        fitSize = Math.max(6.1, Math.min(baseSize, (cw - 12) / (targetChars * 0.54)));
        maxCh = Math.max(10, Math.floor((cw - 12) / (fitSize * 0.54)));
      }
      const valueLines = forcedLines || wrapPlainText(value, maxCh, lineLimit);
      const multi = valueLines.length > 1;
      const compactThree = valueLines.length >= 3;
      const fSize = compactThree ? Math.max(5.9, fitSize - 1.0) : multi ? Math.max(6.1, fitSize - 0.45) : fitSize;
      const firstY = cy + (compactThree ? 16.8 : multi ? (ch < 35 ? 18.6 : 21.2) : (ch < 35 ? 22.1 : 24.0));
      const stepY = fSize + (compactThree ? 1.0 : 2.0);
      let out = `
      <text x="${(cx + 6.5).toFixed(1)}" y="${(cy + 10.2).toFixed(1)}" font-family="${esc(theme.fontCoord)}" font-size="6.2" font-weight="700" letter-spacing="0.45" fill="${esc(theme.textMuted)}">${esc(label)}</text>`;
      for (let vi = 0; vi < valueLines.length; vi++) {
        out += `
      <text x="${(cx + 6.5).toFixed(1)}" y="${(firstY + vi * stepY).toFixed(1)}" font-family="${esc(theme.fontHeading)}" font-size="${fSize.toFixed(1)}" font-weight="${bold ? '700' : '600'}" fill="${esc(theme.textPrimary)}">${esc(truncateText(valueLines[vi], maxCh + 3))}</text>`;
      }
      return out;
    };

    const sheetShort = sheetLabel.replace(/^PRANCHA\s|^SHEET\s|^LÁMINA\s/i, '');
    s += cell(rx, ry, rw, r1, dict.carimboProject, title, true);
    s += cell(rx, ry + r1, c1, r2, dict.carimboCodeArea || dict.carimboArea, `${studyName}${ibgeCode ? ` · IBGE ${ibgeCode}` : ''} (${areaFmt})`, false);
    s += cell(rx + c1, ry + r1, rw - c1, r2, dict.carimboDatum || dict.carimboUtm, projSummary, false);
    s += cell(rx, ry + r1 + r2, c1, rh - r1 - r2, dict.carimboAuthor, author || 'Autoria própria', false);
    s += cell(rx + c1, ry + r1 + r2, c2 - c1, rh - r1 - r2, dict.carimboScale, scaleFmt, false);
    s += cell(rx + c2, ry + r1 + r2, rw - c2, rh - r1 - r2, dict.carimboDateSheet || 'DATA / FOLHA', dateFmt, false, [dateFmt, sheetShort]);

    s += `</g>`;
    return s;
  }

  return {
    esc,
    truncateText,
    wrapPlainText,
    buildDefs,
    resolveStudyFill,
    renderFrameAndGraticule,
    renderCompass,
    renderScaleBar,
    renderPointSymbol,
    renderLegendBox,
    renderMetadataBox,
    renderEngineeringTitleBlock,
  };
});
