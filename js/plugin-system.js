/* ==========================================================================
   CartoBrasil Studio v3 — SDK de Plugins Comunitários & Barramento de Eventos
   --------------------------------------------------------------------------
   • Registro declarativo de temas, layouts, projeções, idiomas e exportadores
   • Execução de hooks SVG, coletores de metadados/auditoria e ciclo de vida
     com isolamento completo de erros (um plugin com falha nunca trava a prancha)
   • Persistência automática de preferências/configurações em localStorage
   • Carregamento em tempo de execução de Theme Packs (.json) e scripts (.js)
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.plugins = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const STORAGE_KEY = 'cartobrasil_plugin_prefs_v3';

  /** Registro interno: Map<id, PluginRecord> */
  const registry = new Map();

  /** Barramento de eventos: Map<eventName, Set<Function>> */
  const listeners = new Map();

  /** Rastreamento opcional de IDs registrados durante loadPluginScriptText() */
  let activeScriptCapture = null;

  /* ==================== UTILITÁRIOS INTERNOS ==================== */

  function escAttr(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function getStorage() {
    try {
      if (typeof window === 'undefined') return null;
      const ls = window.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
        return ls;
      }
    } catch (_e) {
      // Ambiente restrito / sem localStorage
    }
    return null;
  }

  function readAllPrefs() {
    const ls = getStorage();
    if (!ls) return {};
    try {
      const raw = ls.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_e) {
      return {};
    }
  }

  function writeAllPrefs(prefs) {
    const ls = getStorage();
    if (!ls) return;
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_e) {
      // Falha silenciosa se quota excedida ou modo privado
    }
  }

  function savePluginPrefs(id, rec) {
    const all = readAllPrefs();
    all[id] = {
      enabled: Boolean(rec.enabled),
      settings: Object.assign({}, rec.settings),
    };
    writeAllPrefs(all);
  }

  function buildInitialSettings(schema, savedSettings) {
    const out = {};
    if (Array.isArray(schema)) {
      for (let i = 0; i < schema.length; i++) {
        const field = schema[i];
        if (field && typeof field.key === 'string' && field.key) {
          out[field.key] = field.default !== undefined ? field.default : null;
        }
      }
    }
    if (savedSettings && typeof savedSettings === 'object') {
      Object.assign(out, savedSettings);
    }
    return out;
  }

  function normalizeContributionList(val) {
    if (!val) return [];
    if (Array.isArray(val)) return val;
    if (typeof val === 'object') {
      if (typeof val.id === 'string') return [val];
      return Object.values(val);
    }
    return [];
  }

  /* ==================== BARRAMENTO DE EVENTOS ==================== */

  function on(event, fn) {
    if (typeof event !== 'string' || typeof fn !== 'function') {
      return function noop() {};
    }
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return function unsubscribe() {
      off(event, fn);
    };
  }

  function off(event, fn) {
    const set = listeners.get(event);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) listeners.delete(event);
  }

  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    const snapshot = Array.from(set);
    for (let i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](payload);
      } catch (_err) {
        // Isolamento de erro entre assinantes de eventos
      }
    }
  }

  /* ==================== API PÚBLICA PARA PLUGINS ==================== */

  let api = null;

  const publicApi = {
    version: '3.0.0',
    get themes() {
      return root.CartoBrasil && root.CartoBrasil.themes;
    },
    get projections() {
      return root.CartoBrasil && root.CartoBrasil.projections;
    },
    get geo() {
      return root.CartoBrasil && root.CartoBrasil.geo;
    },
    get i18n() {
      return root.CartoBrasil && root.CartoBrasil.i18n;
    },
    get choropleth() {
      return root.CartoBrasil && root.CartoBrasil.choropleth;
    },
    get layerImporter() {
      return root.CartoBrasil && root.CartoBrasil.layerImporter;
    },
    get store() {
      return root.CartoBrasil && root.CartoBrasil.store;
    },
    get ibge() {
      return root.CartoBrasil && root.CartoBrasil.ibge;
    },
    get plugins() {
      return api;
    },
  };

  /* ==================== REGISTRO DE CONTRIBUIÇÕES ==================== */

  function applyDeclarativeContributions(manifest, rec) {
    const cb = root.CartoBrasil || {};
    const errors = [];

    // 1. Temas cartográficos
    const themesList = normalizeContributionList(manifest.themes);
    if (themesList.length && cb.themes && typeof cb.themes.registerTheme === 'function') {
      for (let i = 0; i < themesList.length; i++) {
        try {
          cb.themes.registerTheme(themesList[i]);
        } catch (err) {
          errors.push(`theme[${i}]: ${err.message}`);
        }
      }
    }

    // 2. Layouts de prancha
    const layoutsList = normalizeContributionList(manifest.layouts);
    if (layoutsList.length && cb.themes && typeof cb.themes.registerLayout === 'function') {
      for (let i = 0; i < layoutsList.length; i++) {
        try {
          cb.themes.registerLayout(layoutsList[i]);
        } catch (err) {
          errors.push(`layout[${i}]: ${err.message}`);
        }
      }
    }

    // 3. Projeções cartográficas
    const projsList = normalizeContributionList(manifest.projections);
    if (projsList.length && cb.projections && typeof cb.projections.registerProjection === 'function') {
      for (let i = 0; i < projsList.length; i++) {
        try {
          cb.projections.registerProjection(projsList[i]);
        } catch (err) {
          errors.push(`projection[${i}]: ${err.message}`);
        }
      }
    }

    // 4. Idiomas (aceita array [{ code, dict }] / [{ code, ... }] ou mapa { fr: {...} })
    if (manifest.languages && cb.i18n && typeof cb.i18n.registerLanguage === 'function') {
      if (Array.isArray(manifest.languages)) {
        for (let i = 0; i < manifest.languages.length; i++) {
          const item = manifest.languages[i];
          if (!item || typeof item !== 'object') continue;
          try {
            const code = item.code || item.id;
            const dict = item.dict && typeof item.dict === 'object' ? item.dict : item;
            cb.i18n.registerLanguage(code, dict);
          } catch (err) {
            errors.push(`language[${i}]: ${err.message}`);
          }
        }
      } else if (typeof manifest.languages === 'object') {
        const codes = Object.keys(manifest.languages);
        for (let i = 0; i < codes.length; i++) {
          const code = codes[i];
          try {
            cb.i18n.registerLanguage(code, manifest.languages[code]);
          } catch (err) {
            errors.push(`language[${code}]: ${err.message}`);
          }
        }
      }
    }

    if (errors.length) {
      rec.lastError = errors.join('; ');
    }
  }

  /* ==================== CICLO DE VIDA & GERENCIAMENTO ==================== */

  function register(manifest) {
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('plugins.register: manifesto de plugin inválido.');
    }
    const id = typeof manifest.id === 'string' ? manifest.id.trim() : '';
    const name = typeof manifest.name === 'string' ? manifest.name.trim() : '';
    if (!id) throw new Error('plugins.register: propriedade "id" (string) é obrigatória.');
    if (!name) throw new Error('plugins.register: propriedade "name" (string) é obrigatória.');

    const norm = Object.assign(
      {
        version: '1.0.0',
        author: 'Comunidade',
        category: 'tool',
        description: '',
        hooks: {},
        settingsSchema: [],
        exporters: [],
        enabledByDefault: true,
      },
      manifest,
      {
        id,
        name,
        hooks: manifest.hooks && typeof manifest.hooks === 'object' ? manifest.hooks : {},
        settingsSchema: Array.isArray(manifest.settingsSchema) ? manifest.settingsSchema : [],
        exporters: Array.isArray(manifest.exporters) ? manifest.exporters : [],
      }
    );

    const allPrefs = readAllPrefs();
    const saved = allPrefs[id] || {};
    const settings = buildInitialSettings(norm.settingsSchema, saved.settings);
    const enabled =
      typeof saved.enabled === 'boolean' ? saved.enabled : norm.enabledByDefault !== false;

    const record = {
      manifest: norm,
      enabled,
      settings,
      lastError: null,
      registeredAt: new Date().toISOString(),
    };

    registry.set(id, record);
    if (activeScriptCapture) activeScriptCapture.add(id);

    // Registra contribuições declarativas (temas, layouts, projeções, idiomas)
    applyDeclarativeContributions(norm, record);

    // Executa hook de inicialização isolado de erros
    if (typeof norm.hooks.onInit === 'function') {
      try {
        norm.hooks.onInit(publicApi, Object.assign({}, record.settings));
      } catch (err) {
        record.lastError = err && err.message ? err.message : String(err);
      }
    }

    emit('plugins:changed', { action: 'register', id, record });
    return record;
  }

  function unregister(id) {
    const rec = registry.get(id);
    if (!rec) return false;
    if (rec.manifest.hooks && typeof rec.manifest.hooks.onDestroy === 'function') {
      try {
        rec.manifest.hooks.onDestroy(publicApi);
      } catch (_err) {
        // Ignora erro na desmontagem
      }
    }
    registry.delete(id);
    emit('plugins:changed', { action: 'unregister', id });
    return true;
  }

  function enable(id) {
    const rec = registry.get(id);
    if (!rec) return false;
    rec.enabled = true;
    rec.lastError = null;
    savePluginPrefs(id, rec);
    emit('plugins:changed', { action: 'enable', id, record: rec });
    return true;
  }

  function disable(id) {
    const rec = registry.get(id);
    if (!rec) return false;
    rec.enabled = false;
    savePluginPrefs(id, rec);
    emit('plugins:changed', { action: 'disable', id, record: rec });
    return true;
  }

  function toggle(id) {
    const rec = registry.get(id);
    if (!rec) return false;
    rec.enabled = !rec.enabled;
    if (rec.enabled) rec.lastError = null;
    savePluginPrefs(id, rec);
    emit('plugins:changed', { action: 'toggle', id, enabled: rec.enabled, record: rec });
    return rec.enabled;
  }

  function isEnabled(id) {
    const rec = registry.get(id);
    return Boolean(rec && rec.enabled);
  }

  function get(id) {
    return registry.get(id) || null;
  }

  function list() {
    return Array.from(registry.values());
  }

  function getSettings(id) {
    const rec = registry.get(id);
    if (!rec) return {};
    return Object.assign({}, rec.settings);
  }

  function setSetting(id, key, value) {
    const rec = registry.get(id);
    if (!rec) return null;
    rec.settings[key] = value;
    savePluginPrefs(id, rec);

    if (rec.manifest.hooks && typeof rec.manifest.hooks.onSettingsChange === 'function') {
      try {
        rec.manifest.hooks.onSettingsChange(Object.assign({}, rec.settings), publicApi);
      } catch (err) {
        rec.lastError = err && err.message ? err.message : String(err);
      }
    }

    const snapshot = Object.assign({}, rec.settings);
    emit('plugin:settings-changed', { id, key, value, settings: snapshot });
    return snapshot;
  }

  /* ==================== EXECUTORES DE HOOKS ISOLADOS ==================== */

  function runSvgHook(hookName, ctx) {
    let out = '';
    for (const [id, rec] of registry.entries()) {
      if (!rec.enabled) continue;
      const fn = rec.manifest.hooks && rec.manifest.hooks[hookName];
      if (typeof fn !== 'function') continue;
      try {
        const res = fn(ctx, Object.assign({}, rec.settings), publicApi);
        if (typeof res === 'string' && res.trim().length > 0) {
          out += `<g data-plugin="${escAttr(id)}" data-hook="${escAttr(hookName)}">${res}</g>`;
        }
      } catch (err) {
        rec.lastError = err && err.message ? err.message : String(err);
      }
    }
    return out;
  }

  function collectHookArray(hookName, ctx) {
    const collected = [];
    for (const [, rec] of registry.entries()) {
      if (!rec.enabled) continue;
      const fn = rec.manifest.hooks && rec.manifest.hooks[hookName];
      if (typeof fn !== 'function') continue;
      try {
        const res = fn(ctx, Object.assign({}, rec.settings), publicApi);
        if (Array.isArray(res)) {
          for (let i = 0; i < res.length; i++) {
            if (res[i] !== undefined && res[i] !== null) {
              collected.push(res[i]);
            }
          }
        }
      } catch (err) {
        rec.lastError = err && err.message ? err.message : String(err);
      }
    }
    return collected;
  }

  function runLifecycleHook(hookName, payload) {
    for (const [, rec] of registry.entries()) {
      if (!rec.enabled) continue;
      const fn = rec.manifest.hooks && rec.manifest.hooks[hookName];
      if (typeof fn !== 'function') continue;
      try {
        fn(payload, Object.assign({}, rec.settings), publicApi);
      } catch (err) {
        rec.lastError = err && err.message ? err.message : String(err);
      }
    }
  }

  function getExporters() {
    const exporters = [];
    for (const [pluginId, rec] of registry.entries()) {
      if (!rec.enabled) continue;
      const listExp = rec.manifest.exporters;
      if (!Array.isArray(listExp)) continue;
      for (let i = 0; i < listExp.length; i++) {
        const exp = listExp[i];
        if (!exp || typeof exp !== 'object' || typeof exp.run !== 'function') continue;
        const expId = exp.id || `${pluginId}-exporter-${i}`;
        exporters.push({
          pluginId,
          pluginName: rec.manifest.name,
          id: expId,
          label: exp.label || expId,
          description: exp.description || '',
          run(ctx) {
            try {
              return exp.run(ctx, Object.assign({}, rec.settings), publicApi);
            } catch (err) {
              rec.lastError = err && err.message ? err.message : String(err);
              throw err;
            }
          },
        });
      }
    }
    return exporters;
  }

  /* ==================== CARREGADORES COMUNITÁRIOS EM RUNTIME ==================== */

  function loadThemePackJSON(jsonData) {
    try {
      const parsed = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('JSON de pacote de temas inválido.');
      }

      let rawThemes = [];
      let meta = {};
      if (Array.isArray(parsed)) {
        rawThemes = parsed;
      } else if (Array.isArray(parsed.themes)) {
        rawThemes = parsed.themes;
        meta = parsed;
      } else if (parsed.theme && typeof parsed.theme === 'object') {
        rawThemes = [parsed.theme];
        meta = parsed;
      } else if (typeof parsed.id === 'string' && typeof parsed.name === 'string') {
        rawThemes = [parsed];
        meta = parsed;
      } else {
        throw new Error('Formato não reconhecido: esperado tema único, { theme }, { themes: [...] } ou array.');
      }

      const validThemes = rawThemes.filter(
        (t) => t && typeof t === 'object' && typeof t.id === 'string' && t.id.trim() && typeof t.name === 'string' && t.name.trim()
      );
      if (!validThemes.length) {
        throw new Error('Nenhum tema válido (com "id" e "name") encontrado no JSON.');
      }

      const first = validThemes[0];
      const packId =
        typeof meta.pluginId === 'string' && meta.pluginId.trim()
          ? meta.pluginId.trim()
          : `themepack-${first.id.trim()}`;
      const packName =
        typeof meta.packName === 'string' && meta.packName.trim()
          ? meta.packName.trim()
          : validThemes.length === 1
            ? `Tema: ${first.name.trim()}`
            : meta.name || `Pacote de Temas (${validThemes.length})`;

      const rec = register({
        id: packId,
        name: packName,
        version: typeof meta.version === 'string' ? meta.version : '1.0.0',
        author: typeof meta.author === 'string' ? meta.author : 'Comunidade (JSON)',
        category: 'theme',
        description:
          typeof meta.description === 'string' && meta.description
            ? meta.description
            : `Pacote comunitário com ${validThemes.length} tema(s): ${validThemes.map((t) => t.name).join(', ')}.`,
        themes: validThemes,
        enabledByDefault: true,
      });

      return {
        ok: true,
        pluginId: rec.manifest.id,
        themeIds: validThemes.map((t) => t.id.trim()),
        error: rec.lastError || null,
      };
    } catch (err) {
      return {
        ok: false,
        pluginId: null,
        themeIds: [],
        error: err && err.message ? err.message : String(err),
      };
    }
  }

  function loadPluginScriptText(sourceCode, filename = 'community-plugin.js') {
    if (typeof sourceCode !== 'string' || !sourceCode.trim()) {
      return {
        ok: false,
        registeredIds: [],
        filename,
        error: 'Código-fonte do plugin vazio ou inválido.',
      };
    }

    const prevCapture = activeScriptCapture;
    const captureSet = new Set();
    activeScriptCapture = captureSet;

    try {
      const cb = root.CartoBrasil || (root.CartoBrasil = {});
      const runner = new Function('CartoBrasil', 'window', sourceCode);
      runner(cb, root);
      return {
        ok: true,
        registeredIds: Array.from(captureSet),
        filename,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        registeredIds: Array.from(captureSet),
        filename,
        error: err && err.message ? err.message : String(err),
      };
    } finally {
      activeScriptCapture = prevCapture;
    }
  }

  api = {
    STORAGE_KEY,
    publicApi,
    on,
    off,
    emit,
    register,
    unregister,
    enable,
    disable,
    toggle,
    isEnabled,
    get,
    list,
    getSettings,
    setSetting,
    runSvgHook,
    collectHookArray,
    runLifecycleHook,
    getExporters,
    loadThemePackJSON,
    loadPluginScriptText,
  };

  return api;
});
