/* ==========================================================================
   CartoBrasil Studio — Web Worker Inline para Topologia e Polylabel
   --------------------------------------------------------------------------
   • Executa detectDirectNeighbors + Mapbox Polylabel fora da thread principal
   • Inline Blob Worker com instanciação lazy (singleton reutilizável)
   • Fallback transparente síncrono via CartoBrasil.geo (Node.js, CSP, file://)
   • Proteção de timeout (8 s) e limpeza completa via terminate()
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.geoWorker = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 8000;

  let workerInstance = null;
  let workerBlobUrl = null;
  let workerDisabled = false;
  let nextReqId = 1;
  const pending = new Map();

  function getGeo() {
    if (root && root.CartoBrasil && root.CartoBrasil.geo) {
      return root.CartoBrasil.geo;
    }
    if (typeof require === 'function') {
      try {
        const mod = require('./geo.js');
        if (root) {
          root.CartoBrasil = root.CartoBrasil || {};
          root.CartoBrasil.geo = mod;
        }
        return mod;
      } catch (_e) {
        return null;
      }
    }
    return null;
  }

  function getFeatureId(feat, fallbackIdx) {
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

  /**
   * Corpo autocontido do Web Worker (serializado via Blob URL).
   * Não deve referenciar nenhuma variável do escopo externo.
   */
  function workerMain() {
    'use strict';

    const DEG2RAD = Math.PI / 180;
    const R_AUTHALIC_KM = 6371.0072;

    function walkCoords(geo, fn) {
      if (!geo || typeof geo !== 'object') return;
      const type = geo.type;
      if (type === 'FeatureCollection') {
        const feats = geo.features;
        if (!Array.isArray(feats)) return;
        for (let i = 0; i < feats.length; i++) walkCoords(feats[i], fn);
      } else if (type === 'Feature') {
        walkCoords(geo.geometry, fn);
      } else if (type === 'GeometryCollection') {
        const geoms = geo.geometries;
        if (!Array.isArray(geoms)) return;
        for (let i = 0; i < geoms.length; i++) walkCoords(geoms[i], fn);
      } else {
        const coords = geo.coordinates;
        if (!Array.isArray(coords)) return;
        if (type === 'Point') {
          if (coords.length >= 2 && isFinite(coords[0]) && isFinite(coords[1])) fn(coords);
        } else if (type === 'MultiPoint' || type === 'LineString') {
          for (let i = 0; i < coords.length; i++) {
            const p = coords[i];
            if (p && isFinite(p[0]) && isFinite(p[1])) fn(p);
          }
        } else if (type === 'MultiLineString' || type === 'Polygon') {
          for (let i = 0; i < coords.length; i++) {
            const ring = coords[i];
            if (!Array.isArray(ring)) continue;
            for (let j = 0; j < ring.length; j++) {
              const p = ring[j];
              if (p && isFinite(p[0]) && isFinite(p[1])) fn(p);
            }
          }
        } else if (type === 'MultiPolygon') {
          for (let i = 0; i < coords.length; i++) {
            const poly = coords[i];
            if (!Array.isArray(poly)) continue;
            for (let j = 0; j < poly.length; j++) {
              const ring = poly[j];
              if (!Array.isArray(ring)) continue;
              for (let k = 0; k < ring.length; k++) {
                const p = ring[k];
                if (p && isFinite(p[0]) && isFinite(p[1])) fn(p);
              }
            }
          }
        }
      }
    }

    function extractPolygons(geo, out) {
      const res = out || [];
      if (!geo || typeof geo !== 'object') return res;
      const type = geo.type;
      if (type === 'FeatureCollection' && Array.isArray(geo.features)) {
        for (let i = 0; i < geo.features.length; i++) extractPolygons(geo.features[i], res);
      } else if (type === 'Feature') {
        extractPolygons(geo.geometry, res);
      } else if (type === 'GeometryCollection' && Array.isArray(geo.geometries)) {
        for (let i = 0; i < geo.geometries.length; i++) extractPolygons(geo.geometries[i], res);
      } else if (type === 'Polygon') {
        if (Array.isArray(geo.coordinates) && geo.coordinates.length) res.push(geo.coordinates);
      } else if (type === 'MultiPolygon' && Array.isArray(geo.coordinates)) {
        for (let i = 0; i < geo.coordinates.length; i++) {
          if (Array.isArray(geo.coordinates[i]) && geo.coordinates[i].length) res.push(geo.coordinates[i]);
        }
      }
      return res;
    }

    function ringBBox(ring) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      if (!Array.isArray(ring)) return [x0, y0, x1, y1];
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        if (!p || !isFinite(p[0]) || !isFinite(p[1])) continue;
        if (p[0] < x0) x0 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[0] > x1) x1 = p[0];
        if (p[1] > y1) y1 = p[1];
      }
      return [x0, y0, x1, y1];
    }

    function rawBBox(geo) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      walkCoords(geo, function (p) {
        if (p[0] < b[0]) b[0] = p[0];
        if (p[1] < b[1]) b[1] = p[1];
        if (p[0] > b[2]) b[2] = p[0];
        if (p[1] > b[3]) b[3] = p[1];
      });
      return b;
    }

    function unionBBoxes(bboxes) {
      const out = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < bboxes.length; i++) {
        const b = bboxes[i];
        if (!b || !isFinite(b[0])) continue;
        if (b[0] < out[0]) out[0] = b[0];
        if (b[1] < out[1]) out[1] = b[1];
        if (b[2] > out[2]) out[2] = b[2];
        if (b[3] > out[3]) out[3] = b[3];
      }
      return out;
    }

    function bboxesIntersect(a, b, pad) {
      if (!a || !b || !isFinite(a[0]) || !isFinite(b[0])) return false;
      const p = pad || 0;
      return !(a[2] + p < b[0] || a[0] - p > b[2] || a[3] + p < b[1] || a[1] - p > b[3]);
    }

    function ringGeodesicAreaKm2(ring) {
      if (!Array.isArray(ring) || ring.length < 3) return 0;
      const n = ring.length;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const p1 = ring[i];
        const p2 = ring[(i + 1) % n];
        if (!p1 || !p2) continue;
        sum += (p2[0] - p1[0]) * DEG2RAD * (2 + Math.sin(p1[1] * DEG2RAD) + Math.sin(p2[1] * DEG2RAD));
      }
      return Math.abs((sum * R_AUTHALIC_KM * R_AUTHALIC_KM) / 2);
    }

    function pointInRing(px, py, ring) {
      if (!Array.isArray(ring) || ring.length < 3) return false;
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    }

    function pointInPolygon(pt, rings) {
      if (!pt || !rings || !rings.length) return false;
      if (!pointInRing(pt[0], pt[1], rings[0])) return false;
      for (let h = 1; h < rings.length; h++) {
        if (pointInRing(pt[0], pt[1], rings[h])) return false;
      }
      return true;
    }

    function minDistSqToEdges(pt, rings) {
      const px = pt[0], py = pt[1];
      let minD2 = Infinity;
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        if (!Array.isArray(ring) || ring.length < 2) continue;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const ax = ring[j][0], ay = ring[j][1];
          const bx = ring[i][0], by = ring[i][1];
          const dx = bx - ax, dy = by - ay;
          let cx = ax, cy = ay;
          if (dx !== 0 || dy !== 0) {
            const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
            if (t > 1) {
              cx = bx;
              cy = by;
            } else if (t > 0) {
              cx = ax + t * dx;
              cy = ay + t * dy;
            }
          }
          const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
          if (d2 < minD2) minD2 = d2;
        }
      }
      return minD2;
    }

    function signedDist(pt, rings) {
      const d2 = minDistSqToEdges(pt, rings);
      if (!isFinite(d2)) return -Infinity;
      const d = Math.sqrt(d2);
      return pointInPolygon(pt, rings) ? d : -d;
    }

    function createMaxHeap() {
      const data = [];
      return {
        get length() { return data.length; },
        push(item) {
          let i = data.length;
          data.push(item);
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (data[p].max >= item.max) break;
            data[i] = data[p];
            i = p;
          }
          data[i] = item;
        },
        pop() {
          const len = data.length;
          if (!len) return null;
          const top = data[0];
          const last = data.pop();
          const newLen = len - 1;
          if (newLen > 0) {
            let i = 0;
            const half = newLen >> 1;
            while (i < half) {
              let best = (i << 1) + 1;
              const r = best + 1;
              if (r < newLen && data[r].max > data[best].max) best = r;
              if (last.max >= data[best].max) break;
              data[i] = data[best];
              i = best;
            }
            data[i] = last;
          }
          return top;
        },
      };
    }

    function makeCell(x, y, h, rings) {
      const d = signedDist([x, y], rings);
      return { x, y, h, d, max: d + h * Math.SQRT2 };
    }

    function getCentroidCell(rings) {
      const outer = rings[0];
      let area = 0, x = 0, y = 0;
      for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
        const a = outer[i], b = outer[j];
        const f = a[0] * b[1] - b[0] * a[1];
        x += (a[0] + b[0]) * f;
        y += (a[1] + b[1]) * f;
        area += f * 3;
      }
      if (area === 0 || !isFinite(x) || !isFinite(y)) {
        return makeCell(outer[0][0], outer[0][1], 0, rings);
      }
      return makeCell(x / area, y / area, 0, rings);
    }

    function polylabel(geo, precisionRatio) {
      const polys = extractPolygons(geo);
      if (!polys.length) {
        const b = rawBBox(geo);
        return isFinite(b[0]) ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [0, 0];
      }
      let bestPoly = polys[0];
      let bestArea = -1;
      for (let i = 0; i < polys.length; i++) {
        const a = ringGeodesicAreaKm2(polys[i][0]);
        if (a > bestArea) {
          bestArea = a;
          bestPoly = polys[i];
        }
      }
      const bb = ringBBox(bestPoly[0]);
      const minX = bb[0], minY = bb[1], maxX = bb[2], maxY = bb[3];
      const w = maxX - minX, hSpan = maxY - minY;
      const cellSize = Math.min(w, hSpan);
      if (!isFinite(cellSize) || cellSize <= 1e-10) {
        return [(minX + maxX) / 2, (minY + maxY) / 2];
      }
      const ratio = Math.max(1e-5, precisionRatio || 0.01);
      const precision = Math.max(1e-7, cellSize * ratio);
      const half = cellSize / 2;

      const heap = createMaxHeap();
      for (let x = minX; x < maxX; x += cellSize) {
        for (let y = minY; y < maxY; y += cellSize) {
          heap.push(makeCell(x + half, y + half, half, bestPoly));
        }
      }

      let bestCell = getCentroidCell(bestPoly);
      const bboxCell = makeCell(minX + w / 2, minY + hSpan / 2, 0, bestPoly);
      if (bboxCell.d > bestCell.d) bestCell = bboxCell;

      let iters = 0;
      while (heap.length > 0 && iters < 10000) {
        iters++;
        const cell = heap.pop();
        if (cell.d > bestCell.d) bestCell = cell;
        if (cell.max - bestCell.d <= precision) break;
        const nh = cell.h / 2;
        heap.push(makeCell(cell.x - nh, cell.y - nh, nh, bestPoly));
        heap.push(makeCell(cell.x + nh, cell.y - nh, nh, bestPoly));
        heap.push(makeCell(cell.x - nh, cell.y + nh, nh, bestPoly));
        heap.push(makeCell(cell.x + nh, cell.y + nh, nh, bestPoly));
      }
      return [bestCell.x, bestCell.y];
    }

    function featureId(feat, idx) {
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
      return String(idx);
    }

    self.onmessage = function (ev) {
      const msg = ev && ev.data;
      if (!msg || msg.type !== 'analyzeBundleTopology') return;
      const reqId = msg.id;
      try {
        const studies = Array.isArray(msg.studyFeatures) ? msg.studyFeatures : [];
        const allFeats = Array.isArray(msg.allStateFeatures) ? msg.allStateFeatures : [];

        const studyIds = new Set();
        const QUANT = 1800;
        const OFFSET = 500000;
        const STRIDE = 1000000;
        const vertexSet = new Set();
        const studyBoxes = [];
        const studyCenters = {};

        for (let i = 0; i < studies.length; i++) {
          const sf = studies[i];
          const code = featureId(sf, i);
          studyIds.add(code);
          studyBoxes.push(rawBBox(sf));
          walkCoords(sf, function (p) {
            const qx = Math.round(p[0] * QUANT) + OFFSET;
            const qy = Math.round(p[1] * QUANT) + OFFSET;
            vertexSet.add(qx * STRIDE + qy);
          });
          studyCenters[code] = polylabel(sf, 0.01);
        }

        const unionStudyBox = unionBBoxes(studyBoxes);
        const directNeighborIds = [];
        const neighborCenters = {};

        for (let i = 0; i < allFeats.length; i++) {
          const feat = allFeats[i];
          const code = featureId(feat, i);
          if (studyIds.has(code)) continue;

          const fb = rawBBox(feat);
          if (!bboxesIntersect(unionStudyBox, fb, 0.02)) continue;

          let touches = false;
          walkCoords(feat, function (p) {
            if (touches) return;
            const qx = Math.round(p[0] * QUANT) + OFFSET;
            const qy = Math.round(p[1] * QUANT) + OFFSET;
            for (let dx = -1; dx <= 1 && !touches; dx++) {
              const base = (qx + dx) * STRIDE;
              if (
                vertexSet.has(base + qy - 1) ||
                vertexSet.has(base + qy) ||
                vertexSet.has(base + qy + 1)
              ) {
                touches = true;
              }
            }
          });

          if (touches) {
            directNeighborIds.push(code);
            neighborCenters[code] = polylabel(feat, 0.01);
          }
        }

        self.postMessage({
          id: reqId,
          ok: true,
          result: { directNeighborIds, studyCenters, neighborCenters },
        });
      } catch (err) {
        self.postMessage({
          id: reqId,
          ok: false,
          error: err && err.message ? err.message : String(err),
        });
      }
    };
  }

  /** Execução síncrona transparente usando CartoBrasil.geo. */
  function runSync(studyFeatures, allStateFeatures) {
    const studies = Array.isArray(studyFeatures) ? studyFeatures : [];
    const allFeats = Array.isArray(allStateFeatures) ? allStateFeatures : [];
    const geo = getGeo();

    const directNeighborIds = [];
    const studyCenters = {};
    const neighborCenters = {};

    if (!geo) {
      return { directNeighborIds, studyCenters, neighborCenters };
    }

    for (let i = 0; i < studies.length; i++) {
      const sf = studies[i];
      const code = getFeatureId(sf, i);
      studyCenters[code] = geo.visualCenter(sf, 0.01);
    }

    const { directNeighbors } = geo.detectDirectNeighbors(studies, allFeats);
    for (let i = 0; i < directNeighbors.length; i++) {
      const nf = directNeighbors[i];
      const code = getFeatureId(nf, i);
      directNeighborIds.push(code);
      neighborCenters[code] = geo.visualCenter(nf, 0.01);
    }

    return { directNeighborIds, studyCenters, neighborCenters };
  }

  function isWorkerSupported() {
    return (
      !workerDisabled &&
      typeof Worker === 'function' &&
      typeof Blob === 'function' &&
      typeof URL === 'function' &&
      typeof URL.createObjectURL === 'function'
    );
  }

  function destroyWorker() {
    if (workerInstance) {
      try {
        workerInstance.terminate();
      } catch (_e) {
        // Ignora erro ao encerrar worker já finalizado
      }
      workerInstance = null;
    }
    if (workerBlobUrl && typeof URL === 'function' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(workerBlobUrl);
      } catch (_e) {
        // Ignora erro ao revogar URL
      }
      workerBlobUrl = null;
    }
  }

  function flushPendingWithFallback() {
    const entries = Array.from(pending.values());
    pending.clear();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      clearTimeout(entry.timer);
      entry.resolve(runSync(entry.studyFeatures, entry.allStateFeatures));
    }
  }

  function ensureWorker() {
    if (workerInstance) return workerInstance;
    if (!isWorkerSupported()) return null;

    try {
      const source = '(' + workerMain.toString() + ')();';
      const blob = new Blob([source], { type: 'application/javascript' });
      workerBlobUrl = URL.createObjectURL(blob);
      const w = new Worker(workerBlobUrl);

      w.onmessage = function (ev) {
        const data = ev && ev.data;
        if (!data || !pending.has(data.id)) return;
        const entry = pending.get(data.id);
        pending.delete(data.id);
        clearTimeout(entry.timer);
        if (data.ok && data.result) {
          entry.resolve(data.result);
        } else {
          entry.resolve(runSync(entry.studyFeatures, entry.allStateFeatures));
        }
      };

      w.onerror = function () {
        // CSP restritiva ou erro de file:// — desativa worker e faz fallback síncrono
        workerDisabled = true;
        destroyWorker();
        flushPendingWithFallback();
      };

      workerInstance = w;
      return workerInstance;
    } catch (_e) {
      workerDisabled = true;
      destroyWorker();
      return null;
    }
  }

  /**
   * Analisa topologia de vizinhança direta e polos de inacessibilidade (Polylabel)
   * em Web Worker off-main-thread, com fallback síncrono transparente e timeout de 8 s.
   */
  function analyzeBundleTopology(studyFeatures, allStateFeatures, options) {
    const studies = Array.isArray(studyFeatures) ? studyFeatures : [];
    const allFeats = Array.isArray(allStateFeatures) ? allStateFeatures : [];
    if (!studies.length && !allFeats.length) {
      return Promise.resolve({
        directNeighborIds: [],
        studyCenters: {},
        neighborCenters: {},
      });
    }

    const worker = ensureWorker();
    if (!worker) {
      return Promise.resolve(runSync(studies, allFeats));
    }

    const timeoutMs =
      options && isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS;

    return new Promise((resolve) => {
      const reqId = nextReqId++;
      const timer = setTimeout(() => {
        if (!pending.has(reqId)) return;
        pending.delete(reqId);
        // Reinicia worker travado e conclui de forma síncrona
        destroyWorker();
        resolve(runSync(studies, allFeats));
      }, timeoutMs);

      pending.set(reqId, {
        resolve,
        timer,
        studyFeatures: studies,
        allStateFeatures: allFeats,
      });

      try {
        worker.postMessage({
          id: reqId,
          type: 'analyzeBundleTopology',
          studyFeatures: studies,
          allStateFeatures: allFeats,
        });
      } catch (_e) {
        if (pending.has(reqId)) {
          pending.delete(reqId);
          clearTimeout(timer);
        }
        workerDisabled = true;
        destroyWorker();
        resolve(runSync(studies, allFeats));
      }
    });
  }

  /** Encerra o worker singleton e libera o Blob URL da memória. */
  function terminate() {
    destroyWorker();
    flushPendingWithFallback();
  }

  return {
    analyzeBundleTopology,
    terminate,
    isWorkerSupported,
  };
});
