/* ==========================================================================
   CartoBrasil Studio — Motor Coroplético, Classificação Estatística & CSV
   --------------------------------------------------------------------------
   • 8 paletas científicas e acessíveis a daltonismo (ColorBrewer / Viridis / Cividis)
   • Interpolação RGB suave para 2..9 classes
   • Quebras Naturais de Fisher-Jenks EXATAS (Programação Dinâmica + Chan/Welford)
   • Quantis, Intervalos Iguais e Desvio Padrão simétrico em torno da média
   • Parser CSV tolerante a BOM UTF-8, delimitadores (; , \t), vírgula decimal PT-BR
     e pareamento automático ao catálogo municipal do IBGE (7 dígitos / 6 dígitos / nome+UF)
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.choropleth = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (_root) {
  'use strict';

  /* ==================== PALETAS CARTOGRÁFICAS CIENTÍFICAS ==================== */

  const COLOR_RAMPS = {
    ylorrd: {
      id: 'ylorrd',
      name: 'Amarelo–Laranja–Vermelho (YlOrRd)',
      type: 'sequential',
      stops: ['#FFFFB2', '#FED976', '#FEB24C', '#FD8D3C', '#FC4E2A', '#E31A1C', '#B10026'],
    },
    viridis: {
      id: 'viridis',
      name: 'Viridis (Perceptualmente Uniforme · Daltonismo-Safe)',
      type: 'sequential',
      stops: ['#440154', '#443983', '#31688E', '#21918C', '#35B779', '#90D743', '#FDE725'],
    },
    cividis: {
      id: 'cividis',
      name: 'Cividis (Otimizado p/ Daltonismo Total)',
      type: 'sequential',
      stops: ['#00204D', '#223D6D', '#52596C', '#7C7B78', '#A69D75', '#D2C060', '#FFEA46'],
    },
    blues: {
      id: 'blues',
      name: 'Azuis IBGE / Hidro (Blues)',
      type: 'sequential',
      stops: ['#EFF3FF', '#C6DBEF', '#9ECAE1', '#6BAED6', '#4292C6', '#2171B5', '#084594'],
    },
    greens: {
      id: 'greens',
      name: 'Verdes Botânico / Biomas (YlGn)',
      type: 'sequential',
      stops: ['#FFFFCC', '#D9F0A3', '#ADDD8E', '#78C679', '#41AB5D', '#238443', '#005A32'],
    },
    purd: {
      id: 'purd',
      name: 'Magenta–Púrpura (PuRd)',
      type: 'sequential',
      stops: ['#F1EEF6', '#D4B9DA', '#C994C7', '#DF65B0', '#E7298A', '#CE1256', '#91003F'],
    },
    rdbu: {
      id: 'rdbu',
      name: 'Divergente Azul–Vermelho (RdBu)',
      type: 'diverging',
      stops: ['#2166AC', '#67A9CF', '#D1E5F0', '#F7F7F7', '#FDDBC7', '#EF8A62', '#B2182B'],
    },
    brbg: {
      id: 'brbg',
      name: 'Divergente Marrom–Turquesa (BrBG)',
      type: 'diverging',
      stops: ['#8C510A', '#D8B365', '#F6E8C3', '#F5F5F5', '#C7EAE5', '#5AB4AC', '#01665E'],
    },
  };

  /* ==================== UTILITÁRIOS DE COR ==================== */

  function hexToRgb(hex) {
    const clean = String(hex || '#000000').replace('#', '').trim();
    const full =
      clean.length === 3
        ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
        : clean.padEnd(6, '0').slice(0, 6);
    const num = parseInt(full, 16);
    if (!Number.isFinite(num)) return [0, 0, 0];
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function rgbToHex(r, g, b) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return (
      '#' +
      ((1 << 24) + (clamp(r) << 16) + (clamp(g) << 8) + clamp(b))
        .toString(16)
        .slice(1)
        .toUpperCase()
    );
  }

  function interpolateStops(stops, t) {
    const clampedT = Math.max(0, Math.min(1, t));
    const maxIdx = stops.length - 1;
    const pos = clampedT * maxIdx;
    const lo = Math.floor(pos);
    const hi = Math.min(maxIdx, Math.ceil(pos));
    const frac = pos - lo;
    const c1 = hexToRgb(stops[lo]);
    const c2 = hexToRgb(stops[hi]);
    return rgbToHex(
      c1[0] + (c2[0] - c1[0]) * frac,
      c1[1] + (c2[1] - c1[1]) * frac,
      c1[2] + (c2[2] - c1[2]) * frac
    );
  }

  /**
   * Amostra/interpola `numClasses` (2..9) cores hexadecimais a partir da rampa escolhida
   * utilizando interpolação linear em espaço RGB.
   */
  function sampleRamp(rampId, numClasses) {
    const ramp = COLOR_RAMPS[rampId] || COLOR_RAMPS.ylorrd;
    const k = Math.max(2, Math.min(9, Math.round(Number(numClasses) || 5)));
    const colors = [];
    for (let i = 0; i < k; i++) {
      const t = i / (k - 1);
      colors.push(interpolateStops(ramp.stops, t));
    }
    return colors;
  }

  /* ==================== UTILITÁRIOS NUMÉRICOS E ESTATÍSTICOS ==================== */

  function extractFiniteNumbers(values) {
    if (!values || typeof values[Symbol.iterator] !== 'function') return [];
    const out = [];
    for (const v of values) {
      if (typeof v === 'number') {
        if (Number.isFinite(v)) out.push(v);
      } else if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) out.push(n);
      }
    }
    return out;
  }

  /** Calcula estatísticas descritivas básicas de um conjunto numérico. */
  function computeStats(values) {
    const nums = extractFiniteNumbers(values);
    const count = nums.length;
    if (count === 0) {
      return { count: 0, min: NaN, max: NaN, sum: 0, mean: NaN, median: NaN, stdDev: NaN };
    }
    nums.sort((a, b) => a - b);
    const min = nums[0];
    const max = nums[count - 1];
    let sum = 0;
    for (let i = 0; i < count; i++) sum += nums[i];
    const mean = sum / count;

    const mid = Math.floor(count / 2);
    const median = count % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;

    let sqDiffSum = 0;
    for (let i = 0; i < count; i++) {
      const d = nums[i] - mean;
      sqDiffSum += d * d;
    }
    const stdDev = Math.sqrt(sqDiffSum / count);

    return { count, min, max, sum, mean, median, stdDev };
  }

  /* ==================== MÉTODOS DE CLASSIFICAÇÃO CARTOGRÁFICA ==================== */

  /** Intervalos iguais: divide [min, max] em k faixas de mesma amplitude. */
  function classifyEqualInterval(values, k = 5) {
    const nums = extractFiniteNumbers(values);
    if (nums.length === 0) return [];
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < nums.length; i++) {
      if (nums[i] < min) min = nums[i];
      if (nums[i] > max) max = nums[i];
    }
    if (min === max) return [min, max];

    const classes = Math.max(1, Math.floor(Number(k) || 5));
    const step = (max - min) / classes;
    const breaks = new Array(classes + 1);
    breaks[0] = min;
    for (let i = 1; i < classes; i++) {
      breaks[i] = min + step * i;
    }
    breaks[classes] = max;
    return breaks;
  }

  /** Quantis: divide observações ordenadas em k faixas de mesma frequência. */
  function classifyQuantiles(values, k = 5) {
    const nums = extractFiniteNumbers(values);
    if (nums.length === 0) return [];
    nums.sort((a, b) => a - b);
    const n = nums.length;
    if (nums[0] === nums[n - 1]) return [nums[0], nums[0]];

    const classes = Math.max(1, Math.floor(Number(k) || 5));
    const breaks = new Array(classes + 1);
    breaks[0] = nums[0];
    breaks[classes] = nums[n - 1];

    for (let i = 1; i < classes; i++) {
      const pos = (i / classes) * (n - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(n - 1, Math.ceil(pos));
      const frac = pos - lo;
      breaks[i] = nums[lo] + frac * (nums[hi] - nums[lo]);
    }
    return breaks;
  }

  /** Desvio Padrão: quebras simétricas em torno da média em múltiplos do DP, limitadas a [min, max]. */
  function classifyStdDev(values, k = 5) {
    const stats = computeStats(values);
    if (stats.count === 0) return [];
    if (stats.min === stats.max || !Number.isFinite(stats.stdDev) || stats.stdDev === 0) {
      return [stats.min, stats.max];
    }

    const classes = Math.max(1, Math.floor(Number(k) || 5));
    const breaks = new Array(classes + 1);
    breaks[0] = stats.min;
    breaks[classes] = stats.max;

    for (let i = 1; i < classes; i++) {
      const offset = i - classes / 2;
      const raw = stats.mean + offset * stats.stdDev;
      breaks[i] = Math.max(stats.min, Math.min(stats.max, raw));
    }
    return breaks;
  }

  /**
   * Quebras Naturais de Fisher-Jenks (Programação Dinâmica Exata).
   * Minimiza a soma dos desvios quadráticos intraclasse (SSD / GVf).
   * - Agrupa valores idênticos em pares (valor, peso) com fórmula de Chan/Welford (100% exato).
   * - Para conjuntos > 1500 observações com > 600 valores distintos, agrega em 500 blocos
   *   ordenados ponderados para manter tempo < 20 ms preservando min/max exatos.
   */
  function classifyJenks(values, k = 5) {
    const nums = extractFiniteNumbers(values);
    const n = nums.length;
    if (n === 0) return [];
    nums.sort((a, b) => a - b);

    const minVal = nums[0];
    const maxVal = nums[n - 1];
    if (minVal === maxVal) return [minVal, maxVal];

    const requestedK = Math.max(1, Math.floor(Number(k) || 5));

    // Agrupa valores idênticos (partição ótima de Fisher-Jenks nunca divide valores iguais)
    const uVals = [];
    const uMaxVals = [];
    const uWeights = [];
    for (let i = 0; i < n; i++) {
      const v = nums[i];
      const last = uVals.length - 1;
      if (last >= 0 && uVals[last] === v) {
        uWeights[last] += 1;
      } else {
        uVals.push(v);
        uMaxVals.push(v);
        uWeights.push(1);
      }
    }

    let m = uVals.length;
    if (m === 1) return [minVal, maxVal];

    let workMeans = uVals;
    let workMax = uMaxVals;
    let workWeights = uWeights;

    // Se houver > 1500 observações e muitos valores distintos, agrega em 500 blocos ordenados ponderados
    if (n > 1500 && m > 500) {
      const targetBins = 500;
      workMeans = new Array(targetBins);
      workMax = new Array(targetBins);
      workWeights = new Array(targetBins);
      let binIdx = 0;
      for (let b = 0; b < targetBins; b++) {
        const start = Math.floor((b * n) / targetBins);
        const end = Math.floor(((b + 1) * n) / targetBins);
        if (end <= start) continue;
        let sum = 0;
        for (let idx = start; idx < end; idx++) sum += nums[idx];
        const cnt = end - start;
        workMeans[binIdx] = sum / cnt;
        workMax[binIdx] = nums[end - 1];
        workWeights[binIdx] = cnt;
        binIdx++;
      }
      workMeans.length = binIdx;
      workMax.length = binIdx;
      workWeights.length = binIdx;
      m = binIdx;
    }

    const kEff = Math.min(requestedK, m);
    if (kEff <= 1) return [minVal, maxVal];

    // Matrizes achatadas em TypedArrays: dimensões (m + 1) x (kEff + 1)
    const stride = kEff + 1;
    const lowerLimits = new Int32Array((m + 1) * stride);
    const varComb = new Float64Array((m + 1) * stride);

    for (let l = 1; l <= m; l++) {
      for (let j = 1; j <= kEff; j++) {
        varComb[l * stride + j] = Infinity;
      }
    }
    for (let j = 1; j <= kEff; j++) {
      lowerLimits[1 * stride + j] = 1;
      varComb[1 * stride + j] = 0;
    }

    // Programação Dinâmica exata com variância ponderada numericamente estável (Chan/Welford)
    for (let l = 1; l <= m; l++) {
      let mean = 0;
      let m2 = 0;
      let weightSum = 0;
      const maxJ = l < kEff ? l : kEff;
      const rowOffset = l * stride;

      for (let step = 1; step <= l; step++) {
        const idx = l - step; // índice 0-based decrescente de l-1 até 0
        const val = workMeans[idx];
        const c = workWeights[idx];
        const newW = weightSum + c;
        const delta = val - mean;
        mean += (delta * c) / newW;
        m2 += (delta * delta * weightSum * c) / newW;
        weightSum = newW;

        if (idx > 0) {
          const prevOffset = idx * stride;
          const jLimit = idx + 1 < maxJ ? idx + 1 : maxJ;
          for (let j = 2; j <= jLimit; j++) {
            const candidate = m2 + varComb[prevOffset + (j - 1)];
            if (varComb[rowOffset + j] >= candidate) {
              lowerLimits[rowOffset + j] = idx + 1; // índice 1-based do início da classe j
              varComb[rowOffset + j] = candidate;
            }
          }
        }
      }

      lowerLimits[rowOffset + 1] = 1;
      varComb[rowOffset + 1] = m2;
    }

    // Retrocesso (backtracking) para extrair os kEff + 1 limiares [min, ..., max]
    const breaks = new Array(kEff + 1);
    breaks[0] = minVal;
    breaks[kEff] = maxVal;

    let cursor = m;
    for (let c = kEff; c >= 2; c--) {
      const start1Based = lowerLimits[cursor * stride + c];
      const upperIdx = Math.max(0, start1Based - 2);
      breaks[c - 1] = workMax[upperIdx];
      cursor = Math.max(1, start1Based - 1);
    }

    return breaks;
  }

  /* ==================== CLASSIFICADOR UNIFICADO ==================== */

  function normalizeMethod(method) {
    const m = String(method || 'jenks').toLowerCase().trim();
    if (m === 'quantiles' || m === 'quantile') return 'quantiles';
    if (m === 'equal' || m === 'equal_interval' || m === 'equal-interval') return 'equal';
    if (m === 'stddev' || m === 'std_dev' || m === 'std-dev' || m === 'std') return 'stddev';
    return 'jenks';
  }

  /**
   * Classifica um vetor numérico segundo o método estatístico e rampa de cor escolhidos.
   */
  function classify(values, method = 'jenks', numClasses = 5, rampId = 'ylorrd') {
    const resolvedMethod = normalizeMethod(method);
    const resolvedRampId = COLOR_RAMPS[rampId] ? rampId : 'ylorrd';
    const requestedK = Math.max(2, Math.min(9, Math.round(Number(numClasses) || 5)));
    const cleanValues = extractFiniteNumbers(values);
    const stats = computeStats(cleanValues);

    if (cleanValues.length === 0) {
      return {
        method: resolvedMethod,
        rampId: resolvedRampId,
        numClasses: 0,
        breaks: [],
        stats,
        classes: [],
        getClassIndex: () => -1,
        getColor: () => null,
      };
    }

    let breaks;
    if (resolvedMethod === 'quantiles') {
      breaks = classifyQuantiles(cleanValues, requestedK);
    } else if (resolvedMethod === 'equal') {
      breaks = classifyEqualInterval(cleanValues, requestedK);
    } else if (resolvedMethod === 'stddev') {
      breaks = classifyStdDev(cleanValues, requestedK);
    } else {
      breaks = classifyJenks(cleanValues, requestedK);
    }

    const actualClasses = Math.max(1, breaks.length - 1);
    const colors =
      actualClasses === 1
        ? [interpolateStops(COLOR_RAMPS[resolvedRampId].stops, 0.5)]
        : sampleRamp(resolvedRampId, actualClasses);

    function getClassIndex(val) {
      if (typeof val !== 'number' || !Number.isFinite(val) || actualClasses === 0) return -1;
      if (actualClasses === 1) return 0;
      if (val <= breaks[1]) return 0;
      for (let i = 1; i < actualClasses - 1; i++) {
        if (val <= breaks[i + 1]) return i;
      }
      return actualClasses - 1;
    }

    const counts = new Array(actualClasses).fill(0);
    for (let i = 0; i < cleanValues.length; i++) {
      const idx = getClassIndex(cleanValues[i]);
      if (idx >= 0 && idx < actualClasses) counts[idx]++;
    }

    const classes = [];
    for (let i = 0; i < actualClasses; i++) {
      classes.push({
        index: i,
        min: breaks[i],
        max: breaks[i + 1],
        color: colors[i],
        count: counts[i],
      });
    }

    function getColor(val) {
      const idx = getClassIndex(val);
      return idx >= 0 && idx < classes.length ? classes[idx].color : null;
    }

    return {
      method: resolvedMethod,
      rampId: resolvedRampId,
      numClasses: actualClasses,
      breaks,
      stats,
      classes,
      getClassIndex,
      getColor,
    };
  }

  /* ==================== PARSER CSV TABULAR & PAREAMENTO IBGE ==================== */

  function normalizeText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function normalizeHeaderKey(header) {
    return normalizeText(header)
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  /** Interpreta números em formato brasileiro (1.234,56) ou internacional (1234.56). */
  function parseLocaleNumber(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw).trim();
    if (!s) return NaN;

    // Marcadores de ausência comuns em tabelas IBGE/SIDRA
    if (/^(-+|\.{2,}|x|n\/?a|na|null|nan|nd|s\/d)$/i.test(s)) return NaN;

    // Normaliza sinal negativo Unicode e remove prefixo monetário / sufixo %
    s = s.replace(/\u2212/g, '-');
    s = s.replace(/^(?:R\$|\$|US\$)\s*/i, '').replace(/\s*%$/, '').trim();
    if (!s) return NaN;

    // Remove espaços internos usados como separador de milhar (ex.: "1 234,56")
    if (/^[+-]?\d{1,3}(\s\d{3})+([.,]\d+)?$/.test(s)) {
      s = s.replace(/\s+/g, '');
    }

    const hasComma = s.includes(',');
    const hasDot = s.includes('.');

    if (hasComma && hasDot) {
      const lastComma = s.lastIndexOf(',');
      const lastDot = s.lastIndexOf('.');
      if (lastComma > lastDot) {
        // Formato PT-BR: 1.234,56 ou 1.234.567,89
        if (!/^[+-]?\d{1,3}(\.\d{3})+,\d+(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        // Formato EN: 1,234.56 ou 1,234,567.89
        if (!/^[+-]?\d{1,3}(,\d{3})+\.\d+(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
        s = s.replace(/,/g, '');
      }
    } else if (hasComma) {
      const parts = s.split(',');
      if (parts.length === 2) {
        // Vírgula decimal PT-BR: 1234,56 / 0,785 / 12,3
        if (!/^[+-]?\d+,\d+(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
        s = s.replace(',', '.');
      } else {
        // Múltiplas vírgulas como separador de milhar EN: 1,234,567
        if (!/^[+-]?\d{1,3}(,\d{3})+$/.test(s)) return NaN;
        s = s.replace(/,/g, '');
      }
    } else if (hasDot) {
      const parts = s.split('.');
      if (parts.length > 2) {
        // Múltiplos pontos como separador de milhar PT-BR: 1.234.567
        if (!/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) return NaN;
        s = s.replace(/\./g, '');
      } else {
        if (!/^[+-]?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
      }
    } else {
      if (!/^[+-]?\d+(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
    }

    const num = Number(s);
    return Number.isFinite(num) ? num : NaN;
  }

  function detectCSVDelimiter(text) {
    const candidates = [';', ',', '\t'];
    const rawLines = text.split(/\r\n|\r|\n/);
    const sampleLines = [];
    for (let i = 0; i < rawLines.length && sampleLines.length < 12; i++) {
      if (rawLines[i].trim()) sampleLines.push(rawLines[i]);
    }
    if (sampleLines.length === 0) return ',';

    let bestDelim = ',';
    let bestScore = -Infinity;

    for (const delim of candidates) {
      const counts = sampleLines.map((line) => {
        let c = 0;
        let q = false;
        let atCellStart = true;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (q) {
            if (ch === '"') {
              if (line[i + 1] === '"') i++;
              else q = false;
            }
          } else if (ch === '"' && atCellStart) {
            q = true;
            atCellStart = false;
          } else if (ch === delim) {
            c++;
            atCellStart = true;
          } else if (ch !== ' ' && ch !== '\t') {
            atCellStart = false;
          }
        }
        return c;
      });

      const headerCount = counts[0];
      if (headerCount === 0) continue;

      let matches = 0;
      let total = 0;
      for (let i = 0; i < counts.length; i++) {
        total += counts[i];
        if (counts[i] === headerCount) matches++;
      }
      const consistency = matches / counts.length;
      const score = consistency * 100 + headerCount * 2 + (total > 0 ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }

    return bestDelim;
  }

  function parseCSVRows(text, delimiter) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell.trim() === '') {
          inQuotes = true;
          cell = '';
        } else if (ch === delimiter) {
          row.push(cell);
          cell = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell);
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }

    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
  }

  function extractNameAndUF(rawName) {
    const s = String(rawName || '').trim();
    // Formatos comuns: "Ouro Preto - MG", "Ouro Preto (MG)", "Ouro Preto/MG"
    const m = s.match(/^(.+?)\s*(?:[-–—/]\s*|\(\s*)([A-Za-z]{2})\s*\)?$/);
    if (m) {
      return { nome: m[1].trim(), uf: m[2].toUpperCase() };
    }
    return { nome: s, uf: '' };
  }

  /**
   * Analisa tabela CSV com dados municipais, detectando colunas numéricas e
   * vinculando cada linha ao catálogo oficial do IBGE.
   */
  function parseCSVDataTable(csvText, catalog = []) {
    const emptyResult = {
      headers: [],
      numericColumns: [],
      defaultValueColumn: null,
      rowsById: {},
      matchedCount: 0,
      totalRows: 0,
      unmatchedSample: [],
    };

    if (typeof csvText !== 'string') return emptyResult;
    const cleaned = csvText.replace(/^\uFEFF/, '');
    if (!cleaned.trim()) return emptyResult;

    const delimiter = detectCSVDelimiter(cleaned);
    const rawRows = parseCSVRows(cleaned, delimiter);
    if (rawRows.length < 2) {
      return {
        ...emptyResult,
        headers: rawRows[0] ? rawRows[0].map((h) => h.trim()) : [],
      };
    }

    const headers = rawRows[0].map((h, idx) => {
      const trimmed = h.trim();
      return trimmed || `col_${idx + 1}`;
    });
    const normHeaders = headers.map(normalizeHeaderKey);
    const dataRows = rawRows.slice(1);

    // Identifica colunas de ID, Nome e UF
    const ID_RE = /^(cod_?ibge|codigo_?ibge|cd_?mun|cd_?geoc\w*|geocodigo|codarea|cod_?mun|codigo_?municipio|ibge|codigo|cod|id_?ibge|id_?mun|id)$/;
    const NAME_RE = /^(municipio|nome_?municipio|nm_?mun|nome|cidade|localidade|name|municipality)$/;
    const UF_RE = /^(uf|sigla_?uf|uf_?sigla|estado|sigla)$/;

    let idColIdx = normHeaders.findIndex((k) => ID_RE.test(k));
    const nameColIdx = normHeaders.findIndex((k) => NAME_RE.test(k));
    const ufColIdx = normHeaders.findIndex((k) => UF_RE.test(k));

    // Índices rápidos no catálogo do IBGE
    const safeCatalog = Array.isArray(catalog) ? catalog : [];
    const byId7 = new Map();
    const byId6 = new Map();
    const byNameUf = new Map();
    const byName = new Map();

    for (let i = 0; i < safeCatalog.length; i++) {
      const item = safeCatalog[i];
      if (!item || !item.id) continue;
      const id7 = String(item.id).trim();
      byId7.set(id7, item);
      if (id7.length >= 6) {
        const id6 = id7.slice(0, 6);
        if (!byId6.has(id6)) byId6.set(id6, item);
      }
      if (item.nome) {
        const nNome = normalizeText(item.nome);
        const nUf = normalizeText(item.ufSigla || '');
        if (nUf) byNameUf.set(`${nNome}|${nUf}`, item);
        if (!byName.has(nNome)) byName.set(nNome, item);
      }
    }

    // Fallback heurístico para coluna de código IBGE se não identificada pelo cabeçalho
    if (idColIdx === -1 && nameColIdx === -1) {
      for (let c = 0; c < headers.length; c++) {
        let codeHits = 0;
        const limit = Math.min(dataRows.length, 25);
        for (let r = 0; r < limit; r++) {
          const digits = String(dataRows[r][c] || '').replace(/\D/g, '');
          if (digits.length === 7 || digits.length === 6) {
            if (safeCatalog.length === 0 || byId7.has(digits) || byId6.has(digits)) {
              codeHits++;
            }
          }
        }
        if (limit > 0 && codeHits / limit >= 0.6) {
          idColIdx = c;
          break;
        }
      }
    }

    // Detecta colunas numéricas (excluindo ID, Nome e UF)
    const numericColsSet = new Set();
    const numericColumns = [];
    for (let c = 0; c < headers.length; c++) {
      if (c === idColIdx || c === nameColIdx || c === ufColIdx) continue;
      let nonEmpty = 0;
      let validNum = 0;
      for (let r = 0; r < dataRows.length; r++) {
        const cell = (dataRows[r][c] || '').trim();
        if (!cell) continue;
        nonEmpty++;
        if (Number.isFinite(parseLocaleNumber(cell))) validNum++;
      }
      if (validNum > 0 && validNum / nonEmpty >= 0.5) {
        numericColsSet.add(c);
        numericColumns.push(headers[c]);
      }
    }

    const rowsById = {};
    const unmatchedSample = [];
    let matchedCount = 0;

    for (let r = 0; r < dataRows.length; r++) {
      const cells = dataRows[r];
      const rawId = idColIdx >= 0 ? String(cells[idColIdx] || '').trim() : '';
      const rawName = nameColIdx >= 0 ? String(cells[nameColIdx] || '').trim() : '';
      const rawUf = ufColIdx >= 0 ? String(cells[ufColIdx] || '').trim() : '';

      let matchedId = null;

      if (safeCatalog.length > 0) {
        let item = null;
        if (rawId) {
          const digits = rawId.replace(/\D/g, '');
          if (digits.length === 7 && byId7.has(digits)) {
            item = byId7.get(digits);
          } else if (digits.length === 6 && byId6.has(digits)) {
            item = byId6.get(digits);
          } else if (byId7.has(rawId)) {
            item = byId7.get(rawId);
          }
        }

        if (!item && rawName) {
          const extracted = extractNameAndUF(rawName);
          const nNome = normalizeText(extracted.nome);
          const ufHint = normalizeText(rawUf || extracted.uf);
          if (ufHint && byNameUf.has(`${nNome}|${ufHint}`)) {
            item = byNameUf.get(`${nNome}|${ufHint}`);
          } else if (byName.has(nNome)) {
            item = byName.get(nNome);
          } else {
            const fullNorm = normalizeText(rawName);
            if (ufHint && byNameUf.has(`${fullNorm}|${ufHint}`)) {
              item = byNameUf.get(`${fullNorm}|${ufHint}`);
            } else if (byName.has(fullNorm)) {
              item = byName.get(fullNorm);
            }
          }
        }

        if (item) matchedId = String(item.id);
      } else {
        if (rawId) {
          const digits = rawId.replace(/\D/g, '');
          matchedId = digits.length === 6 || digits.length === 7 ? digits : rawId;
        } else if (rawName) {
          matchedId = rawName;
        }
      }

      if (!matchedId) {
        if (unmatchedSample.length < 20) {
          const label = [rawId, rawName, rawUf].filter(Boolean).join(' / ') || `Linha ${r + 2}`;
          unmatchedSample.push(label);
        }
        continue;
      }

      const record = {};
      for (let c = 0; c < headers.length; c++) {
        const colName = headers[c];
        const rawVal = cells[c] !== undefined ? String(cells[c]).trim() : '';
        if (numericColsSet.has(c)) {
          const parsed = parseLocaleNumber(rawVal);
          record[colName] = Number.isFinite(parsed) ? parsed : NaN;
        } else {
          record[colName] = rawVal;
        }
      }

      rowsById[matchedId] = record;
      matchedCount++;
    }

    return {
      headers,
      numericColumns,
      defaultValueColumn: numericColumns.length > 0 ? numericColumns[0] : null,
      rowsById,
      matchedCount,
      totalRows: dataRows.length,
      unmatchedSample,
    };
  }

  /* ==================== CONSTRUTOR DE MODELO COROPLÉTICO ==================== */

  /**
   * Constrói um modelo coroplético pronto para renderização no mapa e legenda.
   */
  function buildChoroplethModel(valuesById, options = {}) {
    const method = options.method || 'jenks';
    const numClasses = options.numClasses !== undefined ? options.numClasses : 5;
    const rampId = options.rampId || 'ylorrd';
    const label = options.label || '';
    const unit = options.unit || '';
    const noDataColor = options.noDataColor || '#E2E8F0';

    const valueById = {};
    const numericValues = [];

    const ingest = (key, rawVal) => {
      const code = String(key == null ? '' : key).trim();
      if (!code) return;
      const num = typeof rawVal === 'number' ? rawVal : parseLocaleNumber(rawVal);
      if (Number.isFinite(num)) {
        valueById[code] = num;
        numericValues.push(num);
      }
    };

    if (valuesById instanceof Map) {
      for (const [k, v] of valuesById.entries()) ingest(k, v);
    } else if (valuesById && typeof valuesById === 'object') {
      const keys = Object.keys(valuesById);
      for (let i = 0; i < keys.length; i++) ingest(keys[i], valuesById[keys[i]]);
    }

    const classification = classify(numericValues, method, numClasses, rampId);
    const colorById = {};
    const validIds = Object.keys(valueById);
    for (let i = 0; i < validIds.length; i++) {
      const id = validIds[i];
      colorById[id] = classification.getColor(valueById[id]) || noDataColor;
    }

    function getColor(code) {
      const key = String(code == null ? '' : code).trim();
      if (!key) return noDataColor;
      if (Object.prototype.hasOwnProperty.call(colorById, key)) {
        return colorById[key];
      }
      if (key.length === 7) {
        const key6 = key.slice(0, 6);
        if (Object.prototype.hasOwnProperty.call(colorById, key6)) {
          return colorById[key6];
        }
      }
      return noDataColor;
    }

    return {
      enabled: true,
      label,
      unit,
      method: classification.method,
      rampId: classification.rampId,
      numClasses: classification.numClasses,
      noDataColor,
      breaks: classification.breaks,
      classes: classification.classes,
      stats: classification.stats,
      colorById,
      valueById,
      getColor,
    };
  }

  return {
    COLOR_RAMPS,
    sampleRamp,
    classifyEqualInterval,
    classifyQuantiles,
    classifyStdDev,
    classifyJenks,
    computeStats,
    classify,
    parseCSVDataTable,
    buildChoroplethModel,
  };
});
