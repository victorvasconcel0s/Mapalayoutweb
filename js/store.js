/* ==========================================================================
   CartoBrasil Studio v3 — Gerenciador de Estado Reativo, Undo/Redo e Projetos
   --------------------------------------------------------------------------
   • Estado centralizado (configuração cartográfica + seleção territorial)
   • Pilha Undo/Redo (até 50 estados) preservando referências GeoJSON pesadas
   • Serialização/Deserialização versionada (.cartobrasil.json v3)
   • Auto-rascunho persistente em localStorage (cartobrasil_draft_v3)
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.store = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const MAX_HISTORY = 50;
  const DRAFT_KEY = 'cartobrasil_draft_v3';
  const PROJECT_SCHEMA = 'cartobrasil-project';
  const PROJECT_VERSION = 3;

  const DEFAULT_CONFIG = {
    themeId: 'abnt-classico',
    fontPairing: 'auto',
    layoutId: 'a4-landscape',
    lang: 'pt',
    projectionId: 'geo-sirgas',
    coordMode: 'dms',          // 'dms' | 'dd' | 'utm' | 'dual'
    coordSides: 'all',         // 'all' | 'bottom-left' | 'top-right' | 'none'
    fixedScaleDenom: 0,        // 0 = auto
    mapMargin: 0.18,           // margem relativa do enquadramento da área de estudo
  artStyle: 'relevo',         // 'nenhum' | 'relevo' | 'aquarela' | 'gravura' | 'neon' | 'vitral'
  basemapStyle: 'papel-antigo', // 'classico' | 'papel-antigo' | 'oceano-profundo' | 'satelite-abstrato' | 'urbano-noturno' | 'minimal-claro'
  shadowIntensity: 0.28,      // 0–1, sombras artísticas da área de estudo e da moldura
  basemapImage: '',           // data URL opcional de textura/mapa de fundo personalizado
    accentColor: '#B8332A',
    patternMode: 'solid',
    frameStyle: 'zebra',
    compassStyle: 'rose8',
    scaleStyle: 'double',
    mapZoom: 1,
    panLon: 0,
    panLat: 0,
    showGraticule: true,
    showNeighbors: true,
    showNeighborLabels: true,
    showStudyLabels: true,
    showInsets: true,
    showCoastalBathymetry: true,
    showInsetConnectors: true,
    highResStateMesh: true,
    colorblindMode: 'none',    // 'none' | 'deuteranopia' | 'protanopia' | 'tritanopia' | 'grayscale'
    author: '',
    customTitle: '',
    customSubtitle: '',
    customLegendStudy: '',
    pointsLegendLabel: '',
    samplingPoints: [],        // [{ id, name, lat, lon, shape, color, group }]
    customLayers: [],          // [{ id, name, format, geometryType, featureCount, geojson, visible, showInLegend, legendLabel, style }]
    annotations: [],           // [{ id, text, lon, lat, color, bgColor, fontSize }]
    choropleth: {
      enabled: false,
      source: 'ibge-pop',      // 'ibge-pop' | 'ibge-dens' | 'ibge-area' | 'csv'
      method: 'jenks',         // 'jenks' | 'quantiles' | 'equal' | 'stddev'
      numClasses: 5,
      rampId: 'ylorrd',
      label: '',
      unit: '',
      csvColumn: '',
      valuesById: null,
    },
  };

  const DEFAULT_SELECTION = {
    primaryId: null,
    extraIds: [],
    selectionMode: 'municipality', // 'municipality' | 'region' | 'uf' | 'multi'
    regionName: '',
  };

  /* ==================== CLONAGEM SEGURA & OTIMIZADA ==================== */

  function cloneChoropleth(ch) {
    const merged = Object.assign({}, DEFAULT_CONFIG.choropleth, ch && typeof ch === 'object' ? ch : {});
    if (merged.valuesById && typeof merged.valuesById === 'object') {
      merged.valuesById = Object.assign({}, merged.valuesById);
    } else {
      merged.valuesById = null;
    }
    return merged;
  }

  /**
   * Clona a configuração para histórico Undo/Redo sem duplicar os objetos
   * `geojson` potencialmente volumosos dentro de `customLayers` (mantém a
   * referência GeoJSON imutável por camada, clonando apenas metadados e estilo).
   */
  function cloneConfig(cfg) {
    const src = cfg && typeof cfg === 'object' ? cfg : {};
    const out = Object.assign({}, DEFAULT_CONFIG, src);

    out.samplingPoints = Array.isArray(src.samplingPoints)
      ? src.samplingPoints.map((pt) => (pt && typeof pt === 'object' ? Object.assign({}, pt) : pt))
      : [];

    out.annotations = Array.isArray(src.annotations)
      ? src.annotations.map((ann) => (ann && typeof ann === 'object' ? Object.assign({}, ann) : ann))
      : [];

    out.customLayers = Array.isArray(src.customLayers)
      ? src.customLayers.map((layer) => {
          if (!layer || typeof layer !== 'object') return layer;
          const copy = Object.assign({}, layer);
          if (layer.style && typeof layer.style === 'object') {
            copy.style = Object.assign({}, layer.style);
          }
          // Mantém copy.geojson por referência imutável para alta performance no Undo/Redo
          return copy;
        })
      : [];

    out.choropleth = cloneChoropleth(src.choropleth);
    return out;
  }

  function mergeConfig(base, patch) {
    const next = cloneConfig(base);
    if (!patch || typeof patch !== 'object') return next;

    const keys = Object.keys(patch);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === 'choropleth') {
        if (patch.choropleth && typeof patch.choropleth === 'object') {
          next.choropleth = cloneChoropleth(Object.assign({}, next.choropleth, patch.choropleth));
        }
      } else if (k === 'samplingPoints' && Array.isArray(patch.samplingPoints)) {
        next.samplingPoints = patch.samplingPoints.map((pt) =>
          pt && typeof pt === 'object' ? Object.assign({}, pt) : pt
        );
      } else if (k === 'annotations' && Array.isArray(patch.annotations)) {
        next.annotations = patch.annotations.map((ann) =>
          ann && typeof ann === 'object' ? Object.assign({}, ann) : ann
        );
      } else if (k === 'customLayers' && Array.isArray(patch.customLayers)) {
        next.customLayers = patch.customLayers.map((layer) => {
          if (!layer || typeof layer !== 'object') return layer;
          const copy = Object.assign({}, layer);
          if (layer.style && typeof layer.style === 'object') {
            copy.style = Object.assign({}, layer.style);
          }
          return copy;
        });
      } else if (patch[k] !== undefined) {
        next[k] = patch[k];
      }
    }
    return next;
  }

  function normalizeSelection(sel, prev) {
    const base = Object.assign({}, DEFAULT_SELECTION, prev || {});
    if (!sel || typeof sel !== 'object') return base;
    const merged = Object.assign(base, sel);
    const primaryId =
      merged.primaryId !== null && merged.primaryId !== undefined && String(merged.primaryId).trim() !== ''
        ? String(merged.primaryId).trim()
        : null;
    const extraSet = new Set();
    if (Array.isArray(merged.extraIds)) {
      for (let i = 0; i < merged.extraIds.length; i++) {
        const id = String(merged.extraIds[i] || '').trim();
        if (id && id !== primaryId) extraSet.add(id);
      }
    }
    return {
      primaryId,
      extraIds: Array.from(extraSet),
      selectionMode: typeof merged.selectionMode === 'string' && merged.selectionMode ? merged.selectionMode : 'municipality',
      regionName: typeof merged.regionName === 'string' ? merged.regionName : '',
    };
  }

  function getStorage() {
    try {
      if (typeof window === 'undefined') return null;
      const ls = window.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
        return ls;
      }
    } catch (_e) {
      // Sem localStorage disponível
    }
    return null;
  }

  /* ==================== SERIALIZAÇÃO DE PROJETOS ==================== */

  function serializeProjectData(stateObj) {
    const st = stateObj && typeof stateObj === 'object' ? stateObj : {};
    const sel = normalizeSelection(st.selection, DEFAULT_SELECTION);
    const cfg = cloneConfig(st.config);

    // Clone profundo limpo para JSON (incluindo geojson de camadas customizadas se houver)
    const serializedConfig = JSON.parse(JSON.stringify(cfg));

    const selectionOut = {
      primaryId: sel.primaryId,
      extraIds: sel.extraIds.slice(),
      selectionMode: sel.selectionMode,
    };
    if (sel.regionName) selectionOut.regionName = sel.regionName;

    return {
      schema: PROJECT_SCHEMA,
      version: PROJECT_VERSION,
      exportedAt: new Date().toISOString(),
      selection: selectionOut,
      config: serializedConfig,
    };
  }

  function deserializeProject(jsonObj) {
    const parsed = typeof jsonObj === 'string' ? JSON.parse(jsonObj) : jsonObj;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('deserializeProject: objeto de projeto inválido.');
    }
    if (parsed.schema !== PROJECT_SCHEMA) {
      throw new Error(`deserializeProject: schema incompatível ("${parsed.schema || 'ausente'}"). Esperado "${PROJECT_SCHEMA}".`);
    }
    if (!parsed.config || typeof parsed.config !== 'object') {
      throw new Error('deserializeProject: bloco "config" ausente ou inválido.');
    }

    const selection = normalizeSelection(parsed.selection, DEFAULT_SELECTION);
    const config = cloneConfig(parsed.config);

    return {
      schema: PROJECT_SCHEMA,
      version: Number(parsed.version) || PROJECT_VERSION,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
      selection,
      config,
    };
  }

  /* ==================== FÁBRICA DE STORE REATIVO ==================== */

  function createStore(initialOverride) {
    let initConfig = cloneConfig(DEFAULT_CONFIG);
    let initSelection = normalizeSelection(null, DEFAULT_SELECTION);

    if (initialOverride && typeof initialOverride === 'object') {
      if ('config' in initialOverride || 'selection' in initialOverride) {
        if (initialOverride.config) initConfig = cloneConfig(initialOverride.config);
        if (initialOverride.selection) initSelection = normalizeSelection(initialOverride.selection, DEFAULT_SELECTION);
      } else {
        initConfig = cloneConfig(initialOverride);
      }
    }

    let state = {
      selection: initSelection,
      config: initConfig,
    };

    const undoStack = [];
    const redoStack = [];
    const subscribers = new Set();

    function notify(meta) {
      const snap = getState();
      const list = Array.from(subscribers);
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](snap, meta);
        } catch (_err) {
          // Isola falhas de assinantes individuais
        }
      }
    }

    function pushHistory(configSnapshot) {
      undoStack.push(cloneConfig(configSnapshot));
      if (undoStack.length > MAX_HISTORY) {
        undoStack.shift();
      }
      redoStack.length = 0;
    }

    function getState() {
      return {
        selection: {
          primaryId: state.selection.primaryId,
          extraIds: state.selection.extraIds.slice(),
          selectionMode: state.selection.selectionMode,
          regionName: state.selection.regionName,
        },
        config: state.config,
      };
    }

    function setConfig(patchOrUpdater, opts = {}) {
      const patch =
        typeof patchOrUpdater === 'function'
          ? patchOrUpdater(cloneConfig(state.config))
          : patchOrUpdater;

      if (!patch || typeof patch !== 'object') return getState();

      if (opts.recordHistory !== false && opts.silentHistory !== true) {
        pushHistory(state.config);
      }

      state = {
        selection: state.selection,
        config: mergeConfig(state.config, patch),
      };

      notify({ type: 'config', patch, reason: opts.reason || 'setConfig' });
      return getState();
    }

    function replaceConfig(nextConfig, opts = {}) {
      if (opts.recordHistory !== false && opts.silentHistory !== true) {
        pushHistory(state.config);
      }

      state = {
        selection: state.selection,
        config: cloneConfig(nextConfig),
      };

      notify({ type: 'replaceConfig', reason: opts.reason || 'replaceConfig' });
      return getState();
    }

    function setSelection(selectionPatch, opts = {}) {
      state = {
        selection: normalizeSelection(selectionPatch, state.selection),
        config: state.config,
      };

      notify({ type: 'selection', patch: selectionPatch, reason: opts.reason || 'setSelection' });
      return getState();
    }

    function canUndo() {
      return undoStack.length > 0;
    }

    function canRedo() {
      return redoStack.length > 0;
    }

    function undo() {
      if (undoStack.length === 0) return false;
      redoStack.push(cloneConfig(state.config));
      const prevConfig = undoStack.pop();
      state = {
        selection: state.selection,
        config: prevConfig,
      };
      notify({ type: 'undo' });
      return true;
    }

    function redo() {
      if (redoStack.length === 0) return false;
      undoStack.push(cloneConfig(state.config));
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      const nextConfig = redoStack.pop();
      state = {
        selection: state.selection,
        config: nextConfig,
      };
      notify({ type: 'redo' });
      return true;
    }

    function clearHistory() {
      undoStack.length = 0;
      redoStack.length = 0;
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') return function noop() {};
      subscribers.add(listener);
      return function unsubscribe() {
        subscribers.delete(listener);
      };
    }

    function serializeProject(stateArg) {
      return serializeProjectData(stateArg || getState());
    }

    function saveDraft(stateArg) {
      const ls = getStorage();
      if (!ls) return false;
      try {
        const project = serializeProjectData(stateArg || getState());
        const json = JSON.stringify(project);
        ls.setItem(DRAFT_KEY, json);
        return true;
      } catch (_err) {
        // Fallback: se excedeu a cota por causa de GeoJSON grande, salva sem geometrias brutas
        try {
          const project = serializeProjectData(stateArg || getState());
          if (Array.isArray(project.config.customLayers)) {
            project.config.customLayers = [];
          }
          ls.setItem(DRAFT_KEY, JSON.stringify(project));
          return true;
        } catch (_e2) {
          return false;
        }
      }
    }

    function loadDraft() {
      const ls = getStorage();
      if (!ls) return null;
      try {
        const raw = ls.getItem(DRAFT_KEY);
        if (!raw) return null;
        return deserializeProject(raw);
      } catch (_err) {
        return null;
      }
    }

    function clearDraft() {
      const ls = getStorage();
      if (!ls) return;
      try {
        ls.removeItem(DRAFT_KEY);
      } catch (_err) {
        // Falha silenciosa
      }
    }

    return {
      getState,
      setConfig,
      replaceConfig,
      setSelection,
      undo,
      redo,
      canUndo,
      canRedo,
      clearHistory,
      subscribe,
      serializeProject,
      deserializeProject,
      saveDraft,
      loadDraft,
      clearDraft,
    };
  }

  // Instância singleton padrão exportada diretamente em CartoBrasil.store
  const defaultStore = createStore();

  return {
    DEFAULT_CONFIG,
    MAX_HISTORY,
    DRAFT_KEY,
    PROJECT_SCHEMA,
    PROJECT_VERSION,
    createStore,
    getState: defaultStore.getState,
    setConfig: defaultStore.setConfig,
    replaceConfig: defaultStore.replaceConfig,
    setSelection: defaultStore.setSelection,
    undo: defaultStore.undo,
    redo: defaultStore.redo,
    canUndo: defaultStore.canUndo,
    canRedo: defaultStore.canRedo,
    clearHistory: defaultStore.clearHistory,
    subscribe: defaultStore.subscribe,
    serializeProject: defaultStore.serializeProject,
    deserializeProject: defaultStore.deserializeProject,
    saveDraft: defaultStore.saveDraft,
    loadDraft: defaultStore.loadDraft,
    clearDraft: defaultStore.clearDraft,
  };
});
