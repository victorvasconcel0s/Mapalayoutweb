/* ==========================================================================
   CartoBrasil Studio v3 — Controlador Principal da Aplicação GIS Studio
   --------------------------------------------------------------------------
   • Store Reativo (Undo/Redo 50 estados + Projetos .carto.json + Rascunho)
   • 4 modos territoriais: Município, Reg. Imediata, Reg. Intermediária, UF
   • Busca nacional difusa (5.571 mun., Ctrl+K) & Área Composta Multi-UF
   • Projeções SIRGAS 2000 (Geográfico, UTM, Albers, Policônica) + Escala Fixa
   • Coropléticos (IBGE Censo 2022 em lote & CSV) + Camadas GeoJSON/KML/GPX/WKT
   • Pontos Amostrais (GMS, Dec., UTM + Lote CSV) & Anotações Georreferenciadas
   • Palco interativo 60 FPS (stageController), Auditor Cartográfico ABNT/Q1
   • Plugins Comunitários (SDK v3), Temas JSON e Exportadores 150/300/600 DPI
   ========================================================================== */
(function () {
  'use strict';

  const cb = window.CartoBrasil || {};
  const {
    store,
    plugins,
    stageController,
    ibge,
    themes,
    projections,
    choropleth,
    layerImporter,
    composer,
    exporter,
    elements,
    i18n,
    geo,
  } = cb;

  /* ==================== UTILITÁRIOS DE DOM & FORMATAÇÃO ==================== */

  function esc(str) {
    if (elements && typeof elements.esc === 'function') return elements.esc(str);
    return String(str == null ? '' : str).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  function $(id) {
    return document.getElementById(id);
  }

  function setVisible(node, visible, displayWhenVisible = '') {
    if (!node) return;
    node.hidden = !visible;
    node.style.display = visible ? displayWhenVisible : 'none';
  }

  function slugify(str) {
    return String(str || 'mapa')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase();
  }

  function normalizeProjectionId(rawId) {
    const id = String(rawId || 'geo-sirgas').trim();
    if (projections && typeof projections.getProjection === 'function') {
      if (projections.getProjection(id)) return id;
      if (id === 'albers-br' && projections.getProjection('albers-ibge')) return 'albers-ibge';
      if (id === 'polyconic-br' && projections.getProjection('polyconic-ibge')) return 'polyconic-ibge';
    }
    return 'geo-sirgas';
  }

  function normalizeSelectionMode(rawMode) {
    const m = String(rawMode || 'municipio').trim().toLowerCase();
    if (m === 'imediata' || m === 'intermediaria' || m === 'uf' || m === 'municipio') return m;
    if (m === 'municipality' || m === 'multi') return 'municipio';
    if (m === 'region') return 'imediata';
    return 'municipio';
  }

  function buildBaseFilename(bundle, config, suffix = '') {
    if (exporter && typeof exporter.buildBaseFilename === 'function') {
      return exporter.buildBaseFilename(bundle, config, suffix);
    }
    const p = (bundle && bundle.primaryItem) || { nome: 'brasil', ufSigla: 'br' };
    const count = (bundle && bundle.allItems && bundle.allItems.length) || 1;
    const base =
      count > 1
        ? `mapa_area_estudo_${count}_mun_${p.ufSigla}`
        : `mapa_localizacao_${p.nome}_${p.ufSigla}`;
    return slugify(`${base}_${(config && config.themeId) || 'abnt'}${suffix ? '_' + suffix : ''}`);
  }

  function downloadBlob(blob, filename) {
    if (exporter && typeof exporter.triggerDownload === 'function') {
      exporter.triggerDownload(blob, filename);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function isEditableTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(target.isContentEditable);
  }

  function makeUid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  /* ==================== ESTADO DE EXECUÇÃO (RUNTIME) ==================== */

  const runtime = {
    catalog: [],
    catalogById: new Map(),
    groups: { ufs: [], imediatasByUF: {}, intermediariasByUF: {} },
    selectionMode: 'municipio', // 'municipio' | 'imediata' | 'intermediaria' | 'uf'
    regionName: '',
    selectedUFId: '',
    selectedRegionId: '',
    primaryItem: null,
    extraItems: [],
    bundle: null,
    sheetMeta: null,
    stageScale: 1,
    fitMode: true,
    stageCtrl: null,
    choroCsvData: null,
    lastAuditResult: null,
    loadToken: 0,
    syncingForm: false,
    pendingAnnotation: null,
    lastHoverInspectTs: 0,
  };

  function getConfig() {
    return store.getState().config;
  }

  /* ==================== REFERÊNCIAS DOM COMPLETAS ==================== */

  const el = {
    // Cabeçalho
    btnUndo: $('btnUndo'),
    btnRedo: $('btnRedo'),
    btnSaveProject: $('btnSaveProject'),
    btnLoadProject: $('btnLoadProject'),
    inpLoadProjectFile: $('inpLoadProjectFile'),
    btnToggleUiTheme: $('btnToggleUiTheme'),

    // Aba 1: Território
    inpGlobalSearch: $('inpGlobalSearch'),
    searchResults: $('searchResults'),
    selectionModePills: $('selectionModePills'),
    selUF: $('selUF'),
    wrapSelMunicipio: $('wrapSelMunicipio'),
    selMunicipio: $('selMunicipio'),
    wrapSelRegion: $('wrapSelRegion'),
    lblSelRegion: $('lblSelRegion'),
    selRegion: $('selRegion'),
    btnClearExtraMuns: $('btnClearExtraMuns'),
    studyChips: $('studyChips'),
    inpAddExtraSearch: $('inpAddExtraSearch'),
    extraSearchResults: $('extraSearchResults'),
    censoStatsCard: $('censoStatsCard'),
    censoIbgeCodePill: $('censoIbgeCodePill'),
    censoValPop: $('censoValPop'),
    censoValArea: $('censoValArea'),
    censoValDens: $('censoValDens'),
    censoHierarchyNote: $('censoHierarchyNote'),
    sidebarPresets: $('sidebarPresets'),
    welcomePresets: $('welcomePresets'),

    // Aba 2: Estilo, Projeção & Prancha
    selProjection: $('selProjection'),
    selCoordMode: $('selCoordMode'),
    selFixedScale: $('selFixedScale'),
    selCoordSides: $('selCoordSides'),
    rngMapMargin: $('rngMapMargin'),
    lblMapMarginVal: $('lblMapMarginVal'),
    btnImportThemeJson: $('btnImportThemeJson'),
    btnExportThemeJson: $('btnExportThemeJson'),
    inpThemeJsonFile: $('inpThemeJsonFile'),
    themeGrid: $('themeGrid'),
    selLayout: $('selLayout'),
    selFontPairing: $('selFontPairing'),
    selLang: $('selLang'),
    selColorblind: $('selColorblind'),
    swatchRow: $('swatchRow'),
    selPattern: $('selPattern'),
    inpCustomColor: $('inpCustomColor'),
    selArtStyle: $('selArtStyle'),
    selBasemapStyle: $('selBasemapStyle'),
    rngShadowIntensity: $('rngShadowIntensity'),
    lblShadowIntensityVal: $('lblShadowIntensityVal'),
    btnUploadBasemapImage: $('btnUploadBasemapImage'),
    inpBasemapImageFile: $('inpBasemapImageFile'),
    btnClearBasemapImage: $('btnClearBasemapImage'),
    basemapImageStatus: $('basemapImageStatus'),

    // Aba 3: Camadas SIG, Coroplético & Pontos
    chkChoroplethEnabled: $('chkChoroplethEnabled'),
    choroplethControls: $('choroplethControls'),
    selChoroSource: $('selChoroSource'),
    choroCsvBox: $('choroCsvBox'),
    btnUploadChoroCsv: $('btnUploadChoroCsv'),
    inpChoroCsvFile: $('inpChoroCsvFile'),
    wrapChoroCsvCol: $('wrapChoroCsvCol'),
    selChoroCsvCol: $('selChoroCsvCol'),
    choroCsvStatus: $('choroCsvStatus'),
    selChoroMethod: $('selChoroMethod'),
    selChoroClasses: $('selChoroClasses'),
    selChoroRamp: $('selChoroRamp'),
    choroRampPreview: $('choroRampPreview'),
    inpChoroLabel: $('inpChoroLabel'),
    inpChoroUnit: $('inpChoroUnit'),

    vectorDropBox: $('vectorDropBox'),
    inpVectorFile: $('inpVectorFile'),
    customLayersList: $('customLayersList'),

    btnToggleBatchCsv: $('btnToggleBatchCsv'),
    batchCsvPanel: $('batchCsvPanel'),
    txtBatchCsv: $('txtBatchCsv'),
    btnImportBatchCsv: $('btnImportBatchCsv'),
    btnUploadPointsCsvFile: $('btnUploadPointsCsvFile'),
    inpPointsCsvFile: $('inpPointsCsvFile'),
    inpPtName: $('inpPtName'),
    inpPtGroup: $('inpPtGroup'),
    inpPtLat: $('inpPtLat'),
    inpPtLon: $('inpPtLon'),
    selPtShape: $('selPtShape'),
    inpPtColor: $('inpPtColor'),
    btnAddPointManual: $('btnAddPointManual'),
    btnClearAllPoints: $('btnClearAllPoints'),
    inpPointsLegend: $('inpPointsLegend'),
    pointsList: $('pointsList'),

    // Aba 4: Elementos, Textos & Acabamento
    inpAuthor: $('inpAuthor'),
    inpCustomTitle: $('inpCustomTitle'),
    inpCustomSubtitle: $('inpCustomSubtitle'),
    inpCustomLegendStudy: $('inpCustomLegendStudy'),
    selFrameStyle: $('selFrameStyle'),
    selCompassStyle: $('selCompassStyle'),
    selScaleStyle: $('selScaleStyle'),
    rngMapZoom: $('rngMapZoom'),
    lblZoomVal: $('lblZoomVal'),
    chkGraticule: $('chkGraticule'),
    chkNeighbors: $('chkNeighbors'),
    chkNeighborLabels: $('chkNeighborLabels'),
    chkStudyLabels: $('chkStudyLabels'),
    chkInsets: $('chkInsets'),
    chkCoastalBathymetry: $('chkCoastalBathymetry'),
    chkInsetConnectors: $('chkInsetConnectors'),
    chkHighResStateMesh: $('chkHighResStateMesh'),
    btnClearAnnotations: $('btnClearAnnotations'),
    annotationsList: $('annotationsList'),

    // Aba 5: Plugins
    btnLoadPluginFile: $('btnLoadPluginFile'),
    inpPluginFile: $('inpPluginFile'),
    pluginsList: $('pluginsList'),

    // Rodapé Sidebar
    btnGenerate: $('btnGenerate'),
    cacheStatsLabel: $('cacheStatsLabel'),
    btnClearCache: $('btnClearCache'),

    // Workspace & Barra Superior
    appShell: $('appShell'),
    workspaceArea: $('workspaceArea'),
    btnToggleSidebar: $('btnToggleSidebar'),
    btnOpenShortcutsModal: $('btnOpenShortcutsModal'),
    territorySummaryPill: $('territorySummaryPill'),
    btnOpenAuditModal: $('btnOpenAuditModal'),
    auditScoreText: $('auditScoreText'),
    btnZoomOut: $('btnZoomOut'),
    btnZoomFit: $('btnZoomFit'),
    btnZoomIn: $('btnZoomIn'),
    btnOpenAcademicModal: $('btnOpenAcademicModal'),
    btnShareLink: $('btnShareLink'),
    btnExportMenuToggle: $('btnExportMenuToggle'),
    exportMenu: $('exportMenu'),
    pluginExportersContainer: $('pluginExportersContainer'),

    // Barra flutuante & Palco
    btnResetMapView: $('btnResetMapView'),
    stageViewport: $('stageViewport'),
    sheetFrame: $('sheetFrame'),
    sheetSvg: $('sheetSvg'),
    hoverInspectorPill: $('hoverInspectorPill'),
    measurePill: $('measurePill'),
    measureText: $('measureText'),
    btnUndoMeasure: $('btnUndoMeasure'),
    btnMeasureToPoints: $('btnMeasureToPoints'),
    btnClearMeasure: $('btnClearMeasure'),
    annotationPopover: $('annotationPopover'),
    inpAnnText: $('inpAnnText'),
    inpAnnColor: $('inpAnnColor'),
    inpAnnBg: $('inpAnnBg'),
    selAnnSize: $('selAnnSize'),
    btnAnnSave: $('btnAnnSave'),
    btnAnnCancel: $('btnAnnCancel'),
    dropZoneOverlay: $('dropZoneOverlay'),
    stageOverlay: $('stageOverlay'),
    overlayCard: $('overlayCard'),
    statusMessage: $('statusMessage'),
    cursorCoords: $('cursorCoords'),

    // Modais & Toast
    academicModal: $('academicModal'),
    btnCloseAcademicModal: $('btnCloseAcademicModal'),
    txtMethodPt: $('txtMethodPt'),
    txtMethodEn: $('txtMethodEn'),
    txtAbntCaption: $('txtAbntCaption'),
    txtLatex: $('txtLatex'),
    txtBibtex: $('txtBibtex'),
    txtLatexPoints: $('txtLatexPoints'),

    auditModal: $('auditModal'),
    btnCloseAuditModal: $('btnCloseAuditModal'),
    auditSummaryBanner: $('auditSummaryBanner'),
    auditChecksList: $('auditChecksList'),
    shortcutsModal: $('shortcutsModal'),
    btnCloseShortcutsModal: $('btnCloseShortcutsModal'),
    toast: $('toast'),
  };

  /* ==================== FEEDBACK (TOAST / STATUS / CACHE) ==================== */

  let toastTimer = null;
  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = String(msg || '');
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 3400);
  }

  function setStatus(text, kind = '') {
    if (!el.statusMessage) return;
    el.statusMessage.textContent = text;
    el.statusMessage.className = 'status-msg' + (kind ? ' ' + kind : '');
  }

  async function refreshCacheStats() {
    if (!el.cacheStatsLabel || !ibge || typeof ibge.getCacheStats !== 'function') return;
    try {
      const stats = await ibge.getCacheStats();
      const count = stats && isFinite(stats.count) ? stats.count : 0;
      const kb = stats && isFinite(stats.approxKB) ? stats.approxKB : 0;
      const sizeStr = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
      el.cacheStatsLabel.textContent =
        count > 0
          ? `Cache IBGE: ${count} itens (${sizeStr}) · SIRGAS 2000`
          : 'IBGE Malhas v3 · SIRGAS 2000';
    } catch (_e) {
      el.cacheStatsLabel.textContent = 'IBGE Malhas v3 · SIRGAS 2000';
    }
  }

  function updateUndoRedoButtons() {
    if (el.btnUndo) el.btnUndo.disabled = !store.canUndo();
    if (el.btnRedo) el.btnRedo.disabled = !store.canRedo();
  }

  let draftTimer = null;
  function scheduleSaveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        store.saveDraft();
      } catch (_e) {}
    }, 650);
  }

  /* ==================== RENDERIZADORES DE UI DINÂMICA ==================== */

  function renderProjectionOptions() {
    if (!el.selProjection || !projections) return;
    const list = projections.listProjections();
    const cur = normalizeProjectionId(getConfig().projectionId);
    el.selProjection.innerHTML = list
      .map(
        (p) =>
          `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`
      )
      .join('');
    el.selProjection.value = cur;
  }

  function renderThemeCards() {
    if (!el.themeGrid || !themes) return;
    const curId = getConfig().themeId;
    const list = typeof themes.listThemes === 'function' ? themes.listThemes() : Object.values(themes.THEMES);
    el.themeGrid.innerHTML = list
      .map(
        (t) => `
        <button type="button" class="theme-card ${t.id === curId ? 'active' : ''}" data-theme-id="${esc(t.id)}" title="${esc(t.description || '')}">
          <div class="theme-preview-map" aria-hidden="true">
            <svg viewBox="0 0 148 58" focusable="false">
              <rect width="148" height="58" rx="7" fill="${esc(t.sheetBg)}"/>
              <rect x="8" y="7" width="92" height="44" rx="3" fill="${esc(t.mapBg)}" stroke="${esc(t.outerStroke)}" stroke-width="0.8"/>
              <path d="M15 42 L26 25 L39 32 L51 15 L69 23 L84 13 L91 45 Z" fill="${esc(t.munNeighborFill)}" stroke="${esc(t.munNeighborStroke)}" stroke-width="0.9"/>
              <path d="M35 40 L45 24 L61 29 L72 18 L79 43 Z" fill="${esc(t.defaultAccent)}" fill-opacity="0.82" stroke="${esc(t.studyStroke)}" stroke-width="1.2"/>
              <path d="M12 18 H95 M12 32 H95 M31 9 V49 M62 9 V49" stroke="${esc(t.graticule)}" stroke-width="0.42" opacity="0.42"/>
              <rect x="106" y="10" width="34" height="18" rx="2" fill="${esc(t.boxBg)}" stroke="${esc(t.boxBorder)}" stroke-width="0.7"/>
              <rect x="106" y="32" width="34" height="16" rx="2" fill="${esc(t.boxHeaderBg)}" stroke="${esc(t.boxBorder)}" stroke-width="0.7"/>
              <path d="M111 19 h19 M111 39 h19" stroke="${esc(t.textMuted)}" stroke-width="1.1" stroke-linecap="round"/>
            </svg>
          </div>
          <div class="theme-card-title">${esc(t.name)}</div>
          <div class="theme-card-badge">${esc(t.badge || 'Tema')}</div>
        </button>`
      )
      .join('');

    el.themeGrid.querySelectorAll('.theme-card').forEach((btn) => {
      btn.addEventListener('click', () => applyThemeSelection(btn.dataset.themeId, true));
    });
  }

  function renderLayoutOptions() {
    if (!el.selLayout || !themes) return;
    const cur = getConfig().layoutId;
    const list = typeof themes.listLayouts === 'function' ? themes.listLayouts() : Object.values(themes.LAYOUTS);
    el.selLayout.innerHTML = list
      .map(
        (l) =>
          `<option value="${esc(l.id)}" ${l.id === cur ? 'selected' : ''}>${esc(l.name)} (${esc(l.subtitle)})</option>`
      )
      .join('');
    el.selLayout.value = cur;
  }

  function renderFontPairingOptions() {
    if (!el.selFontPairing || !themes || !Array.isArray(themes.FONT_PAIRINGS)) return;
    const cur = getConfig().fontPairing || 'auto';
    el.selFontPairing.innerHTML = themes.FONT_PAIRINGS.map(
      (fp) => `<option value="${esc(fp.id)}" ${fp.id === cur ? 'selected' : ''}>${esc(fp.name)}</option>`
    ).join('');
    el.selFontPairing.value = cur;
  }

  function renderLanguageOptions() {
    if (!el.selLang || !i18n) return;
    const cur = getConfig().lang || 'pt';
    const list =
      typeof i18n.listLanguages === 'function'
        ? i18n.listLanguages()
        : [
            { code: 'pt', name: 'Português (ABNT)' },
            { code: 'en', name: 'English (Journal Q1)' },
            { code: 'es', name: 'Español (LatAm)' },
          ];
    el.selLang.innerHTML = list
      .map(
        (l) => `<option value="${esc(l.code)}" ${l.code === cur ? 'selected' : ''}>${esc(l.name)}</option>`
      )
      .join('');
    el.selLang.value = cur;
  }

  function renderSwatches() {
    if (!el.swatchRow || !themes) return;
    const curHex = (getConfig().accentColor || '#B8332A').toLowerCase();
    el.swatchRow.innerHTML = themes.COLOR_SWATCHES.map(
      (s) =>
        `<button type="button" class="swatch-btn ${s.hex.toLowerCase() === curHex ? 'active' : ''}" style="background:${esc(s.hex)}" data-hex="${esc(s.hex)}" title="${esc(s.label)}"></button>`
    ).join('');

    el.swatchRow.querySelectorAll('.swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAccentColor(btn.dataset.hex, true);
        rerenderIfReady();
      });
    });
  }

  function renderPresetButtons() {
    if (!themes || !Array.isArray(themes.SHOWCASE_PRESETS)) return;
    const html = themes.SHOWCASE_PRESETS.map(
      (p, idx) => `
      <button type="button" class="preset-btn" data-preset-idx="${idx}">
        <strong>${esc(p.label)}</strong>
        <span>${esc(p.desc)}</span>
      </button>`
    ).join('');

    if (el.sidebarPresets) el.sidebarPresets.innerHTML = html;
    if (el.welcomePresets) el.welcomePresets.innerHTML = html;

    document.querySelectorAll('[data-preset-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = themes.SHOWCASE_PRESETS[Number(btn.dataset.presetIdx)];
        if (preset) activateShowcasePreset(preset);
      });
    });
  }

  function renderChoroplethRampOptions() {
    if (!el.selChoroRamp || !choropleth || !choropleth.COLOR_RAMPS) return;
    const curRamp = (getConfig().choropleth && getConfig().choropleth.rampId) || 'ylorrd';
    el.selChoroRamp.innerHTML = Object.values(choropleth.COLOR_RAMPS)
      .map(
        (r) =>
          `<option value="${esc(r.id)}" ${r.id === curRamp ? 'selected' : ''}>${esc(r.name)}</option>`
      )
      .join('');
    el.selChoroRamp.value = curRamp;
    updateChoroplethRampPreview();
  }

  function updateChoroplethRampPreview() {
    if (!el.choroRampPreview || !choropleth) return;
    const ch = getConfig().choropleth || {};
    const rampId = ch.rampId || 'ylorrd';
    const numClasses = Number(ch.numClasses) || 5;
    const colors = choropleth.sampleRamp(rampId, numClasses);
    el.choroRampPreview.innerHTML = colors
      .map((c) => `<span style="background:${esc(c)}" title="${esc(c)}"></span>`)
      .join('');
  }

  function syncChoroplethControlsVisibility() {
    const ch = getConfig().choropleth || {};
    const enabled = Boolean(ch.enabled);
    setVisible(el.choroplethControls, enabled, 'flex');
    const isCsv = (ch.source || 'ibge-pop') === 'csv';
    setVisible(el.choroCsvBox, enabled && isCsv, 'flex');
    const hasCsvCols = Boolean(
      runtime.choroCsvData &&
        Array.isArray(runtime.choroCsvData.numericColumns) &&
        runtime.choroCsvData.numericColumns.length > 0
    );
    setVisible(el.wrapChoroCsvCol, enabled && isCsv && hasCsvCols, '');
  }

  function setAccentColor(hex, recordHistory = true) {
    const cleanHex = /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? hex : '#B8332A';
    store.setConfig({ accentColor: cleanHex }, { recordHistory });
    if (el.inpCustomColor) el.inpCustomColor.value = cleanHex;
    if (el.swatchRow) {
      el.swatchRow.querySelectorAll('.swatch-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.hex.toLowerCase() === cleanHex.toLowerCase());
      });
    }
  }

  function applyThemeSelection(themeId, adoptThemeDefaults = true, recordHistory = true) {
    const t = themes.getTheme(themeId);
    const patch = { themeId: t.id };
    if (adoptThemeDefaults) {
      patch.accentColor = t.defaultAccent;
      patch.patternMode = t.defaultPattern;
      patch.frameStyle = t.defaultFrame;
      patch.compassStyle = t.defaultCompass;
      patch.scaleStyle = t.defaultScale;
      if (t.defaultProjection) {
        patch.projectionId = normalizeProjectionId(t.defaultProjection);
      }
    }
    store.setConfig(patch, { recordHistory });
    syncFormControlsFromState();
    rerenderIfReady();
  }

  function updateZoomUI(zoomVal) {
    const z = isFinite(zoomVal) && zoomVal > 0 ? zoomVal : 1;
    if (el.lblZoomVal) el.lblZoomVal.textContent = `${z.toFixed(2)}×`;
    if (el.rngMapZoom) {
      const min = parseFloat(el.rngMapZoom.min) || 0.45;
      const max = parseFloat(el.rngMapZoom.max) || 3.5;
      el.rngMapZoom.value = String(Math.max(min, Math.min(max, z)));
    }
  }

  function syncFormControlsFromState() {
    runtime.syncingForm = true;
    try {
      const cfg = getConfig();
      const ch = cfg.choropleth || {};

      // Tab 2
      if (el.selProjection) el.selProjection.value = normalizeProjectionId(cfg.projectionId);
      if (el.selCoordMode) el.selCoordMode.value = cfg.coordMode || 'dms';
      if (el.selFixedScale) el.selFixedScale.value = String(cfg.fixedScaleDenom || 0);
      if (el.selCoordSides) el.selCoordSides.value = cfg.coordSides || 'all';
      if (el.rngMapMargin) el.rngMapMargin.value = String(isFinite(cfg.mapMargin) ? cfg.mapMargin : 0.18);
      if (el.lblMapMarginVal) el.lblMapMarginVal.textContent = `${Math.round((isFinite(cfg.mapMargin) ? cfg.mapMargin : 0.18) * 100)}%`;
      if (el.selLayout) el.selLayout.value = cfg.layoutId;
      if (el.selFontPairing) el.selFontPairing.value = cfg.fontPairing || 'auto';
      if (el.selLang) el.selLang.value = cfg.lang || 'pt';
      if (el.selColorblind) el.selColorblind.value = cfg.colorblindMode || 'none';
      if (el.selPattern) el.selPattern.value = cfg.patternMode || 'solid';
      if (el.inpCustomColor) el.inpCustomColor.value = cfg.accentColor || '#B8332A';
      if (el.selArtStyle) el.selArtStyle.value = cfg.artStyle || 'relevo';
      if (el.selBasemapStyle) el.selBasemapStyle.value = cfg.basemapStyle || 'papel-antigo';
      if (el.rngShadowIntensity) el.rngShadowIntensity.value = String(isFinite(cfg.shadowIntensity) ? cfg.shadowIntensity : 0.28);
      if (el.lblShadowIntensityVal) el.lblShadowIntensityVal.textContent = `${Math.round((isFinite(cfg.shadowIntensity) ? cfg.shadowIntensity : 0.28) * 100)}%`;
      if (el.basemapImageStatus) {
        el.basemapImageStatus.textContent = cfg.basemapImage
          ? `Imagem personalizada incorporada (${Math.max(1, Math.round((cfg.basemapImage.length * 3) / 4096))} KB estimados).`
          : 'PNG, JPG ou WebP até 1,5 MB; a imagem fica incorporada ao SVG/projeto.';
      }
      if (el.themeGrid) {
        el.themeGrid.querySelectorAll('.theme-card').forEach((c) => {
          c.classList.toggle('active', c.dataset.themeId === cfg.themeId);
        });
      }
      if (el.swatchRow) {
        const curHex = (cfg.accentColor || '#B8332A').toLowerCase();
        el.swatchRow.querySelectorAll('.swatch-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.hex.toLowerCase() === curHex);
        });
      }

      // Tab 3 — Choropleth
      if (el.chkChoroplethEnabled) el.chkChoroplethEnabled.checked = Boolean(ch.enabled);
      if (el.selChoroSource) el.selChoroSource.value = ch.source || 'ibge-pop';
      if (el.selChoroMethod) el.selChoroMethod.value = ch.method || 'jenks';
      if (el.selChoroClasses) el.selChoroClasses.value = String(ch.numClasses || 5);
      if (el.selChoroRamp) el.selChoroRamp.value = ch.rampId || 'ylorrd';
      if (el.inpChoroLabel) el.inpChoroLabel.value = ch.label || '';
      if (el.inpChoroUnit) el.inpChoroUnit.value = ch.unit || '';
      syncChoroplethControlsVisibility();
      updateChoroplethRampPreview();

      // Tab 3 — Pontos
      if (el.inpPointsLegend) el.inpPointsLegend.value = cfg.pointsLegendLabel || '';

      // Tab 4 — Elementos
      if (el.inpAuthor) el.inpAuthor.value = cfg.author || '';
      if (el.inpCustomTitle) el.inpCustomTitle.value = cfg.customTitle || '';
      if (el.inpCustomSubtitle) el.inpCustomSubtitle.value = cfg.customSubtitle || '';
      if (el.inpCustomLegendStudy) el.inpCustomLegendStudy.value = cfg.customLegendStudy || '';
      if (el.selFrameStyle) el.selFrameStyle.value = cfg.frameStyle || 'zebra';
      if (el.selCompassStyle) el.selCompassStyle.value = cfg.compassStyle || 'rose8';
      if (el.selScaleStyle) el.selScaleStyle.value = cfg.scaleStyle || 'double';
      updateZoomUI(cfg.mapZoom);
      if (el.chkGraticule) el.chkGraticule.checked = cfg.showGraticule !== false;
      if (el.chkNeighbors) el.chkNeighbors.checked = cfg.showNeighbors !== false;
      if (el.chkNeighborLabels) el.chkNeighborLabels.checked = cfg.showNeighborLabels !== false;
      if (el.chkStudyLabels) el.chkStudyLabels.checked = cfg.showStudyLabels !== false;
      if (el.chkInsets) el.chkInsets.checked = cfg.showInsets !== false;
      if (el.chkCoastalBathymetry) el.chkCoastalBathymetry.checked = cfg.showCoastalBathymetry !== false;
      if (el.chkInsetConnectors) el.chkInsetConnectors.checked = cfg.showInsetConnectors !== false;
      if (el.chkHighResStateMesh) el.chkHighResStateMesh.checked = Boolean(cfg.highResStateMesh);
    } finally {
      runtime.syncingForm = false;
    }
  }

  /* ==================== ABA 1: TERRITÓRIO (4 MODOS + MULTI-UF) ==================== */

  function populateUFSelectors() {
    if (!el.selUF) return;
    runtime.groups = ibge.getTerritorialGroups(runtime.catalog);
    el.selUF.innerHTML =
      '<option value="">Selecione a UF…</option>' +
      runtime.groups.ufs
        .map(
          (u) =>
            `<option value="${esc(u.id)}">${esc(u.nome)} (${esc(u.sigla)}) — ${u.count} mun.</option>`
        )
        .join('');
  }

  function populateMunicipiosForUF(ufId, selectedMunId = '') {
    if (!el.selMunicipio) return;
    if (!ufId) {
      el.selMunicipio.disabled = true;
      el.selMunicipio.innerHTML = '<option value="">Selecione a UF</option>';
      return;
    }
    const list = runtime.catalog
      .filter((m) => m.ufId === String(ufId))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    el.selMunicipio.innerHTML =
      '<option value="">Selecione o município…</option>' +
      list
        .map(
          (m) =>
            `<option value="${esc(m.id)}" ${m.id === String(selectedMunId) ? 'selected' : ''}>${esc(m.nome)}</option>`
        )
        .join('');
    el.selMunicipio.disabled = false;
  }

  function populateRegionsForUF(ufId, mode, selectedRegionId = '') {
    if (!el.selRegion) return;
    if (!ufId) {
      el.selRegion.disabled = true;
      el.selRegion.innerHTML = '<option value="">Selecione a UF</option>';
      return;
    }
    const map =
      mode === 'intermediaria'
        ? runtime.groups.intermediariasByUF
        : runtime.groups.imediatasByUF;
    const list = (map && map[String(ufId)]) || [];
    const placeholder =
      mode === 'intermediaria'
        ? 'Selecione a Região Intermediária…'
        : 'Selecione a Região Imediata…';

    el.selRegion.innerHTML =
      `<option value="">${placeholder}</option>` +
      list
        .map(
          (g) =>
            `<option value="${esc(g.id)}" ${String(g.id) === String(selectedRegionId) ? 'selected' : ''}>${esc(g.nome)} (${g.count} mun.)</option>`
        )
        .join('');
    el.selRegion.disabled = list.length === 0;
  }

  function setSelectionModeUI(mode) {
    const norm = normalizeSelectionMode(mode);
    runtime.selectionMode = norm;

    if (el.selectionModePills) {
      el.selectionModePills.querySelectorAll('.mode-pill-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.selMode === norm);
      });
    }

    if (norm === 'municipio') {
      setVisible(el.wrapSelMunicipio, true, '');
      setVisible(el.wrapSelRegion, false);
      populateMunicipiosForUF(
        el.selUF ? el.selUF.value : '',
        runtime.primaryItem ? runtime.primaryItem.id : ''
      );
    } else if (norm === 'imediata' || norm === 'intermediaria') {
      setVisible(el.wrapSelMunicipio, false);
      setVisible(el.wrapSelRegion, true, '');
      if (el.lblSelRegion) {
        el.lblSelRegion.textContent =
          norm === 'intermediaria' ? 'Região Intermediária' : 'Região Imediata';
      }
      populateRegionsForUF(el.selUF ? el.selUF.value : '', norm, runtime.selectedRegionId);
    } else if (norm === 'uf') {
      setVisible(el.wrapSelMunicipio, false);
      setVisible(el.wrapSelRegion, false);
    }
  }

  function syncStoreSelection() {
    store.setSelection({
      primaryId: runtime.primaryItem ? runtime.primaryItem.id : null,
      extraIds: runtime.extraItems.map((x) => x.id),
      selectionMode: runtime.selectionMode,
      regionName: runtime.regionName || '',
    });
  }

  function findCapitalMunItemForUF(ufId, fallbackMunIds) {
    const caps = window.CARTO_BRAZIL_CAPITALS || [];
    const cap = caps.find((c) => String(c.ufId) === String(ufId));
    if (cap && runtime.catalogById.has(String(cap.munId))) {
      return runtime.catalogById.get(String(cap.munId));
    }
    if (Array.isArray(fallbackMunIds) && fallbackMunIds.length) {
      return runtime.catalogById.get(String(fallbackMunIds[0])) || null;
    }
    return null;
  }

  function selectEntireUF(ufId, autoGenerate = true, preferredPrimaryId = null) {
    const ufEntry = runtime.groups.ufs.find((u) => String(u.id) === String(ufId));
    if (!ufEntry || !ufEntry.munIds.length) return false;

    const primary =
      (preferredPrimaryId && runtime.catalogById.get(String(preferredPrimaryId))) ||
      findCapitalMunItemForUF(ufEntry.id, ufEntry.munIds);
    if (!primary) return false;

    const extras = [];
    for (let i = 0; i < ufEntry.munIds.length; i++) {
      const id = ufEntry.munIds[i];
      if (id === primary.id) continue;
      const item = runtime.catalogById.get(id);
      if (item) extras.push(item);
    }

    runtime.selectionMode = 'uf';
    runtime.regionName = ufEntry.nome;
    runtime.selectedUFId = String(ufEntry.id);
    runtime.selectedRegionId = '';
    runtime.primaryItem = primary;
    runtime.extraItems = extras;

    if (el.selUF) el.selUF.value = String(ufEntry.id);
    setSelectionModeUI('uf');
    if (el.btnGenerate) el.btnGenerate.disabled = false;
    if (el.inpAddExtraSearch) el.inpAddExtraSearch.disabled = false;

    store.setConfig({ panLon: 0, panLat: 0, mapZoom: 1, fixedScaleDenom: 0 }, { recordHistory: false });
    syncStoreSelection();
    renderStudyChips();
    if (autoGenerate) generateMap();
    return true;
  }

  function selectRegionById(ufId, mode, regionId, autoGenerate = true) {
    const map =
      mode === 'intermediaria'
        ? runtime.groups.intermediariasByUF
        : runtime.groups.imediatasByUF;
    const list = (map && map[String(ufId)]) || [];
    const group = list.find((g) => String(g.id) === String(regionId));
    if (!group || !group.munIds.length) return false;

    const items = group.munIds.map((id) => runtime.catalogById.get(id)).filter(Boolean);
    if (!items.length) return false;

    const normReg = ibge.normalizeSearch(group.nome);
    const poleIdx = items.findIndex((it) => ibge.normalizeSearch(it.nome) === normReg);
    const primary = poleIdx >= 0 ? items[poleIdx] : items[0];
    const extras = items.filter((it) => it.id !== primary.id);

    runtime.selectionMode = mode;
    runtime.regionName = group.nome;
    runtime.selectedUFId = String(ufId);
    runtime.selectedRegionId = String(group.id);
    runtime.primaryItem = primary;
    runtime.extraItems = extras;

    if (el.selUF) el.selUF.value = String(ufId);
    setSelectionModeUI(mode);
    if (el.selRegion) el.selRegion.value = String(group.id);
    if (el.btnGenerate) el.btnGenerate.disabled = false;
    if (el.inpAddExtraSearch) el.inpAddExtraSearch.disabled = false;

    store.setConfig({ panLon: 0, panLat: 0, mapZoom: 1, fixedScaleDenom: 0 }, { recordHistory: false });
    syncStoreSelection();
    renderStudyChips();
    if (autoGenerate) generateMap();
    return true;
  }

  function selectPrimaryById(munId, autoGenerate = true, preserveExtras = false) {
    const item = runtime.catalogById.get(String(munId));
    if (!item) return false;

    runtime.primaryItem = item;
    runtime.selectedUFId = item.ufId;
    if (!preserveExtras) {
      runtime.extraItems = [];
      runtime.regionName = '';
      runtime.selectedRegionId = '';
      setSelectionModeUI('municipio');
    } else {
      runtime.extraItems = runtime.extraItems.filter((x) => x.id !== item.id);
    }

    if (el.selUF) el.selUF.value = item.ufId;
    populateMunicipiosForUF(item.ufId, item.id);
    if (el.btnGenerate) el.btnGenerate.disabled = false;
    if (el.inpAddExtraSearch) el.inpAddExtraSearch.disabled = false;

    syncStoreSelection();
    renderStudyChips();
    if (autoGenerate) generateMap();
    return true;
  }

  function renderStudyChips() {
    if (!el.studyChips) return;
    if (!runtime.primaryItem) {
      el.studyChips.innerHTML = '<span class="help-note">Nenhum município selecionado ainda.</span>';
      setVisible(el.btnClearExtraMuns, false);
      if (el.inpAddExtraSearch) el.inpAddExtraSearch.disabled = true;
      return;
    }

    if (el.inpAddExtraSearch) el.inpAddExtraSearch.disabled = false;

    let html = `<span class="chip primary" title="Município principal">${esc(runtime.primaryItem.nome)} – ${esc(runtime.primaryItem.ufSigla)}</span>`;

    const totalExtras = runtime.extraItems.length;
    const maxVisible = totalExtras > 10 ? 8 : totalExtras;

    for (let i = 0; i < maxVisible; i++) {
      const ex = runtime.extraItems[i];
      const label =
        ex.ufSigla !== runtime.primaryItem.ufSigla
          ? `${ex.nome} – ${ex.ufSigla}`
          : ex.nome;
      html += `<span class="chip" title="${esc(ex.nome)} – ${esc(ex.ufSigla)} (IBGE ${esc(ex.id)})">${esc(label)} <button type="button" data-remove-mun="${esc(ex.id)}" aria-label="Remover ${esc(ex.nome)}">×</button></span>`;
    }

    if (totalExtras > 10) {
      const hiddenCount = totalExtras - maxVisible;
      html += `<span class="chip" title="${totalExtras + 1} municípios no recorte atual">+${hiddenCount} municípios</span>`;
    }

    el.studyChips.innerHTML = html;
    setVisible(el.btnClearExtraMuns, totalExtras > 0, '');

    el.studyChips.querySelectorAll('[data-remove-mun]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const remId = btn.dataset.removeMun;
        runtime.extraItems = runtime.extraItems.filter((i) => i.id !== remId);
        if (runtime.selectionMode !== 'municipio') {
          runtime.selectionMode = 'municipio';
          runtime.regionName = '';
          setSelectionModeUI('municipio');
        }
        syncStoreSelection();
        renderStudyChips();
        generateMap();
      });
    });
  }

  /* ==================== BUSCA DIFUSA (GLOBAL + MULTI-UF EXTRAS) ==================== */

  function searchCatalog(query, excludeIdsSet = null, limit = 18) {
    const q = ibge.normalizeSearch(query);
    if (q.length < 2) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored = [];

    for (let i = 0; i < runtime.catalog.length; i++) {
      const it = runtime.catalog[i];
      if (excludeIdsSet && excludeIdsSet.has(it.id)) continue;
      let match = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!it.searchKey.includes(tokens[t])) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      const normName = ibge.normalizeSearch(it.nome);
      const rank =
        it.id === q ? 0 : normName === q ? 0 : normName.startsWith(tokens[0]) ? 1 : 2;
      scored.push({ it, rank });
      if (scored.length >= 60 && rank === 2) continue;
    }

    scored.sort((a, b) => a.rank - b.rank || a.it.nome.localeCompare(b.it.nome, 'pt-BR'));
    return scored.slice(0, limit).map((s) => s.it);
  }

  function performGlobalSearch(query) {
    if (!el.searchResults) return;
    if (ibge.normalizeSearch(query).length < 2) {
      el.searchResults.hidden = true;
      return;
    }
    const top = searchCatalog(query, null, 18);
    if (!top.length) {
      el.searchResults.innerHTML = `<div style="padding:11px;font-size:12.3px;color:var(--text-muted)">Nenhum município encontrado para "${esc(query)}".</div>`;
      el.searchResults.hidden = false;
      return;
    }

    el.searchResults.innerHTML = top
      .map(
        (it, idx) => `
      <button type="button" class="search-item${idx === 0 ? ' highlighted' : ''}" data-mun-id="${esc(it.id)}">
        <div>
          <div class="search-item-main">${esc(it.nome)} — ${esc(it.ufSigla)}</div>
          <div class="search-item-sub">IBGE ${esc(it.id)} · Reg. Imed.: ${esc(it.imediataNome || it.microNome)}</div>
        </div>
        <span class="version-pill">${esc(it.regiaoSigla)}</span>
      </button>`
      )
      .join('');
    el.searchResults.hidden = false;

    el.searchResults.querySelectorAll('.search-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.searchResults.hidden = true;
        if (el.inpGlobalSearch) el.inpGlobalSearch.value = '';
        store.setConfig({ panLon: 0, panLat: 0, mapZoom: 1, fixedScaleDenom: 0 }, { recordHistory: false });
        selectPrimaryById(btn.dataset.munId, true, false);
      });
    });
  }

  function performExtraSearch(query) {
    if (!el.extraSearchResults || !runtime.primaryItem) return;
    if (ibge.normalizeSearch(query).length < 2) {
      el.extraSearchResults.hidden = true;
      return;
    }

    const excluded = new Set([runtime.primaryItem.id, ...runtime.extraItems.map((x) => x.id)]);
    const top = searchCatalog(query, excluded, 14);
    if (!top.length) {
      el.extraSearchResults.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--text-muted)">Nenhum município adicional encontrado.</div>`;
      el.extraSearchResults.hidden = false;
      return;
    }

    el.extraSearchResults.innerHTML = top
      .map(
        (it, idx) => `
      <button type="button" class="search-item${idx === 0 ? ' highlighted' : ''}" data-add-extra-id="${esc(it.id)}">
        <div>
          <div class="search-item-main">+ ${esc(it.nome)} — ${esc(it.ufSigla)}</div>
          <div class="search-item-sub">IBGE ${esc(it.id)} · ${esc(it.ufNome)}</div>
        </div>
        <span class="version-pill">${esc(it.ufSigla)}</span>
      </button>`
      )
      .join('');
    el.extraSearchResults.hidden = false;

    el.extraSearchResults.querySelectorAll('[data-add-extra-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = runtime.catalogById.get(btn.dataset.addExtraId);
        el.extraSearchResults.hidden = true;
        if (el.inpAddExtraSearch) el.inpAddExtraSearch.value = '';
        if (!item) return;
        if (item.id === runtime.primaryItem.id || runtime.extraItems.some((x) => x.id === item.id)) {
          showToast('Este município já faz parte da área de estudo.');
          return;
        }
        runtime.extraItems.push(item);
        if (runtime.selectionMode !== 'municipio') {
          runtime.selectionMode = 'municipio';
          runtime.regionName = '';
          setSelectionModeUI('municipio');
        }
        syncStoreSelection();
        renderStudyChips();
        showToast(`${item.nome} – ${item.ufSigla} adicionado à área de estudo.`);
        generateMap();
      });
    });
  }

  /* ==================== ABA 3: COROPLÉTICO, CAMADAS VETORIAIS & PONTOS ==================== */

  const CHORO_META = {
    'ibge-pop': {
      key: 'popById',
      unit: 'hab.',
      defaultLabel: 'População Residente (Censo 2022)',
    },
    'ibge-dens': {
      key: 'densById',
      unit: 'hab./km²',
      defaultLabel: 'Densidade Demográfica (hab./km²)',
    },
    'ibge-area': {
      key: 'areaById',
      unit: 'km²',
      defaultLabel: 'Área Territorial Oficial (km²)',
    },
  };

  async function ensureChoroplethData(forceRender = true) {
    const cfg = getConfig();
    const ch = cfg.choropleth || {};
    if (!ch.enabled || !runtime.bundle) return;

    const src = ch.source || 'ibge-pop';
    if (src === 'csv') {
      if (forceRender) rerenderIfReady();
      return;
    }

    const meta = CHORO_META[src] || CHORO_META['ibge-pop'];
    const ufIds =
      runtime.bundle.involvedUFIds && runtime.bundle.involvedUFIds.length
        ? runtime.bundle.involvedUFIds
        : [String(runtime.bundle.primaryItem.ufId)];
    const cacheKey = ufIds.slice().sort().join(',');

    try {
      let bulk = runtime.bundle._ufCensoBulk;
      if (!bulk || bulk._cacheKey !== cacheKey) {
        setStatus('Carregando indicadores municipais do Censo 2022 (IBGE)…');
        bulk = await ibge.fetchUFCensoBulk(ufIds);
        bulk._cacheKey = cacheKey;
        runtime.bundle._ufCensoBulk = bulk;
        runtime.bundle.ufCensoBulk = bulk;
        refreshCacheStats();
      }

      const valuesById = bulk[meta.key] || {};
      const customLabel = (el.inpChoroLabel && el.inpChoroLabel.value.trim()) || '';
      store.setConfig(
        {
          choropleth: {
            valuesById,
            unit: meta.unit,
            label: customLabel || meta.defaultLabel,
          },
        },
        { recordHistory: false }
      );
      if (forceRender) rerenderIfReady();
      setStatus(`Coroplético IBGE carregado (${Object.keys(valuesById).length} municípios).`, 'ok');
    } catch (err) {
      console.error(err);
      showToast('Falha ao carregar indicadores municipais do IBGE para o coroplético.');
    }
  }

  function applyChoroCsvColumn(colName) {
    if (!runtime.choroCsvData || !colName) return;
    const rowsById = runtime.choroCsvData.rowsById || {};
    const valuesById = {};
    let valid = 0;
    const keys = Object.keys(rowsById);
    for (let i = 0; i < keys.length; i++) {
      const id = keys[i];
      const v = rowsById[id][colName];
      if (typeof v === 'number' && isFinite(v)) {
        valuesById[id] = v;
        valid++;
      }
    }

    const curLabel = (el.inpChoroLabel && el.inpChoroLabel.value.trim()) || '';
    store.setConfig({
      choropleth: {
        enabled: true,
        source: 'csv',
        csvColumn: colName,
        valuesById,
        unit: '',
        label: curLabel || colName,
      },
    });
    if (el.choroCsvStatus) {
      el.choroCsvStatus.textContent = `✓ ${valid} municípios com valores válidos na coluna "${colName}".`;
    }
    syncFormControlsFromState();
    rerenderIfReady();
  }

  async function handleChoroplethCsvText(text, filename = 'dados.csv') {
    if (!choropleth) return false;
    const parsed = choropleth.parseCSVDataTable(text, runtime.catalog);
    if (!parsed.matchedCount || !parsed.numericColumns.length) {
      if (el.choroCsvStatus) {
        el.choroCsvStatus.textContent =
          'Nenhum município/coluna numérica reconhecida. Use cabeçalhos como cod_ibge;valor ou municipio;uf;valor.';
      }
      showToast(`CSV "${filename}": nenhuma coluna numérica pareada ao catálogo IBGE.`);
      return false;
    }

    runtime.choroCsvData = parsed;
    if (el.selChoroCsvCol) {
      el.selChoroCsvCol.innerHTML = parsed.numericColumns
        .map((col) => `<option value="${esc(col)}">${esc(col)}</option>`)
        .join('');
      el.selChoroCsvCol.value = parsed.defaultValueColumn;
    }
    applyChoroCsvColumn(parsed.defaultValueColumn);
    showToast(
      `CSV "${filename}" carregado: ${parsed.matchedCount}/${parsed.totalRows} municípios pareados!`
    );
    return true;
  }

  /* ---- Camadas Vetoriais Externas (GeoJSON / KML / GPX / WKT) ---- */

  function renderCustomLayersList() {
    if (!el.customLayersList) return;
    const layers = getConfig().customLayers || [];
    if (!layers.length) {
      el.customLayersList.innerHTML =
        '<div class="help-note" style="padding:2px 0">Nenhuma camada vetorial importada.</div>';
      return;
    }

    el.customLayersList.innerHTML = layers
      .map((layer, idx) => {
        const st = layer.style || {};
        const isLine = layer.geometryType === 'line';
        const fillHex = /^#[0-9a-f]{6}$/i.test(st.fill || '') ? st.fill : '#059669';
        const strokeHex = /^#[0-9a-f]{6}$/i.test(st.stroke || '') ? st.stroke : '#047857';
        const strokeW = isFinite(st.strokeWidth) ? st.strokeWidth : 1.4;
        const opacityVal = isLine
          ? isFinite(st.strokeOpacity)
            ? st.strokeOpacity
            : 0.9
          : isFinite(st.fillOpacity)
            ? st.fillOpacity
            : 0.3;
        const dashVal = st.dash || '';
        const legendVal = layer.legendLabel || layer.name || '';

        return `
          <div class="layer-card" data-layer-idx="${idx}">
            <div class="layer-card-head">
              <label style="display:flex;align-items:center;gap:6px;min-width:0;cursor:pointer;flex:1">
                <input type="checkbox" data-layer-vis="${idx}" ${layer.visible !== false ? 'checked' : ''}>
                <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(layer.name)}">${esc(layer.name)}</strong>
              </label>
              <span class="version-pill">${esc((layer.format || 'sig').toUpperCase())} · ${layer.featureCount || 0}</span>
              <button type="button" class="btn xs" data-zoom-layer="${idx}" title="Enquadrar camada" aria-label="Enquadrar camada">⌖</button>
              <button type="button" class="btn xs" data-move-layer="${idx}:-1" title="Subir camada" aria-label="Subir camada" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="btn xs" data-move-layer="${idx}:1" title="Descer camada" aria-label="Descer camada" ${idx === layers.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="btn xs" data-del-layer="${idx}" title="Remover camada" aria-label="Remover camada">✕</button>
            </div>
            <div class="layer-card-controls">
              ${
                !isLine
                  ? `<label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">Preench.
                      <input type="color" data-layer-fill="${idx}" value="${esc(fillHex)}" style="width:24px;height:22px;border:1px solid var(--border-strong);border-radius:4px;padding:1px;cursor:pointer">
                    </label>`
                  : ''
              }
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">Linha
                <input type="color" data-layer-stroke="${idx}" value="${esc(strokeHex)}" style="width:24px;height:22px;border:1px solid var(--border-strong);border-radius:4px;padding:1px;cursor:pointer">
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">Esp.
                <input type="range" data-layer-width="${idx}" min="0.4" max="5" step="0.2" value="${strokeW}" style="width:58px;accent-color:var(--accent)">
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">Opac.
                <input type="range" data-layer-opacity="${idx}" min="0.05" max="1" step="0.05" value="${opacityVal}" style="width:58px;accent-color:var(--accent)">
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">Traço
                <select data-layer-dash="${idx}" style="height:24px;font-size:10.8px;max-width:92px">
                  <option value="" ${dashVal === '' ? 'selected' : ''}>Contínuo</option>
                  <option value="6 3" ${dashVal === '6 3' ? 'selected' : ''}>Tracejado</option>
                  <option value="1.5 2.2" ${dashVal === '1.5 2.2' ? 'selected' : ''}>Pontilhado</option>
                  <option value="6 2.2 1.5 2.2" ${dashVal === '6 2.2 1.5 2.2' ? 'selected' : ''}>Traço-ponto</option>
                </select>
              </label>
            </div>
            <div class="layer-card-controls" style="align-items:center">
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted)">
                <input type="checkbox" data-layer-showlegend="${idx}" ${layer.showInLegend !== false ? 'checked' : ''}> Na legenda
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10.8px;color:var(--text-muted);flex:1;min-width:150px">Rótulo
                <input type="text" data-layer-legendlabel="${idx}" value="${esc(legendVal)}" maxlength="44" placeholder="Nome na legenda" style="height:24px;font-size:10.8px;flex:1;min-width:0;border:1px solid var(--border-strong);border-radius:4px;padding:0 6px;background:var(--bg-input);color:var(--text-primary)">
              </label>
            </div>
          </div>`;
      })
      .join('');

    const mutateLayer = (idx, updater) => {
      const next = (getConfig().customLayers || []).map((l, i) => {
        if (i !== idx) return l;
        const copy = Object.assign({}, l, { style: Object.assign({}, l.style || {}) });
        updater(copy);
        return copy;
      });
      store.setConfig({ customLayers: next });
      rerenderIfReady();
    };

    el.customLayersList.querySelectorAll('[data-layer-vis]').forEach((inp) => {
      inp.addEventListener('change', () => {
        mutateLayer(Number(inp.dataset.layerVis), (l) => {
          l.visible = inp.checked;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-fill]').forEach((inp) => {
      inp.addEventListener('input', () => {
        mutateLayer(Number(inp.dataset.layerFill), (l) => {
          l.style.fill = inp.value;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-stroke]').forEach((inp) => {
      inp.addEventListener('input', () => {
        mutateLayer(Number(inp.dataset.layerStroke), (l) => {
          l.style.stroke = inp.value;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-width]').forEach((inp) => {
      inp.addEventListener('input', () => {
        mutateLayer(Number(inp.dataset.layerWidth), (l) => {
          l.style.strokeWidth = parseFloat(inp.value) || 1.2;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-opacity]').forEach((inp) => {
      inp.addEventListener('input', () => {
        mutateLayer(Number(inp.dataset.layerOpacity), (l) => {
          const val = parseFloat(inp.value) || 0.3;
          if (l.geometryType === 'line') l.style.strokeOpacity = val;
          else l.style.fillOpacity = val;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-dash]').forEach((inp) => {
      inp.addEventListener('change', () => {
        mutateLayer(Number(inp.dataset.layerDash), (l) => {
          l.style = l.style || {};
        l.style.dash = inp.value;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-showlegend]').forEach((inp) => {
      inp.addEventListener('change', () => {
        mutateLayer(Number(inp.dataset.layerShowlegend), (l) => {
          l.showInLegend = inp.checked;
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-layer-legendlabel]').forEach((inp) => {
      inp.addEventListener('change', () => {
        mutateLayer(Number(inp.dataset.layerLegendlabel), (l) => {
          l.legendLabel = inp.value.trim() || l.name || '';
        });
      });
    });

    el.customLayersList.querySelectorAll('[data-zoom-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.zoomLayer);
        const lyr = (getConfig().customLayers || [])[idx];
        if (!lyr || !lyr.geojson || !runtime.bundle) return;
        const lb = geo.rawBBox(lyr.geojson);
        if (!isFinite(lb[0])) return;
        const studyBBox = geo.unionBBoxes(runtime.bundle.studyFeatures.map((f) => geo.smartBBox(f)));
        const baseLon = (studyBBox[0] + studyBBox[2]) / 2;
        const baseLat = (studyBBox[1] + studyBBox[3]) / 2;
        const lyrLon = (lb[0] + lb[2]) / 2;
        const lyrLat = (lb[1] + lb[3]) / 2;
        const studySpan = Math.max(studyBBox[2] - studyBBox[0], studyBBox[3] - studyBBox[1], 0.05);
        const lyrSpan = Math.max(lb[2] - lb[0], lb[3] - lb[1], 0.02);
        const nextZoom = Math.max(0.45, Math.min(5.5, Number((studySpan / lyrSpan).toFixed(2))));
        store.setConfig({
          panLon: lyrLon - baseLon,
          panLat: lyrLat - baseLat,
          mapZoom: nextZoom,
          fixedScaleDenom: 0,
        });
        syncFormControlsFromState();
        rerenderIfReady();
        showToast(`Enquadrado na camada "${lyr.name}".`);
      });
    });

    el.customLayersList.querySelectorAll('[data-move-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [idxStr, dirStr] = String(btn.dataset.moveLayer).split(':');
        const idx = Number(idxStr);
        const target = idx + Number(dirStr);
        const list = (getConfig().customLayers || []).slice();
        if (target < 0 || target >= list.length) return;
        const tmp = list[idx];
        list[idx] = list[target];
        list[target] = tmp;
        store.setConfig({ customLayers: list });
        renderCustomLayersList();
        rerenderIfReady();
      });
    });

    el.customLayersList.querySelectorAll('[data-del-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delLayer);
        const next = (getConfig().customLayers || []).filter((_, i) => i !== idx);
        store.setConfig({ customLayers: next });
        renderCustomLayersList();
        rerenderIfReady();
        showToast('Camada vetorial removida.');
      });
    });
  }

  async function importVectorFilesList(files) {
    if (!files || !files.length || !layerImporter) return;
    const added = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const text = await f.text();
        const layer = layerImporter.importVectorFile(f.name, text);
        added.push(layer);
      } catch (err) {
        console.error(err);
        showToast(`Erro ao importar "${f.name}": ${err.message || err}`);
      }
    }
    if (added.length) {
      const cur = getConfig().customLayers || [];
      store.setConfig({ customLayers: [...cur, ...added] });
      renderCustomLayersList();
      rerenderIfReady();
      showToast(
        added.length === 1
          ? `Camada "${added[0].name}" importada (${added[0].featureCount} feições)!`
          : `${added.length} camadas vetoriais importadas com sucesso!`
      );
    }
  }

  /* ---- Pontos Amostrais & Importação em Lote (GMS / Decimal / UTM) ---- */

  function getActiveUtmRef() {
    const utm = runtime.sheetMeta && runtime.sheetMeta.mainResult && runtime.sheetMeta.mainResult.utm;
    return {
      zone: utm && isFinite(utm.zone) ? utm.zone : 23,
      hemi: utm && (utm.hemi === 'N' || utm.hemi === 'S') ? utm.hemi : 'S',
    };
  }

  function renderSamplingPointsList() {
    if (!el.pointsList) return;
    const pts = getConfig().samplingPoints || [];
    setVisible(el.btnClearAllPoints, pts.length > 0, '');

    if (!pts.length) {
      el.pointsList.innerHTML =
        '<div class="help-note" style="padding:2px 0">Nenhum ponto amostral inserido.</div>';
      return;
    }

    el.pointsList.innerHTML = pts
      .map((pt, idx) => {
        const latStr = isFinite(pt.lat) ? pt.lat.toFixed(4) : '—';
        const lonStr = isFinite(pt.lon) ? pt.lon.toFixed(4) : '—';
        return `
          <div class="point-row">
            <div style="display:flex;align-items:center;gap:7px;min-width:0">
              <span class="point-dot" style="background:${esc(pt.color || '#F59E0B')}"></span>
              <div style="min-width:0;overflow:hidden">
                <strong style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(pt.name || `P${idx + 1}`)}</strong>
                <div style="font-size:10.3px;color:var(--text-muted);font-family:var(--font-mono)">
                  ${latStr}°, ${lonStr}°
                </div>
              </div>
            </div>
            <div style="display:flex;gap:4px">
              <button type="button" class="btn xs" data-fly-pt="${idx}" title="Centralizar mapa neste ponto" aria-label="Centralizar ponto">⌖</button>
              <button type="button" class="btn xs" data-del-pt="${idx}" aria-label="Remover ponto">✕</button>
            </div>
          </div>`;
      })
      .join('');

    el.pointsList.querySelectorAll('[data-fly-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pt = (getConfig().samplingPoints || [])[Number(btn.dataset.flyPt)];
        if (!pt || !runtime.bundle) return;
        const studyBBox = geo.unionBBoxes(runtime.bundle.studyFeatures.map((f) => geo.smartBBox(f)));
        const baseLon = (studyBBox[0] + studyBBox[2]) / 2;
        const baseLat = (studyBBox[1] + studyBBox[3]) / 2;
        store.setConfig({
          panLon: pt.lon - baseLon,
          panLat: pt.lat - baseLat,
          mapZoom: Math.max(getConfig().mapZoom || 1, 2.2),
          fixedScaleDenom: 0,
        });
        syncFormControlsFromState();
        rerenderIfReady();
      });
    });

    el.pointsList.querySelectorAll('[data-del-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delPt);
        const next = (getConfig().samplingPoints || []).filter((_, i) => i !== idx);
        store.setConfig({ samplingPoints: next });
        renderSamplingPointsList();
        rerenderIfReady();
      });
    });
  }

  function addSamplingPoint(lat, lon, customName) {
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      showToast('Coordenadas inválidas.');
      return;
    }
    const pts = getConfig().samplingPoints || [];
    const label =
      (customName || '').trim() ||
      (el.inpPtName && el.inpPtName.value.trim()) ||
      `P${String(pts.length + 1).padStart(2, '0')}`;
    const newPt = {
      id: makeUid('pt'),
      name: label,
      lat: Number(lat),
      lon: Number(lon),
      shape: (el.selPtShape && el.selPtShape.value) || 'circle',
      color: (el.inpPtColor && el.inpPtColor.value) || '#F59E0B',
      group: (el.inpPtGroup && el.inpPtGroup.value.trim()) || '',
    };
    store.setConfig({ samplingPoints: [...pts, newPt] });
    if (el.inpPtName) el.inpPtName.value = '';
    renderSamplingPointsList();
    rerenderIfReady();
    showToast(`Ponto "${label}" adicionado (${lat.toFixed(4)}°, ${lon.toFixed(4)}°).`);
  }

  function parseNumericUtmField(raw) {
    let s = String(raw || '').trim().replace(/\s+/g, '');
    if (!s) return NaN;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
      s = s.replace(/,/g, '');
    } else if (s.includes(',') && !s.includes('.')) {
      s = s.replace(',', '.');
    }
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function handleAddPointManual() {
    const rawA = (el.inpPtLat && el.inpPtLat.value.trim()) || '';
    const rawB = (el.inpPtLon && el.inpPtLon.value.trim()) || '';

    // 1. Par completo colado no primeiro campo (DD, GMS ou UTM com fuso)
    if (rawA && !rawB && geo && typeof geo.parseCoordinatePair === 'function') {
      const pair = geo.parseCoordinatePair(rawA);
      if (pair && isFinite(pair.lat) && isFinite(pair.lon)) {
        addSamplingPoint(pair.lat, pair.lon);
        el.inpPtLat.value = '';
        return;
      }
    }

    if (!rawA || !rawB) {
      showToast('Informe Latitude/Longitude (Dec ou GMS) ou Northing/Easting UTM.');
      return;
    }

    // 2. Geográfico (Decimal ou GMS/DMS)
    const latGeo = geo.parseCoordinateSingle(rawA);
    const lonGeo = geo.parseCoordinateSingle(rawB);
    if (isFinite(latGeo) && isFinite(lonGeo) && Math.abs(latGeo) <= 90 && Math.abs(lonGeo) <= 180) {
      addSamplingPoint(latGeo, lonGeo);
      el.inpPtLat.value = '';
      el.inpPtLon.value = '';
      return;
    }

    // 3. Auto-detecção UTM (campo Lat = Northing, campo Lon = Easting)
    const valN = parseNumericUtmField(rawA);
    const valE = parseNumericUtmField(rawB);
    if (isFinite(valN) && isFinite(valE) && projections && typeof projections.utmToLonLat === 'function') {
      let easting = valE;
      let northing = valN;
      if (valE > 1000000 && valN >= 100000 && valN <= 900000) {
        easting = valN;
        northing = valE;
      }
      const { zone, hemi } = getActiveUtmRef();
      const lonLat = projections.utmToLonLat(easting, northing, zone, hemi);
      if (
        lonLat &&
        isFinite(lonLat[0]) &&
        isFinite(lonLat[1]) &&
        Math.abs(lonLat[0]) <= 180 &&
        Math.abs(lonLat[1]) <= 90
      ) {
        addSamplingPoint(lonLat[1], lonLat[0]);
        el.inpPtLat.value = '';
        el.inpPtLon.value = '';
        showToast(`Ponto UTM (Fuso ${zone}${hemi}) convertido para SIRGAS 2000 e plotado!`);
        return;
      }
    }

    showToast('Coordenadas inválidas. Use ex.: -20.3855 / -43.5035, GMS ou UTM N / E.');
  }

  function importPointsFromCSVText(csvText) {
    if (!layerImporter || !csvText || !csvText.trim()) {
      showToast('Cole ou carregue um CSV válido de pontos.');
      return 0;
    }
    const { zone, hemi } = getActiveUtmRef();
    try {
      const res = layerImporter.parsePointsCSV(csvText, {
        utmZone: zone,
        hemi,
        shape: (el.selPtShape && el.selPtShape.value) || 'circle',
        color: (el.inpPtColor && el.inpPtColor.value) || '#F59E0B',
      });
      if (!res.points || !res.points.length) {
        showToast('Nenhum ponto válido encontrado no CSV. Verifique os cabeçalhos (lat/lon ou easting/northing).');
        return 0;
      }
      const cur = getConfig().samplingPoints || [];
      const newPts = res.points.map((pt) => Object.assign({ id: makeUid('pt') }, pt));
      store.setConfig({ samplingPoints: [...cur, ...newPts] });
      renderSamplingPointsList();
      rerenderIfReady();
      const crsLabel = res.detectedCRS === 'utm' ? `UTM Fuso ${zone}${hemi}` : 'Geográfico';
      const skipMsg = res.skippedRows > 0 ? ` (${res.skippedRows} linhas ignoradas)` : '';
      showToast(`${newPts.length} ponto(s) importado(s) em ${crsLabel}${skipMsg}!`);
      return newPts.length;
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Falha ao importar CSV de pontos.');
      return 0;
    }
  }

  /* ==================== ABA 4: ANOTAÇÕES TEXTUAIS ==================== */

  function renderAnnotationsList() {
    if (!el.annotationsList) return;
    const list = getConfig().annotations || [];
    setVisible(el.btnClearAnnotations, list.length > 0, '');

    if (!list.length) {
      el.annotationsList.innerHTML =
        '<div class="help-note" style="padding:2px 0">Nenhuma anotação adicionada.</div>';
      return;
    }

    el.annotationsList.innerHTML = list
      .map(
        (ann, idx) => `
      <div class="point-row">
        <div style="min-width:0;overflow:hidden">
          <strong style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ann.text)}</strong>
          <div style="font-size:10.3px;color:var(--text-muted);font-family:var(--font-mono)">
            ${isFinite(ann.lat) ? ann.lat.toFixed(4) : '—'}°, ${isFinite(ann.lon) ? ann.lon.toFixed(4) : '—'}°
          </div>
        </div>
        <button type="button" class="btn xs" data-del-ann="${idx}" aria-label="Remover anotação">✕</button>
      </div>`
      )
      .join('');

    el.annotationsList.querySelectorAll('[data-del-ann]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delAnn);
        const next = (getConfig().annotations || []).filter((_, i) => i !== idx);
        store.setConfig({ annotations: next });
        renderAnnotationsList();
        rerenderIfReady();
      });
    });
  }

  function closeAnnotationPopover() {
    runtime.pendingAnnotation = null;
    if (el.annotationPopover) el.annotationPopover.hidden = true;
  }

  function commitPendingAnnotation() {
    if (!runtime.pendingAnnotation || !el.inpAnnText) return;
    const raw = el.inpAnnText.value.trim();
    if (!raw) {
      el.inpAnnText.focus();
      return;
    }
    const { lon, lat } = runtime.pendingAnnotation;
    const theme = themes.getTheme(getConfig().themeId);
    const cur = getConfig().annotations || [];
    const ann = {
      id: makeUid('ann'),
      text: raw.slice(0, 60),
      lon: Number(lon),
      lat: Number(lat),
      color: (el.inpAnnColor && el.inpAnnColor.value) || theme.textPrimary || '#191816',
      bgColor: (el.inpAnnBg && el.inpAnnBg.value) || theme.boxBg || theme.labelHalo || '#FFFFFF',
      fontSize: parseFloat((el.selAnnSize && el.selAnnSize.value) || '9.5') || 9.5,
    };
    closeAnnotationPopover();
    store.setConfig({ annotations: [...cur, ann] });
    renderAnnotationsList();
    rerenderIfReady();
    showToast(`Anotação "${ann.text}" adicionada ao mapa.`);
  }

  function handleAddAnnotation(lon, lat, clientX, clientY) {
    if (!el.annotationPopover || !el.inpAnnText) return;
    const theme = themes.getTheme(getConfig().themeId);
    runtime.pendingAnnotation = { lon: Number(lon), lat: Number(lat) };
    el.inpAnnText.value = '';
    if (el.inpAnnColor) {
      const defColor = /^#[0-9a-f]{6}$/i.test(theme.textPrimary || '') ? theme.textPrimary : '#191816';
      el.inpAnnColor.value = defColor;
    }
    if (el.inpAnnBg) {
      const defBg = /^#[0-9a-f]{6}$/i.test(theme.boxBg || '') ? theme.boxBg : '#FFFFFF';
      el.inpAnnBg.value = defBg;
    }
    const popW = 342;
    const popH = 136;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const left = Math.max(12, Math.min(vw - popW - 12, (isFinite(clientX) ? clientX : vw / 2) + 12));
    const top = Math.max(12, Math.min(vh - popH - 12, (isFinite(clientY) ? clientY : vh / 2) - 24));
    el.annotationPopover.style.left = `${Math.round(left)}px`;
    el.annotationPopover.style.top = `${Math.round(top)}px`;
    el.annotationPopover.hidden = false;
    setTimeout(() => el.inpAnnText.focus(), 10);
  }

  /* ==================== ABA 5: PLUGINS & COMUNIDADE (SDK v3) ==================== */

  function renderPluginExportersMenu() {
    if (!el.pluginExportersContainer || !plugins) return;
    const list = plugins.getExporters();
    if (!list.length) {
      el.pluginExportersContainer.innerHTML = '';
      return;
    }

    el.pluginExportersContainer.innerHTML =
      `<div class="export-menu-divider">Extensões &amp; Plugins</div>` +
      list
        .map(
          (exp, idx) => `
          <button type="button" class="export-menu-item" data-plugin-exporter-idx="${idx}">
            <strong>${esc(exp.label)}</strong>
            <span>${esc(exp.description || exp.pluginName)}</span>
          </button>`
        )
        .join('');

    el.pluginExportersContainer.querySelectorAll('[data-plugin-exporter-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (el.exportMenu) el.exportMenu.hidden = true;
        if (!runtime.bundle || !runtime.sheetMeta) {
          showToast('Gere uma prancha primeiro antes de exportar.');
          return;
        }
        const exp = list[Number(btn.dataset.pluginExporterIdx)];
        if (!exp) return;
        try {
          const cfg = getConfig();
          let res;
          if (exporter && typeof exporter.runPluginExporter === 'function') {
            res = await exporter.runPluginExporter(exp.id, {
              svgEl: el.sheetSvg,
              sheetMeta: runtime.sheetMeta,
              bundle: runtime.bundle,
              config: cfg,
            });
          } else {
            res = await exp.run({
              svgEl: el.sheetSvg,
              sheetMeta: runtime.sheetMeta,
              bundle: runtime.bundle,
              config: cfg,
              baseFilename: buildBaseFilename(runtime.bundle, cfg),
              geo,
              projections,
              i18n,
              elements,
            });
          }
          const fname = res && res.filename ? res.filename : exp.label;
          showToast(`Exportado via plugin: ${fname}`);
          setStatus(`Exportado: ${fname}`, 'ok');
        } catch (err) {
          console.error(err);
          showToast(err && err.message ? err.message : 'Erro no exportador de plugin.');
          renderPluginsManager();
        }
      });
    });
  }

  function buildPluginSettingControlHtml(pluginId, field, currentVal) {
    const key = field.key;
    const label = field.label || key;
    const type = field.type || 'text';
    const dataAttrs = `data-plugin-id="${esc(pluginId)}" data-setting-key="${esc(key)}" data-setting-type="${esc(type)}"`;

    if (type === 'boolean') {
      return `
        <label class="switch-item">
          <span>${esc(label)}</span>
          <input type="checkbox" ${dataAttrs} ${currentVal ? 'checked' : ''}>
          <span class="switch-track"></span>
        </label>`;
    }

    if (type === 'range') {
      const min = field.min !== undefined ? field.min : 0;
      const max = field.max !== undefined ? field.max : 10;
      const step = field.step !== undefined ? field.step : 1;
      const val = isFinite(Number(currentVal)) ? Number(currentVal) : Number(field.default) || min;
      return `
        <div class="field">
          <label>${esc(label)} (<span data-range-readout="${esc(pluginId)}::${esc(key)}">${val}</span>)</label>
          <input type="range" ${dataAttrs} min="${min}" max="${max}" step="${step}" value="${val}" style="accent-color:var(--accent)">
        </div>`;
    }

    if (type === 'color') {
      const hex = /^#[0-9a-f]{6}$/i.test(String(currentVal || '')) ? currentVal : '#1E293B';
      return `
        <div class="field" style="flex-direction:row;align-items:center;justify-content:space-between">
          <label>${esc(label)}</label>
          <input type="color" class="color-picker-native" ${dataAttrs} value="${esc(hex)}" style="height:28px;width:42px">
        </div>`;
    }

    if (type === 'select') {
      const options = Array.isArray(field.options) ? field.options : [];
      return `
        <div class="field">
          <label>${esc(label)}</label>
          <select ${dataAttrs}>
            ${options
              .map((opt) => {
                const v = typeof opt === 'object' ? opt.value : opt;
                const l = typeof opt === 'object' ? opt.label || opt.value : opt;
                return `<option value="${esc(v)}" ${String(v) === String(currentVal) ? 'selected' : ''}>${esc(l)}</option>`;
              })
              .join('')}
          </select>
        </div>`;
    }

    return `
      <div class="field">
        <label>${esc(label)}</label>
        <input type="text" ${dataAttrs} value="${esc(currentVal != null ? currentVal : '')}">
      </div>`;
  }

  function renderPluginsManager() {
    if (!el.pluginsList || !plugins) return;
    const records = plugins.list();
    if (!records.length) {
      el.pluginsList.innerHTML =
        '<div class="section-card"><p class="help-note">Nenhum plugin registrado.</p></div>';
      return;
    }

    el.pluginsList.innerHTML = records
      .map((rec) => {
        const m = rec.manifest;
        const schema = Array.isArray(m.settingsSchema) ? m.settingsSchema : [];
        const settingsHtml =
          rec.enabled && schema.length
            ? `<div class="plugin-settings">
                ${schema
                  .map((field) => buildPluginSettingControlHtml(m.id, field, rec.settings[field.key]))
                  .join('')}
              </div>`
            : '';
        const errHtml = rec.lastError
          ? `<div class="plugin-error-banner">Erro: ${esc(rec.lastError)}</div>`
          : '';

        return `
          <div class="plugin-card ${rec.lastError ? 'has-error' : ''}">
            <div class="plugin-card-head">
              <div style="min-width:0">
                <div class="plugin-card-title">${esc(m.name)}</div>
                <div class="plugin-card-meta">v${esc(m.version)} · ${esc(m.author)} · <span class="version-pill">${esc(m.category)}</span></div>
              </div>
              <label class="switch-item" style="gap:0" title="Ativar ou desativar plugin">
                <input type="checkbox" data-plugin-toggle="${esc(m.id)}" ${rec.enabled ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            ${m.description ? `<div class="plugin-card-desc">${esc(m.description)}</div>` : ''}
            ${errHtml}
            ${settingsHtml}
          </div>`;
      })
      .join('');

    el.pluginsList.querySelectorAll('[data-plugin-toggle]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.pluginToggle;
        if (chk.checked) plugins.enable(id);
        else plugins.disable(id);
        rerenderIfReady();
      });
    });

    el.pluginsList.querySelectorAll('[data-setting-key]').forEach((ctrl) => {
      const pluginId = ctrl.dataset.pluginId;
      const key = ctrl.dataset.settingKey;
      const type = ctrl.dataset.settingType;
      const evtName = type === 'text' || type === 'range' || type === 'color' ? 'input' : 'change';

      ctrl.addEventListener(evtName, () => {
        let val;
        if (type === 'boolean') val = ctrl.checked;
        else if (type === 'range') {
          val = parseFloat(ctrl.value);
          const selKey = `${pluginId}::${key}`;
          const readout = el.pluginsList.querySelector(
            `[data-range-readout="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(selKey) : selKey}"]`
          );
          if (readout) readout.textContent = String(val);
        } else {
          val = ctrl.value;
        }
        plugins.setSetting(pluginId, key, val);
        if (pluginId === 'cartographic-auditor') runCartographicAudit();
        rerenderIfReady();
      });
    });
  }

  function refreshAllPluginDrivenUI() {
    renderPluginsManager();
    renderThemeCards();
    renderLayoutOptions();
    renderProjectionOptions();
    renderLanguageOptions();
    renderPluginExportersMenu();
  }

  async function handleLoadCommunityFile(file) {
    if (!file || !plugins) return;
    const lower = file.name.toLowerCase();
    const text = await file.text();

    if (lower.endsWith('.json')) {
      const res = plugins.loadThemePackJSON(text);
      if (res.ok) {
        refreshAllPluginDrivenUI();
        if (res.themeIds && res.themeIds.length) {
          applyThemeSelection(res.themeIds[0], true);
        }
        showToast(`Tema(s) comunitário(s) carregado(s): ${res.themeIds.join(', ')}`);
      } else {
        showToast(`Erro no Tema JSON: ${res.error}`);
      }
      return;
    }

    if (lower.endsWith('.js')) {
      const confirmed = window.confirm(
        `Aviso de segurança:\n\nVocê está prestes a carregar o plugin JavaScript "${file.name}".\n` +
          `Plugins .js executam código diretamente no navegador dentro do CartoBrasil Studio.\n\n` +
          `Carregue apenas arquivos de fontes confiáveis. Deseja continuar?`
      );
      if (!confirmed) return;

      const res = plugins.loadPluginScriptText(text, file.name);
      refreshAllPluginDrivenUI();
      if (res.ok) {
        const idsStr = res.registeredIds.length ? res.registeredIds.join(', ') : file.name;
        showToast(`Plugin carregado com sucesso: ${idsStr}`);
        rerenderIfReady();
      } else {
        showToast(`Falha ao carregar plugin "${file.name}": ${res.error}`);
      }
      return;
    }

    showToast('Selecione um arquivo .js (Plugin SDK v3) ou .json (Tema).');
  }

  /* ==================== AUDITORIA CARTOGRÁFICA ABNT / Q1 ==================== */

  function runCartographicAudit() {
    if (!el.btnOpenAuditModal || !plugins) return;
    const rec = plugins.get('cartographic-auditor');
    if (!rec || !rec.enabled || !rec.manifest.api || typeof rec.manifest.api.auditSheet !== 'function') {
      setVisible(el.btnOpenAuditModal, false);
      runtime.lastAuditResult = null;
      return;
    }

    if (!runtime.bundle || !runtime.sheetMeta) {
      setVisible(el.btnOpenAuditModal, false);
      return;
    }

    const result = rec.manifest.api.auditSheet(runtime.bundle, runtime.sheetMeta, getConfig());
    runtime.lastAuditResult = result;

    const showBadge = rec.settings.showScoreBadgeOnPreview !== false;
    setVisible(el.btnOpenAuditModal, showBadge, '');
    if (el.auditScoreText) {
      el.auditScoreText.textContent = `ABNT ${result.score}%`;
    }
    el.btnOpenAuditModal.classList.toggle('good', result.score >= 85);
    el.btnOpenAuditModal.classList.toggle('warn', result.score < 85);

    if (el.auditModal && !el.auditModal.hidden) {
      renderAuditModalContent();
    }
  }

  function renderAuditModalContent() {
    const res = runtime.lastAuditResult;
    if (!res || !el.auditSummaryBanner || !el.auditChecksList) return;

    const passCount = res.checks.filter((c) => c.status === 'pass').length;
    const warnCount = res.checks.filter((c) => c.status === 'warn').length;
    const failCount = res.checks.filter((c) => c.status === 'fail').length;
    const verdict =
      res.score >= 90
        ? 'Prancha pronta para publicação acadêmica (ABNT / Periódico Q1).'
        : res.score >= 75
          ? 'Boa qualidade técnica — verifique os avisos abaixo para atingir excelência.'
          : 'Atenção recomendada: corrija os itens pendentes antes de exportar.';

    const fixableChecks = res.checks.filter((c) => c.fixPatch);
    el.auditSummaryBanner.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div>
          <strong style="font-size:15px">Índice Cartográfico ABNT/Q1: ${res.score}%</strong>
          <p class="help-note" style="margin-top:2px">${esc(verdict)}</p>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span class="audit-badge pass">${passCount} OK</span>
          ${warnCount ? `<span class="audit-badge warn">${warnCount} Avisos</span>` : ''}
          ${failCount ? `<span class="audit-badge fail">${failCount} Críticos</span>` : ''}
          ${fixableChecks.length >= 2 ? `<button type="button" class="btn xs primary" id="btnAuditFixAll">Corrigir Tudo (${fixableChecks.length})</button>` : ''}
        </div>
      </div>`;

    const btnFixAll = $('btnAuditFixAll');
    if (btnFixAll) {
      btnFixAll.addEventListener('click', () => {
        const merged = {};
        for (let i = 0; i < fixableChecks.length; i++) {
          Object.assign(merged, fixableChecks[i].fixPatch);
        }
        store.setConfig(merged);
        syncFormControlsFromState();
        rerenderIfReady();
        showToast(`${fixableChecks.length} ajustes cartográficos aplicados!`);
      });
    }

    const statusLabel = { pass: 'OK', warn: 'Aviso', fail: 'Falha', info: 'Info' };
    el.auditChecksList.innerHTML = res.checks
      .map(
        (c, idx) => `
        <div class="audit-row">
          <div style="display:flex;align-items:flex-start;gap:9px;min-width:0;flex:1">
            <span class="audit-badge ${esc(c.status)}">${esc(statusLabel[c.status] || c.status)}</span>
            <div style="min-width:0">
              <strong style="font-size:12.6px;display:block">${esc(c.title)}</strong>
              <span style="font-size:11.6px;color:var(--text-secondary)">${esc(c.detail)}</span>
            </div>
          </div>
          ${
            c.fixPatch
              ? `<button type="button" class="btn xs primary" data-audit-fix="${idx}">Corrigir</button>`
              : ''
          }
        </div>`
      )
      .join('');

    el.auditChecksList.querySelectorAll('[data-audit-fix]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const check = res.checks[Number(btn.dataset.auditFix)];
        if (!check || !check.fixPatch) return;
        store.setConfig(check.fixPatch);
        syncFormControlsFromState();
        rerenderIfReady();
        showToast(`Ajuste aplicado: ${check.title}`);
      });
    });
  }

  /* ==================== COMPOSIÇÃO, RENDERIZAÇÃO & PALCO ==================== */

  function fitSheetToViewport() {
    if (!runtime.sheetMeta || !el.stageViewport || !el.sheetFrame) return;
    const vw = Math.max(320, el.stageViewport.clientWidth - 56);
    const vh = Math.max(280, el.stageViewport.clientHeight - 76);
    const sw = runtime.sheetMeta.width;
    const sh = runtime.sheetMeta.height;

    const fitRatio = Math.min(vw / sw, vh / sh, 1.12);
    const effective = runtime.fitMode ? fitRatio : runtime.stageScale;

    el.sheetFrame.style.width = `${Math.round(sw * effective)}px`;
    el.sheetFrame.style.height = `${Math.round(sh * effective)}px`;
    if (el.btnZoomFit) {
      el.btnZoomFit.textContent = runtime.fitMode ? 'Ajustar' : `${Math.round(effective * 100)}%`;
    }
  }

  function updateSummaryPill() {
    if (!runtime.bundle || !runtime.sheetMeta || !el.territorySummaryPill) return;
    const p = runtime.bundle.primaryItem;
    const main = runtime.sheetMeta.mainResult;
    const areaKm2 =
      (runtime.bundle.censoStats && runtime.bundle.censoStats.areaOficialKm2) ||
      (main && main.metrics && main.metrics.areaKm2) ||
      0;
    const areaStr = i18n.formatNumber(areaKm2, 'pt', 1);
    const popStr =
      runtime.bundle.censoStats && runtime.bundle.censoStats.populacao
        ? ` · Pop. ${i18n.formatNumber(runtime.bundle.censoStats.populacao, 'pt', 0)}`
        : '';

    const uniqueUFs = [...new Set(runtime.bundle.allItems.map((it) => it.ufSigla))];
    let titlePart;
    if (runtime.selectionMode === 'uf') {
      titlePart = `Estado de ${p.ufNome} (${p.ufSigla}) · ${runtime.bundle.allItems.length} mun.`;
    } else if (
      (runtime.selectionMode === 'imediata' || runtime.selectionMode === 'intermediaria') &&
      runtime.regionName
    ) {
      titlePart = `Reg. ${runtime.regionName} (${p.ufSigla}) · ${runtime.bundle.allItems.length} mun.`;
    } else if (runtime.bundle.allItems.length > 1) {
      titlePart = `${p.nome} +${runtime.bundle.allItems.length - 1} mun. (${uniqueUFs.join(', ')})`;
    } else {
      titlePart = `${p.nome} – ${p.ufSigla}`;
    }

    const utmStr =
      main && main.utm ? ` · UTM ${main.utm.zone}${main.utm.hemi} (EPSG:${main.utm.epsg})` : '';

    el.territorySummaryPill.innerHTML =
      `<strong>${esc(titlePart)}</strong>` +
      `<span style="opacity:0.4">·</span>` +
      `<span>IBGE ${esc(p.id)} · ${esc(areaStr)} km²${esc(popStr)}${esc(utmStr)}</span>`;

    // Atualiza card de estatísticas oficiais do Censo 2022 na aba Território
    if (el.censoStatsCard) {
      const stats = runtime.bundle.censoStats || {};
      const densVal =
        stats.densidade || (stats.populacao && areaKm2 > 0 ? stats.populacao / areaKm2 : null);
      if (el.censoIbgeCodePill) {
        el.censoIbgeCodePill.textContent =
          runtime.bundle.allItems.length > 1
            ? `${runtime.bundle.allItems.length} mun.`
            : `IBGE ${p.id}`;
      }
      if (el.censoValPop) {
        el.censoValPop.textContent = stats.populacao
          ? i18n.formatNumber(stats.populacao, 'pt', 0)
          : 'Indisponível';
      }
      if (el.censoValArea) {
        el.censoValArea.textContent = i18n.formatNumber(areaKm2, 'pt', areaKm2 < 100 ? 2 : 1);
      }
      if (el.censoValDens) {
        el.censoValDens.textContent = densVal
          ? i18n.formatNumber(densVal, 'pt', densVal >= 100 ? 1 : 2)
          : '—';
      }
      if (el.censoHierarchyNote) {
        el.censoHierarchyNote.textContent =
          runtime.bundle.allItems.length > 1
            ? `UFs envolvidas: ${uniqueUFs.join(', ')} · Área agregada Censo 2022 (IBGE)`
            : `Reg. Imediata: ${p.imediataNome || p.microNome || '—'} · Reg. Inter.: ${p.intermediariaNome || p.mesoNome || '—'}`;
      }
      el.censoStatsCard.hidden = false;
    }
  }

  function renderCurrentBundle(overridePatch = null) {
    if (!runtime.bundle || !el.sheetSvg) return;
    const baseCfg = getConfig();
    const renderCfg = overridePatch ? Object.assign({}, baseCfg, overridePatch) : baseCfg;
    const isFast = Boolean(renderCfg._fastPreview);

    const meta = composer.composeSheet({
      bundle: runtime.bundle,
      catalogById: runtime.catalogById,
      config: renderCfg,
    });
    meta.bundle = runtime.bundle;

    runtime.sheetMeta = meta;
    el.sheetSvg.setAttribute('viewBox', `0 0 ${meta.width} ${meta.height}`);
    el.sheetSvg.innerHTML = meta.svg;

    if (runtime.stageCtrl) runtime.stageCtrl.renderMeasureOverlay();

    if (!isFast) {
      fitSheetToViewport();
      updateSummaryPill();
      runCartographicAudit();
    }
  }

  function rerenderIfReady() {
    if (runtime.bundle) renderCurrentBundle(null);
  }

  function showLoadingOverlay(msg) {
    if (!el.overlayCard || !el.stageOverlay) return;
    el.overlayCard.innerHTML = `
      <div class="spinner" role="progressbar" aria-label="Carregando dados cartográficos"></div>
      <h2>Construindo Prancha Cartográfica…</h2>
      <p>${esc(msg)}</p>
    `;
    el.stageOverlay.hidden = false;
  }

  function showErrorOverlay(errMsg) {
    if (!el.overlayCard || !el.stageOverlay) return;
    el.overlayCard.innerHTML = `
      <div style="font-size:32px">⚠️</div>
      <h2>Falha ao obter malhas do IBGE</h2>
      <p style="color:var(--danger)">${esc(errMsg)}</p>
      <p>Verifique sua conexão com a internet e tente novamente.</p>
      <button type="button" class="btn primary" id="btnRetryOverlay">Tentar Novamente</button>
    `;
    el.stageOverlay.hidden = false;
    const retry = $('btnRetryOverlay');
    if (retry) retry.addEventListener('click', () => generateMap());
  }

  async function generateMap() {
    if (!runtime.primaryItem) return;
    const myToken = ++runtime.loadToken;
    const t0 = performance.now();
    const cfg = getConfig();

    if (el.btnGenerate) el.btnGenerate.disabled = true;
    const count = 1 + runtime.extraItems.length;
    const loadingMsg =
      runtime.selectionMode === 'uf'
        ? `Carregando malha municipal completa de ${runtime.primaryItem.ufNome} (${count} municípios)…`
        : count > 1
          ? `Carregando malha digital para ${count} municípios (${runtime.primaryItem.nome} e área composta)…`
          : `Carregando malha digital de alta precisão para ${runtime.primaryItem.nome} – ${runtime.primaryItem.ufSigla}…`;

    showLoadingOverlay(loadingMsg);
    setStatus('Consultando API de Malhas v3 e Censo 2022 do IBGE…');

    try {
      const bundle = await ibge.loadCartographicBundle(
        runtime.primaryItem,
        runtime.extraItems,
        (stepMsg) => {
          if (myToken === runtime.loadToken) setStatus(stepMsg);
        },
        { highResStateMesh: Boolean(cfg.highResStateMesh) }
      );

      if (myToken !== runtime.loadToken) return;

      bundle.selectionMode =
        runtime.selectionMode === 'imediata' || runtime.selectionMode === 'intermediaria'
          ? 'region'
          : runtime.selectionMode === 'uf'
            ? 'uf'
            : runtime.extraItems.length > 0
              ? 'multi'
              : 'municipality';
      bundle.regionName = runtime.regionName;
      runtime.bundle = bundle;

      if (plugins && typeof plugins.runLifecycleHook === 'function') {
        plugins.runLifecycleHook('onBundleLoaded', bundle);
      }

      const ch = getConfig().choropleth || {};
      if (ch.enabled && ch.source !== 'csv') {
        await ensureChoroplethData(false);
        if (myToken !== runtime.loadToken) return;
      }

      renderCurrentBundle(null);

      if (el.stageOverlay) el.stageOverlay.hidden = true;
      if (el.btnExportMenuToggle) el.btnExportMenuToggle.disabled = false;
      if (el.btnOpenAcademicModal) el.btnOpenAcademicModal.disabled = false;
      if (el.btnShareLink) el.btnShareLink.disabled = false;

      const sec = ((performance.now() - t0) / 1000).toFixed(2);
      const neighCount =
        runtime.sheetMeta &&
        runtime.sheetMeta.mainResult &&
        runtime.sheetMeta.mainResult.directNeighborNames
          ? runtime.sheetMeta.mainResult.directNeighborNames.length
          : 0;
      setStatus(
        `Prancha renderizada em ${sec}s · ${neighCount} municípios limítrofes detectados`,
        'ok'
      );
      refreshCacheStats();
      scheduleSaveDraft();
    } catch (err) {
      if (myToken !== runtime.loadToken) return;
      console.error(err);
      showErrorOverlay(err && err.message ? err.message : 'Erro desconhecido de rede.');
      setStatus('Falha ao carregar malhas do IBGE.', 'err');
    } finally {
      if (myToken === runtime.loadToken && el.btnGenerate) {
        el.btnGenerate.disabled = !runtime.primaryItem;
      }
    }
  }

  /* ==================== PRESETS ACADÊMICOS (8 EXEMPLOS) ==================== */

  async function activateShowcasePreset(preset) {
    if (!runtime.catalog.length || !preset) return;
    const t = themes.getTheme(preset.theme || 'abnt-classico');
    const resolvedProj = normalizeProjectionId(
      preset.projectionId || t.defaultProjection || 'geo-sirgas'
    );
    const choroPatch = preset.choropleth
      ? Object.assign(
          {
            enabled: true,
            source: 'ibge-dens',
            method: 'jenks',
            numClasses: 5,
            rampId: 'ylorrd',
            label: '',
            unit: '',
            valuesById: null,
          },
          preset.choropleth
        )
      : {
          enabled: false,
          source: 'ibge-pop',
          label: '',
          unit: '',
          valuesById: null,
        };

    store.setConfig({
      themeId: t.id,
      layoutId: preset.layout || 'a4-landscape',
      lang: preset.lang || 'pt',
      projectionId: resolvedProj,
      coordMode: preset.coordMode || 'dms',
      fixedScaleDenom: 0,
      accentColor: preset.accent || t.defaultAccent,
      patternMode: t.defaultPattern,
      frameStyle: t.defaultFrame,
      compassStyle: t.defaultCompass,
      scaleStyle: t.defaultScale,
      mapZoom: 1,
      panLon: 0,
      panLat: 0,
      choropleth: choroPatch,
    });
    syncFormControlsFromState();

    if (preset.selectMode === 'uf' && preset.ufId) {
      selectEntireUF(preset.ufId, false, preset.munId || null);
      await generateMap();
      return;
    }

    const primary = runtime.catalogById.get(String(preset.munId));
    if (!primary) return;

    runtime.primaryItem = primary;
    runtime.extraItems = (preset.extraIds || [])
      .map((id) => runtime.catalogById.get(String(id)))
      .filter((x) => x && x.id !== primary.id);
    runtime.selectionMode = 'municipio';
    runtime.regionName = '';
    runtime.selectedUFId = primary.ufId;
    runtime.selectedRegionId = '';

    if (el.selUF) el.selUF.value = primary.ufId;
    setSelectionModeUI('municipio');
    populateMunicipiosForUF(primary.ufId, primary.id);
    if (el.btnGenerate) el.btnGenerate.disabled = false;
    syncStoreSelection();
    renderStudyChips();
    await generateMap();
  }

  /* ==================== PROJETOS (.carto.json) & URL HASH ==================== */

  function saveProjectFile() {
    syncStoreSelection();
    const projectObj = store.serializeProject();
    const json = JSON.stringify(projectObj, null, 2);
    const base = buildBaseFilename(runtime.bundle, getConfig(), 'projeto');
    const filename = `${base}.carto.json`;
    downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), filename);
    showToast(`Projeto salvo: ${filename}`);
  }

  async function restoreFromProjectObject(projectData, autoGenerate = true) {
    if (!projectData || !projectData.config) return false;
    const sel = projectData.selection || {};
    const cfg = Object.assign({}, projectData.config, {
      projectionId: normalizeProjectionId(projectData.config.projectionId),
    });

    store.replaceConfig(cfg, { recordHistory: false });
    syncFormControlsFromState();
    renderCustomLayersList();
    renderSamplingPointsList();
    renderAnnotationsList();

    const mode = normalizeSelectionMode(sel.selectionMode);
    if (mode === 'uf' && sel.primaryId && runtime.catalogById.has(String(sel.primaryId))) {
      const p = runtime.catalogById.get(String(sel.primaryId));
      selectEntireUF(p.ufId, false, p.id);
      if (autoGenerate) await generateMap();
      return true;
    }

    if (sel.primaryId && runtime.catalogById.has(String(sel.primaryId))) {
      const primary = runtime.catalogById.get(String(sel.primaryId));
      runtime.primaryItem = primary;
      runtime.extraItems = (sel.extraIds || [])
        .map((id) => runtime.catalogById.get(String(id)))
        .filter((x) => x && x.id !== primary.id);
      runtime.selectionMode = mode;
      runtime.regionName = sel.regionName || '';
      runtime.selectedUFId = primary.ufId;

      if (el.selUF) el.selUF.value = primary.ufId;
      setSelectionModeUI(mode);
      if (mode === 'municipio') populateMunicipiosForUF(primary.ufId, primary.id);
      if (el.btnGenerate) el.btnGenerate.disabled = false;
      syncStoreSelection();
      renderStudyChips();
      if (autoGenerate) await generateMap();
      return true;
    }

    return false;
  }

  async function loadProjectFromText(text, filename = 'projeto.carto.json') {
    try {
      const proj = store.deserializeProject(text);
      const ok = await restoreFromProjectObject(proj, true);
      if (ok) {
        showToast(`Projeto "${filename}" restaurado com sucesso!`);
      } else {
        showToast(`Configurações de "${filename}" carregadas (selecione um município).`);
      }
      return true;
    } catch (err) {
      console.error(err);
      showToast(`Erro ao abrir projeto: ${err.message || err}`);
      return false;
    }
  }

  function encodeShareHash() {
    if (!runtime.primaryItem) return '';
    const cfg = getConfig();
    const params = new URLSearchParams();
    params.set('m', runtime.primaryItem.id);
    if (runtime.selectionMode !== 'municipio') {
      params.set('sm', runtime.selectionMode);
      if (runtime.selectionMode === 'uf') params.set('rg', runtime.primaryItem.ufId);
      else if (runtime.selectedRegionId) params.set('rg', runtime.selectedRegionId);
    } else if (runtime.extraItems.length && runtime.extraItems.length <= 40) {
      params.set('ex', runtime.extraItems.map((i) => i.id).join(','));
    }

    params.set('t', cfg.themeId);
    if (cfg.fontPairing && cfg.fontPairing !== 'auto') params.set('fp', cfg.fontPairing);
    params.set('l', cfg.layoutId);
    params.set('lg', cfg.lang || 'pt');
    params.set('pr', normalizeProjectionId(cfg.projectionId));
    params.set('cm', cfg.coordMode || 'dms');
    if (cfg.coordSides && cfg.coordSides !== 'all') params.set('cs', cfg.coordSides);
    if (isFinite(cfg.mapMargin) && Math.abs(cfg.mapMargin - 0.18) > 0.005) params.set('mm', Number(cfg.mapMargin).toFixed(2));
    if (cfg.artStyle && cfg.artStyle !== 'relevo') params.set('art', cfg.artStyle);
    if (cfg.basemapStyle && cfg.basemapStyle !== 'papel-antigo') params.set('bm', cfg.basemapStyle);
    if (isFinite(cfg.shadowIntensity) && Math.abs(cfg.shadowIntensity - 0.28) > 0.01) params.set('sh', Number(cfg.shadowIntensity).toFixed(2));
    if (cfg.fixedScaleDenom > 0) params.set('sc', String(cfg.fixedScaleDenom));
    if (cfg.mapZoom && Math.abs(cfg.mapZoom - 1) > 0.01) params.set('z', Number(cfg.mapZoom).toFixed(2));
    if (cfg.panLon && Math.abs(cfg.panLon) > 0.0005) params.set('px', Number(cfg.panLon).toFixed(4));
    if (cfg.panLat && Math.abs(cfg.panLat) > 0.0005) params.set('py', Number(cfg.panLat).toFixed(4));
    params.set('c', (cfg.accentColor || '#B8332A').replace('#', ''));
    params.set('p', cfg.patternMode || 'solid');
    params.set('f', cfg.frameStyle || 'zebra');
    if (cfg.author) params.set('au', cfg.author);
    if (cfg.choropleth && cfg.choropleth.enabled && cfg.choropleth.source !== 'csv') {
      params.set('ch', '1');
      params.set('chs', cfg.choropleth.source || 'ibge-pop');
      params.set('chm', cfg.choropleth.method || 'jenks');
      params.set('chc', String(cfg.choropleth.numClasses || 5));
      params.set('chr', cfg.choropleth.rampId || 'ylorrd');
    }

    if (cfg.samplingPoints && cfg.samplingPoints.length) {
      params.set(
        'pts',
        JSON.stringify(
          cfg.samplingPoints.slice(0, 40).map((pt) => [
            pt.name,
            Number(pt.lat.toFixed(5)),
            Number(pt.lon.toFixed(5)),
            pt.shape || 'circle',
            pt.color || '#F59E0B',
            pt.group || '',
          ])
        )
      );
    }
    return '#' + params.toString();
  }

  async function restoreFromHashIfPresent() {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return false;
    try {
      const params = new URLSearchParams(raw);
      const munId = params.get('m');
      if (!munId || !runtime.catalogById.has(munId)) return false;

      const t = themes.getTheme(params.get('t') || 'abnt-classico');
      const patch = {
        themeId: t.id,
        fontPairing: params.get('fp') || 'auto',
        accentColor: params.get('c') ? '#' + params.get('c').replace(/^#/, '') : t.defaultAccent,
        patternMode: params.get('p') || t.defaultPattern,
        frameStyle: params.get('f') || t.defaultFrame,
        compassStyle: t.defaultCompass,
        scaleStyle: t.defaultScale,
        layoutId: params.get('l') || 'a4-landscape',
        lang: params.get('lg') || 'pt',
        projectionId: normalizeProjectionId(params.get('pr') || t.defaultProjection || 'geo-sirgas'),
        coordMode: params.get('cm') || 'dms',
        coordSides: params.get('cs') || 'all',
        mapMargin: Number(params.get('mm')) > 0 ? Number(params.get('mm')) : 0.18,
        artStyle: params.get('art') || 'relevo',
        basemapStyle: params.get('bm') || 'papel-antigo',
        shadowIntensity: isFinite(Number(params.get('sh'))) && params.get('sh') !== null ? Number(params.get('sh')) : 0.28,
        fixedScaleDenom: Number(params.get('sc')) || 0,
        mapZoom: Number(params.get('z')) > 0 ? Number(params.get('z')) : 1,
        panLon: isFinite(Number(params.get('px'))) ? Number(params.get('px')) : 0,
        panLat: isFinite(Number(params.get('py'))) ? Number(params.get('py')) : 0,
        author: params.get('au') || '',
      };

      if (params.get('ch') === '1') {
        patch.choropleth = {
          enabled: true,
          source: params.get('chs') || 'ibge-pop',
          method: params.get('chm') || 'jenks',
          numClasses: Number(params.get('chc')) || 5,
          rampId: params.get('chr') || 'ylorrd',
          valuesById: null,
        };
      }

      if (params.get('pts')) {
        const arr = JSON.parse(params.get('pts'));
        if (Array.isArray(arr)) {
          patch.samplingPoints = arr
            .filter((row) => Array.isArray(row) && isFinite(Number(row[1])) && isFinite(Number(row[2])))
            .map(([name, lat, lon, shape, color, group]) => ({
              id: makeUid('pt'),
              name: String(name || 'P'),
              lat: Number(lat),
              lon: Number(lon),
              shape: shape || 'circle',
              color: color || '#F59E0B',
              group: group || '',
            }));
        }
      }

      store.setConfig(patch, { recordHistory: false });
      syncFormControlsFromState();
      renderSamplingPointsList();

      const sm = params.get('sm');
      const rg = params.get('rg');
      const primary = runtime.catalogById.get(munId);

      if (sm === 'uf') {
        selectEntireUF(rg || primary.ufId, false, munId);
        await generateMap();
        return true;
      }
      if ((sm === 'imediata' || sm === 'intermediaria') && rg) {
        if (selectRegionById(primary.ufId, sm, rg, false)) {
          await generateMap();
          return true;
        }
      }

      const exStr = params.get('ex');
      runtime.extraItems = exStr
        ? exStr
            .split(',')
            .map((id) => runtime.catalogById.get(id.trim()))
            .filter((x) => x && x.id !== munId)
        : [];
      selectPrimaryById(munId, false, true);
      await generateMap();
      return true;
    } catch (_e) {
      return false;
    }
  }

  /* ==================== ROTEADOR INTELIGENTE DE DRAG & DROP ==================== */

  async function handleWorkspaceDroppedFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const vectorQueue = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.carto.json')) {
        await loadProjectFromText(await file.text(), file.name);
        continue;
      }

      if (lower.endsWith('.js')) {
        await handleLoadCommunityFile(file);
        continue;
      }

      if (lower.endsWith('.json')) {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
          if (parsed && parsed.schema === store.PROJECT_SCHEMA) {
            await loadProjectFromText(text, file.name);
          } else if (
            parsed &&
            typeof parsed.type === 'string' &&
            /^(FeatureCollection|Feature|Point|MultiPoint|LineString|MultiLineString|Polygon|MultiPolygon|GeometryCollection)$/.test(
              parsed.type
            )
          ) {
            vectorQueue.push(file);
          } else if (
            parsed &&
            (Array.isArray(parsed.themes) ||
              parsed.theme ||
              (typeof parsed.id === 'string' && typeof parsed.name === 'string'))
          ) {
            await handleLoadCommunityFile(file);
          } else {
            showToast(`JSON "${file.name}" não reconhecido como Projeto, GeoJSON ou Tema.`);
          }
        } catch (err) {
          showToast(`JSON inválido em "${file.name}": ${err.message}`);
        }
        continue;
      }

      if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
        const text = await file.text();
        const ptsRes = layerImporter ? layerImporter.parsePointsCSV(text, getActiveUtmRef()) : null;
        if (ptsRes && ptsRes.points && ptsRes.points.length > 0) {
          importPointsFromCSVText(text);
        } else {
          const ok = await handleChoroplethCsvText(text, file.name);
          if (!ok) {
            showToast(`CSV "${file.name}" não pôde ser interpretado como pontos nem coroplético.`);
          }
        }
        continue;
      }

      if (/\.(geojson|kml|gpx|wkt|txt)$/i.test(lower)) {
        vectorQueue.push(file);
        continue;
      }

      showToast(`Formato não suportado: "${file.name}".`);
    }

    if (vectorQueue.length) {
      await importVectorFilesList(vectorQueue);
    }
  }

  /* ==================== MODAL ACADÊMICO (6 BLOCOS) ==================== */

  function buildFallbackLatexPointsTable(points) {
    const rec = plugins && plugins.get('coord-table-plugin');
    if (rec && rec.manifest.api && typeof rec.manifest.api.generateLatexTable === 'function') {
      return rec.manifest.api.generateLatexTable(points, geo, projections);
    }
    return '% Nenhum ponto amostral cadastrado na prancha atual.';
  }

  function openAcademicModal() {
    if (!runtime.bundle || !runtime.sheetMeta || !el.academicModal) return;
    const cfg = getConfig();
    const texts =
      typeof exporter.generateAcademicTexts === 'function'
        ? exporter.generateAcademicTexts(runtime.bundle, runtime.sheetMeta, cfg)
        : exporter.buildAcademicTexts(runtime.bundle, runtime.sheetMeta, cfg);

    if (el.txtMethodPt) el.txtMethodPt.value = texts.methodologyPt || texts.methodPt || '';
    if (el.txtMethodEn) el.txtMethodEn.value = texts.methodologyEn || texts.methodEn || '';
    if (el.txtAbntCaption) el.txtAbntCaption.value = texts.abntCaption || '';
    if (el.txtLatex) el.txtLatex.value = texts.latexFigure || texts.latex || '';
    if (el.txtBibtex) el.txtBibtex.value = texts.bibtex || '';
    if (el.txtLatexPoints) {
      el.txtLatexPoints.value =
        texts.latexPointsTable ||
        texts.latexPoints ||
        buildFallbackLatexPointsTable(cfg.samplingPoints || []);
    }
    el.academicModal.hidden = false;
  }

  /* ==================== PALCO INTERATIVO (STAGE CONTROLLER) ==================== */

  function syncStageToolButtons(tool) {
    document.querySelectorAll('.stage-tool-btn[data-stage-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.stageTool === tool);
    });
  }

  function resetMapView() {
    runtime.fitMode = true;
    store.setConfig({ panLon: 0, panLat: 0, mapZoom: 1, fixedScaleDenom: 0 });
    syncFormControlsFromState();
    rerenderIfReady();
    fitSheetToViewport();
    showToast('Enquadramento do mapa restaurado.');
  }

  /* ==================== INSPETOR TERRITORIAL & SELEÇÃO INTERATIVA NO MAPA ==================== */

  function handleMapCursorHover(geoPt) {
    if (!el.hoverInspectorPill) return;
    if (!geoPt || !runtime.bundle || !geo || typeof geo.findFeatureAtPoint !== 'function') {
      el.hoverInspectorPill.hidden = true;
      return;
    }
    const now = performance.now();
    if (now - runtime.lastHoverInspectTs < 45) return;
    runtime.lastHoverInspectTs = now;

    const [lon, lat] = geoPt;
    const hit =
      geo.findFeatureAtPoint(lon, lat, runtime.bundle.studyFeatures) ||
      geo.findFeatureAtPoint(lon, lat, runtime.bundle.allStateMunicipios);

    if (!hit) {
      el.hoverInspectorPill.hidden = true;
      return;
    }

    const code = String((hit.properties && (hit.properties.codarea || hit.properties.id)) || '');
    const cat = runtime.catalogById.get(code);
    const name = (cat && `${cat.nome} – ${cat.ufSigla}`) || (hit.properties && hit.properties.nome) || code;
    const isStudy =
      (runtime.primaryItem && runtime.primaryItem.id === code) ||
      runtime.extraItems.some((x) => x.id === code);

    let extraStat = '';
    const chModel = runtime.sheetMeta && runtime.sheetMeta.choroplethModel;
    if (chModel && chModel.enabled && chModel.valueById) {
      const val =
        chModel.valueById[code] !== undefined
          ? chModel.valueById[code]
          : chModel.valueById[code.slice(0, 6)];
      if (typeof val === 'number' && isFinite(val)) {
        const unit = chModel.unit ? ` ${chModel.unit}` : '';
        const dec = Math.abs(val) >= 100 ? 0 : 2;
        extraStat = ` · ${i18n.formatNumber(val, 'pt', dec)}${unit}`;
      }
    }

    const tagText = isStudy ? 'Área de Estudo' : 'Vizinho';
    el.hoverInspectorPill.innerHTML = `<span class="hover-inspector-tag">${tagText}</span><span>${esc(name)}${esc(extraStat)}</span>`;
    el.hoverInspectorPill.hidden = false;
  }

  function handleSelectTerritoryOnMap(lon, lat) {
    if (!runtime.bundle || !runtime.primaryItem || !geo || typeof geo.findFeatureAtPoint !== 'function') return;
    const hit =
      geo.findFeatureAtPoint(lon, lat, runtime.bundle.allStateMunicipios) ||
      geo.findFeatureAtPoint(lon, lat, runtime.bundle.studyFeatures);
    if (!hit) {
      showToast('Nenhum município identificado neste ponto.');
      return;
    }
    const code = String((hit.properties && (hit.properties.codarea || hit.properties.id)) || '');
    const item = runtime.catalogById.get(code);
    if (!item) {
      showToast('Município fora do catálogo carregado.');
      return;
    }
    if (item.id === runtime.primaryItem.id) {
      showToast(`${item.nome} é o município principal da área de estudo.`);
      return;
    }

    const existsIdx = runtime.extraItems.findIndex((x) => x.id === item.id);
    if (existsIdx >= 0) {
      runtime.extraItems.splice(existsIdx, 1);
      showToast(`${item.nome} – ${item.ufSigla} removido da área de estudo.`);
    } else {
      runtime.extraItems.push(item);
      showToast(`${item.nome} – ${item.ufSigla} adicionado à área de estudo.`);
    }

    if (runtime.selectionMode !== 'municipio') {
      runtime.selectionMode = 'municipio';
      runtime.regionName = '';
      setSelectionModeUI('municipio');
    }
    syncStoreSelection();
    renderStudyChips();
    generateMap();
  }

  function toggleSidebarFocusMode() {
    if (!el.appShell) return;
    const collapsed = el.appShell.classList.toggle('sidebar-collapsed');
    if (el.btnToggleSidebar) {
      el.btnToggleSidebar.title = collapsed
        ? 'Mostrar painel lateral (F)'
        : 'Alternar painel lateral / Modo Foco (F)';
    }
    setTimeout(() => {
      fitSheetToViewport();
    }, 220);
  }

  function initStageController() {
    if (!stageController || typeof stageController.createStageController !== 'function') return;
    runtime.stageCtrl = stageController.createStageController({
      svgEl: el.sheetSvg,
      viewportEl: el.stageViewport,
      workspaceEl: el.workspaceArea,
      measurePillEl: el.measurePill,
      measureTextEl: el.measureText,
      dropOverlayEl: el.dropZoneOverlay,
      cursorCoordsEl: el.cursorCoords,
      getSheetMeta: () => runtime.sheetMeta,
      getConfig: () => getConfig(),
      onPanZoomPreview(panLon, panLat, zoom, meta) {
        updateZoomUI(zoom);
        if (meta && meta.gpuOnly) return;
        const patch = { panLon, panLat, mapZoom: zoom, _fastPreview: true };
        if (meta && meta.isZoom) patch.fixedScaleDenom = 0;
        renderCurrentBundle(patch);
      },
      onPanZoomCommit(panLon, panLat, zoom, meta) {
        const patch = { panLon, panLat, mapZoom: zoom };
        if (meta && meta.isZoom) patch.fixedScaleDenom = 0;
        store.setConfig(patch);
        syncFormControlsFromState();
        rerenderIfReady();
      },
      onSelectTerritory(lon, lat) {
        handleSelectTerritoryOnMap(lon, lat);
      },
      onPickPoint(lon, lat) {
        addSamplingPoint(lat, lon);
      },
      onAddAnnotation(lon, lat, clientX, clientY) {
        handleAddAnnotation(lon, lat, clientX, clientY);
      },
      onCursorMove(geoPt) {
        handleMapCursorHover(geoPt);
      },
      onDropFiles(files) {
        handleWorkspaceDroppedFiles(files);
      },
      onToolChange(tool) {
        syncStageToolButtons(tool);
      },
      onResetView() {
        resetMapView();
      },
    });
  }

  /* ==================== REGISTRO DE EVENTOS ==================== */

  function bindEvents() {
    // 1. Abas laterais
    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.tab-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `tab-${target}`);
        });
      });
    });

    // 2. Cabeçalho: Undo, Redo, Save, Load, Tema UI
    if (el.btnUndo) {
      el.btnUndo.addEventListener('click', () => {
        if (store.undo()) showToast('Ação desfeita.');
      });
    }
    if (el.btnRedo) {
      el.btnRedo.addEventListener('click', () => {
        if (store.redo()) showToast('Ação refeita.');
      });
    }
    if (el.btnSaveProject) {
      el.btnSaveProject.addEventListener('click', saveProjectFile);
    }
    if (el.btnLoadProject && el.inpLoadProjectFile) {
      el.btnLoadProject.addEventListener('click', () => el.inpLoadProjectFile.click());
      el.inpLoadProjectFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) await loadProjectFromText(await file.text(), file.name);
      });
    }
    if (el.btnToggleUiTheme) {
      el.btnToggleUiTheme.addEventListener('click', () => {
        const html = document.documentElement;
        const next = html.getAttribute('data-ui-theme') === 'dark' ? 'light' : 'dark';
        html.setAttribute('data-ui-theme', next);
        try {
          localStorage.setItem('cartobrasil_ui_theme', next);
        } catch (_e) {}
      });
    }

    // 3. Assinante reativo do Store (Undo/Redo + Draft Auto-Save)
    store.subscribe((_snap, meta) => {
      updateUndoRedoButtons();
      if (meta && (meta.type === 'undo' || meta.type === 'redo')) {
        syncFormControlsFromState();
        renderCustomLayersList();
        renderSamplingPointsList();
        renderAnnotationsList();
        rerenderIfReady();
      }
      if (meta && meta.type !== 'selection') {
        scheduleSaveDraft();
      }
    });

    // 4. Assinante do Barramento de Plugins
    if (plugins && typeof plugins.on === 'function') {
      plugins.on('plugins:changed', () => {
        refreshAllPluginDrivenUI();
        runCartographicAudit();
      });
    }

    // 5. Atalhos Globais de Teclado
    document.addEventListener('keydown', (e) => {
      const key = (e.key || '').toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      if (mod && key === 'k') {
        e.preventDefault();
        const tabBtn = document.querySelector('.tab-btn[data-tab="territorio"]');
        if (tabBtn) tabBtn.click();
        if (el.inpGlobalSearch) {
          el.inpGlobalSearch.focus();
          el.inpGlobalSearch.select();
        }
        return;
      }

      if (mod && key === 's') {
        e.preventDefault();
        saveProjectFile();
        return;
      }

      if (mod && key === 'z' && !isEditableTarget(e.target)) {
        e.preventDefault();
        if (e.shiftKey) {
          if (store.redo()) showToast('Ação refeita.');
        } else {
          if (store.undo()) showToast('Ação desfeita.');
        }
        return;
      }

      if (mod && key === 'y' && !isEditableTarget(e.target)) {
        e.preventDefault();
        if (store.redo()) showToast('Ação refeita.');
        return;
      }

      if (e.key === 'Escape') {
        if (el.searchResults) el.searchResults.hidden = true;
        if (el.extraSearchResults) el.extraSearchResults.hidden = true;
        if (el.exportMenu) el.exportMenu.hidden = true;
        if (el.academicModal) el.academicModal.hidden = true;
        if (el.auditModal) el.auditModal.hidden = true;
        if (el.shortcutsModal) el.shortcutsModal.hidden = true;
        closeAnnotationPopover();
        if (runtime.stageCtrl) {
          if (runtime.stageCtrl.getTool() === 'measure') {
            runtime.stageCtrl.clearMeasure();
          }
          runtime.stageCtrl.setTool('pan');
        }
        return;
      }

      if (mod || e.altKey || isEditableTarget(e.target)) return;

      if (e.key === '?' && el.shortcutsModal) {
        e.preventDefault();
        el.shortcutsModal.hidden = !el.shortcutsModal.hidden;
      } else if (key === 'f') {
        e.preventDefault();
        toggleSidebarFocusMode();
      } else if (key === 's' && runtime.stageCtrl) {
        e.preventDefault();
        const next = runtime.stageCtrl.getTool() === 'select' ? 'pan' : 'select';
        runtime.stageCtrl.setTool(next);
        showToast(next === 'select' ? 'Modo ± Vizinho ativo (clique nos municípios no mapa).' : 'Ferramenta Mover / Zoom ativa.');
      } else if (key === 'a' && runtime.stageCtrl) {
        e.preventDefault();
        const next = runtime.stageCtrl.getTool() === 'annotate' ? 'pan' : 'annotate';
        runtime.stageCtrl.setTool(next);
        showToast(next === 'annotate' ? 'Ferramenta Anotar ativa (clique no mapa).' : 'Ferramenta Mover / Zoom ativa.');
      } else if (key === 'p' && runtime.stageCtrl) {
        e.preventDefault();
        const next = runtime.stageCtrl.getTool() === 'pick' ? 'pan' : 'pick';
        runtime.stageCtrl.setTool(next);
        showToast(next === 'pick' ? 'Ferramenta + Ponto ativa (clique no mapa).' : 'Ferramenta Mover / Zoom ativa.');
      } else if (key === 'm' && runtime.stageCtrl) {
        e.preventDefault();
        const next = runtime.stageCtrl.getTool() === 'measure' ? 'pan' : 'measure';
        runtime.stageCtrl.setTool(next);
        showToast(next === 'measure' ? 'Régua & Área Geodésica ativa (clique em 2+ pontos).' : 'Ferramenta Mover / Zoom ativa.');
      } else if (e.key === 'Backspace' && runtime.stageCtrl && runtime.stageCtrl.getTool() === 'measure') {
        if (runtime.stageCtrl.undoMeasurePoint && runtime.stageCtrl.undoMeasurePoint()) {
          e.preventDefault();
        }
      } else if (key === '0') {
        e.preventDefault();
        runtime.fitMode = true;
        fitSheetToViewport();
      }
    });

    // Fechar dropdowns ao clicar fora
    document.addEventListener('click', (e) => {
      if (el.searchResults && !e.target.closest('#inpGlobalSearch') && !e.target.closest('#searchResults')) {
        el.searchResults.hidden = true;
      }
      if (
        el.extraSearchResults &&
        !e.target.closest('#inpAddExtraSearch') &&
        !e.target.closest('#extraSearchResults')
      ) {
        el.extraSearchResults.hidden = true;
      }
      if (el.exportMenu && !e.target.closest('.export-dropdown')) {
        el.exportMenu.hidden = true;
      }
    });

    // 6. Aba 1 — Território (com navegação por teclado ↑/↓/Enter)
    const bindSearchKeyboardNav = (inputEl, resultsEl) => {
      if (!inputEl || !resultsEl) return;
      inputEl.addEventListener('keydown', (e) => {
        if (resultsEl.hidden) return;
        const items = Array.from(resultsEl.querySelectorAll('.search-item'));
        if (!items.length) return;
        const curIdx = items.findIndex((it) => it.classList.contains('highlighted'));
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = (curIdx + 1) % items.length;
          items.forEach((it, i) => it.classList.toggle('highlighted', i === next));
          items[next].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = curIdx <= 0 ? items.length - 1 : curIdx - 1;
          items.forEach((it, i) => it.classList.toggle('highlighted', i === prev));
          items[prev].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const target = items[curIdx >= 0 ? curIdx : 0];
          if (target) target.click();
        }
      });
    };

    if (el.inpGlobalSearch) {
      el.inpGlobalSearch.addEventListener('input', (e) => performGlobalSearch(e.target.value));
      bindSearchKeyboardNav(el.inpGlobalSearch, el.searchResults);
    }
    if (el.inpAddExtraSearch) {
      el.inpAddExtraSearch.addEventListener('input', (e) => performExtraSearch(e.target.value));
      bindSearchKeyboardNav(el.inpAddExtraSearch, el.extraSearchResults);
    }

    if (el.selectionModePills) {
      el.selectionModePills.querySelectorAll('.mode-pill-btn[data-sel-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.selMode;
          setSelectionModeUI(mode);
          const ufId = el.selUF ? el.selUF.value : '';
          if (mode === 'uf' && ufId) {
            selectEntireUF(ufId, true);
          }
        });
      });
    }

    if (el.selUF) {
      el.selUF.addEventListener('change', (e) => {
        const ufId = e.target.value;
        runtime.selectedUFId = ufId;
        runtime.selectedRegionId = '';

        if (runtime.selectionMode === 'uf') {
          if (ufId) selectEntireUF(ufId, true);
        } else if (runtime.selectionMode === 'imediata' || runtime.selectionMode === 'intermediaria') {
          populateRegionsForUF(ufId, runtime.selectionMode);
        } else {
          populateMunicipiosForUF(ufId);
        }
      });
    }

    if (el.selMunicipio) {
      el.selMunicipio.addEventListener('change', (e) => {
        const id = e.target.value;
        if (!id) return;
        store.setConfig({ panLon: 0, panLat: 0, mapZoom: 1, fixedScaleDenom: 0 }, { recordHistory: false });
        selectPrimaryById(id, true, false);
      });
    }

    if (el.selRegion) {
      el.selRegion.addEventListener('change', (e) => {
        const regId = e.target.value;
        const ufId = el.selUF ? el.selUF.value : '';
        if (!regId || !ufId) return;
        selectRegionById(ufId, runtime.selectionMode, regId, true);
      });
    }

    if (el.btnClearExtraMuns) {
      el.btnClearExtraMuns.addEventListener('click', () => {
        runtime.extraItems = [];
        runtime.selectionMode = 'municipio';
        runtime.regionName = '';
        setSelectionModeUI('municipio');
        syncStoreSelection();
        renderStudyChips();
        generateMap();
      });
    }

    // 7. Aba 2 — Estilo, Projeção & Prancha
    const bindSelect = (node, key, transform = (v) => v) => {
      if (!node) return;
      node.addEventListener('change', (e) => {
        if (runtime.syncingForm) return;
        store.setConfig({ [key]: transform(e.target.value) });
        rerenderIfReady();
      });
    };

    bindSelect(el.selProjection, 'projectionId', normalizeProjectionId);
    bindSelect(el.selCoordMode, 'coordMode');
    bindSelect(el.selFixedScale, 'fixedScaleDenom', (v) => Number(v) || 0);
    bindSelect(el.selCoordSides, 'coordSides');
    bindSelect(el.selLayout, 'layoutId');
    bindSelect(el.selFontPairing, 'fontPairing');
    bindSelect(el.selLang, 'lang');
    bindSelect(el.selColorblind, 'colorblindMode');
    bindSelect(el.selPattern, 'patternMode');
    bindSelect(el.selArtStyle, 'artStyle');
    bindSelect(el.selBasemapStyle, 'basemapStyle');

    if (el.selBasemapStyle) {
      el.selBasemapStyle.addEventListener('change', () => {
        if (el.selBasemapStyle.value === 'personalizado' && !getConfig().basemapImage) {
          showToast('Envie uma imagem própria para ativar o fundo personalizado; usando textura provisória.');
        }
      });
    }

    if (el.btnUploadBasemapImage && el.inpBasemapImageFile) {
      el.btnUploadBasemapImage.addEventListener('click', () => el.inpBasemapImageFile.click());
      el.inpBasemapImageFile.addEventListener('change', () => {
        const file = el.inpBasemapImageFile.files && el.inpBasemapImageFile.files[0];
        el.inpBasemapImageFile.value = '';
        if (!file) return;
        if (file.size > 1.5 * 1024 * 1024) {
          showToast('Imagem muito grande. Use PNG/JPG/WebP até 1,5 MB para manter o SVG leve.');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (!/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl)) {
            showToast('Formato de imagem não suportado para incorporação vetorial.');
            return;
          }
          store.setConfig({ basemapImage: dataUrl, basemapStyle: 'personalizado' });
          syncFormControlsFromState();
          rerenderIfReady();
          showToast('Mapa de fundo personalizado incorporado à prancha!');
        };
        reader.readAsDataURL(file);
      });
    }

    if (el.btnClearBasemapImage) {
      el.btnClearBasemapImage.addEventListener('click', () => {
        store.setConfig({ basemapImage: '', basemapStyle: 'papel-antigo' });
        syncFormControlsFromState();
        rerenderIfReady();
        showToast('Imagem de fundo personalizada removida.');
      });
    }

    if (el.inpCustomColor) {
      el.inpCustomColor.addEventListener('input', (e) => {
        setAccentColor(e.target.value, false);
        rerenderIfReady();
      });
      el.inpCustomColor.addEventListener('change', (e) => {
        setAccentColor(e.target.value, true);
        rerenderIfReady();
      });
    }

    if (el.rngShadowIntensity) {
      el.rngShadowIntensity.addEventListener('input', () => {
        const intensity = parseFloat(el.rngShadowIntensity.value) || 0;
        if (el.lblShadowIntensityVal) el.lblShadowIntensityVal.textContent = `${Math.round(intensity * 100)}%`;
        renderCurrentBundle({ shadowIntensity: intensity, _fastPreview: true });
      });
      el.rngShadowIntensity.addEventListener('change', () => {
        const intensity = parseFloat(el.rngShadowIntensity.value) || 0;
        store.setConfig({ shadowIntensity: intensity });
        syncFormControlsFromState();
        rerenderIfReady();
      });
    }

    if (el.rngMapMargin) {
      el.rngMapMargin.addEventListener('input', () => {
        const margin = parseFloat(el.rngMapMargin.value) || 0.18;
        if (el.lblMapMarginVal) el.lblMapMarginVal.textContent = `${Math.round(margin * 100)}%`;
        renderCurrentBundle({ mapMargin: margin, _fastPreview: true });
      });
      el.rngMapMargin.addEventListener('change', () => {
        const margin = parseFloat(el.rngMapMargin.value) || 0.18;
        store.setConfig({ mapMargin: margin });
        syncFormControlsFromState();
        rerenderIfReady();
      });
    }

    if (el.btnImportThemeJson && el.inpThemeJsonFile) {
      el.btnImportThemeJson.addEventListener('click', () => el.inpThemeJsonFile.click());
      el.inpThemeJsonFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) await handleLoadCommunityFile(file);
      });
    }

    if (el.btnExportThemeJson) {
      el.btnExportThemeJson.addEventListener('click', () => {
        const themeId = getConfig().themeId;
        const jsonObj = themes.exportThemeJSON(themeId);
        if (!jsonObj) {
          showToast('Não foi possível exportar o tema atual.');
          return;
        }
        const blob = new Blob([JSON.stringify(jsonObj, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
        downloadBlob(blob, `${slugify(themeId)}_theme.json`);
        showToast(`Tema "${jsonObj.name}" exportado como JSON!`);
      });
    }

    // 8. Aba 3 — Coroplético, Camadas SIG & Pontos
    if (el.chkChoroplethEnabled) {
      el.chkChoroplethEnabled.addEventListener('change', async () => {
        const enabled = el.chkChoroplethEnabled.checked;
        store.setConfig({ choropleth: { enabled } });
        syncChoroplethControlsVisibility();
        if (enabled && (getConfig().choropleth.source || 'ibge-pop') !== 'csv') {
          await ensureChoroplethData(true);
        } else {
          rerenderIfReady();
        }
      });
    }

    if (el.selChoroSource) {
      el.selChoroSource.addEventListener('change', async () => {
        const source = el.selChoroSource.value;
        store.setConfig({ choropleth: { source } });
        syncChoroplethControlsVisibility();
        if (source !== 'csv') {
          await ensureChoroplethData(true);
        } else if (runtime.choroCsvData && el.selChoroCsvCol && el.selChoroCsvCol.value) {
          applyChoroCsvColumn(el.selChoroCsvCol.value);
        } else {
          rerenderIfReady();
        }
      });
    }

    if (el.btnUploadChoroCsv && el.inpChoroCsvFile) {
      el.btnUploadChoroCsv.addEventListener('click', () => el.inpChoroCsvFile.click());
      el.inpChoroCsvFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) await handleChoroplethCsvText(await file.text(), file.name);
      });
    }

    if (el.selChoroCsvCol) {
      el.selChoroCsvCol.addEventListener('change', () => {
        applyChoroCsvColumn(el.selChoroCsvCol.value);
      });
    }

    if (el.selChoroMethod) {
      el.selChoroMethod.addEventListener('change', () => {
        store.setConfig({ choropleth: { method: el.selChoroMethod.value } });
        rerenderIfReady();
      });
    }

    if (el.selChoroClasses) {
      el.selChoroClasses.addEventListener('change', () => {
        store.setConfig({ choropleth: { numClasses: Number(el.selChoroClasses.value) || 5 } });
        updateChoroplethRampPreview();
        rerenderIfReady();
      });
    }

    if (el.selChoroRamp) {
      el.selChoroRamp.addEventListener('change', () => {
        store.setConfig({ choropleth: { rampId: el.selChoroRamp.value } });
        updateChoroplethRampPreview();
        rerenderIfReady();
      });
    }

    let choroLblDebounce = null;
    const bindChoroText = (node, key) => {
      if (!node) return;
      node.addEventListener('input', () => {
        clearTimeout(choroLblDebounce);
        choroLblDebounce = setTimeout(() => {
          store.setConfig({ choropleth: { [key]: node.value } });
          rerenderIfReady();
        }, 180);
      });
    };
    bindChoroText(el.inpChoroLabel, 'label');
    bindChoroText(el.inpChoroUnit, 'unit');

    // Camadas Vetoriais (DropBox + Input)
    if (el.vectorDropBox && el.inpVectorFile) {
      el.vectorDropBox.addEventListener('click', () => el.inpVectorFile.click());
      el.vectorDropBox.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.inpVectorFile.click();
        }
      });
      el.vectorDropBox.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.vectorDropBox.classList.add('drag-over');
      });
      el.vectorDropBox.addEventListener('dragleave', () => {
        el.vectorDropBox.classList.remove('drag-over');
      });
      el.vectorDropBox.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.vectorDropBox.classList.remove('drag-over');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          await importVectorFilesList(e.dataTransfer.files);
        }
      });
      el.inpVectorFile.addEventListener('change', async (e) => {
        const files = e.target.files;
        if (files && files.length) await importVectorFilesList(files);
        e.target.value = '';
      });
    }

    // Pontos Amostrais & Lote CSV
    if (el.btnToggleBatchCsv && el.batchCsvPanel) {
      el.btnToggleBatchCsv.addEventListener('click', () => {
        const isOpen = !el.batchCsvPanel.hidden && el.batchCsvPanel.style.display !== 'none';
        setVisible(el.batchCsvPanel, !isOpen, 'flex');
      });
    }
    if (el.btnImportBatchCsv && el.txtBatchCsv) {
      el.btnImportBatchCsv.addEventListener('click', () => {
        const count = importPointsFromCSVText(el.txtBatchCsv.value);
        if (count > 0) setVisible(el.batchCsvPanel, false);
      });
    }
    if (el.btnUploadPointsCsvFile && el.inpPointsCsvFile) {
      el.btnUploadPointsCsvFile.addEventListener('click', () => el.inpPointsCsvFile.click());
      el.inpPointsCsvFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const text = await file.text();
        if (el.txtBatchCsv) el.txtBatchCsv.value = text;
        const count = importPointsFromCSVText(text);
        if (count > 0) setVisible(el.batchCsvPanel, false);
      });
    }
    if (el.btnAddPointManual) {
      el.btnAddPointManual.addEventListener('click', handleAddPointManual);
    }
    if (el.btnClearAllPoints) {
      el.btnClearAllPoints.addEventListener('click', () => {
        store.setConfig({ samplingPoints: [] });
        renderSamplingPointsList();
        rerenderIfReady();
        showToast('Todos os pontos amostrais foram removidos.');
      });
    }

    // 9. Aba 4 — Elementos, Textos & Acabamento (debounce isolado por campo)
    const bindTextDebounced = (node, key) => {
      if (!node) return;
      let timer = null;
      node.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          store.setConfig({ [key]: node.value });
          rerenderIfReady();
        }, 180);
      });
    };

    bindTextDebounced(el.inpAuthor, 'author');
    bindTextDebounced(el.inpCustomTitle, 'customTitle');
    bindTextDebounced(el.inpCustomSubtitle, 'customSubtitle');
    bindTextDebounced(el.inpCustomLegendStudy, 'customLegendStudy');
    bindTextDebounced(el.inpPointsLegend, 'pointsLegendLabel');

    bindSelect(el.selFrameStyle, 'frameStyle');
    bindSelect(el.selCompassStyle, 'compassStyle');
    bindSelect(el.selScaleStyle, 'scaleStyle');

    let zoomRaf = null;
    if (el.rngMapZoom) {
      el.rngMapZoom.addEventListener('input', (e) => {
        const z = parseFloat(e.target.value) || 1;
        if (el.lblZoomVal) el.lblZoomVal.textContent = `${z.toFixed(2)}×`;
        if (zoomRaf !== null) cancelAnimationFrame(zoomRaf);
        zoomRaf = requestAnimationFrame(() => {
          zoomRaf = null;
          renderCurrentBundle({ mapZoom: z, fixedScaleDenom: 0, _fastPreview: true });
        });
      });
      el.rngMapZoom.addEventListener('change', (e) => {
        const z = parseFloat(e.target.value) || 1;
        if (zoomRaf !== null) {
          cancelAnimationFrame(zoomRaf);
          zoomRaf = null;
        }
        store.setConfig({ mapZoom: z, fixedScaleDenom: 0 });
        syncFormControlsFromState();
        rerenderIfReady();
      });
    }

    const bindCheck = (node, key) => {
      if (!node) return;
      node.addEventListener('change', () => {
        store.setConfig({ [key]: node.checked });
        rerenderIfReady();
      });
    };

    bindCheck(el.chkGraticule, 'showGraticule');
    bindCheck(el.chkNeighbors, 'showNeighbors');
    bindCheck(el.chkNeighborLabels, 'showNeighborLabels');
    bindCheck(el.chkStudyLabels, 'showStudyLabels');
    bindCheck(el.chkInsets, 'showInsets');
    bindCheck(el.chkCoastalBathymetry, 'showCoastalBathymetry');
    bindCheck(el.chkInsetConnectors, 'showInsetConnectors');

    if (el.chkHighResStateMesh) {
      el.chkHighResStateMesh.addEventListener('change', () => {
        store.setConfig({ highResStateMesh: el.chkHighResStateMesh.checked });
        if (runtime.primaryItem) {
          showToast(
            el.chkHighResStateMesh.checked
              ? 'Recarregando malha estadual em precisão máxima…'
              : 'Recarregando malha otimizada rápida…'
          );
          generateMap();
        }
      });
    }

    if (el.btnClearAnnotations) {
      el.btnClearAnnotations.addEventListener('click', () => {
        store.setConfig({ annotations: [] });
        renderAnnotationsList();
        rerenderIfReady();
        showToast('Anotações removidas.');
      });
    }

    // 10. Aba 5 — Plugins
    if (el.btnLoadPluginFile && el.inpPluginFile) {
      el.btnLoadPluginFile.addEventListener('click', () => el.inpPluginFile.click());
      el.inpPluginFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) await handleLoadCommunityFile(file);
      });
    }

    // 11. Rodapé Sidebar: Gerar & Limpar Cache
    if (el.btnGenerate) el.btnGenerate.addEventListener('click', () => generateMap());
    if (el.btnClearCache) {
      el.btnClearCache.addEventListener('click', async () => {
        await ibge.clearPersistentCache();
        await refreshCacheStats();
        showToast('Cache local de malhas IBGE limpo com sucesso.');
      });
    }

    // 12. Barra Flutuante do Palco, Régua, Anotação Inline, Foco & Atalhos
    if (el.btnToggleSidebar) {
      el.btnToggleSidebar.addEventListener('click', toggleSidebarFocusMode);
    }
    if (el.btnOpenShortcutsModal && el.shortcutsModal) {
      el.btnOpenShortcutsModal.addEventListener('click', () => {
        el.shortcutsModal.hidden = false;
      });
    }
    if (el.btnCloseShortcutsModal && el.shortcutsModal) {
      el.btnCloseShortcutsModal.addEventListener('click', () => {
        el.shortcutsModal.hidden = true;
      });
      el.shortcutsModal.addEventListener('click', (e) => {
        if (e.target === el.shortcutsModal) el.shortcutsModal.hidden = true;
      });
    }
    if (el.btnAnnSave) el.btnAnnSave.addEventListener('click', commitPendingAnnotation);
    if (el.btnAnnCancel) el.btnAnnCancel.addEventListener('click', closeAnnotationPopover);
    if (el.inpAnnText) {
      el.inpAnnText.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitPendingAnnotation();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeAnnotationPopover();
        }
      });
    }
    document.querySelectorAll('.stage-tool-btn[data-stage-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!runtime.stageCtrl) return;
        runtime.stageCtrl.setTool(btn.dataset.stageTool);
      });
    });
    if (el.btnResetMapView) {
      el.btnResetMapView.addEventListener('click', resetMapView);
    }
    if (el.btnUndoMeasure) {
      el.btnUndoMeasure.addEventListener('click', () => {
        if (runtime.stageCtrl && runtime.stageCtrl.undoMeasurePoint) {
          runtime.stageCtrl.undoMeasurePoint();
        }
      });
    }
    if (el.btnMeasureToPoints) {
      el.btnMeasureToPoints.addEventListener('click', () => {
        if (!runtime.stageCtrl) return;
        const mPts = runtime.stageCtrl.getMeasurePoints();
        if (!mPts.length) return;
        const cur = getConfig().samplingPoints || [];
        const shape = (el.selPtShape && el.selPtShape.value) || 'circle';
        const color = (el.inpPtColor && el.inpPtColor.value) || '#F59E0B';
        const added = mPts.map(([lon, lat], i) => ({
          id: makeUid('pt'),
          name: `M${String(cur.length + i + 1).padStart(2, '0')}`,
          lat: Number(lat),
          lon: Number(lon),
          shape,
          color,
          group: 'Medição',
        }));
        store.setConfig({ samplingPoints: [...cur, ...added] });
        runtime.stageCtrl.clearMeasure();
        renderSamplingPointsList();
        rerenderIfReady();
        showToast(`${added.length} vértice(s) convertido(s) em pontos amostrais!`);
      });
    }
    if (el.btnClearMeasure) {
      el.btnClearMeasure.addEventListener('click', () => {
        if (runtime.stageCtrl) runtime.stageCtrl.clearMeasure();
      });
    }

    // 13. Zoom da Folha na Tela
    if (el.btnZoomIn) {
      el.btnZoomIn.addEventListener('click', () => {
        runtime.fitMode = false;
        runtime.stageScale = Math.min(2.4, (runtime.stageScale || 0.85) + 0.15);
        fitSheetToViewport();
      });
    }
    if (el.btnZoomOut) {
      el.btnZoomOut.addEventListener('click', () => {
        runtime.fitMode = false;
        runtime.stageScale = Math.max(0.35, (runtime.stageScale || 0.85) - 0.15);
        fitSheetToViewport();
      });
    }
    if (el.btnZoomFit) {
      el.btnZoomFit.addEventListener('click', () => {
        runtime.fitMode = true;
        fitSheetToViewport();
      });
    }
    window.addEventListener('resize', () => {
      if (runtime.fitMode) fitSheetToViewport();
    });
    window.addEventListener('hashchange', () => {
      if (runtime.catalog.length) restoreFromHashIfPresent();
    });

    // 14. Menu de Exportação (Nativos + Plugins)
    if (el.btnExportMenuToggle && el.exportMenu) {
      el.btnExportMenuToggle.addEventListener('click', () => {
        el.exportMenu.hidden = !el.exportMenu.hidden;
      });

      el.exportMenu.querySelectorAll('[data-export]').forEach((item) => {
        item.addEventListener('click', async () => {
          el.exportMenu.hidden = true;
          if (!runtime.bundle || !runtime.sheetMeta) return;
          const action = item.dataset.export;
          const cfg = getConfig();

          const measureNode = el.sheetSvg && el.sheetSvg.querySelector('#stage-measure-overlay');
          if (measureNode) measureNode.remove();

          try {
            if (action === 'copy-png-300') {
              setStatus('Renderizando PNG 300 DPI para a área de transferência…');
              const res = await exporter.copyPNGToClipboard(el.sheetSvg, runtime.sheetMeta, 300);
              setStatus(`Imagem PNG 300 DPI (${res.width} × ${res.height} px) copiada!`, 'ok');
              showToast(`PNG 300 DPI copiado! Use Ctrl+V no Word, Slides ou Docs.`);
            } else if (action.startsWith('png-')) {
              const dpi = Number(action.split('-')[1]) || 300;
              setStatus(`Exportando PNG em ${dpi} DPI…`);
              const res = await exporter.exportPNG(
                el.sheetSvg,
                runtime.sheetMeta,
                runtime.bundle,
                cfg,
                dpi
              );
              setStatus(`Exportado: ${res.filename} (${res.width} × ${res.height} px)`, 'ok');
              showToast(`PNG ${dpi} DPI (${res.width}×${res.height} px) baixado!`);
            } else if (action === 'svg') {
              const res = exporter.exportSVG(el.sheetSvg, runtime.sheetMeta, runtime.bundle, cfg);
              showToast(`SVG vetorial (${res.filename}) baixado!`);
            } else if (action === 'pdf') {
              if (typeof exporter.exportVectorPDF === 'function') {
                exporter.exportVectorPDF(runtime.sheetMeta);
              } else if (typeof exporter.exportPDF === 'function') {
                exporter.exportPDF(el.sheetSvg, runtime.sheetMeta);
              }
            } else if (action === 'geojson') {
              const res = exporter.exportGeoJSON(runtime.bundle, runtime.sheetMeta, cfg);
              showToast(`GeoJSON SIRGAS 2000 (${res.filename}) baixado!`);
            } else if (action === 'academic-zip') {
              setStatus('Montando pacote acadêmico completo (SVG, PNG, GeoJSON, LaTeX, projeto)…');
              const res = await exporter.exportAcademicZip(el.sheetSvg, runtime.sheetMeta, runtime.bundle, cfg, {
                selection: store.getState().selection,
              });
              setStatus(`Pacote acadêmico exportado: ${res.filename}`, 'ok');
              showToast(`Pacote acadêmico ZIP baixado com ${res.entries} arquivos!`);
            } else if (action === 'variations-zip') {
              setStatus('Gerando matriz de 200 variações cartográficas…');
              const res = await exporter.exportVariationZip(runtime.sheetMeta, runtime.bundle, cfg, {
                count: 200,
                catalogById: runtime.catalogById,
                onProgress: (done, total) => {
                  if (done % 20 === 0 || done === total) setStatus(`Gerando variações cartográficas: ${done}/${total}…`);
                },
              });
              setStatus(`Matriz exportada: ${res.filename}`, 'ok');
              showToast(`ZIP com ${res.count} variações SVG baixado!`);
            }
          } catch (err) {
            console.error(err);
            setStatus('Erro ao exportar arquivo.', 'err');
            showToast((err && err.message) || 'Falha na exportação.');
          } finally {
            if (runtime.stageCtrl) runtime.stageCtrl.renderMeasureOverlay();
          }
        });
      });
    }

    // 15. Modal Acadêmico ABNT / LaTeX / BibTeX
    if (el.btnOpenAcademicModal) {
      el.btnOpenAcademicModal.addEventListener('click', openAcademicModal);
    }
    if (el.btnCloseAcademicModal && el.academicModal) {
      el.btnCloseAcademicModal.addEventListener('click', () => {
        el.academicModal.hidden = true;
      });
      el.academicModal.addEventListener('click', (e) => {
        if (e.target === el.academicModal) el.academicModal.hidden = true;
      });
    }

    document.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetEl = $(btn.dataset.copyTarget);
        if (!targetEl) return;
        try {
          await navigator.clipboard.writeText(targetEl.value);
          showToast('Texto copiado para a área de transferência!');
        } catch (_e) {
          targetEl.select();
          document.execCommand('copy');
          showToast('Texto copiado!');
        }
      });
    });

    // 16. Modal Auditoria Cartográfica ABNT / Q1
    if (el.btnOpenAuditModal && el.auditModal) {
      el.btnOpenAuditModal.addEventListener('click', () => {
        runCartographicAudit();
        renderAuditModalContent();
        el.auditModal.hidden = false;
      });
    }
    if (el.btnCloseAuditModal && el.auditModal) {
      el.btnCloseAuditModal.addEventListener('click', () => {
        el.auditModal.hidden = true;
      });
      el.auditModal.addEventListener('click', (e) => {
        if (e.target === el.auditModal) el.auditModal.hidden = true;
      });
    }

    // 17. Compartilhar Link Reproduzível
    if (el.btnShareLink) {
      el.btnShareLink.addEventListener('click', async () => {
        const hash = encodeShareHash();
        if (!hash) return;
        try {
          window.history.replaceState(null, '', hash);
        } catch (_e) {
          window.location.hash = hash;
        }
        const fullUrl = window.location.href;
        try {
          await navigator.clipboard.writeText(fullUrl);
          showToast('Link reproduzível do mapa copiado para a área de transferência!');
        } catch (_e) {
          showToast('URL reproduzível atualizada na barra de endereços!');
        }
      });
    }
  }

  /* ==================== BOOTSTRAP ==================== */

  async function init() {
    try {
      const savedTheme = localStorage.getItem('cartobrasil_ui_theme');
      if (savedTheme === 'dark' || savedTheme === 'light') {
        document.documentElement.setAttribute('data-ui-theme', savedTheme);
      }
    } catch (_e) {}

    // Oculta painéis inicialmente colapsados (respeitando display:flex inline/CSS)
    setVisible(el.wrapSelRegion, false);
    setVisible(el.btnClearExtraMuns, false);
    setVisible(el.choroplethControls, false);
    setVisible(el.choroCsvBox, false);
    setVisible(el.wrapChoroCsvCol, false);
    setVisible(el.batchCsvPanel, false);
    setVisible(el.btnClearAllPoints, false);
    setVisible(el.btnClearAnnotations, false);
    setVisible(el.btnOpenAuditModal, false);

    renderProjectionOptions();
    renderThemeCards();
    renderLayoutOptions();
    renderFontPairingOptions();
    renderLanguageOptions();
    renderSwatches();
    renderPresetButtons();
    renderChoroplethRampOptions();
    renderCustomLayersList();
    renderSamplingPointsList();
    renderAnnotationsList();
    renderPluginsManager();
    renderPluginExportersMenu();
    syncFormControlsFromState();
    updateUndoRedoButtons();
    initStageController();
    bindEvents();
    refreshCacheStats();

    try {
      runtime.catalog = await ibge.loadNationalCatalog();
      runtime.catalogById.clear();
      for (let i = 0; i < runtime.catalog.length; i++) {
        const item = runtime.catalog[i];
        runtime.catalogById.set(item.id, item);
      }
      populateUFSelectors();
      setStatus(
        `Catálogo oficial carregado (${runtime.catalog.length.toLocaleString('pt-BR')} municípios IBGE).`,
        'ok'
      );
      refreshCacheStats();

      // Prioridade: 1) URL Hash compartilhada -> 2) Auto-rascunho local -> 3) Preset inicial
      const restoredHash = await restoreFromHashIfPresent();
      if (!restoredHash) {
        let restoredDraft = false;
        try {
          const draft = store.loadDraft();
          if (draft && draft.selection && draft.selection.primaryId) {
            restoredDraft = await restoreFromProjectObject(draft, true);
          }
        } catch (_e) {
          restoredDraft = false;
        }
        if (!restoredDraft && themes.SHOWCASE_PRESETS && themes.SHOWCASE_PRESETS.length) {
          await activateShowcasePreset(themes.SHOWCASE_PRESETS[0]);
        }
      }
    } catch (err) {
      console.error('Erro na inicialização:', err);
      setStatus('Não foi possível carregar o catálogo do IBGE. Verifique sua conexão.', 'err');
    }
  }

  init();
})();
