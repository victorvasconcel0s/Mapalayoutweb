/* ==========================================================================
   CartoBrasil Studio v3 — Cliente Inteligente de Dados Geoespaciais do IBGE
   --------------------------------------------------------------------------
   • Retry com backoff exponencial (3 tentativas: 700ms → 1500ms em 429/5xx)
   • Cache em 2 níveis: Memória (Map) + IndexedDB v2 LRU (máx. 60 entradas, 7 dias)
   • Catálogo nacional nivelado com hierarquia Imediata/Intermediária/Meso/Micro
   • Modo rápido inteligente (5×–8×): malha estadual intermediária + municípios
     de estudo individuais em qualidade máxima (até 12 municípios)
   • Suporte completo a Áreas de Estudo Interestaduais (Multi-UF)
   • Carga em lote do Censo 2022 por UF para mapas coropléticos instantâneos
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.ibge = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const FMT_GEOJSON = encodeURIComponent('application/vnd.geo+json');
  const BASE_LOC = 'https://servicodados.ibge.gov.br/api/v1/localidades';
  const BASE_MALHAS = 'https://servicodados.ibge.gov.br/api/v3/malhas';
  const BASE_AGREGADOS = 'https://servicodados.ibge.gov.br/api/v3/agregados';

  const ENDPOINTS = {
    estados: `${BASE_LOC}/estados?orderBy=nome`,
    catalogoNacional: `${BASE_LOC}/municipios?view=nivelado&orderBy=nome`,
    municipiosPorUF: (uf) => `${BASE_LOC}/estados/${uf}/municipios?orderBy=nome`,
    municipioDetalhe: (id) => `${BASE_LOC}/municipios/${id}`,
    malhaBrasil: `${BASE_MALHAS}/paises/BR?formato=${FMT_GEOJSON}&qualidade=maxima`,
    malhaBrasilUFs: `${BASE_MALHAS}/paises/BR?formato=${FMT_GEOJSON}&intrarregiao=UF&qualidade=maxima`,
    malhaEstado: (uf, qual = 'maxima') =>
      `${BASE_MALHAS}/estados/${uf}?formato=${FMT_GEOJSON}&qualidade=${qual}`,
    malhaMunicipiosUF: (uf, qual = 'maxima') =>
      `${BASE_MALHAS}/estados/${uf}?formato=${FMT_GEOJSON}&intrarregiao=municipio&qualidade=${qual}`,
    malhaMunicipio: (id, qual = 'maxima') =>
      `${BASE_MALHAS}/municipios/${id}?formato=${FMT_GEOJSON}&qualidade=${qual}`,
    malhaMesorregioesUF: (uf) =>
      `${BASE_MALHAS}/estados/${uf}?formato=${FMT_GEOJSON}&intrarregiao=mesorregiao&qualidade=intermediaria`,
    censo2022: (ids) =>
      `${BASE_AGREGADOS}/4714/periodos/2022/variaveis/93|6318|614?localidades=N6[${ids.join(',')}]`,
    censo2022UF: (ufId) =>
      `${BASE_AGREGADOS}/4714/periodos/2022/variaveis/93|6318|614?localidades=N6[N3[${ufId}]]`,
  };

  const memCache = new Map();
  const memByteSizes = new Map();

  const DB_NAME = 'cartobrasil_ibge_cache_v2';
  const DB_VERSION = 1;
  const STORE_NAME = 'responses';
  const TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 dias
  const MAX_CACHE_ENTRIES = 60;

  const MAX_ATTEMPTS = 3;
  const RETRY_DELAYS_MS = [700, 1500];
  const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
  const FETCH_TIMEOUT_MS = 28000;

  let dbPromise = null;

  /* ==================== CACHE LRU EM INDEXEDDB v2 ==================== */

  function getIndexedDB() {
    if (root && typeof root.indexedDB !== 'undefined') return root.indexedDB;
    if (typeof indexedDB !== 'undefined') return indexedDB;
    return null;
  }

  function openCacheDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      const idb = getIndexedDB();
      if (!idb) {
        resolve(null);
        return;
      }
      try {
        const req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          let store;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            store = db.createObjectStore(STORE_NAME, { keyPath: 'url' });
          } else {
            store = req.transaction.objectStore(STORE_NAME);
          }
          if (!store.indexNames.contains('lastAccess')) {
            store.createIndex('lastAccess', 'lastAccess', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function estimateBytes(data) {
    try {
      return JSON.stringify(data).length;
    } catch (_e) {
      return 0;
    }
  }

  async function idbGet(url) {
    const db = await openCacheDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(url);
        req.onsuccess = () => {
          const rec = req.result;
          const now = Date.now();
          if (rec && now - rec.ts < TTL_MS) {
            if (now - (rec.lastAccess || 0) > 3600000) {
              try {
                const wtx = db.transaction(STORE_NAME, 'readwrite');
                rec.lastAccess = now;
                wtx.objectStore(STORE_NAME).put(rec);
              } catch (_e) {
                // Ignora erro de atualização de carimbo
              }
            }
            resolve(rec.data);
          } else {
            if (rec) {
              try {
                const dtx = db.transaction(STORE_NAME, 'readwrite');
                dtx.objectStore(STORE_NAME).delete(url);
              } catch (_e) {
                // Ignora erro na limpeza de expirado
              }
            }
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch (_e) {
        resolve(null);
      }
    });
  }

  async function idbPruneLRU(db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => {
          const total = countReq.result || 0;
          if (total <= MAX_CACHE_ENTRIES) {
            resolve();
            return;
          }
          let toDelete = total - MAX_CACHE_ENTRIES;
          const source = store.indexNames.contains('lastAccess')
            ? store.index('lastAccess')
            : store;
          const cursorReq = source.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            } else {
              resolve();
            }
          };
          cursorReq.onerror = () => resolve();
        };
        countReq.onerror = () => resolve();
      } catch (_e) {
        resolve();
      }
    });
  }

  async function idbSet(url, data) {
    const db = await openCacheDB();
    if (!db) return;
    const now = Date.now();
    const size = estimateBytes(data);
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          url,
          ts: now,
          lastAccess: now,
          size,
          data,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_e) {
        resolve();
      }
    });
    await idbPruneLRU(db);
  }

  async function getCacheStats() {
    const db = await openCacheDB();
    if (!db) {
      let totalBytes = 0;
      for (const sz of memByteSizes.values()) totalBytes += sz;
      return {
        count: memByteSizes.size,
        approxKB: Math.round(totalBytes / 1024),
      };
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const now = Date.now();
        let count = 0;
        let totalBytes = 0;
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) {
            resolve({ count, approxKB: Math.round(totalBytes / 1024) });
            return;
          }
          const rec = cursor.value;
          if (rec && now - rec.ts < TTL_MS) {
            count++;
            totalBytes += typeof rec.size === 'number' ? rec.size : estimateBytes(rec.data);
          }
          cursor.continue();
        };
        cursorReq.onerror = () => resolve({ count: 0, approxKB: 0 });
      } catch (_e) {
        resolve({ count: 0, approxKB: 0 });
      }
    });
  }

  /* ==================== REDE COM RETRY & BACKOFF EXPONENCIAL ==================== */

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function getFetchFn() {
    if (root && typeof root.fetch === 'function') return root.fetch.bind(root);
    if (typeof fetch === 'function') return fetch;
    throw new Error('API fetch não disponível neste ambiente.');
  }

  async function fetchJsonWithRetry(url) {
    const fetchFn = getFetchFn();
    let lastError = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
      try {
        const fetchOpts = {
          headers: { Accept: 'application/vnd.geo+json, application/json;q=0.9' },
        };
        if (ctrl) fetchOpts.signal = ctrl.signal;

        const res = await fetchFn(url, fetchOpts);
        if (!res.ok) {
          const err = new Error(`Servidor do IBGE retornou HTTP ${res.status}.`);
          err.status = res.status;
          // Não tenta novamente em erros 4xx definitivos (ex.: 400, 404), exceto 429
          if (!RETRYABLE_STATUSES.has(res.status)) {
            err.noRetry = true;
          }
          throw err;
        }
        return await res.json();
      } catch (err) {
        lastError = err;
        if (err && err.noRetry) {
          throw err;
        }
        if (attempt < MAX_ATTEMPTS) {
          const waitMs = RETRY_DELAYS_MS[attempt - 1] || 1500;
          await delay(waitMs);
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    throw lastError || new Error('Falha de rede ao consultar o servidor do IBGE.');
  }

  async function fetchCached(url, persist = true) {
    if (memCache.has(url)) return memCache.get(url);

    const promise = (async () => {
      if (persist) {
        const cached = await idbGet(url);
        if (cached) {
          memByteSizes.set(url, estimateBytes(cached));
          return cached;
        }
      }
      const json = await fetchJsonWithRetry(url);
      memByteSizes.set(url, estimateBytes(json));
      if (persist) idbSet(url, json);
      return json;
    })().catch((err) => {
      memCache.delete(url);
      memByteSizes.delete(url);
      throw err;
    });

    memCache.set(url, promise);
    return promise;
  }

  /* ==================== CATÁLOGO NACIONAL & GRUPOS TERRITORIAIS ==================== */

  /** Normaliza texto sem acentos para busca difusa instantânea. */
  function normalizeSearch(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /** Carrega catálogo nacional nivelado (todos os 5.571 municípios) com IDs hierárquicos. */
  async function loadNationalCatalog() {
    const raw = await fetchCached(ENDPOINTS.catalogoNacional, true);
    return (raw || []).map((row) => {
      const nome = row['municipio-nome'];
      const ufSigla = row['UF-sigla'];
      const id = String(row['municipio-id']);
      return {
        id,
        nome,
        ufId: String(row['UF-id']),
        ufSigla,
        ufNome: row['UF-nome'],
        regiaoSigla: row['regiao-sigla'],
        regiaoNome: row['regiao-nome'],
        mesoId: row['mesorregiao-id'] != null ? String(row['mesorregiao-id']) : '',
        mesoNome: row['mesorregiao-nome'] || '',
        microId: row['microrregiao-id'] != null ? String(row['microrregiao-id']) : '',
        microNome: row['microrregiao-nome'] || '',
        imediataId: row['regiao-imediata-id'] != null ? String(row['regiao-imediata-id']) : '',
        imediataNome: row['regiao-imediata-nome'] || '',
        intermediariaId:
          row['regiao-intermediaria-id'] != null ? String(row['regiao-intermediaria-id']) : '',
        intermediariaNome: row['regiao-intermediaria-nome'] || '',
        searchKey: normalizeSearch(`${nome} ${ufSigla} ${row['UF-nome']} ${id}`),
      };
    });
  }

  /**
   * Agrupa o catálogo nacional por UF, Região Geográfica Imediata e
   * Região Geográfica Intermediária para seleção territorial em 1 clique.
   */
  function getTerritorialGroups(catalog) {
    const ufMap = new Map();
    const imediataMaps = new Map();      // ufId -> Map<groupId, groupObj>
    const intermediariaMaps = new Map(); // ufId -> Map<groupId, groupObj>

    const items = Array.isArray(catalog) ? catalog : [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.ufId) continue;
      const ufId = String(it.ufId);
      const munId = String(it.id);

      // UF
      let ufEntry = ufMap.get(ufId);
      if (!ufEntry) {
        ufEntry = {
          id: ufId,
          sigla: it.ufSigla || '',
          nome: it.ufNome || '',
          regiaoSigla: it.regiaoSigla || '',
          regiaoNome: it.regiaoNome || '',
          count: 0,
          munIds: [],
        };
        ufMap.set(ufId, ufEntry);
      }
      ufEntry.count++;
      ufEntry.munIds.push(munId);

      // Região Geográfica Imediata
      const imKey = it.imediataId || it.imediataNome;
      if (imKey) {
        let m = imediataMaps.get(ufId);
        if (!m) {
          m = new Map();
          imediataMaps.set(ufId, m);
        }
        let g = m.get(imKey);
        if (!g) {
          g = {
            id: it.imediataId || imKey,
            nome: it.imediataNome || imKey,
            ufId,
            ufSigla: it.ufSigla || '',
            count: 0,
            munIds: [],
          };
          m.set(imKey, g);
        }
        g.count++;
        g.munIds.push(munId);
      }

      // Região Geográfica Intermediária
      const intKey = it.intermediariaId || it.intermediariaNome;
      if (intKey) {
        let m = intermediariaMaps.get(ufId);
        if (!m) {
          m = new Map();
          intermediariaMaps.set(ufId, m);
        }
        let g = m.get(intKey);
        if (!g) {
          g = {
            id: it.intermediariaId || intKey,
            nome: it.intermediariaNome || intKey,
            ufId,
            ufSigla: it.ufSigla || '',
            count: 0,
            munIds: [],
          };
          m.set(intKey, g);
        }
        g.count++;
        g.munIds.push(munId);
      }
    }

    const sortPt = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');
    const ufs = Array.from(ufMap.values()).sort(sortPt);

    const imediatasByUF = {};
    for (const [ufId, m] of imediataMaps.entries()) {
      imediatasByUF[ufId] = Array.from(m.values()).sort(sortPt);
    }

    const intermediariasByUF = {};
    for (const [ufId, m] of intermediariaMaps.entries()) {
      intermediariasByUF[ufId] = Array.from(m.values()).sort(sortPt);
    }

    return { ufs, imediatasByUF, intermediariasByUF };
  }

  /* ==================== FEIÇÕES MUNICIPAIS & CENSO 2022 ==================== */

  /** Localiza feição municipal na malha da UF pelo geocódigo de 7 dígitos (ou 6 dígitos). */
  function findMunicipalityFeature(mesh, munId) {
    const idStr = String(munId);
    const feats = (mesh && mesh.features) || [];
    return (
      feats.find((f) => String(f.properties && f.properties.codarea) === idStr) ||
      feats.find((f) => String(f.properties && f.properties.codarea).slice(0, 6) === idStr.slice(0, 6)) ||
      null
    );
  }

  /** Extrai a feição GeoJSON principal de uma resposta individual de malha municipal. */
  function extractSingleFeature(geojson, munId) {
    if (!geojson || typeof geojson !== 'object') return null;
    if (geojson.type === 'Feature') {
      return {
        type: 'Feature',
        geometry: geojson.geometry,
        properties: Object.assign({ codarea: String(munId) }, geojson.properties || {}),
      };
    }
    if (geojson.type === 'FeatureCollection' && Array.isArray(geojson.features) && geojson.features.length) {
      const f = geojson.features[0];
      return {
        type: 'Feature',
        geometry: f.geometry,
        properties: Object.assign({ codarea: String(munId) }, f.properties || {}),
      };
    }
    return null;
  }

  function parseNumericCenso(val) {
    if (val === null || val === undefined) return NaN;
    const cleaned = String(val).trim().replace(',', '.');
    if (!cleaned || cleaned === '-' || cleaned === '...' || cleaned === 'X') return NaN;
    const num = parseFloat(cleaned);
    return isFinite(num) ? num : NaN;
  }

  /** Busca indicadores oficiais do Censo 2022 para até 25 municípios (não bloqueante). */
  async function fetchCensoStats(munIds) {
    try {
      const cleanIds = munIds.map((id) => String(id)).slice(0, 25);
      if (!cleanIds.length) {
        return { populacao: null, areaOficialKm2: null, densidade: null };
      }
      const raw = await fetchCached(ENDPOINTS.censo2022(cleanIds), true);
      let populacao = 0;
      let areaOficialKm2 = 0;
      let densidadeDireta = null;
      let hasPop = false;
      let hasArea = false;

      for (const item of raw || []) {
        const series =
          (item.resultados && item.resultados[0] && item.resultados[0].series) || [];
        for (const s of series) {
          const valObj = s.serie || {};
          const yearKey = valObj['2022'] !== undefined ? '2022' : Object.keys(valObj).pop();
          const num = parseNumericCenso(valObj[yearKey]);
          if (!isFinite(num)) continue;
          if (String(item.id) === '93') {
            populacao += num;
            hasPop = true;
          } else if (String(item.id) === '6318') {
            areaOficialKm2 += num;
            hasArea = true;
          } else if (String(item.id) === '614' && cleanIds.length === 1) {
            densidadeDireta = num;
          }
        }
      }
      return {
        populacao: hasPop ? Math.round(populacao) : null,
        areaOficialKm2: hasArea ? areaOficialKm2 : null,
        densidade:
          hasPop && hasArea && areaOficialKm2 > 0
            ? populacao / areaOficialKm2
            : densidadeDireta,
      };
    } catch (_e) {
      return { populacao: null, areaOficialKm2: null, densidade: null };
    }
  }

  /**
   * Busca Censo 2022 (População, Área e Densidade) para TODOS os municípios
   * das UFs informadas em 1 requisição rápida por UF — alimenta o modo Coroplético!
   */
  async function fetchUFCensoBulk(ufIds) {
    const rawList = Array.isArray(ufIds) ? ufIds : ufIds != null ? [ufIds] : [];
    const uniqueUFs = [...new Set(rawList.map((u) => String(u)).filter(Boolean))];
    const popById = {};
    const areaById = {};
    const densById = {};

    if (!uniqueUFs.length) {
      return { popById, areaById, densById };
    }

    const settled = await Promise.allSettled(
      uniqueUFs.map((uid) => fetchCached(ENDPOINTS.censo2022UF(uid), true))
    );

    for (let r = 0; r < settled.length; r++) {
      if (settled[r].status !== 'fulfilled') continue;
      const raw = settled[r].value;
      if (!Array.isArray(raw)) continue;

      for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        const varId = String(item && item.id);
        const series =
          (item && item.resultados && item.resultados[0] && item.resultados[0].series) || [];
        for (let j = 0; j < series.length; j++) {
          const s = series[j];
          const locId = String((s && s.localidade && s.localidade.id) || '');
          if (!locId) continue;
          const valObj = (s && s.serie) || {};
          const yearKey = Object.keys(valObj).pop();
          const num = parseNumericCenso(valObj[yearKey]);
          if (!isFinite(num)) continue;

          if (varId === '93') {
            popById[locId] = Math.round(num);
          } else if (varId === '6318') {
            areaById[locId] = num;
          } else if (varId === '614') {
            densById[locId] = num;
          }
        }
      }
    }

    // Calcula densidade caso a variável 614 não esteja preenchida para algum geocódigo
    const popKeys = Object.keys(popById);
    for (let i = 0; i < popKeys.length; i++) {
      const id = popKeys[i];
      if (densById[id] === undefined && areaById[id] > 0) {
        densById[id] = popById[id] / areaById[id];
      }
    }

    return { popById, areaById, densById };
  }

  /** Soma estatísticas do Censo 2022 com fallback automático para consulta em lote por UF. */
  async function fetchAggregatedCensoStats(allItems, involvedUFIds) {
    if (allItems.length <= 25) {
      const direct = await fetchCensoStats(allItems.map((i) => i.id));
      if (direct && (direct.populacao !== null || direct.areaOficialKm2 !== null)) {
        return direct;
      }
    }
    try {
      const bulk = await fetchUFCensoBulk(involvedUFIds);
      let pop = 0;
      let area = 0;
      let hasPop = false;
      let hasArea = false;
      for (let i = 0; i < allItems.length; i++) {
        const id = String(allItems[i].id);
        if (typeof bulk.popById[id] === 'number') {
          pop += bulk.popById[id];
          hasPop = true;
        }
        if (typeof bulk.areaById[id] === 'number') {
          area += bulk.areaById[id];
          hasArea = true;
        }
      }
      return {
        populacao: hasPop ? Math.round(pop) : null,
        areaOficialKm2: hasArea ? area : null,
        densidade: hasPop && hasArea && area > 0 ? pop / area : null,
      };
    } catch (_e) {
      return { populacao: null, areaOficialKm2: null, densidade: null };
    }
  }

  /* ==================== PACOTE CARTOGRÁFICO INTELIGENTE ==================== */

  /**
   * Carrega todo o pacote cartográfico para uma Área de Estudo (1 município,
   * múltiplos municípios, Região Imediata/Intermediária, UF inteira ou recorte Multi-UF).
   *
   * options.highResStateMesh (default: false):
   *   - false: 5×–8× mais rápido! Baixa malha municipal da UF em qualidade 'intermediaria'
   *     para o fundo e busca malha individual em qualidade 'maxima' para até 12 municípios
   *     de estudo selecionados (se > 12, reutiliza diretamente a malha estadual).
   *   - true: baixa malha municipal completa da UF em qualidade 'maxima'.
   */
  async function loadCartographicBundle(
    primaryItem,
    extraItems = [],
    onProgress = () => {},
    options = {}
  ) {
    const geo = root.CartoBrasil && root.CartoBrasil.geo;
    const allItems = [
      primaryItem,
      ...(extraItems || []).filter((x) => x && String(x.id) !== String(primaryItem.id)),
    ];
    const involvedUFIds = [...new Set(allItems.map((it) => String(it.ufId)))];

    const highResStateMesh = Boolean(options && options.highResStateMesh);
    const stateMeshQual = highResStateMesh ? 'maxima' : 'intermediaria';
    const fetchIndivHighRes = !highResStateMesh && allItems.length <= 12;

    onProgress(
      highResStateMesh
        ? 'Baixando malhas estaduais de alta precisão do IBGE (SIRGAS 2000)…'
        : 'Baixando malhas oficiais otimizadas do IBGE (SIRGAS 2000)…'
    );

    const indivPromise = fetchIndivHighRes
      ? Promise.allSettled(
          allItems.map((item) => fetchCached(ENDPOINTS.malhaMunicipio(item.id, 'maxima')))
        )
      : Promise.resolve([]);

    const [malhaBrasil, malhaBrasilUFs, censoStats, indivResults, ...ufPairs] = await Promise.all([
      fetchCached(ENDPOINTS.malhaBrasil),
      fetchCached(ENDPOINTS.malhaBrasilUFs),
      fetchAggregatedCensoStats(allItems, involvedUFIds),
      indivPromise,
      ...involvedUFIds.map((uid) =>
        Promise.all([
          fetchCached(ENDPOINTS.malhaEstado(uid, 'maxima')),
          fetchCached(ENDPOINTS.malhaMunicipiosUF(uid, stateMeshQual)),
        ])
      ),
    ]);

    const ufMap = new Map();
    const involvedUFMeshes = [];
    involvedUFIds.forEach((uid, idx) => {
      const entry = {
        ufId: uid,
        malhaEstado: ufPairs[idx][0],
        malhaMunicipios: ufPairs[idx][1],
      };
      ufMap.set(uid, entry);
      involvedUFMeshes.push(entry);
    });

    const primaryUFData = ufMap.get(String(primaryItem.ufId));
    const studyFeatures = [];
    for (let i = 0; i < allItems.length; i++) {
      const item = allItems[i];
      let feat = null;

      if (fetchIndivHighRes && indivResults[i] && indivResults[i].status === 'fulfilled') {
        feat = extractSingleFeature(indivResults[i].value, item.id);
      }
      if (!feat) {
        const uData = ufMap.get(String(item.ufId));
        feat = findMunicipalityFeature(uData && uData.malhaMunicipios, item.id);
      }
      if (feat) {
        studyFeatures.push({
          type: 'Feature',
          geometry: feat.geometry,
          properties: Object.assign({}, feat.properties, {
            codarea: String(item.id),
            nome: item.nome,
            ufSigla: item.ufSigla,
            ufId: String(item.ufId),
          }),
        });
      }
    }

    if (!studyFeatures.length) {
      throw new Error(
        `A malha territorial de "${primaryItem.nome}" (${primaryItem.id}) não foi retornada pela API do IBGE.`
      );
    }

    // Combina feições municipais de todas as UFs envolvidas na área de estudo
    const allMunFeatures = [];
    for (let i = 0; i < involvedUFMeshes.length; i++) {
      const uData = involvedUFMeshes[i];
      if (uData.malhaMunicipios && Array.isArray(uData.malhaMunicipios.features)) {
        allMunFeatures.push(...uData.malhaMunicipios.features);
      }
    }

    // Detecta UFs limítrofes visíveis na janela do mapa principal (municípios + contorno estadual de precisão máxima)
    let crossBorderMunicipios = [];
    const borderUFMeshes = [];
    if (geo && typeof geo.unionBBoxes === 'function' && typeof geo.smartBBox === 'function') {
      const studyBBox = geo.unionBBoxes(studyFeatures.map((f) => geo.smartBBox(f)));
      const span = Math.max(studyBBox[2] - studyBBox[0], studyBBox[3] - studyBBox[1], 0.08);
      const expandedBox = [
        studyBBox[0] - span * 0.45,
        studyBBox[1] - span * 0.45,
        studyBBox[2] + span * 0.45,
        studyBBox[3] + span * 0.45,
      ];

      const borderUFIds = [];
      for (const ufFeat of (malhaBrasilUFs && malhaBrasilUFs.features) || []) {
        const code = String(ufFeat.properties && ufFeat.properties.codarea);
        if (ufMap.has(code)) continue;
        if (geo.bboxesIntersect(expandedBox, geo.rawBBox(ufFeat), 0.02)) {
          borderUFIds.push(code);
        }
      }

      if (borderUFIds.length > 0 && borderUFIds.length <= 3) {
        onProgress('Carregando divisas estaduais e municípios limítrofes de alta precisão…');
        const borderMeshes = await Promise.allSettled(
          borderUFIds.map((bid) =>
            Promise.all([
              fetchCached(ENDPOINTS.malhaEstado(bid, 'maxima')),
              fetchCached(ENDPOINTS.malhaMunicipiosUF(bid, stateMeshQual)),
            ])
          )
        );
        for (let bIdx = 0; bIdx < borderMeshes.length; bIdx++) {
          const res = borderMeshes[bIdx];
          if (res.status === 'fulfilled' && Array.isArray(res.value)) {
            const [bState, bMuns] = res.value;
            if (bState) {
              borderUFMeshes.push({ ufId: borderUFIds[bIdx], malhaEstado: bState });
            }
            if (bMuns && Array.isArray(bMuns.features)) {
              const nearby = bMuns.features.filter((f) =>
                geo.bboxesIntersect(expandedBox, geo.rawBBox(f), 0.15)
              );
              crossBorderMunicipios.push(...nearby);
            }
          }
        }
      }
    }

    const bundle = {
      primaryItem,
      allItems,
      studyFeatures,
      malhaBrasil,
      malhaBrasilUFs,
      malhaEstado: primaryUFData.malhaEstado,
      malhaMunicipios: primaryUFData.malhaMunicipios,
      allStateMunicipios: [...allMunFeatures, ...crossBorderMunicipios],
      censoStats,
      ufMap,
      involvedUFIds,
      involvedUFMeshes,
      borderUFMeshes,
      highResStateMesh,
      topology: null,
    };

    // Pré-computa topologia se o geoWorker já estiver disponível
    const geoWorker = root.CartoBrasil && root.CartoBrasil.geoWorker;
    if (geoWorker && typeof geoWorker.analyzeBundleTopology === 'function') {
      try {
        bundle.topology = await geoWorker.analyzeBundleTopology(
          bundle.studyFeatures,
          bundle.allStateMunicipios
        );
      } catch (_e) {
        bundle.topology = null;
      }
    }

    return bundle;
  }

  async function clearPersistentCache() {
    memCache.clear();
    memByteSizes.clear();
    const db = await openCacheDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_e) {
        resolve();
      }
    });
  }

  return {
    ENDPOINTS,
    MAX_CACHE_ENTRIES,
    fetchCached,
    normalizeSearch,
    loadNationalCatalog,
    getTerritorialGroups,
    findMunicipalityFeature,
    fetchCensoStats,
    fetchUFCensoBulk,
    loadCartographicBundle,
    getCacheStats,
    clearPersistentCache,
  };
});
