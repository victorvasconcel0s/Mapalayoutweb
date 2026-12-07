/* ==========================================================================
   CartoBrasil Studio v3 — Compositor Cartográfico Multi-Layout (SVG Engine)
   --------------------------------------------------------------------------
   Monta pranchas vetoriais de padrão editorial/acadêmico em 6 formatos:
     1. A4 Paisagem Acadêmico (1123 × 794)
     2. A4 Retrato Vertical p/ Dissertação/Artigo (794 × 1123)
     3. Figura Compacta p/ Periódico Internacional Q1 (1050 × 840)
     4. Prancha Técnica de Engenharia c/ Carimbo ABNT NBR 10068 (1180 × 834)
     5. A3 Paisagem Atlas / Pôster de Alta Capacidade (1587 × 1123)
     6. Apresentação Widescreen 16:9 para Defesas & Congressos (1280 × 720)
   • Camadas semânticas nomeadas (<g id="layer-...">) p/ Inkscape & Illustrator
   • Projeções oficiais SIRGAS 2000 (Geográfico, UTM, Albers IBGE, Policônica)
   • Suporte completo a Multi-UF, Mapas Coropléticos, Camadas SIG e Plugin SDK v3
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.composer = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  function getCB() {
    return (root && root.CartoBrasil) || {};
  }

  function safeNum(v, fallback = 0) {
    return typeof v === 'number' && isFinite(v) ? v : fallback;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function getFeatureCode(feat, fallbackIdx) {
    if (feat && feat.properties) {
      if (feat.properties.codarea !== undefined && feat.properties.codarea !== null && feat.properties.codarea !== '') {
        return String(feat.properties.codarea);
      }
      if (feat.properties.id !== undefined && feat.properties.id !== null && feat.properties.id !== '') {
        return String(feat.properties.id);
      }
    }
    if (feat && feat.id !== undefined && feat.id !== null && feat.id !== '') {
      return String(feat.id);
    }
    return fallbackIdx !== undefined ? String(fallbackIdx) : '';
  }

  function lookupCatalog(catalogById, code) {
    if (!catalogById || !code) return null;
    if (typeof catalogById.get === 'function') return catalogById.get(code) || null;
    if (typeof catalogById === 'object') return catalogById[code] || null;
    return null;
  }

  function normalizeProjectionId(rawId) {
    if (!rawId) return 'geo-sirgas';
    if (rawId === 'albers-br') return 'albers-ibge';
    return String(rawId);
  }

  /**
   * Reutiliza topologia pré-computada em `bundle.topology` (vinda do geoWorker ou cache anterior)
   * ou computa UMA única vez e armazena em cache no bundle para acelerar pan/zoom/edições.
   */
  function ensureBundleTopology(bundle, geo) {
    const studyFeatures = Array.isArray(bundle.studyFeatures) ? bundle.studyFeatures : [];
    const allStateMunicipios = Array.isArray(bundle.allStateMunicipios)
      ? bundle.allStateMunicipios
      : (bundle.malhaMunicipios && Array.isArray(bundle.malhaMunicipios.features)
          ? bundle.malhaMunicipios.features
          : []);

    const studyIds = new Set();
    for (let i = 0; i < studyFeatures.length; i++) {
      const c = getFeatureCode(studyFeatures[i], i);
      if (c) studyIds.add(c);
    }

    const existing = bundle.topology;
    const hasValidWorkerCache =
      existing &&
      typeof existing === 'object' &&
      Array.isArray(existing.directNeighborIds) &&
      existing.studyCenters &&
      typeof existing.studyCenters === 'object' &&
      (existing._resolved ||
        studyFeatures.length === 0 ||
        Object.keys(existing.studyCenters).length > 0);

    if (hasValidWorkerCache) {
      if (existing._resolved && Array.isArray(existing.directNeighbors) && Array.isArray(existing.otherFeatures)) {
        return existing;
      }
      // Constrói arrays diretos em O(N) a partir dos IDs retornados pelo geoWorker
      const neighIdSet = new Set(existing.directNeighborIds.map((id) => String(id)));
      const directNeighbors = [];
      const otherFeatures = [];
      for (let i = 0; i < allStateMunicipios.length; i++) {
        const feat = allStateMunicipios[i];
        const code = getFeatureCode(feat, i);
        if (code && studyIds.has(code)) continue;
        if (code && neighIdSet.has(code)) directNeighbors.push(feat);
        else otherFeatures.push(feat);
      }
      existing.directNeighbors = directNeighbors;
      existing.otherFeatures = otherFeatures;
      existing.neighborCenters = existing.neighborCenters || {};
      existing._resolved = true;
      return existing;
    }

    // Computa topologia + Polylabel uma única vez e armazena em cache em bundle.topology
    const { directNeighbors, otherFeatures } = geo.detectDirectNeighbors(
      studyFeatures,
      allStateMunicipios
    );

    const studyCenters = {};
    for (let i = 0; i < studyFeatures.length; i++) {
      const sf = studyFeatures[i];
      const code = getFeatureCode(sf, i);
      studyCenters[code] = geo.visualCenter(sf, 0.01);
    }

    const directNeighborIds = [];
    const neighborCenters = {};
    for (let i = 0; i < directNeighbors.length; i++) {
      const nf = directNeighbors[i];
      const code = getFeatureCode(nf, i);
      if (code) directNeighborIds.push(code);
      neighborCenters[code] = geo.visualCenter(nf, 0.01);
    }

    const computed = {
      directNeighborIds,
      studyCenters,
      neighborCenters,
      directNeighbors,
      otherFeatures,
      _resolved: true,
    };
    bundle.topology = computed;
    return computed;
  }

  /** Extrai metadados de UFs envolvidas no bundle (suporta recorte simples e Multi-UF). */
  function getInvolvedUFs(bundle) {
    const allItems =
      Array.isArray(bundle.allItems) && bundle.allItems.length
        ? bundle.allItems
        : bundle.primaryItem
          ? [bundle.primaryItem]
          : [];
    const ufIds = [];
    const ufSiglas = [];
    const ufNomes = [];
    const seen = new Set();

    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      if (!it) continue;
      const uid = String(it.ufId || '');
      if (uid && !seen.has(uid)) {
        seen.add(uid);
        ufIds.push(uid);
        if (it.ufSigla) ufSiglas.push(it.ufSigla);
        if (it.ufNome) ufNomes.push(it.ufNome);
      }
    }
    if (Array.isArray(bundle.involvedUFIds)) {
      for (let i = 0; i < bundle.involvedUFIds.length; i++) {
        const uid = String(bundle.involvedUFIds[i]);
        if (uid && !seen.has(uid)) {
          seen.add(uid);
          ufIds.push(uid);
        }
      }
    }
    return { ufIds, ufSiglas, ufNomes, isMultiUF: ufIds.length > 1 };
  }

  /** Constrói modelo coroplético automaticamente a partir de config.choropleth / bundle. */
  function resolveChoroplethModel(params, theme) {
    if (params.choroplethModel && params.choroplethModel.enabled) {
      return params.choroplethModel;
    }
    const cb = getCB();
    const choroApi = cb.choropleth;
    const cfgChoro = params.config && params.config.choropleth;
    if (!choroApi || !cfgChoro || !cfgChoro.enabled) return null;

    let valuesById = cfgChoro.valuesById;
    let autoLabel = cfgChoro.label || '';
    let autoUnit = cfgChoro.unit || '';

    // Fallback para dados do Censo em lote no bundle caso valuesById ainda não tenha sido copiado
    const bulk = (params.bundle && (params.bundle.ufCensoBulk || params.bundle.censoBulk)) || null;
    if ((!valuesById || Object.keys(valuesById).length === 0) && bulk) {
      if (cfgChoro.source === 'ibge-dens' && bulk.densById) {
        valuesById = bulk.densById;
        if (!autoLabel) autoLabel = 'Densidade Demográfica';
        if (!autoUnit) autoUnit = 'hab./km²';
      } else if (cfgChoro.source === 'ibge-area' && bulk.areaById) {
        valuesById = bulk.areaById;
        if (!autoLabel) autoLabel = 'Área Territorial';
        if (!autoUnit) autoUnit = 'km²';
      } else if (bulk.popById) {
        valuesById = bulk.popById;
        if (!autoLabel) autoLabel = 'População Residente (2022)';
        if (!autoUnit) autoUnit = 'hab.';
      }
    }

    if (!valuesById || (valuesById instanceof Map ? valuesById.size === 0 : Object.keys(valuesById).length === 0)) {
      return null;
    }

    const model = choroApi.buildChoroplethModel(valuesById, {
      method: cfgChoro.method || 'jenks',
      numClasses: cfgChoro.numClasses !== undefined ? cfgChoro.numClasses : 5,
      rampId: cfgChoro.rampId || 'ylorrd',
      label: autoLabel,
      unit: autoUnit,
      noDataColor: (theme && theme.munOtherFill) || '#E2E8F0',
    });

    return model && model.classes && model.classes.length > 0 ? model : null;
  }

  /** Renderiza texto multi-linha (quebrado por wrapLabelText) centralizado em (cx, cy). */
  function renderMultiLineLabel(cx, cy, lines, opts, esc) {
    if (!isFinite(cx) || !isFinite(cy) || !Array.isArray(lines) || !lines.length) return '';
    const fs = safeNum(opts.fontSize, 9);
    const lineH = fs * 1.16;
    const totalH = (lines.length - 1) * lineH;
    const startY = cy - totalH / 2 + fs * 0.34;
    const extraAttrs =
      (opts.fontStyle ? ` font-style="${esc(opts.fontStyle)}"` : '') +
      (opts.letterSpacing ? ` letter-spacing="${esc(opts.letterSpacing)}"` : '') +
      (opts.opacity !== undefined ? ` opacity="${opts.opacity}"` : '');

    if (lines.length === 1) {
      return `<text x="${cx.toFixed(1)}" y="${startY.toFixed(1)}" text-anchor="middle" font-family="${esc(opts.fontFamily)}" font-size="${fs}" font-weight="${opts.fontWeight || '400'}" fill="${esc(opts.fill)}" stroke="${esc(opts.halo)}" stroke-width="${safeNum(opts.haloWidth, 2.5)}" paint-order="stroke" stroke-linejoin="round"${extraAttrs}>${esc(lines[0])}</text>`;
    }

    let s = `<text x="${cx.toFixed(1)}" y="${startY.toFixed(1)}" text-anchor="middle" font-family="${esc(opts.fontFamily)}" font-size="${fs}" font-weight="${opts.fontWeight || '400'}" fill="${esc(opts.fill)}" stroke="${esc(opts.halo)}" stroke-width="${safeNum(opts.haloWidth, 2.5)}" paint-order="stroke" stroke-linejoin="round"${extraAttrs}>`;
    for (let i = 0; i < lines.length; i++) {
      const dy = i === 0 ? '0' : lineH.toFixed(1);
      s += `<tspan x="${cx.toFixed(1)}" dy="${dy}">${esc(lines[i])}</tspan>`;
    }
    s += `</text>`;
    return s;
  }

  /** Extrai todas as posições [lon, lat] de geometrias pontuais de uma camada customizada. */
  function collectLayerPoints(geojson, out) {
    const res = out || [];
    if (!geojson || typeof geojson !== 'object') return res;
    if (geojson.type === 'FeatureCollection' && Array.isArray(geojson.features)) {
      for (let i = 0; i < geojson.features.length; i++) {
        collectLayerPoints(geojson.features[i], res);
      }
    } else if (geojson.type === 'Feature') {
      collectLayerPoints(geojson.geometry, res);
    } else if (geojson.type === 'GeometryCollection' && Array.isArray(geojson.geometries)) {
      for (let i = 0; i < geojson.geometries.length; i++) {
        collectLayerPoints(geojson.geometries[i], res);
      }
    } else if (geojson.type === 'Point' && Array.isArray(geojson.coordinates)) {
      res.push(geojson.coordinates);
    } else if (geojson.type === 'MultiPoint' && Array.isArray(geojson.coordinates)) {
      for (let i = 0; i < geojson.coordinates.length; i++) {
        if (Array.isArray(geojson.coordinates[i])) res.push(geojson.coordinates[i]);
      }
    }
    return res;
  }

  /** Separa geometrias poligonais e lineares de uma camada customizada para estilização fiel. */
  function splitLayerGeometries(geojson) {
    const polyGeoms = [];
    const lineGeoms = [];
    const points = [];

    const visit = (g) => {
      if (!g || typeof g !== 'object') return;
      if (g.type === 'FeatureCollection' && Array.isArray(g.features)) {
        for (let i = 0; i < g.features.length; i++) visit(g.features[i]);
      } else if (g.type === 'Feature') {
        visit(g.geometry);
      } else if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) {
        for (let i = 0; i < g.geometries.length; i++) visit(g.geometries[i]);
      } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        polyGeoms.push({ type: 'Feature', properties: {}, geometry: g });
      } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
        lineGeoms.push({ type: 'Feature', properties: {}, geometry: g });
      } else if (g.type === 'Point' || g.type === 'MultiPoint') {
        collectLayerPoints(g, points);
      }
    };
    visit(geojson);
    return { polyGeoms, lineGeoms, points };
  }

  /** Renderiza camadas vetoriais customizadas (GeoJSON / KML / GPX / WKT) do usuário. */
  function renderCustomVectorLayers(customLayers, pr, rect, simplifyTol, geo, esc) {
    if (!Array.isArray(customLayers) || !customLayers.length) return '';
    const { x, y, w, h } = rect;
    let out = '';

    for (let i = 0; i < customLayers.length; i++) {
      const lyr = customLayers[i];
      if (!lyr || lyr.visible === false || !lyr.geojson) continue;
      const st = lyr.style || {};
      const fill = st.fill || '#059669';
      const fillOpacity = clamp(safeNum(st.fillOpacity, 0.28), 0, 1);
      const stroke = st.stroke || '#047857';
      const strokeWidth = clamp(safeNum(st.strokeWidth, 1.3), 0.2, 8);
      const strokeOpacity = clamp(safeNum(st.strokeOpacity, 0.9), 0, 1);
      const dashAttr = st.dash ? ` stroke-dasharray="${esc(st.dash)}"` : '';
      const ptRadius = clamp(safeNum(st.pointRadius, 4.2), 1.5, 14);

      const { polyGeoms, lineGeoms, points } = splitLayerGeometries(lyr.geojson);
      let layerSvg = '';

      if (polyGeoms.length) {
        const dPoly = geo.geoToPath({ type: 'FeatureCollection', features: polyGeoms }, pr.proj, 2, simplifyTol, rect);
        if (dPoly) {
          layerSvg += `<path d="${dPoly}" fill="${esc(fill)}" fill-opacity="${fillOpacity}" stroke="${esc(stroke)}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}" stroke-linejoin="round"${dashAttr}/>`;
        }
      }

      if (lineGeoms.length) {
        const dLine = geo.geoToPath({ type: 'FeatureCollection', features: lineGeoms }, pr.proj, 2, simplifyTol, rect);
        if (dLine) {
          layerSvg += `<path d="${dLine}" fill="none" stroke="${esc(stroke)}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`;
        }
      }

      if (points.length) {
        for (let pIdx = 0; pIdx < points.length; pIdx++) {
          const coord = points[pIdx];
          if (!coord || !isFinite(coord[0]) || !isFinite(coord[1])) continue;
          const pt = pr.proj(coord);
          if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
          if (pt[0] < x - 12 || pt[0] > x + w + 12 || pt[1] < y - 12 || pt[1] > y + h + 12) continue;
          layerSvg += `<circle cx="${pt[0].toFixed(2)}" cy="${pt[1].toFixed(2)}" r="${ptRadius.toFixed(2)}" fill="${esc(fill)}" fill-opacity="${fillOpacity}" stroke="${esc(stroke)}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}"/>`;
        }
      }

      if (layerSvg) {
        out += `<g data-custom-layer="${esc(lyr.id || String(i))}" data-layer-name="${esc(lyr.name || '')}">${layerSvg}</g>`;
      }
    }

    return out;
  }

  function normalizeArtStyle(raw) {
    const v = String(raw || 'relevo').toLowerCase();
    return ['nenhum', 'relevo', 'aquarela', 'gravura', 'neon', 'vitral'].includes(v) ? v : 'relevo';
  }

  function renderBasemapTexture(style, x, y, w, h, imageDataUrl) {
    const mode = String(style || 'classico');
    if (mode === 'personalizado') {
      const safeImage = /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(String(imageDataUrl || '')) ? String(imageDataUrl) : '';
      if (safeImage) {
        return `<image href="${safeImage}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" opacity="0.68"/>`;
      }
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-paper-fiber)" opacity="0.46"/>`;
    }
    if (mode === 'papel-antigo') {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-paper-fiber)" opacity="0.82"/>`;
    }
    if (mode === 'satelite-abstrato') {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-satellite-mosaic)" opacity="0.72"/>`;
    }
    if (mode === 'urbano-noturno') {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-night-grid)" opacity="0.72"/>`;
    }
    if (mode === 'oceano-profundo') {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-art-contour)" opacity="0.20"/>`;
    }
    if (mode === 'minimal-claro') {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-paper-fiber)" opacity="0.24"/>`;
    }
    return '';
  }

  function renderStudyArtPrelude(studyPath, artStyle, shadowIntensity, accent, theme, esc) {
    if (!studyPath) return '';
    const shadow = clamp(safeNum(shadowIntensity, 0.28), 0, 1);
    let out = '';
    if (shadow > 0.01 && artStyle !== 'nenhum') {
      out += `<path d="${studyPath}" fill="#000000" opacity="${(shadow * 0.72).toFixed(3)}" filter="url(#flt-art-study-shadow)"/>`;
    }
    if (artStyle === 'aquarela') {
      out += `<path d="${studyPath}" fill="none" stroke="${esc(accent)}" stroke-width="15" stroke-linejoin="round" opacity="0.18" filter="url(#flt-art-watercolor)"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="${esc(accent)}" stroke-width="8" stroke-linejoin="round" opacity="0.22" filter="url(#flt-art-watercolor)"/>`;
    } else if (artStyle === 'neon') {
      out += `<path d="${studyPath}" fill="${esc(accent)}" fill-opacity="0.12" filter="url(#flt-art-neon)"/>`;
    } else if (artStyle === 'vitral') {
      out += `<path d="${studyPath}" fill="none" stroke="${esc(theme.labelHalo || '#FFFFFF')}" stroke-width="7" stroke-linejoin="round" opacity="0.55"/>`;
    }
    return out;
  }

  function renderStudyArtOverlay(studyPath, artStyle, accent, theme, esc) {
    if (!studyPath || artStyle === 'nenhum') return '';
    let out = '';
    if (artStyle === 'relevo') {
      out += `<path d="${studyPath}" fill="url(#pat-art-contour)" opacity="0.62"/>`;
      out += `<path d="${studyPath}" fill="url(#grad-art-sheen)" opacity="0.40"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="#FFFFFF" stroke-width="3.8" stroke-linejoin="round" opacity="0.16"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="#000000" stroke-width="5.5" stroke-linejoin="round" opacity="0.10"/>`;
    } else if (artStyle === 'aquarela') {
      out += `<path d="${studyPath}" fill="url(#pat-paper-fiber)" opacity="0.72"/>`;
      out += `<path d="${studyPath}" fill="url(#grad-art-sheen)" opacity="0.22"/>`;
    } else if (artStyle === 'gravura') {
      out += `<path d="${studyPath}" fill="url(#pat-crosshatch)" opacity="0.20"/>`;
      out += `<path d="${studyPath}" fill="url(#pat-art-contour)" opacity="0.34"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="#000000" stroke-width="0.65" stroke-dasharray="1.2 2.2" opacity="0.35"/>`;
    } else if (artStyle === 'neon') {
      out += `<path d="${studyPath}" fill="url(#pat-night-grid)" opacity="0.28"/>`;
      out += `<path d="${studyPath}" fill="url(#grad-art-sheen)" opacity="0.34"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round" opacity="0.72"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="${esc(accent)}" stroke-width="4.2" stroke-linejoin="round" opacity="0.62" filter="url(#flt-art-neon)"/>`;
    } else if (artStyle === 'vitral') {
      out += `<path d="${studyPath}" fill="url(#grad-art-sheen)" opacity="0.40"/>`;
      out += `<path d="${studyPath}" fill="url(#pat-art-contour)" opacity="0.18"/>`;
      out += `<path d="${studyPath}" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round" opacity="0.38"/>`;
    }
    return out;
  }


  /** Renderiza o Quadro Cartográfico Principal com hierarquia completa de camadas nomeadas. */
  function renderMainMap(opts) {
    const cb = getCB();
    const { geo, elements, projections, plugins } = cb;
    const {
      esc,
      resolveStudyFill,
      renderFrameAndGraticule,
      renderCompass,
      renderScaleBar,
      renderPointSymbol,
    } = elements;

    const {
      rect,
      bundle,
      catalogById,
      theme,
      dict,
      lang = 'pt',
      config = {},
      choroplethModel = null,
    } = opts;
    const { x, y, w, h } = rect;
    const simplifyTol = config._fastPreview ? 1.1 : 0.22;
    const projId = normalizeProjectionId(config.projectionId);
    const artStyle = normalizeArtStyle(config.artStyle);
    const basemapStyle = String(config.basemapStyle || 'classico');
    const shadowIntensity = clamp(safeNum(config.shadowIntensity, 0.28), 0, 1);

    // 1. Cálculo de enquadramento inteligente da área de estudo
    const studyFeatures = Array.isArray(bundle.studyFeatures) ? bundle.studyFeatures : [];
    const studyBBox = geo.unionBBoxes(studyFeatures.map((f) => geo.smartBBox(f)));
    const pr = geo.createProjection(studyBBox, rect, {
      projectionId: projId,
      margin: config.mapMargin !== undefined ? config.mapMargin : 0.18,
      zoom: config.mapZoom || 1,
      panLon: config.panLon || 0,
      panLat: config.panLat || 0,
      fixedScaleDenom: config.fixedScaleDenom || 0,
    });

    const extBox = [pr.extent.lonMin, pr.extent.latMin, pr.extent.lonMax, pr.extent.latMax];

    // 2. Topologia em cache (zero recomputação em pan/zoom/edições)
    const topo = ensureBundleTopology(bundle, geo);
    const directNeighbors = topo.directNeighbors || [];
    const otherFeatures = topo.otherFeatures || [];

    const directNeighborNames = [];
    for (let i = 0; i < directNeighbors.length; i++) {
      const nf = directNeighbors[i];
      const code = getFeatureCode(nf, i);
      const cat = lookupCatalog(catalogById, code);
      if (cat) {
        directNeighborNames.push(`${cat.nome} (${cat.ufSigla})`);
      } else if (nf.properties && nf.properties.nome) {
        directNeighborNames.push(String(nf.properties.nome));
      }
    }
    directNeighborNames.sort((a, b) => a.localeCompare(b, 'pt-BR'));

    // 3. Filtra países sul-americanos, UFs (priorizando malhaEstado de precisão máxima) e municípios visíveis
    const saGeo = root.CARTO_SA_GEOJSON;
    const visibleCountries = ((saGeo && saGeo.features) || []).filter(
      (f) => f && f.properties && f.properties.iso !== 'BRA' && geo.bboxesIntersect(extBox, geo.rawBBox(f), 0.08)
    );

    const highResUFIds = new Set();
    const highResStateFeats = [];
    const pushStateMesh = (ufId, mesh) => {
      if (!mesh) return;
      if (ufId) highResUFIds.add(String(ufId));
      if (mesh.type === 'FeatureCollection' && Array.isArray(mesh.features)) {
        for (let k = 0; k < mesh.features.length; k++) {
          const f = mesh.features[k];
          if (f && geo.bboxesIntersect(extBox, geo.rawBBox(f), 0.08)) highResStateFeats.push(f);
        }
      } else if (mesh.type === 'Feature') {
        if (geo.bboxesIntersect(extBox, geo.rawBBox(mesh), 0.08)) highResStateFeats.push(mesh);
      }
    };

    const invMeshes =
      Array.isArray(bundle.involvedUFMeshes) && bundle.involvedUFMeshes.length
        ? bundle.involvedUFMeshes
        : bundle.malhaEstado
          ? [{ ufId: String((bundle.primaryItem && bundle.primaryItem.ufId) || ''), malhaEstado: bundle.malhaEstado }]
          : [];
    for (let i = 0; i < invMeshes.length; i++) {
      if (invMeshes[i]) pushStateMesh(invMeshes[i].ufId, invMeshes[i].malhaEstado);
    }
    const borderMeshes = Array.isArray(bundle.borderUFMeshes) ? bundle.borderUFMeshes : [];
    for (let i = 0; i < borderMeshes.length; i++) {
      if (borderMeshes[i]) pushStateMesh(borderMeshes[i].ufId, borderMeshes[i].malhaEstado);
    }

    const visibleUFs = ((bundle.malhaBrasilUFs && bundle.malhaBrasilUFs.features) || []).filter(
      (f) => geo.bboxesIntersect(extBox, geo.rawBBox(f), 0.08)
    );
    const distantVisibleUFs = visibleUFs.filter((f) => !highResUFIds.has(getFeatureCode(f)));
    const preciseBrazilUFs = [...distantVisibleUFs, ...highResStateFeats];

    const visibleOtherMuns = otherFeatures.filter((f) =>
      geo.bboxesIntersect(extBox, geo.rawBBox(f), 0.03)
    );

    // 4. Detecção geométrica real de oceano no viewport (grade 6x6 usando malhas de alta precisão)
    const landFeatures = [...preciseBrazilUFs, ...visibleCountries];
    const hasOceanInView = landFeatures.length
      ? geo.detectOceanInViewport(pr, landFeatures, rect)
      : false;

    // 5. Sistema anticolisão de rótulos (reserva moldura, rosa dos ventos e escala)
    const labelPlacer = geo.createLabelPlacer(
      [
        // Reserva canto superior direito (Rosa dos Ventos + convergência)
        { x0: x + w - 82, y0: y + 4, x1: x + w - 2, y1: y + (pr.isCurved ? 94 : 78) },
        // Reserva canto inferior esquerdo (Barra de Escala + escala numérica)
        { x0: x + 4, y0: y + h - 72, x1: x + 240, y1: y + h - 2 },
      ],
      { x0: x + 12, y0: y + 12, x1: x + w - 12, y1: y + h - 12 }
    );

    const labeledMunIds = new Set();
    const hookCtx = {
      rect,
      pr,
      bundle,
      theme,
      dict,
      lang,
      config,
      geo,
      projections,
      elements,
      labelPlacer,
      labeledMunIds,
      choroplethModel,
    };

    const hasChoro = Boolean(choroplethModel && choroplethModel.enabled);
    const studyColl = { type: 'FeatureCollection', features: studyFeatures };
    const studyStyle = resolveStudyFill(config.patternMode, config.accentColor);

    let s = `<g id="layer-main-map">`;
    if (shadowIntensity > 0.01 && artStyle !== 'nenhum') {
      s += `<rect x="${x + 2}" y="${y + 3}" width="${w}" height="${h}" rx="2" fill="#000000" opacity="${(shadowIntensity * 0.24).toFixed(3)}" filter="url(#flt-card-shadow)"/>`;
    }
    s += `<clipPath id="clip-main-map"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`;
    s += `<g id="main-map-viewport" clip-path="url(#clip-main-map)"><g id="main-map-pan-layer">`;

    // Camada 1: Oceano & Batimetria Costeira Suave (2 etapas usando contorno de alta precisão)
    s += `<g id="layer-ocean">`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(theme.mapBg)}"/>`;
    s += renderBasemapTexture(basemapStyle, x, y, w, h, config.basemapImage);
    const oceanTextureOpacity = basemapStyle === 'minimal-claro' ? 0.16 : basemapStyle === 'urbano-noturno' || basemapStyle === 'oceano-profundo' ? 0.34 : 0.30;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#pat-ocean-waves)" opacity="${oceanTextureOpacity}"/>`;
    if (config.showCoastalBathymetry !== false && hasOceanInView) {
      const coastFeats = [];
      if (visibleCountries.length) coastFeats.push(...visibleCountries);
      if (preciseBrazilUFs.length) coastFeats.push(...preciseBrazilUFs);
      else if (bundle.malhaBrasil) coastFeats.push(bundle.malhaBrasil);
      if (coastFeats.length) {
        const dCoast = geo.geoToPath(
          { type: 'FeatureCollection', features: coastFeats },
          pr.proj,
          1,
          Math.max(simplifyTol, 0.55),
          rect
        );
        if (dCoast) {
          const halo2 = theme.coastHalo2 || theme.oceanStroke || theme.mapBg;
          const halo1 = theme.coastHalo1 || theme.oceanStroke || theme.mapBg;
          s += `<path d="${dCoast}" fill="none" stroke="${esc(halo2)}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round" opacity="0.58"/>`;
          s += `<path d="${dCoast}" fill="none" stroke="${esc(halo1)}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity="0.78"/>`;
        }
      }
    }
    s += `</g>`;

    // Camada 2: Países vizinhos (América do Sul)
    let dSA = '';
    s += `<g id="layer-countries">`;
    if (visibleCountries.length) {
      const saColl = { type: 'FeatureCollection', features: visibleCountries };
      dSA = geo.geoToPath(saColl, pr.proj, 2, simplifyTol, rect);
      if (dSA) {
        s += `<path d="${dSA}" fill="${esc(theme.countryFill)}" stroke="${esc(theme.countryFill)}" stroke-width="1.2" stroke-linejoin="round"/>`;
        s += `<path d="${dSA}" fill="none" stroke="${esc(theme.countryStroke)}" stroke-width="0.75" stroke-dasharray="4 2" opacity="0.75"/>`;
      }
    }
    s += `</g>`;

    // Camada 3: Unidades da Federação de contexto (alta precisão mascara sobreposições 1:50m)
    s += `<g id="layer-uf-context">`;
    let dPreciseUFs = '';
    if (preciseBrazilUFs.length) {
      const ufColl = { type: 'FeatureCollection', features: preciseBrazilUFs };
      dPreciseUFs = geo.geoToPath(ufColl, pr.proj, 2, simplifyTol, rect);
      if (dPreciseUFs) {
        s += `<path d="${dPreciseUFs}" fill="${esc(theme.ufContextFill)}" stroke="${esc(theme.ufContextStroke)}" stroke-width="0.7" stroke-linejoin="round"/>`;
      }
    }
    s += `</g>`;

    // Camada 4: Coroplético Temático OU Malha de Municípios Vizinhos
    if (hasChoro) {
      s += `<g id="layer-choropleth">`;
      const allMuns = Array.isArray(bundle.allStateMunicipios) ? bundle.allStateMunicipios : [];
      const renderedStudyCodes = new Set();
      for (let i = 0; i < studyFeatures.length; i++) {
        const c = getFeatureCode(studyFeatures[i], i);
        if (c) renderedStudyCodes.add(c);
      }

      // Agrupa por cor para reduzir o número de nós <path> no SVG final
      const pathsByColor = new Map();
      const pushByColor = (feat) => {
        if (!geo.bboxesIntersect(extBox, geo.rawBBox(feat), 0.03)) return;
        const code = getFeatureCode(feat);
        const col = choroplethModel.getColor(code);
        const d = geo.geoToPath(feat, pr.proj, 2, simplifyTol, rect);
        if (!d) return;
        if (!pathsByColor.has(col)) pathsByColor.set(col, []);
        pathsByColor.get(col).push(d);
      };

      for (let i = 0; i < allMuns.length; i++) {
        const code = getFeatureCode(allMuns[i]);
        if (code && renderedStudyCodes.has(code)) continue;
        pushByColor(allMuns[i]);
      }
      for (let i = 0; i < studyFeatures.length; i++) {
        pushByColor(studyFeatures[i]);
      }

      for (const [col, dList] of pathsByColor.entries()) {
        s += `<path d="${dList.join('')}" fill="${esc(col)}" stroke="${esc(theme.munOtherStroke)}" stroke-width="0.55" stroke-linejoin="round"/>`;
      }
      s += `</g>`;
    } else {
      s += `<g id="layer-neighbors">`;
      if (config.showNeighbors !== false) {
        if (visibleOtherMuns.length) {
          const dOther = geo.geoToPath({ type: 'FeatureCollection', features: visibleOtherMuns }, pr.proj, 2, simplifyTol, rect);
          if (dOther) {
            s += `<path d="${dOther}" fill="${esc(theme.munOtherFill)}" stroke="${esc(theme.munOtherStroke)}" stroke-width="0.55"/>`;
          }
        }
        if (directNeighbors.length) {
          const dNeigh = geo.geoToPath({ type: 'FeatureCollection', features: directNeighbors }, pr.proj, 2, simplifyTol, rect);
          if (dNeigh) {
            const neighFill = theme.id === 'pb-hachurado' ? 'url(#pat-neighbor-dots)' : theme.munNeighborFill;
            s += `<path d="${dNeigh}" fill="${esc(neighFill)}" stroke="${esc(theme.munNeighborStroke)}" stroke-width="0.8"/>`;
          }
        }
      } else {
        const meshes =
          Array.isArray(bundle.involvedUFMeshes) && bundle.involvedUFMeshes.length
            ? bundle.involvedUFMeshes
            : bundle.malhaEstado
              ? [{ malhaEstado: bundle.malhaEstado }]
              : [];
        for (let i = 0; i < meshes.length; i++) {
          if (!meshes[i] || !meshes[i].malhaEstado) continue;
          const dEst = geo.geoToPath(meshes[i].malhaEstado, pr.proj, 2, simplifyTol, rect);
          if (dEst) {
            s += `<path d="${dEst}" fill="${esc(theme.munOtherFill)}" stroke="none"/>`;
          }
        }
      }
      s += `</g>`;
    }

    // Camada 5: Limites estaduais de precisão máxima, linha costeira e fronteira internacional mascarada
    s += `<g id="layer-borders">`;
    if (dPreciseUFs) {
      s += `<path d="${dPreciseUFs}" fill="none" stroke="${esc(theme.stateBorder)}" stroke-width="1.35" stroke-linejoin="round"/>`;
    }
    if (hasOceanInView && dPreciseUFs) {
      s += `<path d="${dPreciseUFs}" fill="none" stroke="${esc(theme.oceanStroke || theme.stateBorder)}" stroke-width="0.85" stroke-linejoin="round" opacity="0.55"/>`;
    }
    // Fronteira internacional (traço-ponto oficial ABNT) traçada sobre a malha IBGE de precisão máxima apenas no corredor limítrofe a países vizinhos
    if (visibleCountries.length && dSA && dPreciseUFs) {
      s += `<mask id="mask-intl-frontier"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="black"/><path d="${dSA}" fill="none" stroke="white" stroke-width="34" stroke-linejoin="round" stroke-linecap="round"/></mask>`;
      s += `<path d="${dPreciseUFs}" fill="none" stroke="${esc(theme.nationalBorder)}" stroke-width="2.1" stroke-dasharray="7 2.4 1.6 2.4" stroke-linejoin="round" stroke-linecap="round" mask="url(#mask-intl-frontier)"/>`;
    }
    s += `</g>`;

    // Camada 6: Plugin hook beforeStudyLayer
    if (plugins && typeof plugins.runSvgHook === 'function') {
      const beforeHook = plugins.runSvgHook('beforeStudyLayer', hookCtx);
      if (beforeHook) s += beforeHook;
    }

    // Camada 7: Área de estudo selecionada
    s += `<g id="layer-study-area">`;
    const studyPath = geo.geoToPath(studyColl, pr.proj, 2, simplifyTol, rect);
    if (studyPath) {
      s += renderStudyArtPrelude(studyPath, artStyle, shadowIntensity, config.accentColor || theme.defaultAccent, theme, esc);
      if (hasChoro) {
        // Preserva o preenchimento coroplético interno com contorno enfático de destaque
        s += `<path d="${studyPath}" fill="none" stroke="${esc(theme.labelHalo)}" stroke-width="3.2" stroke-linejoin="round" opacity="0.72"/>`;
        s += `<path d="${studyPath}" fill="none" stroke="${esc(theme.studyStroke)}" stroke-width="1.85" stroke-linejoin="round"/>`;
      } else {
        if (theme.glow) {
          s += `<path d="${studyPath}" fill="${esc(config.accentColor)}" fill-opacity="0.35" filter="url(#flt-study-glow)"/>`;
        }
        const watercolorAttr = artStyle === 'aquarela' ? ' filter="url(#flt-art-watercolor)"' : '';
        const depthAttr = artStyle === 'relevo' ? ' filter="url(#flt-art-inner-depth)"' : '';
        let studyOpacity = studyStyle.opacity;
        if (config.patternMode === 'solid' || !config.patternMode) {
          if (artStyle === 'neon') studyOpacity = '0.68';
          else if (artStyle === 'vitral') studyOpacity = '0.76';
          else if (artStyle === 'aquarela') studyOpacity = '0.78';
        }
        s += `<path d="${studyPath}" fill="${esc(studyStyle.fill)}" fill-opacity="${esc(studyOpacity)}" stroke="${esc(theme.studyStroke)}" stroke-width="1.35" stroke-linejoin="round"${watercolorAttr}${depthAttr}/>`;
      }
      s += renderStudyArtOverlay(studyPath, artStyle, config.accentColor || theme.defaultAccent, theme, esc);
    }
    s += `</g>`;

    // Camada 8: Camadas vetoriais customizadas do usuário (GeoJSON / KML / GPX / WKT)
    s += `<g id="layer-custom-vectors">`;
    if (Array.isArray(config.customLayers) && config.customLayers.length) {
      s += renderCustomVectorLayers(config.customLayers, pr, rect, simplifyTol, geo, esc);
    }
    s += `</g>`;

    if (artStyle !== 'nenhum') {
      const vignetteOpacity = artStyle === 'neon' ? 0.34 : basemapStyle === 'urbano-noturno' ? 0.28 : 0.18;
      s += `<g id="layer-artistic-vignette" pointer-events="none"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#grad-map-vignette)" opacity="${vignetteOpacity}"/></g>`;
    }

    // Camada 9: Gratícula / Grade de coordenadas interna
    const frameParts = renderFrameAndGraticule({
      x,
      y,
      w,
      h,
      pr,
      theme,
      frameStyle: config.frameStyle || 'zebra',
      showGraticule: config.showGraticule !== false,
      coordMode: config.coordMode || 'dms',
      lang,
      labelSides: config.coordSides || 'all',
      fontSize: 8.7,
    });
    s += `<g id="layer-graticule">${frameParts.interior}</g>`;

    // Camada 10: Plugin hook afterStudyLayer (ex.: Capitais estaduais ★)
    if (plugins && typeof plugins.runSvgHook === 'function') {
      const afterHook = plugins.runSvgHook('afterStudyLayer', hookCtx);
      if (afterHook) s += afterHook;
    }

    // Camada 11: Pontos amostrais / coleta personalizados (alta prioridade)
    s += `<g id="layer-sampling-points">`;
    const pts = Array.isArray(config.samplingPoints) ? config.samplingPoints : [];
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (!pt || !isFinite(pt.lon) || !isFinite(pt.lat)) continue;
      const projPt = pr.proj([pt.lon, pt.lat]);
      if (!projPt || !isFinite(projPt[0]) || !isFinite(projPt[1])) continue;
      const [px, py] = projPt;
      if (px < x - 5 || px > x + w + 5 || py < y - 5 || py > y + h + 5) continue;

      s += renderPointSymbol(px, py, pt.shape || 'circle', pt.color || '#F59E0B', theme.labelHalo, 5.2);
      labelPlacer.reserve(px - 8, py - 8, px + 8, py + 8);

      if (pt.name) {
        const ptLines = geo.wrapLabelText(pt.name, 20);
        const placed = labelPlacer.tryPlaceSmart(px, py - 10, ptLines, 9.2, {
          pad: 2,
          maxRadius: 24,
          leaderThreshold: 14,
        });
        const lx = placed ? placed.x : px;
        const ly = placed ? placed.y : py - 10;
        if (placed && placed.usedLeader) {
          s += `<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${lx.toFixed(1)}" y2="${ly.toFixed(1)}" stroke="${esc(theme.textMuted)}" stroke-width="0.7" stroke-dasharray="2 1.5" opacity="0.8"/>`;
        }
        s += renderMultiLineLabel(
          lx,
          ly,
          ptLines,
          {
            fontFamily: theme.fontHeading,
            fontSize: 9.2,
            fontWeight: '700',
            fill: theme.textPrimary,
            halo: theme.labelHalo,
            haloWidth: 2.8,
          },
          esc
        );
      }
    }
    s += `</g>`;

    // Camada 12: Rótulos Inteligentes (Área de estudo, Vizinhos ordenados por área e Países SA)
    s += `<g id="layer-labels">`;

    // 12a. Rótulos da Área de Estudo (Polylabel em cache + quebra multi-linha)
    if (config.showStudyLabels !== false && studyFeatures.length) {
      const sortedStudy =
        studyFeatures.length > 4
          ? studyFeatures
              .map((sf, idx) => ({ sf, idx, area: geo.geodesicMetrics(sf).areaKm2 }))
              .sort((a, b) => b.area - a.area)
          : studyFeatures.map((sf, idx) => ({ sf, idx, area: 0 }));

      const maxStudyLabels = studyFeatures.length > 60 ? 12 : studyFeatures.length > 25 ? 16 : studyFeatures.length;
      const fSize = studyFeatures.length > 25 ? 8.1 : studyFeatures.length > 10 ? 8.8 : studyFeatures.length > 3 ? 10.0 : 11.8;
      const wrapChars = studyFeatures.length > 3 ? 13 : 16;

      for (let i = 0; i < Math.min(sortedStudy.length, maxStudyLabels); i++) {
        const { sf, idx } = sortedStudy[i];
        const code = getFeatureCode(sf, idx);
        const vc = (topo.studyCenters && topo.studyCenters[code]) || geo.visualCenter(sf);
        const projPt = pr.proj(vc);
        if (!projPt || !isFinite(projPt[0]) || !isFinite(projPt[1])) continue;
        const [cx, cy] = projPt;
        if (cx < x + 12 || cx > x + w - 12 || cy < y + 12 || cy > y + h - 12) continue;

        const mName =
          (sf.properties && sf.properties.nome) ||
          (bundle.primaryItem && bundle.primaryItem.nome) ||
          '';
        if (!mName) continue;
        const lines = geo.wrapLabelText(mName, wrapChars);

        if (studyFeatures.length === 1) {
          // Município único: sempre exibe no centro visual Polylabel e reserva caixa
          const placed = labelPlacer.tryPlaceAt(cx, cy, lines, fSize, 3.5);
          if (!placed) {
            const halfW = Math.max(...lines.map((l) => l.length)) * fSize * 0.32 + 4;
            const halfH = lines.length * fSize * 0.65 + 4;
            labelPlacer.reserve(cx - halfW, cy - halfH, cx + halfW, cy + halfH);
          }
          s += renderMultiLineLabel(
            cx,
            cy,
            lines,
            {
              fontFamily: theme.fontHeading,
              fontSize: fSize,
              fontWeight: '700',
              fill: theme.textPrimary,
              halo: theme.labelHalo,
              haloWidth: 3.2,
            },
            esc
          );
        } else {
          const placed = labelPlacer.tryPlaceSmart(cx, cy, lines, fSize, {
            pad: 2.5,
            maxRadius: 24,
            leaderThreshold: 12,
          });
          if (placed) {
            if (placed.usedLeader) {
              s += `<line x1="${placed.anchorX.toFixed(1)}" y1="${placed.anchorY.toFixed(1)}" x2="${placed.x.toFixed(1)}" y2="${placed.y.toFixed(1)}" stroke="${esc(theme.textPrimary)}" stroke-width="0.7" stroke-dasharray="2 1.5" opacity="0.65"/>`;
            }
            s += renderMultiLineLabel(
              placed.x,
              placed.y,
              placed.lines,
              {
                fontFamily: theme.fontHeading,
                fontSize: fSize,
                fontWeight: '700',
                fill: theme.textPrimary,
                halo: theme.labelHalo,
                haloWidth: 3.0,
              },
              esc
            );
          }
        }
      }
    }

    // 12b. Rótulos dos municípios limítrofes (ordenados por área visível decrescente + 9 candidatos radiais + linha de chamada)
    if (config.showNeighbors !== false && config.showNeighborLabels !== false && directNeighbors.length) {
      const rankedNeighbors = [];
      for (let i = 0; i < directNeighbors.length; i++) {
        const nf = directNeighbors[i];
        const code = getFeatureCode(nf, i);
        if (labeledMunIds.has(code)) continue;
        const cat = lookupCatalog(catalogById, code);
        const nome = (cat && cat.nome) || (nf.properties && nf.properties.nome);
        if (!nome) continue;

        const nb = geo.rawBBox(nf);
        const ix0 = Math.max(nb[0], extBox[0]);
        const iy0 = Math.max(nb[1], extBox[1]);
        const ix1 = Math.min(nb[2], extBox[2]);
        const iy1 = Math.min(nb[3], extBox[3]);
        const visArea = ix1 > ix0 && iy1 > iy0 ? (ix1 - ix0) * (iy1 - iy0) : 0;
        if (visArea <= 0) continue;

        const vc = (topo.neighborCenters && topo.neighborCenters[code]) || geo.visualCenter(nf);
        rankedNeighbors.push({ nf, code, nome, vc, visArea });
      }
      rankedNeighbors.sort((a, b) => b.visArea - a.visArea);

      for (let i = 0; i < rankedNeighbors.length; i++) {
        const item = rankedNeighbors[i];
        const projPt = pr.proj(item.vc);
        if (!projPt || !isFinite(projPt[0]) || !isFinite(projPt[1])) continue;
        const [nx, ny] = projPt;
        if (nx < x + 16 || nx > x + w - 16 || ny < y + 14 || ny > y + h - 14) continue;

        const lines = geo.wrapLabelText(item.nome, 14);
        const placed = labelPlacer.tryPlaceSmart(nx, ny, lines, 8.4, {
          pad: 2.5,
          maxRadius: 34,
          leaderThreshold: 12,
        });
        if (placed) {
          if (placed.usedLeader) {
            s += `<line x1="${placed.anchorX.toFixed(1)}" y1="${placed.anchorY.toFixed(1)}" x2="${placed.x.toFixed(1)}" y2="${placed.y.toFixed(1)}" stroke="${esc(theme.textMuted)}" stroke-width="0.65" stroke-dasharray="2 1.5" opacity="0.72"/>`;
            s += `<circle cx="${placed.anchorX.toFixed(1)}" cy="${placed.anchorY.toFixed(1)}" r="1.35" fill="${esc(theme.textMuted)}" opacity="0.78"/>`;
          }
          s += renderMultiLineLabel(
            placed.x,
            placed.y,
            placed.lines,
            {
              fontFamily: theme.fontBody,
              fontSize: 8.4,
              fontWeight: '400',
              fill: theme.textSecondary,
              halo: theme.labelHalo,
              haloWidth: 2.4,
              opacity: '0.92',
            },
            esc
          );
        }
      }
    }

    // 12c. Rótulos de Países Sul-Americanos visíveis (posicionamento rigoroso: dentro do país e estritamente fora do Brasil!)
    if (visibleCountries.length) {
      const brazilPolys = [];
      for (let b = 0; b < preciseBrazilUFs.length; b++) {
        const bf = preciseBrazilUFs[b];
        const bb = geo.rawBBox(bf);
        const polys = geo.extractPolygons(bf);
        if (polys.length) brazilPolys.push({ bb, polys });
      }
      const isInsideBrazil = (lon, lat) => {
        for (let b = 0; b < brazilPolys.length; b++) {
          const item = brazilPolys[b];
          if (lon < item.bb[0] || lon > item.bb[2] || lat < item.bb[1] || lat > item.bb[3]) continue;
          for (let p = 0; p < item.polys.length; p++) {
            if (geo.pointInPolygon([lon, lat], item.polys[p])) return true;
          }
        }
        return false;
      };
      const studyPolys = [];
      for (let stI = 0; stI < studyFeatures.length; stI++) {
        const sf = studyFeatures[stI];
        const polys = geo.extractPolygons(sf);
        if (polys.length) studyPolys.push({ bb: geo.rawBBox(sf), polys });
      }
      const isInsideStudyArea = (lon, lat) => {
        for (let stI = 0; stI < studyPolys.length; stI++) {
          const item = studyPolys[stI];
          if (lon < item.bb[0] || lon > item.bb[2] || lat < item.bb[1] || lat > item.bb[3]) continue;
          for (let p = 0; p < item.polys.length; p++) {
            if (geo.pointInPolygon([lon, lat], item.polys[p])) return true;
          }
        }
        return false;
      };

      for (let i = 0; i < visibleCountries.length; i++) {
        const cf = visibleCountries[i];
        const cname = String((cf.properties && (cf.properties[lang] || cf.properties.pt)) || '').toUpperCase();
        if (!cname) continue;
        const cbBox = geo.rawBBox(cf);
        const ix0 = Math.max(cbBox[0], extBox[0]);
        const iy0 = Math.max(cbBox[1], extBox[1]);
        const ix1 = Math.min(cbBox[2], extBox[2]);
        const iy1 = Math.min(cbBox[3], extBox[3]);
        if (ix1 <= ix0 || iy1 <= iy0) continue;

        const cPolys = geo.extractPolygons(cf);
        let bestPt = null;
        let bestScore = -Infinity;
        const STEPS = 11;

        for (let gx = 1; gx <= STEPS; gx++) {
          const lon = ix0 + ((ix1 - ix0) * gx) / (STEPS + 1);
          for (let gy = 1; gy <= STEPS; gy++) {
            const lat = iy0 + ((iy1 - iy0) * gy) / (STEPS + 1);
            let inCountry = false;
            for (let p = 0; p < cPolys.length; p++) {
              if (geo.pointInPolygon([lon, lat], cPolys[p])) {
                inCountry = true;
                break;
              }
            }
            if (!inCountry || isInsideBrazil(lon, lat) || isInsideStudyArea(lon, lat)) continue;
            const projPt = pr.proj([lon, lat]);
            if (!projPt || !isFinite(projPt[0]) || !isFinite(projPt[1])) continue;
            const [px, py] = projPt;
            const halfW = cname.length * 3.4 + 8;
            const edgeClear = Math.min(px - x - halfW, x + w - px - halfW, py - y - 12, y + h - py - 12);
            if (edgeClear < 8) continue;
            // Garante margem de segurança fora do território brasileiro (evita texto invadir a fronteira)
            const halfH = 8;
            const probePts = [
              [px - halfW, py - halfH], [px, py - halfH], [px + halfW, py - halfH],
              [px - halfW, py], [px + halfW, py],
              [px - halfW, py + halfH], [px, py + halfH], [px + halfW, py + halfH],
            ];
            let intrudesBrazil = false;
            for (let probeI = 0; probeI < probePts.length; probeI++) {
              const geoPt = pr.inv(probePts[probeI]);
              if (geoPt && (isInsideBrazil(geoPt[0], geoPt[1]) || isInsideStudyArea(geoPt[0], geoPt[1]))) {
                intrudesBrazil = true;
                break;
              }
            }
            if (intrudesBrazil) continue;
            const centerBias = 1 - Math.hypot((gx - 4) / 4, (gy - 4) / 4) * 0.2;
            const score = edgeClear * centerBias;
            if (score > bestScore) {
              bestScore = score;
              bestPt = [px, py];
            }
          }
        }

        if (bestPt) {
          const lines = geo.wrapLabelText(cname, 16);
          // Rótulos de países não podem ser deslocados para dentro do Brasil:
          // se a posição validada colidir, é cartograficamente melhor omitir do que errar o território.
          const placed = labelPlacer.tryPlaceAt(bestPt[0], bestPt[1], lines, 9.2, 4, 0.68);
          if (placed) {
            s += renderMultiLineLabel(
              placed.x,
              placed.y,
              placed.lines,
              {
                fontFamily: theme.fontHeading,
                fontSize: 9.2,
                fontWeight: '700',
                fontStyle: 'italic',
                letterSpacing: '1.6',
                fill: theme.textMuted,
                halo: theme.labelHalo,
                haloWidth: 2.5,
              },
              esc
            );
          }
        }
      }
    }
    s += `</g>`; // layer-labels

    // Camada 13: Anotações livres do usuário (badges / callouts)
    s += `<g id="layer-annotations">`;
    const annotations = Array.isArray(config.annotations) ? config.annotations : [];
    for (let i = 0; i < annotations.length; i++) {
      const ann = annotations[i];
      if (!ann || !ann.text || !isFinite(ann.lon) || !isFinite(ann.lat)) continue;
      const projPt = pr.proj([ann.lon, ann.lat]);
      if (!projPt || !isFinite(projPt[0]) || !isFinite(projPt[1])) continue;
      const [ax, ay] = projPt;
      if (ax < x + 6 || ax > x + w - 6 || ay < y + 6 || ay > y + h - 6) continue;

      const textStr = String(ann.text).trim();
      if (!textStr) continue;
      const fs = clamp(safeNum(ann.fontSize, 9.2), 7, 18);
      const fg = ann.color || theme.textPrimary;
      const bg = ann.bgColor || theme.boxBg;
      const estW = Math.max(36, textStr.length * fs * 0.58 + 14);
      const pillH = fs + 8;
      const bx = clamp(ax - estW / 2, x + 6, x + w - estW - 6);
      const by = clamp(ay - pillH - 6, y + 6, y + h - pillH - 6);

      s += `<g data-annotation="${esc(ann.id || String(i))}">`;
      s += `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="2.2" fill="${esc(fg)}" stroke="${esc(bg)}" stroke-width="1"/>`;
      s += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${estW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="3" fill="${esc(bg)}" fill-opacity="0.93" stroke="${esc(fg)}" stroke-width="0.85"/>`;
      s += `<text x="${(bx + estW / 2).toFixed(1)}" y="${(by + pillH * 0.68).toFixed(1)}" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="${fs.toFixed(1)}" font-weight="600" fill="${esc(fg)}">${esc(textStr)}</text>`;
      s += `</g>`;
    }
    s += `</g>`;

    s += `</g></g>`; // Fim de main-map-pan-layer e clip-main-map

    // Escala nominal exata ou arredondada
    const scaleDenom =
      config.fixedScaleDenom && isFinite(config.fixedScaleDenom) && config.fixedScaleDenom > 0
        ? Math.round(config.fixedScaleDenom)
        : geo.niceRound(pr.nominalScaleDenom || (pr.kmPerPx * 100000) / (2.54 / 96));

    // Moldura externa, coordenadas, Rosa dos Ventos (com convergência γ) e Barra de Escala
    s += `<g id="layer-frame">`;
    s += frameParts.exterior;
    s += renderCompass(
      x + w - 38,
      y + 39,
      config.compassStyle || 'rose8',
      theme,
      dict.northLetter || 'N',
      pr.utm && isFinite(pr.utm.convergenceDeg) ? pr.utm.convergenceDeg : 0,
      Boolean(pr.isCurved)
    );
    s += renderScaleBar(
      x + 18,
      y + h - 33,
      pr.kmPerPx,
      config.scaleStyle || 'double',
      theme,
      lang,
      scaleDenom
    );
    s += `</g>`;

    s += `</g>`; // layer-main-map

    const metrics = geo.geodesicMetrics(studyColl);

    return {
      svg: s,
      pr,
      rect,
      scaleDenom,
      utm: pr.utm,
      metrics,
      directNeighborNames,
      hasOceanInView,
      labelPlacer,
    };
  }

  /**
   * Constrói caminho SVG curvo para um paralelo notável (Equador / Trópico) em projeção Albers.
   */
  function buildParallelCurve(lat, lonStart, lonEnd, pr, x, y, w, h) {
    const SAMPLES = 28;
    const pts = [];
    let rightHitY = null;

    for (let i = 0; i <= SAMPLES; i++) {
      const lon = lonStart + ((lonEnd - lonStart) * i) / SAMPLES;
      const p = pr.proj([lon, lat]);
      if (p && isFinite(p[0]) && isFinite(p[1])) pts.push(p);
    }
    if (pts.length < 2) return { d: '', rightHitY: null };

    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      d += `L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
      // Detecta cruzamento próximo à borda direita para posicionar o rótulo com precisão
      const a = pts[i - 1];
      const b = pts[i];
      const rx1 = x + w;
      if ((a[0] - rx1) * (b[0] - rx1) <= 0 && Math.abs(b[0] - a[0]) > 1e-6) {
        const t = (rx1 - a[0]) / (b[0] - a[0]);
        const iy = a[1] + t * (b[1] - a[1]);
        if (iy > y + 8 && iy < y + h - 8) rightHitY = iy;
      }
    }

    if (rightHitY === null) {
      // Fallback: ponto mais à direita dentro do quadro
      for (let i = pts.length - 1; i >= 0; i--) {
        if (pts[i][0] >= x && pts[i][0] <= x + w && pts[i][1] > y + 8 && pts[i][1] < y + h - 8) {
          rightHitY = pts[i][1];
          break;
        }
      }
    }
    return { d, rightHitY };
  }

  const saInsetCache = new WeakMap();
  const stateInsetBaseCache = new WeakMap();

  function getActivePluginsSig(plugins) {
    if (!plugins || typeof plugins.list !== 'function') return '';
    try {
      return plugins
        .list()
        .filter((r) => r && r.enabled)
        .map((r) => `${r.manifest.id}:${JSON.stringify(r.settings || {})}`)
        .join('|');
    } catch (_e) {
      return '';
    }
  }

  function getCachedSlot(weakMap, bundle, key) {
    if (!bundle || typeof bundle !== 'object') return null;
    const map = weakMap.get(bundle);
    return map ? map.get(key) || null : null;
  }

  function setCachedSlot(weakMap, bundle, key, val) {
    if (!bundle || typeof bundle !== 'object') return;
    let map = weakMap.get(bundle);
    if (!map) {
      map = new Map();
      weakMap.set(bundle, map);
    }
    if (map.size > 16) map.clear();
    map.set(key, val);
  }

  /**
   * Renderiza Mini-Mapa 1: Posição na América do Sul e no Brasil em Projeção Albers IBGE.
   * Inclui batimetria costeira, Equador (0°) e Trópico de Capricórnio (23°26′S) curvos com rótulos,
   * destaque de todas as UFs envolvidas e hook `afterSouthAmericaInset`.
   */
  function renderSouthAmericaInset(opts) {
    const cb = getCB();
    const { geo, elements, plugins } = cb;
    const { esc, resolveStudyFill } = elements;
    const { x, y, w, h, bundle, theme, dict, lang = 'pt', config = {}, captionBelow = true } = opts;

    const cacheKey = `${x}|${y}|${w}|${h}|${theme.id}|${config.fontPairing || 'auto'}|${lang}|${config.patternMode}|${config.accentColor}|${config.showCoastalBathymetry !== false}|${captionBelow}|${getActivePluginsSig(plugins)}`;
    const cached = getCachedSlot(saInsetCache, bundle, cacheKey);
    if (cached) return cached;

    const insetRect = { x, y, w, h };
    const insetTol = 0.38;
    const saFrameBBox = [-82.5, -35.8, -27.0, 13.6];
    const pr = geo.createProjection(saFrameBBox, insetRect, {
      projectionId: 'albers-ibge',
      margin: 0.04,
    });

    const saGeo = root.CARTO_SA_GEOJSON;
    const neighborsSA = ((saGeo && saGeo.features) || []).filter(
      (f) => f && f.properties && f.properties.iso !== 'BRA'
    );
    const { ufIds, ufSiglas } = getInvolvedUFs(bundle);
    const selectedUFIds = new Set(ufIds);
    const studyStyle = resolveStudyFill(config.patternMode, config.accentColor);

    let s = `<g id="layer-inset-south-america">`;
    s += `<clipPath id="clip-inset-sa"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(theme.mapBg)}"/>`;
    s += `<g clip-path="url(#clip-inset-sa)">`;

    // Mini-mapas usam costa vetorial limpa; o halo batimétrico amplo é reservado ao mapa principal.

    // Paralelos notáveis curvos em Albers: Equador (0°) e Trópico de Capricórnio (23°26′S)
    const eqCurve = buildParallelCurve(0, -86, -20, pr, x, y, w, h);
    const capCurve = buildParallelCurve(-23.437, -86, -20, pr, x, y, w, h);
    s += `<g fill="none" stroke="${esc(theme.graticule)}" stroke-width="0.6" stroke-dasharray="3 2" opacity="0.7">`;
    if (eqCurve.d) s += `<path d="${eqCurve.d}"/>`;
    if (capCurve.d) s += `<path d="${capCurve.d}"/>`;
    s += `</g>`;

    // Países sul-americanos (halo anti-fresta + contorno)
    if (neighborsSA.length) {
      const saPath = geo.geoToPath({ type: 'FeatureCollection', features: neighborsSA }, pr.proj, 1, insetTol, insetRect);
      if (saPath) {
        s += `<path d="${saPath}" fill="${esc(theme.countryFill)}" stroke="${esc(theme.countryFill)}" stroke-width="0.9" stroke-linejoin="round"/>`;
        s += `<path d="${saPath}" fill="none" stroke="${esc(theme.countryStroke)}" stroke-width="0.45"/>`;
      }
    }

    // UFs do Brasil
    if (bundle.malhaBrasilUFs) {
      const dAllUfs = geo.geoToPath(bundle.malhaBrasilUFs, pr.proj, 1, insetTol, insetRect);
      if (dAllUfs) {
        s += `<path d="${dAllUfs}" fill="${esc(theme.ufContextFill)}" stroke="${esc(theme.ufContextStroke)}" stroke-width="0.45"/>`;
      }
    }

    // Destaca TODAS as UFs envolvidas na área de estudo
    const ufFeats = ((bundle.malhaBrasilUFs && bundle.malhaBrasilUFs.features) || []).filter((f) =>
      selectedUFIds.has(getFeatureCode(f))
    );
    if (ufFeats.length) {
      const dSelUf = geo.geoToPath({ type: 'FeatureCollection', features: ufFeats }, pr.proj, 1, insetTol, insetRect);
      if (dSelUf) {
        s += `<path d="${dSelUf}" fill="${esc(studyStyle.fill)}" fill-opacity="${esc(studyStyle.opacity)}" stroke="${esc(theme.studyStroke)}" stroke-width="0.85"/>`;
      }
    }

    // Marcador preciso da área de estudo — essencial para ilhas oceânicas e municípios pequenos.
    const studyInsetColl = { type: 'FeatureCollection', features: bundle.studyFeatures || [] };
    const studyInsetBBox = geo.smartBBox(studyInsetColl);
    if (studyInsetBBox && isFinite(studyInsetBBox[0])) {
      const dStudyInset = geo.geoToPath(studyInsetColl, pr.proj, 1, insetTol, insetRect);
      if (dStudyInset) {
        s += `<path d="${dStudyInset}" fill="${esc(config.accentColor || theme.defaultAccent)}" fill-opacity="0.92" stroke="#FFFFFF" stroke-width="0.55"/>`;
      }
      const mc = pr.proj([(studyInsetBBox[0] + studyInsetBBox[2]) / 2, (studyInsetBBox[1] + studyInsetBBox[3]) / 2]);
      if (mc && isFinite(mc[0]) && isFinite(mc[1])) {
        s += `<circle cx="${mc[0].toFixed(1)}" cy="${mc[1].toFixed(1)}" r="4.4" fill="#FFFFFF" opacity="0.88"/>`;
        s += `<circle cx="${mc[0].toFixed(1)}" cy="${mc[1].toFixed(1)}" r="2.7" fill="${esc(config.accentColor || theme.defaultAccent)}" stroke="${esc(theme.studyStroke)}" stroke-width="0.55"/>`;
      }
    }

    // Contorno nacional do Brasil
    if (bundle.malhaBrasil) {
      const dBr = geo.geoToPath(bundle.malhaBrasil, pr.proj, 1, insetTol, insetRect);
      if (dBr) {
        s += `<path d="${dBr}" fill="none" stroke="${esc(theme.nationalBorder)}" stroke-width="0.95"/>`;
      }
    }

    // Rótulos oceânicos e dos paralelos notáveis (Equador & Trópico de Capricórnio)
    const atlPt = pr.proj([-32.5, -14.5]);
    if (atlPt && isFinite(atlPt[0]) && isFinite(atlPt[1]) && atlPt[0] < x + w - 6 && atlPt[1] > y + 12 && atlPt[1] < y + h - 12) {
      s += `<text x="${atlPt[0].toFixed(1)}" y="${atlPt[1].toFixed(1)}" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="6.4" font-style="italic" letter-spacing="0.7" fill="${esc(theme.oceanText)}" transform="rotate(-48 ${atlPt[0].toFixed(1)} ${atlPt[1].toFixed(1)})">${esc(dict.oceanAtlantic)}</text>`;
    }
    if (eqCurve.rightHitY !== null) {
      s += `<text x="${(x + w - 4).toFixed(1)}" y="${(eqCurve.rightHitY - 2.5).toFixed(1)}" text-anchor="end" font-family="${esc(theme.fontCoord)}" font-size="6.1" font-style="italic" fill="${esc(theme.oceanText)}" stroke="${esc(theme.mapBg)}" stroke-width="1.8" paint-order="stroke">${esc(dict.equatorLine)}</text>`;
    }
    if (capCurve.rightHitY !== null) {
      const capLabel = dict.tropicCapricorn || 'Trópico de Capricórnio 23°26′S';
      s += `<text x="${(x + w - 4).toFixed(1)}" y="${(capCurve.rightHitY - 2.5).toFixed(1)}" text-anchor="end" font-family="${esc(theme.fontCoord)}" font-size="5.8" font-style="italic" fill="${esc(theme.oceanText)}" stroke="${esc(theme.mapBg)}" stroke-width="1.8" paint-order="stroke">${esc(capLabel)}</text>`;
    }

    // Plugin hook afterSouthAmericaInset (ex.: Siglas das UFs e países SA)
    if (plugins && typeof plugins.runSvgHook === 'function') {
      const saHook = plugins.runSvgHook('afterSouthAmericaInset', {
        rect: insetRect,
        pr,
        bundle,
        theme,
        dict,
        lang,
        config,
        elements,
      });
      if (saHook) s += saHook;
    }

    s += `</g>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;

    const ufTag = ufSiglas.length > 1 ? ufSiglas.join('/') : (bundle.primaryItem && bundle.primaryItem.ufSigla) || 'BR';
    const captionText = dict.insetSouthAmerica(ufTag);
    if (captionBelow) {
      s += `<text x="${(x + w / 2).toFixed(1)}" y="${(y + h + 12.5).toFixed(1)}" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="9.2" font-style="italic" fill="${esc(theme.textSecondary)}">${esc(captionText)}</text>`;
    } else {
      const pillW = Math.min(w - 8, Math.max(120, captionText.length * 4.9 + 14));
      s += `<rect x="${x + 4}" y="${y + 4}" width="${pillW.toFixed(1)}" height="15" rx="2" fill="${esc(theme.boxBg)}" fill-opacity="0.9"/>`;
      s += `<text x="${x + 9}" y="${y + 14.2}" font-family="${esc(theme.fontHeading)}" font-size="8.0" font-weight="600" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(captionText, Math.floor((pillW - 10) / 4.6)))}</text>`;
    }
    s += `</g>`;
    setCachedSlot(saInsetCache, bundle, cacheKey, s);
    return s;
  }

  /**
   * Renderiza Mini-Mapa 2: Enquadramento Estadual / Regional (com suporte completo a Multi-UF).
   * Retorna `{ svg, extentRect, insetRect }` para permitir linhas conectoras de articulação.
   */
  function renderStateInset(opts) {
    const cb = getCB();
    const { geo, elements, plugins } = cb;
    const { esc, resolveStudyFill } = elements;
    const { x, y, w, h, bundle, mainExtent, theme, dict, lang = 'pt', config = {}, captionBelow = true } = opts;

    const insetRect = { x, y, w, h };
    const insetTol = 0.38;
    const { ufSiglas, isMultiUF } = getInvolvedUFs(bundle);

    const baseKey = `${x}|${y}|${w}|${h}|${theme.id}|${config.fontPairing || 'auto'}|${lang}|${config.patternMode}|${config.accentColor}|${config.showCoastalBathymetry !== false}|${captionBelow}|${getActivePluginsSig(plugins)}`;
    let cachedBase = getCachedSlot(stateInsetBaseCache, bundle, baseKey);
    let pr;
    let basePrefixSvg;
    let remoteStudyInset = false;

    if (cachedBase) {
      pr = cachedBase.pr;
      basePrefixSvg = cachedBase.basePrefixSvg;
      remoteStudyInset = Boolean(cachedBase.remoteStudyInset);
    } else {
      const ufMeshes =
        Array.isArray(bundle.involvedUFMeshes) && bundle.involvedUFMeshes.length
          ? bundle.involvedUFMeshes
          : [
              {
                ufId: String((bundle.primaryItem && bundle.primaryItem.ufId) || ''),
                malhaEstado: bundle.malhaEstado,
                malhaMunicipios: bundle.malhaMunicipios,
              },
            ];

      // União smartBBox de TODAS as UFs envolvidas
      const bboxes = [];
      for (let i = 0; i < ufMeshes.length; i++) {
        const m = ufMeshes[i];
        if (!m) continue;
        const target = m.malhaEstado || m.malhaMunicipios;
        if (target) bboxes.push(geo.smartBBox(target));
      }
      let stateBBox = bboxes.length ? geo.unionBBoxes(bboxes) : geo.smartBBox({ type: 'FeatureCollection', features: bundle.studyFeatures || [] });
      const studyInsetBBox = geo.smartBBox({ type: 'FeatureCollection', features: bundle.studyFeatures || [] });
      if (studyInsetBBox && isFinite(studyInsetBBox[0])) {
        const studyCx = (studyInsetBBox[0] + studyInsetBBox[2]) / 2;
        const studyCy = (studyInsetBBox[1] + studyInsetBBox[3]) / 2;
        const insideMainland =
          studyCx >= stateBBox[0] - 0.18 && studyCx <= stateBBox[2] + 0.18 &&
          studyCy >= stateBBox[1] - 0.18 && studyCy <= stateBBox[3] + 0.18;
        remoteStudyInset = !insideMainland && !isMultiUF;
        if (!remoteStudyInset) {
          stateBBox = geo.unionBBoxes([stateBBox, studyInsetBBox]);
        }
      }

      // Caso especial Distrito Federal (DF) isolado: amplia contexto regional
      if (!isMultiUF && bundle.primaryItem && bundle.primaryItem.ufSigla === 'DF') {
        stateBBox = [stateBBox[0] - 1.35, stateBBox[1] - 0.95, stateBBox[2] + 1.35, stateBBox[3] + 0.95];
      }

      const spanDeg = Math.max(stateBBox[2] - stateBBox[0], stateBBox[3] - stateBBox[1]);
      const brasilBBox = bundle.malhaBrasil ? geo.rawBBox(bundle.malhaBrasil) : [-74, -34, -34, 5];
      pr = geo.createProjection(stateBBox, insetRect, {
        projectionId: isMultiUF || spanDeg > 10 ? 'albers-ibge' : 'geo-sirgas',
        margin: 0.1,
        standardParallel: (brasilBBox[1] + brasilBBox[3]) / 2,
      });

      const extBox = [pr.extent.lonMin, pr.extent.latMin, pr.extent.lonMax, pr.extent.latMax];
      const saGeo = root.CARTO_SA_GEOJSON;
      const neighborsSA = ((saGeo && saGeo.features) || []).filter(
        (f) => f && f.properties && f.properties.iso !== 'BRA' && geo.bboxesIntersect(extBox, geo.rawBBox(f), 0.12)
      );
      const studyStyle = resolveStudyFill(config.patternMode, config.accentColor);

      let bSvg = `<g id="layer-inset-state">`;
      bSvg += `<clipPath id="clip-inset-uf"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`;
      bSvg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(theme.mapBg)}"/>`;
      bSvg += `<g clip-path="url(#clip-inset-uf)">`;

      if (neighborsSA.length) {
        const dSA = geo.geoToPath({ type: 'FeatureCollection', features: neighborsSA }, pr.proj, 1, insetTol, insetRect);
        if (dSA) {
          bSvg += `<path d="${dSA}" fill="${esc(theme.countryFill)}" stroke="${esc(theme.countryStroke)}" stroke-width="0.45"/>`;
        }
      }

      // Estados brasileiros de contexto
      if (bundle.malhaBrasilUFs) {
        const dUFs = geo.geoToPath(bundle.malhaBrasilUFs, pr.proj, 1, insetTol, insetRect);
        if (dUFs) {
          bSvg += `<path d="${dUFs}" fill="${esc(theme.ufContextFill)}" stroke="${esc(theme.ufContextStroke)}" stroke-width="0.55"/>`;
        }
      }

      // Malha municipal e contorno estadual de TODAS as UFs envolvidas
      for (let i = 0; i < ufMeshes.length; i++) {
        const m = ufMeshes[i];
        if (!m) continue;
        if (m.malhaMunicipios) {
          const dMuns = geo.geoToPath(m.malhaMunicipios, pr.proj, 1, insetTol, insetRect);
          if (dMuns) {
            bSvg += `<path d="${dMuns}" fill="${esc(theme.munOtherFill)}" stroke="${esc(theme.munOtherStroke)}" stroke-width="0.24"/>`;
          }
        }
        if (m.malhaEstado) {
          const dEst = geo.geoToPath(m.malhaEstado, pr.proj, 1, insetTol, insetRect);
          if (dEst) {
            bSvg += `<path d="${dEst}" fill="none" stroke="${esc(theme.stateBorder)}" stroke-width="1.15"/>`;
          }
        }
      }

      // Área de estudo destacada
      const studyColl = { type: 'FeatureCollection', features: bundle.studyFeatures || [] };
      const studyBBox = geo.smartBBox(studyColl);
      const dStudy = geo.geoToPath(studyColl, pr.proj, 1, insetTol, insetRect);
      if (dStudy) {
        bSvg += `<path d="${dStudy}" fill="${esc(studyStyle.fill)}" fill-opacity="${esc(studyStyle.opacity)}" stroke="${esc(theme.studyStroke)}" stroke-width="0.7"/>`;
      }

      // Anel localizador para municípios muito pequenos perante a UF
      const p1 = pr.proj([studyBBox[0], studyBBox[3]]);
      const p2 = pr.proj([studyBBox[2], studyBBox[1]]);
      if (
        p1 && p2 &&
        isFinite(p1[0]) && isFinite(p1[1]) && isFinite(p2[0]) && isFinite(p2[1]) &&
        Math.max(Math.abs(p2[0] - p1[0]), Math.abs(p2[1] - p1[1])) < 7.5
      ) {
        const mc = pr.proj([(studyBBox[0] + studyBBox[2]) / 2, (studyBBox[1] + studyBBox[3]) / 2]);
        if (mc && isFinite(mc[0]) && isFinite(mc[1])) {
          bSvg += `<circle cx="${mc[0].toFixed(1)}" cy="${mc[1].toFixed(1)}" r="6.5" fill="none" stroke="${esc(config.accentColor)}" stroke-width="1.5"/>`;
        }
      }

      if (remoteStudyInset && studyInsetBBox && isFinite(studyInsetBBox[0])) {
        const rw = Math.min(104, Math.max(76, w * 0.34));
        const rh = Math.min(68, Math.max(48, h * 0.38));
        const rx0 = x + w - rw - 6;
        const ry0 = y + h - rh - 6;
        const remoteRect = { x: rx0 + 4, y: ry0 + 13, w: rw - 8, h: rh - 17 };
        const remotePr = geo.createProjection(studyInsetBBox, remoteRect, { projectionId: 'geo-sirgas', margin: 0.2 });
        const studyCollRemote = { type: 'FeatureCollection', features: bundle.studyFeatures || [] };
        const dRemote = geo.geoToPath(studyCollRemote, remotePr.proj, 2, 0.12, remoteRect);
        bSvg += `<g id="layer-inset-remote-island">`;
        bSvg += `<rect x="${rx0.toFixed(1)}" y="${ry0.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="2.5" fill="${esc(theme.mapBg)}" fill-opacity="0.96" stroke="${esc(theme.boxBorder)}" stroke-width="0.75"/>`;
        bSvg += `<clipPath id="clip-inset-remote"><rect x="${remoteRect.x.toFixed(1)}" y="${remoteRect.y.toFixed(1)}" width="${remoteRect.w.toFixed(1)}" height="${remoteRect.h.toFixed(1)}"/></clipPath>`;
        bSvg += `<g clip-path="url(#clip-inset-remote)"><rect x="${remoteRect.x.toFixed(1)}" y="${remoteRect.y.toFixed(1)}" width="${remoteRect.w.toFixed(1)}" height="${remoteRect.h.toFixed(1)}" fill="${esc(theme.mapBg)}"/>`;
        if (dRemote) {
          bSvg += `<path d="${dRemote}" fill="${esc(config.accentColor || theme.defaultAccent)}" fill-opacity="0.9" stroke="${esc(theme.studyStroke)}" stroke-width="0.8"/>`;
        }
        bSvg += `</g>`;
        bSvg += `</g>`;
      }

      basePrefixSvg = bSvg;
      setCachedSlot(stateInsetBaseCache, bundle, baseKey, { pr, basePrefixSvg, remoteStudyInset });
    }

    let s = basePrefixSvg;

    // Retângulo tracejado com a extensão do mapa principal (robusto para projeções curvas)
    let extentRect = null;
    if (!remoteStudyInset && mainExtent && isFinite(mainExtent.lonMin) && isFinite(mainExtent.latMin)) {
      const corners = [
        pr.proj([mainExtent.lonMin, mainExtent.latMax]),
        pr.proj([mainExtent.lonMax, mainExtent.latMax]),
        pr.proj([mainExtent.lonMin, mainExtent.latMin]),
        pr.proj([mainExtent.lonMax, mainExtent.latMin]),
      ].filter((p) => p && isFinite(p[0]) && isFinite(p[1]));

      if (corners.length >= 2) {
        const minX = Math.min(...corners.map((c) => c[0]));
        const maxX = Math.max(...corners.map((c) => c[0]));
        const minY = Math.min(...corners.map((c) => c[1]));
        const maxY = Math.max(...corners.map((c) => c[1]));
        const rw = Math.max(4, maxX - minX);
        const rh = Math.max(4, maxY - minY);
        s += `<rect x="${minX.toFixed(1)}" y="${minY.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${esc(theme.extentStroke)}" fill-opacity="0.08" stroke="${esc(theme.extentStroke)}" stroke-width="1.15" stroke-dasharray="3.5 2"/>`;

        const clampedX = clamp(minX, x + 1, x + w - 5);
        const clampedY = clamp(minY, y + 1, y + h - 5);
        const clampedX2 = clamp(minX + rw, clampedX + 4, x + w - 1);
        const clampedY2 = clamp(minY + rh, clampedY + 4, y + h - 1);
        extentRect = {
          x: clampedX,
          y: clampedY,
          w: clampedX2 - clampedX,
          h: clampedY2 - clampedY,
        };
      }
    }

    // Plugin hook afterStateInset
    if (plugins && typeof plugins.runSvgHook === 'function') {
      const ufHook = plugins.runSvgHook('afterStateInset', {
        rect: insetRect,
        pr,
        bundle,
        theme,
        dict,
        lang,
        config,
        elements,
      });
      if (ufHook) s += ufHook;
    }

    s += `</g>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${esc(theme.boxBorder)}" stroke-width="1"/>`;

    const captionText =
      isMultiUF && typeof dict.insetRegionalMultiUF === 'function'
        ? dict.insetRegionalMultiUF(ufSiglas.join(' · '))
        : dict.insetState((bundle.primaryItem && bundle.primaryItem.ufNome) || ufSiglas.join(' · '));

    if (captionBelow) {
      s += `<text x="${(x + w / 2).toFixed(1)}" y="${(y + h + 12.5).toFixed(1)}" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="9.2" font-style="italic" fill="${esc(theme.textSecondary)}">${esc(captionText)}</text>`;
    } else {
      const pillW = Math.min(w - 8, Math.max(120, captionText.length * 4.9 + 14));
      s += `<rect x="${x + 4}" y="${y + 4}" width="${pillW.toFixed(1)}" height="15" rx="2" fill="${esc(theme.boxBg)}" fill-opacity="0.9"/>`;
      s += `<text x="${x + 9}" y="${y + 14.2}" font-family="${esc(theme.fontHeading)}" font-size="8.0" font-weight="600" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(captionText, Math.floor((pillW - 10) / 4.6)))}</text>`;
    }
    s += `</g>`;

    return { svg: s, extentRect, insetRect };
  }

  /**
   * Renderiza linhas sutis de articulação conectando a caixa de extensão no mini-mapa estadual
   * às bordas correspondentes do quadro principal.
   */
  function renderInsetConnectors(mainRect, stateInsetResult, theme, esc) {
    if (!mainRect || !stateInsetResult || !stateInsetResult.extentRect || !stateInsetResult.insetRect) {
      return '';
    }
    const ext = stateInsetResult.extentRect;
    const ins = stateInsetResult.insetRect;
    if (!isFinite(ext.x) || !isFinite(ext.y) || !isFinite(ext.w) || !isFinite(ext.h)) return '';

    const stroke = theme.connectorStroke || theme.extentStroke || '#991B1B';
    let lines = '';

    if (ins.x > mainRect.x + mainRect.w - 4) {
      // Mini-mapa posicionado à direita do mapa principal (layouts paisagem / widescreen / A3)
      const targetX = mainRect.x + mainRect.w + 6;
      const targetYTop = mainRect.y + 10;
      const targetYBot = mainRect.y + mainRect.h - 10;
      lines += `<line x1="${ext.x.toFixed(1)}" y1="${ext.y.toFixed(1)}" x2="${targetX.toFixed(1)}" y2="${targetYTop.toFixed(1)}"/>`;
      lines += `<line x1="${ext.x.toFixed(1)}" y1="${(ext.y + ext.h).toFixed(1)}" x2="${targetX.toFixed(1)}" y2="${targetYBot.toFixed(1)}"/>`;
    } else if (ins.y > mainRect.y + mainRect.h - 4) {
      // Mini-mapa posicionado abaixo do mapa principal (layout A4 retrato)
      const targetY = mainRect.y + mainRect.h + 6;
      const targetXLeft = mainRect.x + 12;
      const targetXRight = mainRect.x + mainRect.w - 12;
      lines += `<line x1="${ext.x.toFixed(1)}" y1="${ext.y.toFixed(1)}" x2="${targetXLeft.toFixed(1)}" y2="${targetY.toFixed(1)}"/>`;
      lines += `<line x1="${(ext.x + ext.w).toFixed(1)}" y1="${ext.y.toFixed(1)}" x2="${targetXRight.toFixed(1)}" y2="${targetY.toFixed(1)}"/>`;
    }

    if (!lines) return '';
    return `<g id="layer-inset-connectors" fill="none" stroke="${esc(stroke)}" stroke-width="0.85" stroke-dasharray="4 3" opacity="0.48">${lines}</g>`;
  }

  /** Monta a prancha cartográfica completa em qualquer um dos 6 layouts oficiais. */
  function composeSheet(params) {
    const cb = getCB();
    const { themes, i18n, elements, geo, projections, plugins } = cb;
    const {
      esc,
      buildDefs,
      renderLegendBox,
      renderMetadataBox,
      renderEngineeringTitleBlock,
    } = elements;

    const { bundle, catalogById } = params;
    const config = params.config || {};

    const baseTheme = themes.getTheme(config.themeId);
    let theme =
      typeof themes.resolveThemeTypography === 'function'
        ? themes.resolveThemeTypography(baseTheme, config.fontPairing)
        : baseTheme;
    if (typeof themes.resolveArtisticTheme === 'function') {
      theme = themes.resolveArtisticTheme(theme, config.basemapStyle || 'classico');
    }
    const layout = themes.getLayout(config.layoutId);
    const lang = config.lang || 'pt';
    const dict = i18n.get(lang);
    const W = layout.width;
    const H = layout.height;

    const allItems =
      Array.isArray(bundle.allItems) && bundle.allItems.length
        ? bundle.allItems
        : bundle.primaryItem
          ? [bundle.primaryItem]
          : [];
    const primaryItem = bundle.primaryItem || allItems[0] || {
      id: '',
      nome: 'Brasil',
      ufId: '',
      ufSigla: 'BR',
      ufNome: 'Brasil',
      regiaoNome: '',
    };

    const isMulti = allItems.length > 1;
    const { ufSiglas, ufNomes, isMultiUF } = getInvolvedUFs(bundle);
    const selectionMode = config.selectionMode || bundle.selectionMode || (isMulti ? 'multi' : 'municipality');
    const regionName = config.regionName || bundle.regionName || '';

    let autoTitle;
    let autoSubtitle;
    if (isMultiUF) {
      const ufsSigStr = ufSiglas.join(' / ');
      const ufsNomStr = ufNomes.join(', ');
      autoTitle =
        typeof dict.autoTitleMultiUF === 'function'
          ? dict.autoTitleMultiUF(allItems.length, ufsSigStr)
          : dict.autoTitleMulti(allItems.length, ufsSigStr);
      autoSubtitle =
        typeof dict.autoSubtitleMultiUF === 'function'
          ? dict.autoSubtitleMultiUF(ufsNomStr || ufsSigStr)
          : dict.autoSubtitleMulti(ufsNomStr || ufsSigStr);
    } else if (selectionMode === 'uf' && typeof dict.autoTitleUF === 'function') {
      autoTitle = dict.autoTitleUF(primaryItem.ufNome, primaryItem.ufSigla);
      autoSubtitle = dict.autoSubtitleSingle(primaryItem.ufNome, primaryItem.regiaoNome);
    } else if (selectionMode === 'region' && regionName && typeof dict.autoTitleRegion === 'function') {
      autoTitle = dict.autoTitleRegion(regionName, primaryItem.ufSigla);
      autoSubtitle = dict.autoSubtitleMulti(primaryItem.ufNome);
    } else if (isMulti) {
      autoTitle = dict.autoTitleMulti(allItems.length, primaryItem.ufSigla);
      autoSubtitle = dict.autoSubtitleMulti(primaryItem.ufNome);
    } else {
      autoTitle = dict.autoTitleSingle(primaryItem.nome, primaryItem.ufSigla);
      autoSubtitle = dict.autoSubtitleSingle(primaryItem.ufNome, primaryItem.regiaoNome);
    }

    const finalTitle = (config.customTitle || '').trim() || autoTitle;
    const finalSubtitle = (config.customSubtitle || '').trim() || autoSubtitle;
    const studyLegendLabel =
      (config.customLegendStudy || '').trim() ||
      (isMulti ? dict.legendStudyArea : dict.legendMunSingle(primaryItem.nome));

    const choroplethModel = resolveChoroplethModel(params, theme);
    const censoStats = bundle.censoStats || {};

    // Hook onDefs + fallback científico de daltonismo
    const extraDefsSvg =
      plugins && typeof plugins.runSvgHook === 'function'
        ? plugins.runSvgHook('onDefs', { theme, config, accent: config.accentColor })
        : '';
    const defsSvg = buildDefs(
      theme,
      config.accentColor,
      extraDefsSvg,
      config.colorblindMode || 'none'
    );

    // Conteúdo da prancha (envolvido em #sheet-content para filtro de daltonismo)
    let sheetBody = '';
    sheetBody += `<g id="layer-sheet-frame">`;
    sheetBody += `<rect x="0" y="0" width="${W}" height="${H}" fill="${esc(theme.sheetBg)}"/>`;
    sheetBody += `<rect x="13" y="13" width="${W - 26}" height="${H - 26}" fill="none" stroke="${esc(theme.outerStroke)}" stroke-width="1.9"/>`;
    sheetBody += `<rect x="17.5" y="17.5" width="${W - 35}" height="${H - 35}" fill="none" stroke="${esc(theme.outerStroke)}" stroke-width="0.65"/>`;
    sheetBody += `</g>`;

    let mainResult = null;
    let stateInsetResult = null;
    let headerSvg = '';
    let insetsSvg = '';
    let legendSpec = null;
    let metaSpec = null;
    let carimboSpec = null;

    const showInsets = config.showInsets !== false;

    if (layout.id === 'a4-portrait') {
      // ==================== LAYOUT 2: A4 RETRATO (794 × 1123) ====================
      headerSvg += `<text x="${W / 2}" y="52" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="19.5" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(finalTitle, 64))}</text>`;
      headerSvg += `<text x="${W / 2}" y="71" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="10.5" font-style="italic" fill="${esc(theme.textMuted)}">${esc(finalSubtitle)}</text>`;
      headerSvg += `<line x1="52" y1="82" x2="${W - 52}" y2="82" stroke="${esc(theme.munNeighborStroke)}" stroke-width="0.8"/>`;

      const mapH = showInsets ? 658 : 790;
      mainResult = renderMainMap({
        rect: { x: 56, y: 104, w: W - 112, h: mapH },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      if (showInsets) {
        const rowY = 796;
        const insetW = 208;
        const insetH = 148;
        insetsSvg += renderSouthAmericaInset({
          x: 56, y: rowY, w: insetW, h: insetH,
          bundle, theme, dict, lang, config, captionBelow: true,
        });
        stateInsetResult = renderStateInset({
          x: 56 + insetW + 16, y: rowY, w: insetW, h: insetH,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: true,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = {
          x: 56 + (insetW + 16) * 2, y: rowY, w: W - 112 - (insetW + 16) * 2, h: insetH + 15, showInsets: true,
        };
        metaSpec = { x: 56, y: 974, w: W - 112, h: 112 };
      } else {
        legendSpec = { x: 56, y: 924, w: 328, h: 158, showInsets: false };
        metaSpec = { x: 398, y: 924, w: W - 454, h: 158 };
      }
    } else if (layout.id === 'journal-compact') {
      // ==================== LAYOUT 3: FIGURA COMPACTA ARTIGO Q1 (1050 × 840) ====================
      headerSvg += `<text x="54" y="47" font-family="${esc(theme.fontHeading)}" font-size="18.5" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(finalTitle, 72))}</text>`;
      headerSvg += `<text x="54" y="65" font-family="${esc(theme.fontBody)}" font-size="10" fill="${esc(theme.textMuted)}">${esc(finalSubtitle)}</text>`;

      mainResult = renderMainMap({
        rect: { x: 54, y: 86, w: 642, h: 702 },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      const colX = 720;
      const colW = W - colX - 32;
      if (showInsets) {
        insetsSvg += renderSouthAmericaInset({
          x: colX, y: 86, w: colW, h: 196,
          bundle, theme, dict, lang, config, captionBelow: false,
        });
        stateInsetResult = renderStateInset({
          x: colX, y: 294, w: colW, h: 196,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: false,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = { x: colX, y: 502, w: colW, h: 154, showInsets: true };
        metaSpec = { x: colX, y: 668, w: colW, h: 120 };
      } else {
        legendSpec = { x: colX, y: 200, w: colW, h: 196, showInsets: false };
        metaSpec = { x: colX, y: 412, w: colW, h: 148 };
      }
    } else if (layout.id === 'abnt-carimbo') {
      // ==================== LAYOUT 4: PRANCHA ENGENHARIA C/ CARIMBO NBR (1180 × 834) ====================
      mainResult = renderMainMap({
        rect: { x: 58, y: 52, w: 722, h: 726 },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      const colX = 804;
      const colW = W - colX - 30;
      if (showInsets) {
        insetsSvg += renderSouthAmericaInset({
          x: colX, y: 52, w: colW, h: 204,
          bundle, theme, dict, lang, config, captionBelow: false,
        });
        stateInsetResult = renderStateInset({
          x: colX, y: 268, w: colW, h: 204,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: false,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = { x: colX, y: 484, w: colW, h: 170, showInsets: true };
      } else {
        legendSpec = { x: colX, y: 52, w: colW, h: 260, showInsets: false };
      }
      carimboSpec = { x: colX, y: 666, w: colW, h: 112 };
    } else if (layout.id === 'a3-landscape') {
      // ==================== LAYOUT 5: A3 PAISAGEM ATLAS / PÔSTER (1587 × 1123) ====================
      headerSvg += `<text x="${W / 2}" y="55" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="26.5" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(finalTitle, 96))}</text>`;
      headerSvg += `<text x="${W / 2}" y="77" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="12.2" font-style="italic" fill="${esc(theme.textMuted)}">${esc(finalSubtitle)}</text>`;
      headerSvg += `<line x1="70" y1="89" x2="${W - 40}" y2="89" stroke="${esc(theme.munNeighborStroke)}" stroke-width="0.9"/>`;

      mainResult = renderMainMap({
        rect: { x: 72, y: 106, w: 980, h: 948 },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      const colX = 1084;
      const colW = 462;
      if (showInsets) {
        insetsSvg += renderSouthAmericaInset({
          x: colX, y: 106, w: colW, h: 258,
          bundle, theme, dict, lang, config, captionBelow: true,
        });
        stateInsetResult = renderStateInset({
          x: colX, y: 392, w: colW, h: 258,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: true,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = { x: colX, y: 678, w: colW, h: 218, showInsets: true };
        metaSpec = { x: colX, y: 908, w: colW, h: 146 };
      } else {
        legendSpec = { x: colX, y: 210, w: colW, h: 310, showInsets: false };
        metaSpec = { x: colX, y: 540, w: colW, h: 185 };
      }
    } else if (layout.id === 'slide-widescreen') {
      // ==================== LAYOUT 6: APRESENTAÇÃO 16:9 WIDESCREEN (1280 × 720) ====================
      headerSvg += `<text x="60" y="44" font-family="${esc(theme.fontHeading)}" font-size="19" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(finalTitle, 86))}</text>`;
      headerSvg += `<text x="60" y="61" font-family="${esc(theme.fontBody)}" font-size="10" font-style="italic" fill="${esc(theme.textMuted)}">${esc(finalSubtitle)}</text>`;
      headerSvg += `<line x1="60" y1="69" x2="${W - 32}" y2="69" stroke="${esc(theme.munNeighborStroke)}" stroke-width="0.75"/>`;

      mainResult = renderMainMap({
        rect: { x: 60, y: 82, w: 790, h: 590 },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      const colX = 874;
      const colW = 374;
      if (showInsets) {
        insetsSvg += renderSouthAmericaInset({
          x: colX, y: 82, w: colW, h: 150,
          bundle, theme, dict, lang, config, captionBelow: false,
        });
        stateInsetResult = renderStateInset({
          x: colX, y: 242, w: colW, h: 150,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: false,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = { x: colX, y: 402, w: colW, h: 150, showInsets: true };
        metaSpec = { x: colX, y: 562, w: colW, h: 110 };
      } else {
        legendSpec = { x: colX, y: 150, w: colW, h: 225, showInsets: false };
        metaSpec = { x: colX, y: 392, w: colW, h: 140 };
      }
    } else {
      // ==================== LAYOUT 1 (PADRÃO): A4 PAISAGEM ACADÊMICO (1123 × 794) ====================
      headerSvg += `<text x="${W / 2}" y="52" text-anchor="middle" font-family="${esc(theme.fontHeading)}" font-size="22" font-weight="700" fill="${esc(theme.textPrimary)}">${esc(elements.truncateText(finalTitle, 78))}</text>`;
      headerSvg += `<text x="${W / 2}" y="71" text-anchor="middle" font-family="${esc(theme.fontBody)}" font-size="10.5" font-style="italic" fill="${esc(theme.textMuted)}">${esc(finalSubtitle)}</text>`;
      headerSvg += `<line x1="66" y1="81" x2="${W - 38}" y2="81" stroke="${esc(theme.munNeighborStroke)}" stroke-width="0.8"/>`;

      mainResult = renderMainMap({
        rect: { x: 68, y: 102, w: 632, h: 636 },
        bundle, catalogById, theme, dict, lang, config, choroplethModel,
      });

      const colX = 726;
      const colW = W - colX - 36;
      if (showInsets) {
        insetsSvg += renderSouthAmericaInset({
          x: colX, y: 102, w: colW, h: 164,
          bundle, theme, dict, lang, config, captionBelow: true,
        });
        stateInsetResult = renderStateInset({
          x: colX, y: 286, w: colW, h: 164,
          bundle, mainExtent: mainResult.pr.extent, theme, dict, lang, config, captionBelow: true,
        });
        insetsSvg += stateInsetResult.svg;
        legendSpec = { x: colX, y: 472, w: colW, h: 142, showInsets: true };
        metaSpec = { x: colX, y: 624, w: colW, h: 114 };
      } else {
        legendSpec = { x: colX, y: 224, w: colW, h: 190, showInsets: false };
        metaSpec = { x: colX, y: 432, w: colW, h: 136 };
      }
    }

    // Coleta itens de legenda e metadados contribuídos por plugins
    const pluginLegendItems =
      plugins && typeof plugins.collectHookArray === 'function'
        ? plugins.collectHookArray('onLegendItems', {
            rect: mainResult.rect,
            pr: mainResult.pr,
            bundle,
            theme,
            dict,
            config,
          })
        : [];

    const pluginMetadataLines =
      plugins && typeof plugins.collectHookArray === 'function'
        ? plugins.collectHookArray('onMetadataLines', {
            bundle,
            mainResult,
            theme,
            dict,
            config,
          })
        : [];

    if (headerSvg) {
      sheetBody += `<g id="layer-header">${headerSvg}</g>`;
    }

    sheetBody += mainResult.svg;

    // Linhas de articulação entre mini-mapa estadual e mapa principal
    if (showInsets && config.showInsetConnectors !== false && stateInsetResult) {
      sheetBody += renderInsetConnectors(mainResult.rect, stateInsetResult, theme, esc);
    }

    if (insetsSvg) {
      sheetBody += insetsSvg;
    }

    const areaKm2 = censoStats.areaOficialKm2 || (mainResult.metrics && mainResult.metrics.areaKm2) || 0;

    if (legendSpec) {
      sheetBody += `<g id="layer-legend">`;
      sheetBody += renderLegendBox({
        x: legendSpec.x,
        y: legendSpec.y,
        w: legendSpec.w,
        h: legendSpec.h,
        theme,
        dict,
        lang,
        studyLabel: studyLegendLabel,
        accent: config.accentColor,
        patternMode: config.patternMode,
        showNeighbors: config.showNeighbors !== false,
        hasOceanInView: mainResult.hasOceanInView,
        samplingPoints: config.samplingPoints,
        pointsLegendLabel: config.pointsLegendLabel,
        showInsets: legendSpec.showInsets,
        choroplethModel,
        customLayers: config.customLayers || [],
        pluginLegendItems,
      });
      sheetBody += `</g>`;
    }

    if (metaSpec) {
      sheetBody += `<g id="layer-metadata">`;
      sheetBody += renderMetadataBox({
        x: metaSpec.x,
        y: metaSpec.y,
        w: metaSpec.w,
        h: metaSpec.h,
        theme,
        dict,
        lang,
        author: config.author,
        scaleDenom: mainResult.scaleDenom,
        utm: mainResult.utm,
        pr: mainResult.pr,
        ibgeCode: primaryItem.id,
        areaKm2,
        populacao: censoStats.populacao || null,
        isMulti,
        munCount: allItems.length,
        pluginMetadataLines,
      });
      sheetBody += `</g>`;
    }

    if (carimboSpec) {
      const studyName = isMultiUF
        ? `${allItems.length} Mun. (${ufSiglas.join('/')})`
        : isMulti
          ? `${allItems.length} Municípios (${primaryItem.ufSigla})`
          : `${primaryItem.nome} – ${primaryItem.ufSigla}`;

      sheetBody += `<g id="layer-titleblock">`;
      sheetBody += renderEngineeringTitleBlock({
        x: carimboSpec.x,
        y: carimboSpec.y,
        w: carimboSpec.w,
        h: carimboSpec.h,
        theme,
        dict,
        lang,
        title: finalTitle,
        studyName,
        author: config.author,
        scaleDenom: mainResult.scaleDenom,
        utm: mainResult.utm,
        pr: mainResult.pr,
        ibgeCode: isMulti || isMultiUF ? null : primaryItem.id,
        areaKm2,
      });
      sheetBody += `</g>`;
    }

    // Plugin hook onSheetOverlay (ex.: Quadro de Coordenadas UTM, Selos institucionais)
    if (plugins && typeof plugins.runSvgHook === 'function') {
      const overlaySvg = plugins.runSvgHook('onSheetOverlay', {
        width: W,
        height: H,
        mainResult,
        bundle,
        theme,
        dict,
        lang,
        config,
        geo,
        projections,
        elements,
      });
      if (overlaySvg) {
        sheetBody += `<g id="layer-plugin-overlay">${overlaySvg}</g>`;
      }
    }

    // Aplica filtro de simulação de daltonismo / P&B quando ativo
    const cbMode = String(config.colorblindMode || 'none').toLowerCase();
    const filterAttr = cbMode !== 'none' ? ' filter="url(#flt-colorblind-sim)"' : '';
    const areaDesc = isMultiUF
      ? `${allItems.length} municípios em ${ufSiglas.join(', ')}`
      : isMulti
        ? `${allItems.length} municípios de ${primaryItem.ufSigla}`
        : `${primaryItem.nome} (${primaryItem.ufSigla})`;
    const svg =
      `<title>${esc(finalTitle)}</title>` +
      `<desc>Prancha cartográfica vetorial gerada pelo CartoBrasil Studio para ${esc(areaDesc)}; projeção ${esc(config.projectionId || 'geo-sirgas')} e datum SIRGAS 2000.</desc>` +
      `${defsSvg}<g id="sheet-content"${filterAttr}>${sheetBody}</g>`;

    const sheetMeta = {
      svg,
      width: W,
      height: H,
      layout,
      theme,
      mainResult,
      finalTitle,
      choroplethModel,
    };

    // Lifecycle hook onSheetComposed
    if (plugins && typeof plugins.runLifecycleHook === 'function') {
      plugins.runLifecycleHook('onSheetComposed', sheetMeta);
    }

    return sheetMeta;
  }

  return {
    composeSheet,
    renderMainMap,
    renderSouthAmericaInset,
    renderStateInset,
  };
});
