/* ==========================================================================
   CartoBrasil Studio v3 — Suíte de Exportação Científica & Gerador Acadêmico
   --------------------------------------------------------------------------
   • PNG de Altíssima Resolução: 150 DPI, 300 DPI e 600 DPI (A4 / A3 / 16:9)
   • SVG Vetorial Puro em Camadas Nomeadas (Inkscape, Illustrator, Corel, QGIS)
   • PDF Vetorial em tamanho real (A4 / A3 × Retrato / Paisagem)
   • GeoJSON SIRGAS 2000 (área de estudo + pontos c/ UTM + camadas customizadas)
   • Gerador automático de Metodologia (PT-BR & EN), Legenda ABNT NBR 14724,
     bloco LaTeX, referência BibTeX (IBGE + CartoBrasil v3) e Tabela LaTeX UTM
   • Executor de Exportadores de Plugins (KML, CSV UTM, World File PGW/PRJ)
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.exporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
  const SVG_FONT_STYLES = `<style><![CDATA[@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500&family=IBM+Plex+Mono:wght@500;600;700&family=Inter:wght@400;500;600;700&family=Libre+Caslon+Text:ital,wght@0,400;0,700;1,400&family=Merriweather:ital,wght@0,400;0,700;1,400&family=Playfair+Display:ital,wght@0,600;0,700;1,400&family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;0,8..60,700;1,8..60,400&display=swap');]]></style>`;

  const LAYER_LABELS = {
    'layer-sheet-frame': 'Moldura da Prancha',
    'layer-header': 'Título e Subtítulo',
    'layer-main-map': 'Mapa Principal',
    'layer-ocean': 'Oceano e Batimetria',
    'layer-countries': 'Países Sul-Americanos',
    'layer-uf-context': 'Unidades da Federação (Contexto)',
    'layer-neighbors': 'Municípios Vizinhos',
    'layer-choropleth': 'Mapa Temático Coroplético',
    'layer-borders': 'Limites Estaduais e Nacional',
    'layer-study-area': 'Área de Estudo',
    'layer-custom-vectors': 'Camadas Vetoriais Importadas',
    'layer-graticule': 'Gratícula / Grade de Coordenadas',
    'layer-sampling-points': 'Pontos Amostrais',
    'layer-labels': 'Toponímia / Rótulos',
    'layer-annotations': 'Anotações Livres',
    'layer-frame': 'Moldura, Norte e Escala',
    'layer-inset-connectors': 'Linhas de Articulação',
    'layer-inset-south-america': 'Mini-Mapa América do Sul / Brasil',
    'layer-inset-state': 'Mini-Mapa Estadual / Regional',
    'layer-legend': 'Legenda Cartográfica',
    'layer-metadata': 'Informações Cartográficas',
    'layer-titleblock': 'Carimbo Técnico ABNT NBR 10068',
    'layer-plugin-overlay': 'Sobreposições de Plugins',
  };

  function getCB() {
    return (root && root.CartoBrasil) || {};
  }

  function slugify(str) {
    return String(str || 'mapa')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase();
  }

  function collectUniqueUFs(bundle) {
    const items =
      bundle && Array.isArray(bundle.allItems) && bundle.allItems.length
        ? bundle.allItems
        : bundle && bundle.primaryItem
          ? [bundle.primaryItem]
          : [];
    const seen = new Set();
    const ufs = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const key = String(it.ufSigla || it.ufId || '');
      if (key && !seen.has(key)) {
        seen.add(key);
        ufs.push({
          ufId: String(it.ufId || ''),
          ufSigla: it.ufSigla || '',
          ufNome: it.ufNome || it.ufSigla || '',
        });
      }
    }
    return ufs;
  }

  function buildBaseFilename(bundle, config, suffix = '') {
    const p = (bundle && bundle.primaryItem) || { nome: 'mapa', ufSigla: 'BR' };
    const allItems = (bundle && bundle.allItems) || [p];
    const ufs = collectUniqueUFs(bundle);
    const ufTag = ufs.length > 1 ? ufs.map((u) => u.ufSigla).join('_') : p.ufSigla;
    const themeId = (config && config.themeId) || 'abnt-classico';

    const base =
      allItems.length > 1
        ? `mapa_area_estudo_${allItems.length}_mun_${ufTag}`
        : `mapa_localizacao_${p.nome}_${p.ufSigla}`;
    return slugify(`${base}_${themeId}${suffix ? '_' + suffix : ''}`);
  }

  function triggerDownload(blob, filename) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return false;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  }

  /**
   * Serializa o elemento SVG (ou string SVG) garantindo namespaces XML completos
   * incluindo `xmlns:inkscape` e atributos de camada para edição profissional no Inkscape/Illustrator.
   */
  function serializeSheetSVG(svgEl, width, height) {
    const w = Math.round(Number(width) || 1123);
    const h = Math.round(Number(height) || 794);

    if (typeof svgEl === 'string') {
      const inner = svgEl.trim();
      if (inner.startsWith('<svg')) {
        const hasInk = inner.indexOf('xmlns:inkscape=') !== -1;
        let patched = hasInk
          ? inner
          : inner.replace('<svg', `<svg xmlns:inkscape="${INKSCAPE_NS}"`);
        if (patched.indexOf('fonts.googleapis.com/css2') === -1) {
          patched = patched.replace(/^(<svg[^>]*>)/, `$1${SVG_FONT_STYLES}`);
        }
        return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n${patched}`;
      }
      return (
        `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="${INKSCAPE_NS}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
        SVG_FONT_STYLES + inner +
        `</svg>`
      );
    }

    const clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    clone.setAttribute('xmlns:inkscape', INKSCAPE_NS);
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
    clone.removeAttribute('style');

    if (typeof clone.querySelector === 'function') {
      const transientOverlay = clone.querySelector('#stage-measure-overlay');
      if (transientOverlay) transientOverlay.remove();
      const panLayer = clone.querySelector('#main-map-pan-layer');
      if (panLayer) panLayer.removeAttribute('transform');
    }

    // Anota grupos <g id="layer-..."> com metadados de camada do Inkscape
    if (typeof clone.querySelectorAll === 'function') {
      const groups = clone.querySelectorAll('g[id^="layer-"]');
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const id = g.getAttribute('id') || '';
        const label = LAYER_LABELS[id] || id.replace(/^layer-/, '');
        if (typeof g.setAttributeNS === 'function') {
          g.setAttributeNS(INKSCAPE_NS, 'inkscape:groupmode', 'layer');
          g.setAttributeNS(INKSCAPE_NS, 'inkscape:label', label);
        } else {
          g.setAttribute('inkscape:groupmode', 'layer');
          g.setAttribute('inkscape:label', label);
        }
      }
    }

    const SerializerCtor =
      (root && root.XMLSerializer) || (typeof XMLSerializer !== 'undefined' ? XMLSerializer : null);
    let xml = SerializerCtor
      ? new SerializerCtor().serializeToString(clone)
      : clone.outerHTML || '';
    if (xml.indexOf('fonts.googleapis.com/css2') === -1) {
      xml = xml.replace(/^(<svg[^>]*>)/, `$1${SVG_FONT_STYLES}`);
    }
    return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n` + xml;
  }

  /** Rasteriza a prancha SVG para PNG Blob na densidade escolhida (150, 300 ou 600 DPI). */
  async function renderSheetPNGBlob(svgEl, sheetMeta, dpi = 300) {
    const scaleFactor = dpi / 96;
    const targetW = Math.round(sheetMeta.width * scaleFactor);
    const targetH = Math.round(sheetMeta.height * scaleFactor);

    const xml = serializeSheetSVG(svgEl, sheetMeta.width, sheetMeta.height);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Falha ao rasterizar o SVG para PNG.'));
        img.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = (sheetMeta.theme && sheetMeta.theme.sheetBg) || '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const pngBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Memória insuficiente para gerar PNG nesta resolução.'))),
          'image/png'
        );
      });
      return { blob: pngBlob, width: targetW, height: targetH };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Exporta PNG rasterizado na densidade escolhida (150, 300 ou 600 DPI). */
  async function exportPNG(svgEl, sheetMeta, bundle, config, dpi = 300) {
    const { blob, width, height } = await renderSheetPNGBlob(svgEl, sheetMeta, dpi);
    const filename = `${buildBaseFilename(bundle, config, `${dpi}dpi`)}.png`;
    triggerDownload(blob, filename);
    return { width, height, filename };
  }

  /** Copia PNG de alta resolução diretamente para a área de transferência (Word / Docs / Slides). */
  async function copyPNGToClipboard(svgEl, sheetMeta, dpi = 300) {
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.write !== 'function' ||
      typeof ClipboardItem === 'undefined'
    ) {
      throw new Error('Seu navegador não suporta copiar imagens PNG diretamente para a área de transferência.');
    }
    const { blob, width, height } = await renderSheetPNGBlob(svgEl, sheetMeta, dpi);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return { width, height, dpi };
  }

  /** Exporta arquivo SVG vetorial puro em camadas nomeadas para Inkscape / Illustrator / QGIS. */
  function exportSVG(svgEl, sheetMeta, bundle, config) {
    const xml = serializeSheetSVG(svgEl, sheetMeta.width, sheetMeta.height);
    const filename = `${buildBaseFilename(bundle, config, 'vetorial')}.svg`;
    if (typeof Blob !== 'undefined') {
      const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      triggerDownload(blob, filename);
    }
    return { filename, xml };
  }

  /**
   * Aciona impressão vetorial limpa para salvar como PDF 100% vetorial,
   * respeitando o tamanho do papel (`A4` ou `A3`) e orientação (`portrait` ou `landscape`).
   */
  function exportVectorPDF(sheetMeta) {
    const layout = (sheetMeta && sheetMeta.layout) || {};
    const paperSize =
      layout.paperSize ||
      (Math.max(Number(sheetMeta.width) || 0, Number(sheetMeta.height) || 0) >= 1400 ? 'A3' : 'A4');
    const orientation =
      layout.orientation || (sheetMeta.height > sheetMeta.width ? 'portrait' : 'landscape');

    if (typeof document !== 'undefined') {
      let dynStyle = document.getElementById('dynamic-print-orientation');
      if (!dynStyle) {
        dynStyle = document.createElement('style');
        dynStyle.id = 'dynamic-print-orientation';
        document.head.appendChild(dynStyle);
      }
      dynStyle.textContent = `@media print { @page { size: ${paperSize} ${orientation}; margin: 0mm; } }`;
    }
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    return { paperSize, orientation };
  }

  /**
   * Exporta GeoJSON SIRGAS 2000 (EPSG:4674) com área de estudo,
   * pontos amostrais enriquecidos com coordenadas UTM e todas as camadas vetoriais visíveis.
   */
  function exportGeoJSON(bundle, sheetMeta, config, options = {}) {
    const cb = getCB();
    const { geo, projections } = cb;
    const cfg = config || {};
    const main = (sheetMeta && sheetMeta.mainResult) || {};
    const utmRef = main.utm || { zone: 23, hemi: 'S', epsg: 31983 };
    const choro = sheetMeta && sheetMeta.choroplethModel;

    const features = (bundle.studyFeatures || []).map((f, idx) => {
      const item = (bundle.allItems && bundle.allItems[idx]) || bundle.primaryItem || {};
      const props = {
        camada: 'area_de_estudo',
        geocodigo_ibge: item.id || (f.properties && f.properties.codarea) || '',
        municipio: item.nome || (f.properties && f.properties.nome) || '',
        uf: item.ufSigla || '',
        estado: item.ufNome || '',
        regiao: item.regiaoNome || '',
        regiao_imediata: item.imediataNome || '',
        mesorregiao: item.mesoNome || '',
        datum: 'SIRGAS 2000 (EPSG:4674)',
        fuso_utm_ref: `${utmRef.zone}${utmRef.hemi} (EPSG:${utmRef.epsg})`,
      };
      if (choro && choro.enabled && choro.valueById) {
        const code = String(props.geocodigo_ibge);
        if (Object.prototype.hasOwnProperty.call(choro.valueById, code)) {
          props.indicador_coropletico = choro.label || 'valor';
          props.valor_coropletico = choro.valueById[code];
        }
      }
      return {
        type: 'Feature',
        properties: props,
        geometry: f.geometry,
      };
    });

    // Pontos amostrais com propriedades SIRGAS 2000 + UTM
    for (const pt of cfg.samplingPoints || []) {
      if (!pt || !isFinite(pt.lon) || !isFinite(pt.lat)) continue;
      const ptUtm =
        projections && typeof projections.lonLatToUTM === 'function'
          ? projections.lonLatToUTM(pt.lon, pt.lat)
          : geo && typeof geo.utmInfo === 'function'
            ? geo.utmInfo(pt.lon, pt.lat)
            : null;

      features.push({
        type: 'Feature',
        properties: {
          camada: 'ponto_amostral',
          nome: pt.name || 'Ponto',
          grupo: pt.group || '',
          simbolo: pt.shape || 'circle',
          cor: pt.color || '#F59E0B',
          latitude: Number(pt.lat.toFixed(6)),
          longitude: Number(pt.lon.toFixed(6)),
          utm_easting_m: ptUtm && isFinite(ptUtm.easting) ? Number(ptUtm.easting.toFixed(2)) : null,
          utm_northing_m: ptUtm && isFinite(ptUtm.northing) ? Number(ptUtm.northing.toFixed(2)) : null,
          utm_fuso: ptUtm ? `${ptUtm.zone}${ptUtm.hemi}` : null,
          epsg_utm: ptUtm ? ptUtm.epsg : null,
          datum: 'SIRGAS 2000 (EPSG:4674)',
        },
        geometry: {
          type: 'Point',
          coordinates: [Number(pt.lon.toFixed(6)), Number(pt.lat.toFixed(6))],
        },
      });
    }

    // Camadas vetoriais customizadas visíveis importadas pelo usuário
    for (const lyr of cfg.customLayers || []) {
      if (!lyr || lyr.visible === false || !lyr.geojson || !Array.isArray(lyr.geojson.features)) {
        continue;
      }
      for (const lf of lyr.geojson.features) {
        if (!lf || !lf.geometry) continue;
        features.push({
          type: 'Feature',
          properties: Object.assign({}, lf.properties || {}, {
            camada: 'camada_vetorial',
            camada_nome: lyr.name || 'Camada',
            camada_formato: lyr.format || 'geojson',
          }),
          geometry: lf.geometry,
        });
      }
    }

    const fc = {
      type: 'FeatureCollection',
      name: buildBaseFilename(bundle, cfg),
      crs: {
        type: 'name',
        properties: { name: 'urn:ogc:def:crs:EPSG::4674' },
      },
      features,
    };

    const filename = `${buildBaseFilename(bundle, cfg, 'sirgas2000')}.geojson`;
    if (options.download !== false && typeof Blob !== 'undefined') {
      const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
      triggerDownload(blob, filename);
    }
    return { filename, featureCount: features.length, geojson: fc };
  }

  /** Gera tabela LaTeX de coordenadas SIRGAS 2000 + UTM dos pontos amostrais. */
  function buildLatexPointsTable(points, geo, projections, plugins) {
    // Reutiliza diretamente a API do coord-table-plugin quando registrado
    if (plugins && typeof plugins.get === 'function') {
      const rec = plugins.get('coord-table-plugin');
      if (rec && rec.manifest && rec.manifest.api && typeof rec.manifest.api.generateLatexTable === 'function') {
        return rec.manifest.api.generateLatexTable(points, geo, projections);
      }
    }

    const validPts = (points || []).filter((pt) => pt && isFinite(pt.lat) && isFinite(pt.lon));
    if (!validPts.length) return '% Nenhum ponto amostral cadastrado.';

    const lines = [
      '\\begin{table}[htbp]',
      '  \\centering',
      '  \\caption{Coordenadas dos pontos amostrais (SIRGAS 2000 — Geográficas e UTM).}',
      '  \\label{tab:coordenadas_pontos}',
      '  \\begin{tabular}{clcccc}',
      '    \\hline',
      '    \\textbf{ID} & \\textbf{Ponto} & \\textbf{Latitude} & \\textbf{Longitude} & \\textbf{UTM E (m)} & \\textbf{UTM N (m)} \\\\',
      '    \\hline',
    ];

    validPts.forEach((pt, idx) => {
      const utm =
        projections && typeof projections.lonLatToUTM === 'function'
          ? projections.lonLatToUTM(pt.lon, pt.lat)
          : geo.utmInfo(pt.lon, pt.lat);
      const name = pt.name || `P${String(idx + 1).padStart(2, '0')}`;
      const latDms = geo.formatDMS(pt.lat, 'lat', true);
      const lonDms = geo.formatDMS(pt.lon, 'lon', true);
      const eStr = utm && isFinite(utm.easting) ? Math.round(utm.easting) : '-';
      const nStr = utm && isFinite(utm.northing) ? Math.round(utm.northing) : '-';
      const zStr = utm ? `${utm.zone}${utm.hemi}` : '-';
      lines.push(`    ${idx + 1} & ${name} & ${latDms} & ${lonDms} & ${eStr} & ${nStr} (${zStr}) \\\\`);
    });

    lines.push('    \\hline', '  \\end{tabular}', '\\end{table}');
    return lines.join('\n');
  }

  function describeActiveProjection(pr, utm) {
    const pid = (pr && pr.projectionId) || 'geo-sirgas';
    if (pid === 'utm-sirgas') {
      return {
        pt: `projeção Universal Transversa de Mercator — SIRGAS 2000 / UTM Fuso ${utm.zone}${utm.hemi} (Meridiano Central ${utm.centralMeridian}°, EPSG:${utm.epsg})`,
        en: `SIRGAS 2000 / UTM Zone ${utm.zone}${utm.hemi} projection (Central Meridian ${utm.centralMeridian}°, EPSG:${utm.epsg})`,
        shortPt: `SIRGAS 2000 / UTM ${utm.zone}${utm.hemi} (EPSG:${utm.epsg})`,
      };
    }
    if (pid === 'albers-ibge') {
      return {
        pt: `projeção Cônica Equivalente de Albers (padrão IBGE Brasil, paralelos padrão 2°S e 22°S, meridiano central 54°W) sobre o datum SIRGAS 2000 (referência métrica local UTM Fuso ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        en: `Albers Equal-Area Conic projection (IBGE Brazil standard, standard parallels 2°S and 22°S, central meridian 54°W) on the SIRGAS 2000 datum (local UTM Zone ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        shortPt: `Albers Equivalente IBGE / SIRGAS 2000`,
      };
    }
    if (pid === 'polyconic-ibge') {
      return {
        pt: `projeção Policônica IBGE (EPSG:5880, meridiano central 54°W) sobre o datum SIRGAS 2000 (referência local UTM Fuso ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        en: `IBGE Polyconic projection (EPSG:5880, central meridian 54°W) on the SIRGAS 2000 datum (local UTM Zone ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        shortPt: `Policônica IBGE (EPSG:5880) / SIRGAS 2000`,
      };
    }
    if (pid !== 'geo-sirgas' && pr && pr.crsName) {
      const epsgPart = pr.epsg ? ` (EPSG:${pr.epsg})` : '';
      return {
        pt: `${pr.crsName}${epsgPart} sobre o datum SIRGAS 2000 (referência local UTM Fuso ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        en: `${pr.crsName}${epsgPart} on the SIRGAS 2000 datum (local UTM Zone ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
        shortPt: `${pr.crsName}${epsgPart}`,
      };
    }
    return {
      pt: `Sistema de Coordenadas Geográficas SIRGAS 2000 (EPSG:4674), tendo como referência métrica local a projeção Universal Transversa de Mercator (UTM), Fuso ${utm.zone}${utm.hemi} (Meridiano Central ${utm.centralMeridian}°, EPSG:${utm.epsg})`,
      en: `SIRGAS 2000 Geographic Coordinate System (EPSG:4674; local metric reference: SIRGAS 2000 / UTM Zone ${utm.zone}${utm.hemi}, EPSG:${utm.epsg})`,
      shortPt: `SIRGAS 2000 Geográfico (EPSG:4674)`,
    };
  }

  function describeChoroplethMethod(method) {
    const m = String(method || 'jenks').toLowerCase();
    if (m === 'quantiles') return { pt: 'Quantis', en: 'Quantiles' };
    if (m === 'equal') return { pt: 'Intervalos Iguais', en: 'Equal Intervals' };
    if (m === 'stddev') return { pt: 'Desvio Padrão', en: 'Standard Deviation' };
    return { pt: 'Quebras Naturais de Fisher-Jenks', en: 'Fisher-Jenks Natural Breaks' };
  }

  function joinListPt(arr) {
    if (arr.length <= 1) return arr[0] || '';
    return `${arr.slice(0, -1).join(', ')} e ${arr[arr.length - 1]}`;
  }

  function joinListEn(arr) {
    if (arr.length <= 1) return arr[0] || '';
    return `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`;
  }

  /**
   * Gera textos acadêmicos prontos para TCC, Dissertação, Tese e Artigos:
   *  1. Parágrafo de Caracterização da Área de Estudo (PT-BR e EN)
   *  2. Legenda / Fonte padrão ABNT NBR 14724
   *  3. Bloco LaTeX (\begin{figure})
   *  4. Referências BibTeX (IBGE + CartoBrasil Studio v3)
   *  5. Tabela LaTeX de Coordenadas dos Pontos Amostrais (SIRGAS 2000 + UTM)
   */
  function generateAcademicTexts(bundle, sheetMeta, config) {
    const cb = getCB();
    const { geo, i18n, projections, plugins } = cb;
    const cfg = config || {};
    const p = bundle.primaryItem;
    const allItems = Array.isArray(bundle.allItems) && bundle.allItems.length ? bundle.allItems : [p];
    const isMulti = allItems.length > 1;
    const ufs = collectUniqueUFs(bundle);
    const isMultiUF = ufs.length > 1;

    const main = sheetMeta.mainResult;
    const vc = geo.visualCenter({ type: 'FeatureCollection', features: bundle.studyFeatures });
    const latDMS = geo.formatDMS(vc[1], 'lat', true);
    const lonDMS = geo.formatDMS(vc[0], 'lon', true);

    const censoStats = bundle.censoStats || {};
    const areaKm2 = censoStats.areaOficialKm2 || (main.metrics && main.metrics.areaKm2) || 0;
    const areaPt = i18n.formatNumber(areaKm2, 'pt', 2);
    const areaEn = i18n.formatNumber(areaKm2, 'en', 2);
    const popPt = censoStats.populacao ? i18n.formatNumber(censoStats.populacao, 'pt', 0) : null;
    const popEn = censoStats.populacao ? i18n.formatNumber(censoStats.populacao, 'en', 0) : null;
    const densPt = censoStats.densidade ? i18n.formatNumber(censoStats.densidade, 'pt', 2) : null;

    const year = new Date().getFullYear();
    const authorName = (cfg.author || '').trim() || 'Os Autores';
    const projDesc = describeActiveProjection(main.pr, main.utm);

    const neighborsList = (main.directNeighborNames || []).slice(0, 12);
    const neighborsTextPt = neighborsList.length
      ? ` Limita-se territorialmente com ${neighborsList.join(', ')}${main.directNeighborNames.length > 12 ? ', entre outros' : ''}.`
      : '';

    // Cláusula metodológica sobre mapa coroplético quando ativo
    const choro = sheetMeta.choroplethModel;
    let choroTextPt = '';
    let choroTextEn = '';
    if (choro && choro.enabled && choro.numClasses > 0) {
      const mDesc = describeChoroplethMethod(choro.method);
      const varNamePt = choro.label || 'o indicador temático';
      const varNameEn = choro.label || 'the thematic indicator';
      choroTextPt = ` A espacialização coroplética da variável "${varNamePt}" foi estratificada em ${choro.numClasses} classes pelo método de ${mDesc.pt}.`;
      choroTextEn = ` Choropleth thematic mapping of "${varNameEn}" was classified into ${choro.numClasses} classes using the ${mDesc.en} method.`;
    }

    let methodologyPt = '';
    let methodologyEn = '';

    if (!isMulti) {
      methodologyPt =
        `A área de estudo compreende o município de ${p.nome} (geocódigo IBGE ${p.id}), situado na Região Geográfica Imediata de ${p.imediataNome || p.microNome} e Região Intermediária de ${p.intermediariaNome || p.mesoNome}, no estado de ${p.ufNome} (${p.ufSigla}), Região ${p.regiaoNome} do Brasil, sob coordenadas centrais aproximadas de ${latDMS} de latitude e ${lonDMS} de longitude. ` +
        `A unidade territorial abrange uma área de ${areaPt} km²` +
        (popPt ? `, com população residente de ${popPt} habitantes e densidade demográfica de ${densPt} hab./km², segundo dados do Censo Demográfico de 2022 (IBGE, 2022).` : ` (IBGE, ${year}).`) +
        neighborsTextPt +
        ` A base cartográfica foi elaborada a partir da Malha Municipal Digital Oficial do Instituto Brasileiro de Geografia e Estatística (IBGE), representada em ${projDesc.pt}.` +
        choroTextPt;

      methodologyEn =
        `The study area encompasses the municipality of ${p.nome} (IBGE code ${p.id}), located in the State of ${p.ufNome} (${p.ufSigla}), ${p.regiaoNome} Region of Brazil (approximate central coordinates: ${latDMS}, ${lonDMS}). ` +
        `The municipality covers a territorial area of ${areaEn} km²` +
        (popEn ? `, with a resident population of ${popEn} inhabitants according to the 2022 Demographic Census (IBGE, 2022). ` : `. `) +
        `Cartographic vector boundaries were obtained from the Brazilian Institute of Geography and Statistics (IBGE, ${year}) and projected in the ${projDesc.en}.` +
        choroTextEn;
    } else {
      const statesPt = isMultiUF
        ? `nos estados de ${joinListPt(ufs.map((u) => `${u.ufNome} (${u.ufSigla})`))}`
        : `no estado de ${p.ufNome} (${p.ufSigla})`;
      const statesEn = isMultiUF
        ? `across the States of ${joinListEn(ufs.map((u) => `${u.ufNome} (${u.ufSigla})`))}`
        : `in the State of ${p.ufNome} (${p.ufSigla})`;

      const namesPreview =
        allItems.length <= 15
          ? `: ${allItems.map((it) => `${it.nome} (${it.ufSigla}, ${it.id})`).join(', ')}`
          : ` (incluindo ${allItems.slice(0, 6).map((it) => `${it.nome}-${it.ufSigla}`).join(', ')}, entre outros)`;
      const namesPreviewEn =
        allItems.length <= 15
          ? ` (${allItems.map((i) => `${i.nome}-${i.ufSigla}`).join(', ')})`
          : '';

      methodologyPt =
        `A área de estudo é composta por ${allItems.length} municípios ${statesPt}${namesPreview}, posicionada sob coordenadas centrais aproximadas de ${latDMS} e ${lonDMS}. ` +
        `O recorte territorial totaliza ${areaPt} km²` +
        (popPt ? ` e população residente agregada de ${popPt} habitantes (IBGE, 2022).` : `.`) +
        neighborsTextPt +
        ` Os produtos cartográficos foram estruturados a partir das Malhas Territoriais Digitais do IBGE (${year}), representados em ${projDesc.pt}.` +
        choroTextPt;

      methodologyEn =
        `The study area comprises ${allItems.length} municipalities ${statesEn}, Brazil${namesPreviewEn}, centered near ${latDMS}, ${lonDMS}, covering a total area of ${areaEn} km²` +
        (popEn ? ` and a combined population of ${popEn} inhabitants (IBGE, 2022). ` : `. `) +
        `Vector meshes were sourced from IBGE (${year}) and rendered using the ${projDesc.en}.` +
        choroTextEn;
    }

    const abntCaption =
      `Figura 1 — ${sheetMeta.finalTitle}.\n` +
      `Fonte: Elaborado por ${authorName} (${year}), com base nas Malhas Territoriais Digitais do IBGE (${year}) e Natural Earth. Sistema de Referência: ${projDesc.shortPt}.`;

    const fileBase = buildBaseFilename(bundle, cfg, '300dpi');
    const latexFigure =
`\\begin{figure}[htbp]
  \\centering
  \\includegraphics[width=\\textwidth]{${fileBase}.png}
  \\caption{${sheetMeta.finalTitle}.}
  \\label{fig:mapa_localizacao_${slugify(p.nome)}}
  \\vspace{2pt}
  {\\footnotesize Fonte: Elaborado por ${authorName} (${year}) a partir da base cartográfica oficial do IBGE (${year}). SRC: ${projDesc.shortPt}.}
\\end{figure}`;

    const bibtex =
`@misc{ibge_malhas_${year},
  author       = {{IBGE -- Instituto Brasileiro de Geografia e Estat{\\'i}stica}},
  title        = {Malhas Territoriais Digitais do Brasil (API de Servi{\\c{c}}o de Dados v3 -- SIRGAS 2000)},
  year         = {${year}},
  url          = {https://servicodados.ibge.gov.br/api/docs/malhas?versao=3},
  note         = {Acesso em: ${new Date().toLocaleDateString('pt-BR')}}
}

@software{cartobrasil_studio_v3,
  author       = {{CartoBrasil Studio Contributors}},
  title        = {CartoBrasil Studio v3: Open-Source Cartographic Sheet Composer for SIRGAS 2000},
  version      = {3.0.0},
  year         = {${year}},
  license      = {MIT}
}`;

    const latexPointsTable = buildLatexPointsTable(cfg.samplingPoints || [], geo, projections, plugins);

    return {
      methodologyPt,
      methodologyEn,
      abntCaption,
      latexFigure,
      bibtex,
      latexPointsTable,
    };
  }

  /* ==================== PACOTES ZIP (SEM DEPENDÊNCIAS EXTERNAS) ==================== */

  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zipU16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, true);
    return b;
  }

  function zipU32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    return b;
  }

  function concatBytes(arrays) {
    const total = arrays.reduce((sum, a) => sum + a.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const a of arrays) {
      out.set(a, pos);
      pos += a.length;
    }
    return out;
  }

  async function zipEntryData(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      return new Uint8Array(await data.arrayBuffer());
    }
    return new TextEncoder().encode(String(data == null ? '' : data));
  }

  /** Cria um ZIP real no navegador/Node usando método STORE (sem compressão), válido em Windows/macOS/Linux. */
  async function createZipBlob(entries) {
    const encoder = new TextEncoder();
    const parts = [];
    const centralParts = [];
    let offset = 0;
    let count = 0;
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31);
    const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

    for (const entry of entries || []) {
      if (!entry || !entry.name) continue;
      const cleanName = String(entry.name).replace(/\\/g, '/').replace(/^\/+/, '');
      const nameBytes = encoder.encode(cleanName);
      const data = await zipEntryData(entry.data);
      const crc = crc32(data);
      const localHeader = concatBytes([
        zipU32(0x04034b50), zipU16(20), zipU16(0x0800), zipU16(0),
        zipU16(dosTime), zipU16(dosDate), zipU32(crc), zipU32(data.length), zipU32(data.length),
        zipU16(nameBytes.length), zipU16(0), nameBytes,
      ]);
      parts.push(localHeader, data);

      centralParts.push(concatBytes([
        zipU32(0x02014b50), zipU16(20), zipU16(20), zipU16(0x0800), zipU16(0),
        zipU16(dosTime), zipU16(dosDate), zipU32(crc), zipU32(data.length), zipU32(data.length),
        zipU16(nameBytes.length), zipU16(0), zipU16(0), zipU16(0), zipU16(0), zipU32(0), zipU32(offset), nameBytes,
      ]));
      offset += localHeader.length + data.length;
      count++;
    }

    const centralStart = offset;
    const central = concatBytes(centralParts);
    parts.push(central);
    const end = concatBytes([
      zipU32(0x06054b50), zipU16(0), zipU16(0), zipU16(count), zipU16(count),
      zipU32(central.length), zipU32(centralStart), zipU16(0),
    ]);
    parts.push(end);
    return new Blob(parts, { type: 'application/zip' });
  }

  /** Exporta pacote acadêmico completo: SVG, PNG 300 DPI, GeoJSON, textos ABNT/LaTeX/BibTeX e projeto editável. */
  async function exportAcademicZip(svgEl, sheetMeta, bundle, config, options = {}) {
    const cfg = config || {};
    const base = buildBaseFilename(bundle, cfg, 'pacote_academico');
    const texts = generateAcademicTexts(bundle, sheetMeta, cfg);
    const svgXml = serializeSheetSVG(svgEl, sheetMeta.width, sheetMeta.height);
    const geoRes = exportGeoJSON(bundle, sheetMeta, cfg, { download: false });
    const entries = [
      { name: `${base}/prancha_vetorial.svg`, data: svgXml },
      { name: `${base}/dados_sirgas2000.geojson`, data: JSON.stringify(geoRes.geojson, null, 2) },
      { name: `${base}/metodologia_pt.txt`, data: texts.methodologyPt },
      { name: `${base}/study_area_en.txt`, data: texts.methodologyEn },
      { name: `${base}/legenda_abnt.txt`, data: texts.abntCaption },
      { name: `${base}/figura_latex.tex`, data: texts.latexFigure },
      { name: `${base}/referencias.bib`, data: texts.bibtex },
      { name: `${base}/coordenadas_pontos.tex`, data: texts.latexPointsTable },
      {
        name: `${base}/LEIA-ME.txt`,
        data:
          'Pacote acadêmico gerado pelo CartoBrasil Studio v3.\n' +
          'Conteúdo: prancha SVG vetorial, PNG 300 DPI, GeoJSON SIRGAS 2000, metodologia PT/EN, legenda ABNT, LaTeX, BibTeX e projeto editável.\n' +
          'Datum horizontal: SIRGAS 2000 (EPSG:4674). Consulte informações cartográficas na própria prancha.\n',
      },
    ];

    if (options.includePng !== false && typeof document !== 'undefined') {
      try {
        const png = await renderSheetPNGBlob(svgEl, sheetMeta, 300);
        entries.splice(1, 0, { name: `${base}/prancha_300dpi.png`, data: png.blob });
      } catch (_e) {
        // Mantém o pacote útil mesmo se a rasterização for bloqueada pelo navegador.
      }
    }

    const cb = getCB();
    if (cb.store && typeof cb.store.serializeProject === 'function') {
      try {
        const project = cb.store.serializeProject({
          selection: options.selection || (bundle && bundle.selection) || {},
          config: cfg,
        });
        entries.push({ name: `${base}/projeto_editavel.carto.json`, data: JSON.stringify(project, null, 2) });
      } catch (_e) {}
    }

    const blob = await createZipBlob(entries);
    const filename = `${base}.zip`;
    triggerDownload(blob, filename);
    return { filename, entries: entries.length };
  }

  /** Gera uma matriz determinística e altamente diversificada de variações cartográficas. */
  function buildVariationConfigs(baseConfig = {}, count = 200) {
    const cb = getCB();
    const themesApi = cb.themes || {};
    const projectionsApi = cb.projections || {};
    const themeList = typeof themesApi.listThemes === 'function' ? themesApi.listThemes() : Object.values(themesApi.THEMES || {});
    const layoutList = typeof themesApi.listLayouts === 'function' ? themesApi.listLayouts() : Object.values(themesApi.LAYOUTS || {});
    const projList = typeof projectionsApi.listProjections === 'function' ? projectionsApi.listProjections() : [];
    const accents = Array.isArray(themesApi.COLOR_SWATCHES) && themesApi.COLOR_SWATCHES.length
      ? themesApi.COLOR_SWATCHES.map((s) => s.hex)
      : ['#B8332A', '#2563EB', '#059669', '#7C3AED', '#D97706'];
    const patterns = ['solid', 'hatch', 'crosshatch', 'dots', 'outline'];
    const coordModes = ['dms', 'dd', 'utm', 'dual'];
    const frames = ['zebra', 'ticks', 'crosshairs', 'double'];
    const compasses = ['rose8', 'needle4', 'minimal', 'nautical'];
    const scales = ['double', 'single', 'scientific'];
    const fonts = Array.isArray(themesApi.FONT_PAIRINGS) ? themesApi.FONT_PAIRINGS.map((f) => f.id) : ['auto'];
    const langs = ['pt', 'en', 'es'];
    const artStyles = ['relevo', 'aquarela', 'gravura', 'neon', 'vitral', 'nenhum'];
    const basemaps = ['papel-antigo', 'classico', 'oceano-profundo', 'satelite-abstrato', 'urbano-noturno', 'minimal-claro'];
    const out = [];
    const seen = new Set();

    for (let i = 0; out.length < count && i < count * 4; i++) {
      const theme = themeList.length ? themeList[i % themeList.length].id : baseConfig.themeId;
      const layout = layoutList.length ? layoutList[(i * 5 + Math.floor(i / 7)) % layoutList.length].id : baseConfig.layoutId;
      const projection = projList.length ? projList[(i * 3 + Math.floor(i / 11)) % projList.length].id : baseConfig.projectionId;
      const patch = {
        themeId: theme,
        layoutId: layout,
        projectionId: projection,
        fontPairing: fonts[(i * 2 + Math.floor(i / 13)) % fonts.length] || 'auto',
        lang: langs[Math.floor(i / 67) % langs.length] || baseConfig.lang || 'pt',
        patternMode: patterns[(i + Math.floor(i / 5)) % patterns.length],
        coordMode: coordModes[(i + Math.floor(i / 3)) % coordModes.length],
        coordSides: ['all', 'bottom-left', 'all', 'none'][i % 4],
        frameStyle: frames[(i * 3 + 1) % frames.length],
        compassStyle: compasses[(i * 5 + 2) % compasses.length],
        scaleStyle: scales[(i * 2 + 1) % scales.length],
        accentColor: accents[(i * 7 + Math.floor(i / 4)) % accents.length],
        mapMargin: [0.10, 0.14, 0.18, 0.24][i % 4],
        artStyle: artStyles[(i * 5 + Math.floor(i / 9)) % artStyles.length],
        basemapStyle: basemaps[(i * 3 + Math.floor(i / 6)) % basemaps.length],
        shadowIntensity: [0.12, 0.28, 0.45, 0.65][i % 4],
      };
      const darkUiTheme = ['sig-escuro', 'blueprint-cad', 'obsidian-ouro', 'neon-aurora'].includes(theme);
      if (!darkUiTheme && ['urbano-noturno', 'oceano-profundo'].includes(patch.basemapStyle)) {
        patch.basemapStyle = ['papel-antigo', 'satelite-abstrato', 'classico', 'minimal-claro'][i % 4];
      }
      if (!darkUiTheme && patch.artStyle === 'neon') {
        patch.artStyle = i % 2 ? 'vitral' : 'relevo';
      }
      if (darkUiTheme && patch.artStyle === 'aquarela') {
        patch.artStyle = i % 2 ? 'neon' : 'vitral';
      };
      const signature = Object.values(patch).join('|');
      if (seen.has(signature)) continue;
      seen.add(signature);
      out.push({ index: out.length + 1, config: Object.assign({}, baseConfig, patch), patch });
    }
    return out;
  }

  /** Exporta N pranchas SVG distintas em um único ZIP com manifesto CSV para QA visual/cartográfico. */
  async function exportVariationZip(sheetMeta, bundle, config, options = {}) {
    const cb = getCB();
    if (!cb.composer || typeof cb.composer.composeSheet !== 'function') {
      throw new Error('Compositor cartográfico indisponível para gerar variações.');
    }
    const count = Math.max(1, Math.min(400, Number(options.count) || 200));
    const catalogById = options.catalogById || null;
    const variations = buildVariationConfigs(config || {}, count);
    const base = buildBaseFilename(bundle, config || {}, `matriz_${variations.length}_variacoes`);
    const entries = [];
    const manifestRows = ['arquivo;indice;tema;layout;projecao;padrao;grade;moldura;rosa;escala;cor;idioma'];

    for (let i = 0; i < variations.length; i++) {
      const v = variations[i];
      const meta = cb.composer.composeSheet({
        bundle,
        catalogById,
        config: v.config,
      });
      const filename = `mapa_${String(v.index).padStart(3, '0')}_${slugify(v.patch.themeId)}_${slugify(v.patch.layoutId)}_${slugify(v.patch.projectionId)}.svg`;
      entries.push({
        name: `${base}/${filename}`,
        data: serializeSheetSVG(meta.svg, meta.width, meta.height),
      });
      manifestRows.push([
        filename,
        v.index,
        v.patch.themeId,
        v.patch.layoutId,
        v.patch.projectionId,
        v.patch.patternMode,
        v.patch.coordMode + '/' + v.patch.coordSides,
        v.patch.frameStyle,
        v.patch.compassStyle,
        v.patch.scaleStyle,
        v.patch.accentColor,
        v.patch.lang,
      ].join(';'));

      if (options.onProgress) options.onProgress(i + 1, variations.length);
      if (typeof window !== 'undefined' && i % 10 === 9) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    entries.push({ name: `${base}/manifesto_variacoes.csv`, data: manifestRows.join('\n') });
    const blob = await createZipBlob(entries);
    const filename = `${base}.zip`;
    triggerDownload(blob, filename);
    return { filename, count: variations.length };
  }

  /**
   * Executa um exportador registrado por plugin habilitado (ex.: KML, CSV UTM, World File PGW/PRJ).
   */
  function runPluginExporter(exporterId, { svgEl, sheetMeta, bundle, config }) {
    const cb = getCB();
    const plugins = cb.plugins;
    if (!plugins || typeof plugins.getExporters !== 'function') {
      throw new Error('Sistema de plugins não disponível para executar exportadores.');
    }
    const exporters = plugins.getExporters();
    const target = exporters.find((e) => e.id === exporterId);
    if (!target) {
      throw new Error(`Exportador de plugin "${exporterId}" não encontrado ou desativado.`);
    }

    const ctx = {
      svgEl,
      sheetMeta,
      bundle,
      config,
      baseFilename: buildBaseFilename(bundle, config),
      geo: cb.geo,
      projections: cb.projections,
      i18n: cb.i18n,
      elements: cb.elements,
    };
    return target.run(ctx);
  }

  return {
    exportPNG,
    copyPNGToClipboard,
    renderSheetPNGBlob,
    exportSVG,
    exportVectorPDF,
    exportGeoJSON,
    generateAcademicTexts,
    buildBaseFilename,
    slugify,
    serializeSheetSVG,
    triggerDownload,
    createZipBlob,
    exportAcademicZip,
    buildVariationConfigs,
    exportVariationZip,
    runPluginExporter,
  };
});
