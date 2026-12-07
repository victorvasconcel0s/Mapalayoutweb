/* ==========================================================================
   CartoBrasil Studio — Motor Geodésico, Topológico e Geométrico (SIRGAS 2000)
   --------------------------------------------------------------------------
   • Elipsoide GRS80 / SIRGAS 2000 (a = 6378137 m, f = 1/298.257222101)
   • Memoização com WeakMap (rawBBox, smartBBox, geodesicMetrics, visualCenter)
   • Mapbox Polylabel exato com Binary Max-Heap (polígonos côncavos e com furos)
   • Simplificação Douglas-Peucker iterativa (stack-based) em espaço de tela
   • Detecção topológica de vizinhos limítrofes via hash espacial numérico
   • Detecção geométrica de oceano no viewport e motor de rótulos sem colisão
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.geo = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  // Raio autálico do elipsoide GRS80 / SIRGAS 2000 em km
  const R_AUTHALIC_KM = 6371.0072;
  const GRS80_A_KM = 6378.137;
  const GRS80_E2 = 0.006694380022900788;

  // Caches WeakMap para evitar recomputação de geometrias imutáveis
  const rawBBoxCache = new WeakMap();
  const smartBBoxCache = new WeakMap();
  const geodesicMetricsCache = new WeakMap();
  const visualCenterCache = new WeakMap();

  function getProjections() {
    if (root && root.CartoBrasil && root.CartoBrasil.projections) {
      return root.CartoBrasil.projections;
    }
    if (typeof require === 'function') {
      try {
        const mod = require('./projections.js');
        if (root) {
          root.CartoBrasil = root.CartoBrasil || {};
          root.CartoBrasil.projections = mod;
        }
        return mod;
      } catch (_e) {
        return null;
      }
    }
    return null;
  }

  /* ========================================================================
     1. Travessia GeoJSON e Bounding Boxes (Memoizados)
     ======================================================================== */

  /** Percorre todas as coordenadas [lon, lat] de qualquer objeto GeoJSON. */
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

  /** Extrai lista de polígonos (cada item é array de anéis: [outerRing, ...holes]). */
  function extractPolygons(geo, out) {
    const res = out || [];
    if (!geo || typeof geo !== 'object') return res;
    const type = geo.type;
    if (type === 'FeatureCollection') {
      const feats = geo.features;
      if (Array.isArray(feats)) {
        for (let i = 0; i < feats.length; i++) extractPolygons(feats[i], res);
      }
    } else if (type === 'Feature') {
      extractPolygons(geo.geometry, res);
    } else if (type === 'GeometryCollection') {
      const geoms = geo.geometries;
      if (Array.isArray(geoms)) {
        for (let i = 0; i < geoms.length; i++) extractPolygons(geoms[i], res);
      }
    } else if (type === 'Polygon') {
      if (Array.isArray(geo.coordinates) && geo.coordinates.length) {
        res.push(geo.coordinates);
      }
    } else if (type === 'MultiPolygon') {
      if (Array.isArray(geo.coordinates)) {
        for (let i = 0; i < geo.coordinates.length; i++) {
          if (Array.isArray(geo.coordinates[i]) && geo.coordinates[i].length) {
            res.push(geo.coordinates[i]);
          }
        }
      }
    }
    return res;
  }

  /** BBox de um único anel de coordenadas: [minX, minY, maxX, maxY]. */
  function ringBBox(ring) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    if (!Array.isArray(ring)) return [x0, y0, x1, y1];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (!p) continue;
      const x = p[0];
      const y = p[1];
      if (!isFinite(x) || !isFinite(y)) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }

  /** Bounding box bruto [minLon, minLat, maxLon, maxLat] memoizado via WeakMap. */
  function rawBBox(geo) {
    if (!geo || typeof geo !== 'object') return [Infinity, Infinity, -Infinity, -Infinity];
    const cached = rawBBoxCache.get(geo);
    if (cached) return [cached[0], cached[1], cached[2], cached[3]];

    const b = [Infinity, Infinity, -Infinity, -Infinity];
    if (geo.type === 'FeatureCollection' && Array.isArray(geo.features)) {
      for (let i = 0; i < geo.features.length; i++) {
        const fb = rawBBox(geo.features[i]);
        if (!isFinite(fb[0])) continue;
        if (fb[0] < b[0]) b[0] = fb[0];
        if (fb[1] < b[1]) b[1] = fb[1];
        if (fb[2] > b[2]) b[2] = fb[2];
        if (fb[3] > b[3]) b[3] = fb[3];
      }
    } else {
      walkCoords(geo, (p) => {
        if (p[0] < b[0]) b[0] = p[0];
        if (p[1] < b[1]) b[1] = p[1];
        if (p[0] > b[2]) b[2] = p[0];
        if (p[1] > b[3]) b[3] = p[1];
      });
    }
    rawBBoxCache.set(geo, b);
    return [b[0], b[1], b[2], b[3]];
  }

  /**
   * Smart BBox memoizado: evita que ilhas oceânicas ultramarinas remotas
   * (Trindade-ES, Fernando de Noronha-PE, São Pedro e São Paulo) distorçam o enquadramento.
   */
  function smartBBox(geo) {
    if (!geo || typeof geo !== 'object') return [Infinity, Infinity, -Infinity, -Infinity];
    const cached = smartBBoxCache.get(geo);
    if (cached) return [cached[0], cached[1], cached[2], cached[3]];

    const polys = extractPolygons(geo);
    let result;
    if (polys.length <= 1) {
      result = rawBBox(geo);
    } else {
      const parts = [];
      let totalArea = 0;
      for (let i = 0; i < polys.length; i++) {
        const outer = polys[i][0];
        const area = ringGeodesicAreaKm2(outer);
        totalArea += area;
        parts.push({ area, bbox: ringBBox(outer) });
      }
      const denom = totalArea || 1;
      parts.sort((a, b) => b.area - a.area);

      const core = [parts[0].bbox[0], parts[0].bbox[1], parts[0].bbox[2], parts[0].bbox[3]];
      for (let i = 1; i < parts.length; i++) {
        const p = parts[i];
        if (!isFinite(p.bbox[0])) continue;
        const share = p.area / denom;
        const cx = (p.bbox[0] + p.bbox[2]) / 2;
        const cy = (p.bbox[1] + p.bbox[3]) / 2;
        const dx = cx < core[0] ? core[0] - cx : cx > core[2] ? cx - core[2] : 0;
        const dy = cy < core[1] ? core[1] - cy : cy > core[3] ? cy - core[3] : 0;
        const distDeg = Math.hypot(dx, dy);

        // Ilha < 4% da área total e a mais de 1.6° (~175 km) do núcleo continental
        if (share < 0.04 && distDeg > 1.6) continue;

        if (p.bbox[0] < core[0]) core[0] = p.bbox[0];
        if (p.bbox[1] < core[1]) core[1] = p.bbox[1];
        if (p.bbox[2] > core[2]) core[2] = p.bbox[2];
        if (p.bbox[3] > core[3]) core[3] = p.bbox[3];
      }
      result = core;
    }

    smartBBoxCache.set(geo, result);
    return [result[0], result[1], result[2], result[3]];
  }

  /** Une múltiplos BBoxes válidos. */
  function unionBBoxes(bboxes) {
    const out = [Infinity, Infinity, -Infinity, -Infinity];
    if (!Array.isArray(bboxes)) return out;
    for (let i = 0; i < bboxes.length; i++) {
      const b = bboxes[i];
      if (!b || !isFinite(b[0]) || !isFinite(b[1]) || !isFinite(b[2]) || !isFinite(b[3])) continue;
      if (b[0] < out[0]) out[0] = b[0];
      if (b[1] < out[1]) out[1] = b[1];
      if (b[2] > out[2]) out[2] = b[2];
      if (b[3] > out[3]) out[3] = b[3];
    }
    return out;
  }

  /** Verifica interseção entre dois BBoxes com folga opcional em graus. */
  function bboxesIntersect(a, b, pad) {
    if (!a || !b || !isFinite(a[0]) || !isFinite(b[0])) return false;
    const p = pad || 0;
    return !(a[2] + p < b[0] || a[0] - p > b[2] || a[3] + p < b[1] || a[1] - p > b[3]);
  }

  /* ========================================================================
     2. Métricas Geodésicas (SIRGAS 2000 / GRS80)
     ======================================================================== */

  /** Distância Haversine entre dois pontos [lon, lat] em km. */
  function haversineKm(a, b) {
    if (!a || !b || !isFinite(a[0]) || !isFinite(a[1]) || !isFinite(b[0]) || !isFinite(b[1])) {
      return 0;
    }
    const dLat = (b[1] - a[1]) * DEG2RAD;
    const dLon = (b[0] - a[0]) * DEG2RAD;
    const lat1 = a[1] * DEG2RAD;
    const lat2 = b[1] * DEG2RAD;
    const sLat = Math.sin(dLat / 2);
    const sLon = Math.sin(dLon / 2);
    const h = sLat * sLat + Math.cos(lat1) * Math.cos(lat2) * sLon * sLon;
    return 2 * R_AUTHALIC_KM * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
  }

  /** Azimute geodésico inicial de a=[lon1, lat1] para b=[lon2, lat2] (0..360° horário a partir do Norte). */
  function geodesicAzimuthDeg(a, b) {
    if (!a || !b || !isFinite(a[0]) || !isFinite(a[1]) || !isFinite(b[0]) || !isFinite(b[1])) {
      return 0;
    }
    if (a[0] === b[0] && a[1] === b[1]) return 0;
    const phi1 = a[1] * DEG2RAD;
    const phi2 = b[1] * DEG2RAD;
    const dLam = (b[0] - a[0]) * DEG2RAD;
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x =
      Math.cos(phi1) * Math.sin(phi2) -
      Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    const deg = (Math.atan2(y, x) * RAD2DEG + 360) % 360;
    return isFinite(deg) ? deg : 0;
  }

  /** Área geodésica de um anel em km² (excesso esférico sobre raio autálico GRS80). */
  function ringGeodesicAreaKm2(ring) {
    if (!Array.isArray(ring) || ring.length < 3) return 0;
    const n = ring.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const p1 = ring[i];
      const p2 = ring[(i + 1) % n];
      if (!p1 || !p2) continue;
      sum +=
        (p2[0] - p1[0]) *
        DEG2RAD *
        (2 + Math.sin(p1[1] * DEG2RAD) + Math.sin(p2[1] * DEG2RAD));
    }
    return Math.abs((sum * R_AUTHALIC_KM * R_AUTHALIC_KM) / 2);
  }

  /** Calcula área geodésica total (km²) e perímetro (km) de um GeoJSON (WeakMap memoizado). */
  function geodesicMetrics(geo) {
    if (!geo || typeof geo !== 'object') return { areaKm2: 0, perimeterKm: 0 };
    const cached = geodesicMetricsCache.get(geo);
    if (cached) return { areaKm2: cached.areaKm2, perimeterKm: cached.perimeterKm };

    const polys = extractPolygons(geo);
    let areaKm2 = 0;
    let perimeterKm = 0;
    for (let i = 0; i < polys.length; i++) {
      const rings = polys[i];
      if (!rings || !rings.length) continue;
      let polyArea = ringGeodesicAreaKm2(rings[0]);
      for (let h = 1; h < rings.length; h++) {
        polyArea = Math.max(0, polyArea - ringGeodesicAreaKm2(rings[h]));
      }
      areaKm2 += polyArea;

      const outer = rings[0];
      if (outer && outer.length >= 2) {
        for (let j = 0; j < outer.length - 1; j++) {
          perimeterKm += haversineKm(outer[j], outer[j + 1]);
        }
        const first = outer[0];
        const last = outer[outer.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          perimeterKm += haversineKm(last, first);
        }
      }
    }

    const res = { areaKm2, perimeterKm };
    geodesicMetricsCache.set(geo, res);
    return { areaKm2: res.areaKm2, perimeterKm: res.perimeterKm };
  }

  /** Determina fuso UTM oficial SIRGAS 2000 e coordenadas UTM via CartoBrasil.projections. */
  function utmInfo(lon, lat, forcedZone) {
    const projs = getProjections();
    if (projs && typeof projs.lonLatToUTM === 'function') {
      return projs.lonLatToUTM(lon, lat, forcedZone);
    }
    const safeLon = isFinite(lon) ? lon : -54;
    const safeLat = isFinite(lat) ? lat : -14;
    const zone =
      forcedZone !== undefined && forcedZone !== null && isFinite(forcedZone)
        ? Math.max(1, Math.min(60, Math.round(forcedZone)))
        : Math.max(1, Math.min(60, Math.floor((safeLon + 180) / 6) + 1));
    const centralMeridian = zone * 6 - 183;
    const hemi = safeLat >= 0 ? 'N' : 'S';
    const epsg = safeLat >= 0 ? 31954 + zone : 31960 + zone;
    return { zone, hemi, centralMeridian, epsg };
  }

  /* ========================================================================
     3. Geometria de Polígonos & Mapbox Polylabel Exato (Binary Max-Heap)
     ======================================================================== */

  function pointInRing(px, py, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect =
        yi > py !== yj > py &&
        px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /** Teste ponto-em-polígono considerando anel externo e furos. */
  function pointInPolygon(pt, rings) {
    if (!pt || !Array.isArray(rings) || !rings.length) return false;
    const px = pt[0];
    const py = pt[1];
    if (!pointInRing(px, py, rings[0])) return false;
    for (let h = 1; h < rings.length; h++) {
      if (pointInRing(px, py, rings[h])) return false;
    }
    return true;
  }

  /** Distância quadrática mínima de um ponto às arestas de todos os anéis de um polígono. */
  function minDistSqToEdges(pt, rings) {
    if (!pt || !Array.isArray(rings) || !rings.length) return Infinity;
    const px = pt[0];
    const py = pt[1];
    let minD2 = Infinity;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (!Array.isArray(ring) || ring.length < 2) continue;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = ring[j][0];
        const ay = ring[j][1];
        const bx = ring[i][0];
        const by = ring[i][1];
        const dx = bx - ax;
        const dy = by - ay;
        let cx = ax;
        let cy = ay;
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

  /** Distância assinada de um ponto às bordas do polígono (+ dentro, - fora). */
  function signedDistToPolygon(pt, rings) {
    const d2 = minDistSqToEdges(pt, rings);
    if (!isFinite(d2)) return -Infinity;
    const d = Math.sqrt(d2);
    return pointInPolygon(pt, rings) ? d : -d;
  }

  /** Fila de prioridade Binary Max-Heap compacta ordenada por `cell.max`. */
  function createMaxHeap() {
    const data = [];
    return {
      get length() {
        return data.length;
      },
      push(item) {
        let i = data.length;
        data.push(item);
        while (i > 0) {
          const parent = (i - 1) >> 1;
          if (data[parent].max >= item.max) break;
          data[i] = data[parent];
          i = parent;
        }
        data[i] = item;
      },
      pop() {
        const len = data.length;
        if (len === 0) return null;
        const top = data[0];
        const last = data.pop();
        const newLen = len - 1;
        if (newLen > 0) {
          let i = 0;
          const half = newLen >> 1;
          while (i < half) {
            let best = (i << 1) + 1;
            const right = best + 1;
            if (right < newLen && data[right].max > data[best].max) best = right;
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

  function makePolylabelCell(x, y, h, rings) {
    const d = signedDistToPolygon([x, y], rings);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  }

  function getCentroidCell(rings) {
    const outer = rings[0];
    let area = 0;
    let x = 0;
    let y = 0;
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
      const a = outer[i];
      const b = outer[j];
      const f = a[0] * b[1] - b[0] * a[1];
      x += (a[0] + b[0]) * f;
      y += (a[1] + b[1]) * f;
      area += f * 3;
    }
    if (area === 0 || !isFinite(x) || !isFinite(y)) {
      return makePolylabelCell(outer[0][0], outer[0][1], 0, rings);
    }
    return makePolylabelCell(x / area, y / area, 0, rings);
  }

  function polylabelPolygon(rings, precisionRatio) {
    const bbox = ringBBox(rings[0]);
    const minX = bbox[0];
    const minY = bbox[1];
    const maxX = bbox[2];
    const maxY = bbox[3];
    const width = maxX - minX;
    const height = maxY - minY;
    const cellSize = Math.min(width, height);

    if (!isFinite(cellSize) || cellSize <= 1e-10) {
      return [(minX + maxX) / 2, (minY + maxY) / 2];
    }

    const ratio = Math.max(1e-5, isFinite(precisionRatio) ? precisionRatio : 0.01);
    const precision = Math.max(1e-7, cellSize * ratio);
    const h = cellSize / 2;

    const heap = createMaxHeap();
    for (let x = minX; x < maxX; x += cellSize) {
      for (let y = minY; y < maxY; y += cellSize) {
        heap.push(makePolylabelCell(x + h, y + h, h, rings));
      }
    }

    // Semente inicial: centroide ponderado por área ou centro do BBox
    let bestCell = getCentroidCell(rings);
    const bboxCell = makePolylabelCell(minX + width / 2, minY + height / 2, 0, rings);
    if (bboxCell.d > bestCell.d) bestCell = bboxCell;

    const MAX_ITERS = 10000;
    let iters = 0;
    while (heap.length > 0 && iters < MAX_ITERS) {
      iters++;
      const cell = heap.pop();
      if (cell.d > bestCell.d) bestCell = cell;

      // Como o heap é ordenado por cell.max decrescente, nenhum outro célula supera bestCell + precision
      if (cell.max - bestCell.d <= precision) break;

      const nh = cell.h / 2;
      heap.push(makePolylabelCell(cell.x - nh, cell.y - nh, nh, rings));
      heap.push(makePolylabelCell(cell.x + nh, cell.y - nh, nh, rings));
      heap.push(makePolylabelCell(cell.x - nh, cell.y + nh, nh, rings));
      heap.push(makePolylabelCell(cell.x + nh, cell.y + nh, nh, rings));
    }

    return [bestCell.x, bestCell.y];
  }

  /**
   * Polo de Inacessibilidade (Mapbox Polylabel exato com Binary Max-Heap).
   * Garante ponto âncora estritamente interno em polígonos côncavos e fora de furos.
   * Memoizado via WeakMap.
   */
  function visualCenter(geo, precisionRatio) {
    const ratio = precisionRatio !== undefined && isFinite(precisionRatio) ? precisionRatio : 0.01;
    if (!geo || typeof geo !== 'object') return [0, 0];

    let cacheEntry = visualCenterCache.get(geo);
    if (cacheEntry && cacheEntry.ratio === ratio) {
      return [cacheEntry.pt[0], cacheEntry.pt[1]];
    }

    const polys = extractPolygons(geo);
    let pt;
    if (!polys.length) {
      const b = rawBBox(geo);
      pt = isFinite(b[0]) ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [0, 0];
    } else {
      let bestPoly = polys[0];
      let bestArea = -1;
      for (let i = 0; i < polys.length; i++) {
        const a = ringGeodesicAreaKm2(polys[i][0]);
        if (a > bestArea) {
          bestArea = a;
          bestPoly = polys[i];
        }
      }
      pt = polylabelPolygon(bestPoly, ratio);
    }

    visualCenterCache.set(geo, { ratio, pt });
    return [pt[0], pt[1]];
  }

  /* ========================================================================
     4. Simplificação Douglas-Peucker Iterativa & Serialização SVG
     ======================================================================== */

  function distSqPointToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      const ex = px - ax;
      const ey = py - ay;
      return ex * ex + ey * ey;
    }
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t <= 0) {
      const ex = px - ax;
      const ey = py - ay;
      return ex * ex + ey * ey;
    }
    if (t >= 1) {
      const ex = px - bx;
      const ey = py - by;
      return ex * ex + ey * ey;
    }
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const ex = px - cx;
    const ey = py - cy;
    return ex * ex + ey * ey;
  }

  /**
   * Simplificação Douglas-Peucker iterativa (stack-based, sem estouro de pilha)
   * em coordenadas projetadas de tela.
   */
  function simplifyProjectedPoints(pts, tolPx, isClosed) {
    if (!Array.isArray(pts) || pts.length === 0) return [];
    const tol = isFinite(tolPx) ? tolPx : 0;
    if (tol <= 0) return pts;
    const tolSq = tol * tol;

    if (isClosed) {
      let m = pts.length;
      if (
        m > 1 &&
        Math.abs(pts[0][0] - pts[m - 1][0]) < 1e-9 &&
        Math.abs(pts[0][1] - pts[m - 1][1]) < 1e-9
      ) {
        m--;
      }
      if (m <= 3) return pts.slice(0, m);

      // Encontra vértice mais distante do vértice 0 para dividir anel fechado em 2 arcos
      const p0x = pts[0][0];
      const p0y = pts[0][1];
      let splitIdx = 1;
      let maxD0Sq = -1;
      for (let i = 1; i < m; i++) {
        const dx = pts[i][0] - p0x;
        const dy = pts[i][1] - p0y;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxD0Sq) {
          maxD0Sq = d2;
          splitIdx = i;
        }
      }
      if (maxD0Sq <= tolSq) return [];

      const keep = new Uint8Array(m);
      keep[0] = 1;
      keep[splitIdx] = 1;

      const stack = [0, splitIdx, splitIdx, m];
      while (stack.length > 0) {
        const end = stack.pop();
        const start = stack.pop();
        const ax = pts[start][0];
        const ay = pts[start][1];
        const endPt = end === m ? pts[0] : pts[end];
        const bx = endPt[0];
        const by = endPt[1];

        let maxDistSq = 0;
        let maxIdx = -1;
        for (let i = start + 1; i < end; i++) {
          const d2 = distSqPointToSegment(pts[i][0], pts[i][1], ax, ay, bx, by);
          if (d2 > maxDistSq) {
            maxDistSq = d2;
            maxIdx = i;
          }
        }
        if (maxDistSq > tolSq && maxIdx !== -1) {
          keep[maxIdx] = 1;
          if (maxIdx - start > 1) stack.push(start, maxIdx);
          if (end - maxIdx > 1) stack.push(maxIdx, end);
        }
      }

      const out = [];
      for (let i = 0; i < m; i++) {
        if (keep[i]) out.push(pts[i]);
      }
      return out;
    }

    // Polilinha aberta
    const len = pts.length;
    if (len <= 2) return pts;

    const keep = new Uint8Array(len);
    keep[0] = 1;
    keep[len - 1] = 1;
    const stack = [0, len - 1];

    while (stack.length > 0) {
      const end = stack.pop();
      const start = stack.pop();
      const ax = pts[start][0];
      const ay = pts[start][1];
      const bx = pts[end][0];
      const by = pts[end][1];

      let maxDistSq = 0;
      let maxIdx = -1;
      for (let i = start + 1; i < end; i++) {
        const d2 = distSqPointToSegment(pts[i][0], pts[i][1], ax, ay, bx, by);
        if (d2 > maxDistSq) {
          maxDistSq = d2;
          maxIdx = i;
        }
      }
      if (maxDistSq > tolSq && maxIdx !== -1) {
        keep[maxIdx] = 1;
        if (maxIdx - start > 1) stack.push(start, maxIdx);
        if (end - maxIdx > 1) stack.push(maxIdx, end);
      }
    }

    const out = [];
    for (let i = 0; i < len; i++) {
      if (keep[i]) out.push(pts[i]);
    }
    return out;
  }

  function screenRingArea(pts) {
    const n = pts.length;
    if (n < 3) return 0;
    let sum = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    }
    return Math.abs(sum) * 0.5;
  }

  /**
   * Converte GeoJSON em caminho SVG (<path d="...">) com simplificação Douglas-Peucker
   * em espaço de tela, descarte de anéis sub-pixel e recorte opcional por clipRect.
   */
  function geoToPath(geo, proj, decimals, simplifyTolPx, clipRect) {
    if (!geo || typeof proj !== 'function') return '';
    const dec = decimals !== undefined && isFinite(decimals) ? decimals : 2;
    const tol = simplifyTolPx !== undefined && isFinite(simplifyTolPx) ? simplifyTolPx : 0.35;
    const hasClip =
      clipRect &&
      isFinite(clipRect.x) &&
      isFinite(clipRect.y) &&
      isFinite(clipRect.w) &&
      isFinite(clipRect.h);
    const clipPad = 24;
    const cMinX = hasClip ? clipRect.x - clipPad : -Infinity;
    const cMinY = hasClip ? clipRect.y - clipPad : -Infinity;
    const cMaxX = hasClip ? clipRect.x + clipRect.w + clipPad : Infinity;
    const cMaxY = hasClip ? clipRect.y + clipRect.h + clipPad : Infinity;

    const parts = [];

    const ringToPath = (coords) => {
      if (!Array.isArray(coords) || coords.length < 3) return;
      const projected = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (let i = 0; i < coords.length; i++) {
        const pt = proj(coords[i]);
        if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
        const px = pt[0];
        const py = pt[1];
        projected.push([px, py]);
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }

      if (projected.length < 3) return;
      if (hasClip && (maxX < cMinX || minX > cMaxX || maxY < cMinY || minY > cMaxY)) return;
      if ((maxX - minX) * (maxY - minY) < 0.15) return;

      const pts = tol > 0 ? simplifyProjectedPoints(projected, tol, true) : projected;
      if (pts.length < 3) return;
      if (screenRingArea(pts) < 0.15) return;

      let seg = 'M' + pts[0][0].toFixed(dec) + ' ' + pts[0][1].toFixed(dec);
      for (let i = 1; i < pts.length; i++) {
        seg += 'L' + pts[i][0].toFixed(dec) + ' ' + pts[i][1].toFixed(dec);
      }
      seg += 'Z';
      parts.push(seg);
    };

    const lineToPath = (coords) => {
      if (!Array.isArray(coords) || coords.length < 2) return;
      const projected = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (let i = 0; i < coords.length; i++) {
        const pt = proj(coords[i]);
        if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
        const px = pt[0];
        const py = pt[1];
        projected.push([px, py]);
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }

      if (projected.length < 2) return;
      if (hasClip && (maxX < cMinX || minX > cMaxX || maxY < cMinY || minY > cMaxY)) return;

      const pts = tol > 0 ? simplifyProjectedPoints(projected, tol, false) : projected;
      if (pts.length < 2) return;

      let seg = 'M' + pts[0][0].toFixed(dec) + ' ' + pts[0][1].toFixed(dec);
      for (let i = 1; i < pts.length; i++) {
        seg += 'L' + pts[i][0].toFixed(dec) + ' ' + pts[i][1].toFixed(dec);
      }
      parts.push(seg);
    };

    const geomToPath = (g) => {
      if (!g) return;
      const type = g.type;
      if (type === 'Polygon') {
        for (let i = 0; i < g.coordinates.length; i++) ringToPath(g.coordinates[i]);
      } else if (type === 'MultiPolygon') {
        for (let i = 0; i < g.coordinates.length; i++) {
          const poly = g.coordinates[i];
          for (let j = 0; j < poly.length; j++) ringToPath(poly[j]);
        }
      } else if (type === 'LineString') {
        lineToPath(g.coordinates);
      } else if (type === 'MultiLineString') {
        for (let i = 0; i < g.coordinates.length; i++) lineToPath(g.coordinates[i]);
      } else if (type === 'GeometryCollection') {
        for (let i = 0; i < g.geometries.length; i++) geomToPath(g.geometries[i]);
      }
    };

    if (geo.type === 'FeatureCollection' && Array.isArray(geo.features)) {
      for (let i = 0; i < geo.features.length; i++) geomToPath(geo.features[i].geometry);
    } else if (geo.type === 'Feature') {
      geomToPath(geo.geometry);
    } else {
      geomToPath(geo);
    }

    return parts.join('');
  }

  /* ========================================================================
     5. Topologia de Municípios Limítrofes (Hash Espacial Numérico)
     ======================================================================== */

  function getFeatureCode(feat) {
    if (!feat) return '';
    if (feat.properties) {
      if (feat.properties.codarea !== undefined && feat.properties.codarea !== null) {
        return String(feat.properties.codarea);
      }
      if (feat.properties.id !== undefined && feat.properties.id !== null) {
        return String(feat.properties.id);
      }
    }
    if (feat.id !== undefined && feat.id !== null) return String(feat.id);
    return '';
  }

  /**
   * Detecta topologicamente os municípios limítrofes diretos à área de estudo
   * usando hash espacial quantizado numérico (~60 m de tolerância) e rawBBox memoizado.
   */
  function detectDirectNeighbors(studyFeatures, allStateFeatures) {
    const studies = Array.isArray(studyFeatures) ? studyFeatures : [];
    const allFeats = Array.isArray(allStateFeatures) ? allStateFeatures : [];
    if (!studies.length || !allFeats.length) {
      return { directNeighbors: [], otherFeatures: allFeats.slice() };
    }

    const studyIds = new Set();
    const QUANT = 1800; // ~0.00055° ≈ 60 m
    const OFFSET = 500000;
    const STRIDE = 1000000;
    const vertexSet = new Set();
    const studyBoxes = [];

    for (let i = 0; i < studies.length; i++) {
      const sf = studies[i];
      const code = getFeatureCode(sf);
      if (code) studyIds.add(code);
      studyBoxes.push(rawBBox(sf));
      walkCoords(sf, (p) => {
        const qx = Math.round(p[0] * QUANT) + OFFSET;
        const qy = Math.round(p[1] * QUANT) + OFFSET;
        vertexSet.add(qx * STRIDE + qy);
      });
    }

    const unionStudyBox = unionBBoxes(studyBoxes);
    const directNeighbors = [];
    const otherFeatures = [];

    for (let i = 0; i < allFeats.length; i++) {
      const feat = allFeats[i];
      const code = getFeatureCode(feat);
      if (code && studyIds.has(code)) continue;

      const fb = rawBBox(feat);
      if (!bboxesIntersect(unionStudyBox, fb, 0.02)) {
        otherFeatures.push(feat);
        continue;
      }

      let touches = false;
      walkCoords(feat, (p) => {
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

      if (touches) directNeighbors.push(feat);
      else otherFeatures.push(feat);
    }

    return { directNeighbors, otherFeatures };
  }

  /* ========================================================================
     6. Projeção Cartográfica (Delega para CartoBrasil.projections)
     ======================================================================== */

  function createProjection(bbox, rect, options) {
    const projs = getProjections();
    if (projs && typeof projs.createMapProjection === 'function') {
      return projs.createMapProjection(bbox, rect, options);
    }

    // Fallback mínimo geográfico GRS80 caso projections.js não esteja carregado
    const opts = options || {};
    const x = rect.x;
    const y = rect.y;
    const w = rect.w;
    const h = rect.h;
    const margin = opts.margin !== undefined ? opts.margin : 0.18;
    const zoom = opts.zoom && opts.zoom > 0 ? opts.zoom : 1;
    const panLon = opts.panLon || 0;
    const panLat = opts.panLat || 0;

    const lon1 = bbox[0];
    const lat1 = bbox[1];
    const lon2 = bbox[2];
    const lat2 = bbox[3];
    const lam0 = (lon1 + lon2) / 2 + panLon;
    const phi0 = (lat1 + lat2) / 2 + panLat;
    const phiRef = opts.standardParallel !== undefined ? opts.standardParallel : phi0;
    const phiRad = phiRef * DEG2RAD;

    const sinPhi = Math.sin(phiRad);
    const W2 = 1 - GRS80_E2 * sinPhi * sinPhi;
    const M = (GRS80_A_KM * (1 - GRS80_E2)) / Math.pow(W2, 1.5);
    const N = GRS80_A_KM / Math.sqrt(W2);
    const kmPerDegLat = M * DEG2RAD;
    const kmPerDegLon = N * Math.cos(phiRad) * DEG2RAD;
    const k = Math.max(0.15, kmPerDegLon / kmPerDegLat);

    const spanLon = Math.max((lon2 - lon1) / zoom, 1e-6) * k;
    const spanLat = Math.max((lat2 - lat1) / zoom, 1e-6);
    const S = Math.min((w * (1 - 2 * margin)) / spanLon, (h * (1 - 2 * margin)) / spanLat);
    const kmPerPx = kmPerDegLat / S;
    const mPerPx = kmPerPx * 1000;
    const mmPerPx = opts.mmPerPx || 25.4 / 96;

    const forwardRaw = (pt) => [(pt[0] - lam0) * k, pt[1] - phi0];
    const inverseRaw = (raw) => [lam0 + raw[0] / k, phi0 + raw[1]];
    const rawToPx = (raw) => [x + w / 2 + raw[0] * S, y + h / 2 - raw[1] * S];
    const pxToRaw = (px) => [(px[0] - x - w / 2) / S, -(px[1] - y - h / 2) / S];
    const proj = (pt) => [x + w / 2 + (pt[0] - lam0) * k * S, y + h / 2 + (phi0 - pt[1]) * S];
    const inv = (px) => [lam0 + (px[0] - x - w / 2) / (k * S), phi0 - (px[1] - y - h / 2) / S];

    const bl = inv([x, y + h]);
    const tr = inv([x + w, y]);
    const rbl = pxToRaw([x, y + h]);
    const rtr = pxToRaw([x + w, y]);

    return {
      projectionId: 'geo-sirgas',
      epsg: 4674,
      crsName: 'SIRGAS 2000 Geográfico (EPSG:4674)',
      isCurved: false,
      units: 'deg',
      utm: utmInfo(lam0, phi0, opts.forcedUtmZone),
      S,
      k,
      lam0,
      phi0,
      kmPerPx,
      mPerPx,
      nominalScaleDenom: Math.max(1, Math.round(mPerPx / (mmPerPx / 1000))),
      proj,
      inv,
      forwardRaw,
      inverseRaw,
      rawToPx,
      pxToRaw,
      extent: { lonMin: bl[0], latMin: bl[1], lonMax: tr[0], latMax: tr[1] },
      rawExtent: { xMin: rbl[0], yMin: rbl[1], xMax: rtr[0], yMax: rtr[1] },
      rect,
    };
  }

  /* ========================================================================
     7. Gratículas, Grades Métricas, Formatação e Parsing de Coordenadas
     ======================================================================== */

  /** Passo ótimo de gratícula cartográfica em graus. */
  function graticuleStep(spanDeg, targetLines) {
    const target = targetLines && targetLines > 0 ? targetLines : 4;
    if (!isFinite(spanDeg) || spanDeg <= 0) return 1;
    const raw = spanDeg / target;
    const steps = [
      1 / 120, // 30"
      1 / 60,  // 1'
      1 / 30,  // 2'
      1 / 12,  // 5'
      1 / 6,   // 10'
      0.25,    // 15'
      0.5,     // 30'
      1,
      2,
      2.5,
      5,
      10,
      15,
      20,
    ];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i] >= raw) return steps[i];
    }
    return 30;
  }

  /** Passo ótimo de grade métrica (UTM / Albers / Policônica) em metros. */
  function metricGridStep(spanMeters, targetLines) {
    const target = targetLines && targetLines > 0 ? targetLines : 4;
    if (!isFinite(spanMeters) || spanMeters <= 0) return 1000;
    const raw = spanMeters / target;
    const steps = [
      50, 100, 200, 250, 500,
      1000, 2000, 2500, 5000,
      10000, 20000, 25000, 50000,
      100000, 200000, 250000, 500000, 1000000,
    ];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i] >= raw) return steps[i];
    }
    return niceRound(raw);
  }

  /** Formata grau decimal em GG°MM′SS″W/S. */
  function formatDMS(value, axis, includeSeconds) {
    if (!isFinite(value)) return '';
    const incSec = includeSeconds !== undefined ? includeSeconds : true;
    const neg = value < 0;
    const totalSec = Math.round(Math.abs(value) * 3600);
    const deg = Math.floor(totalSec / 3600);
    const min = Math.floor((totalSec % 3600) / 60);
    const sec = totalSec % 60;
    const hemi =
      Math.abs(value) < 1e-7
        ? ''
        : axis === 'lon'
          ? neg
            ? 'W'
            : 'E'
          : neg
            ? 'S'
            : 'N';
    const base = `${deg}°${String(min).padStart(2, '0')}′`;
    if (incSec && sec > 0) {
      return `${base}${String(sec).padStart(2, '0')}″${hemi}`;
    }
    return `${base}${hemi}`;
  }

  /** Formata grau decimal (ex.: 20.385°S ou -20.385°). */
  function formatDD(value, axis, decimals) {
    if (!isFinite(value)) return '';
    const dec = decimals !== undefined && isFinite(decimals) ? Math.max(0, Math.round(decimals)) : 3;
    if (axis === 'lon' || axis === 'lat') {
      const neg = value < 0;
      const abs = Math.abs(value);
      const hemi =
        abs < 1e-7
          ? ''
          : axis === 'lon'
            ? neg
              ? 'W'
              : 'E'
            : neg
              ? 'S'
              : 'N';
      return `${abs.toFixed(dec)}°${hemi}`;
    }
    return `${value.toFixed(dec)}°`;
  }

  function formatIntWithSep(intVal, sep) {
    const neg = intVal < 0;
    const s = String(Math.abs(Math.round(intVal)));
    const grouped = s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    return neg ? '-' + grouped : grouped;
  }

  /**
   * Formata coordenada UTM em metros (ex.: "650.000 m E" em pt / "650,000 m E" em en)
   * ou forma compacta em km (ex.: "650 km E").
   */
  function formatUTMCoord(meters, axis, langOrOpts, compactFlag) {
    if (!isFinite(meters)) return '';
    let lang = 'pt';
    let compact = Boolean(compactFlag);
    if (typeof langOrOpts === 'object' && langOrOpts !== null) {
      lang = langOrOpts.lang || 'pt';
      if (langOrOpts.compact !== undefined) compact = Boolean(langOrOpts.compact);
    } else if (typeof langOrOpts === 'string') {
      lang = langOrOpts;
    }

    const ax = String(axis || '').toLowerCase();
    const suffix =
      ax === 'e' || ax === 'x' || ax === 'lon'
        ? 'E'
        : ax === 'n' || ax === 'y' || ax === 'lat'
          ? 'N'
          : '';
    const isEn = String(lang).toLowerCase().startsWith('en');
    const thouSep = isEn ? ',' : '.';
    const decSep = isEn ? '.' : ',';

    if (compact && Math.abs(meters) >= 1000) {
      const km = meters / 1000;
      const isExactKm = Math.abs(km - Math.round(km)) < 0.005;
      const kmStr = isExactKm
        ? formatIntWithSep(Math.round(km), thouSep)
        : formatIntWithSep(Math.trunc(km), thouSep) +
          decSep +
          Math.abs(km - Math.trunc(km)).toFixed(1).slice(2);
      return suffix ? `${kmStr} km ${suffix}` : `${kmStr} km`;
    }

    const mStr = formatIntWithSep(Math.round(meters), thouSep);
    return suffix ? `${mStr} m ${suffix}` : `${mStr} m`;
  }

  /** Arredondamento cartográfico (1, 2, 2.5, 5 × 10^n). */
  function niceRound(val) {
    if (!val || !isFinite(val) || val <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(val)));
    const m = val / p;
    const nice = m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10;
    return nice * p;
  }

  /** Interpreta uma única coordenada em Graus Decimais ou GMS (ex.: -20.385 ou 20°23'08"S). */
  function parseCoordinateSingle(token) {
    if (typeof token === 'number') return isFinite(token) ? token : NaN;
    const s = String(token || '').trim().toUpperCase().replace(',', '.');
    if (!s) return NaN;
    if (/^[+-]?\d+(\.\d+)?$/.test(s)) return parseFloat(s);

    const hemiMatch = s.match(/[NSEWO]/);
    const nums = s.match(/\d+(\.\d+)?/g);
    if (!nums || !nums.length) return NaN;
    const deg = parseFloat(nums[0]) || 0;
    const min = parseFloat(nums[1]) || 0;
    const sec = parseFloat(nums[2]) || 0;
    let dec = deg + min / 60 + sec / 3600;
    if (s.startsWith('-') || (hemiMatch && (hemiMatch[0] === 'S' || hemiMatch[0] === 'W' || hemiMatch[0] === 'O'))) {
      dec = -Math.abs(dec);
    }
    return isFinite(dec) ? dec : NaN;
  }

  function parseNumericValue(raw) {
    let s = String(raw || '').trim();
    if (!s) return NaN;
    // Suporte a separador de milhar brasileiro sem decimal (ex.: 7.744.890)
    if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    } else if (/^[+-]?\d{1,3}(,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, '');
    } else if (s.indexOf(',') !== -1 && s.indexOf('.') === -1) {
      s = s.replace(',', '.');
    }
    return parseFloat(s);
  }

  /**
   * Interpreta par de coordenadas em DD (-20.385, -43.503),
   * GMS (20°23'08"S 43°30'12"W) ou UTM (656342 7744890 23S).
   * Retorna { lat, lon, format, utm? } ou null se inválido.
   */
  function parseCoordinatePair(str) {
    if (typeof str !== 'string') return null;
    const raw = str.trim();
    if (!raw) return null;

    // 1. Tentativa UTM (ex.: "656342 7744890 23S", "23K 656342 7744890", "656342m E, 7744890m N, 23S")
    if (!/[°º]/.test(raw)) {
      const zoneRegex =
        /(?:^|[\s,;/|])(?:UTM\s*|FUSO\s*|ZONE\s*|Z)?([1-9]|[1-5]\d|60)\s*([NS]|[C-HJ-NP-X])(?=$|[\s,;/|])/i;
      const zm = raw.match(zoneRegex);
      if (zm) {
        const zone = parseInt(zm[1], 10);
        const band = zm[2].toUpperCase();
        // MGRS C..M = Sul, N..X = Norte; S = Sul, N = Norte
        const hemi = band === 'S' || (band >= 'C' && band <= 'M') ? 'S' : 'N';
        const rest = (raw.slice(0, zm.index) + ' ' + raw.slice(zm.index + zm[0].length)).trim();

        // Captura dois valores numéricos opcionalmente rotulados com E / N
        const taggedMatches = [];
        const numRe = /([EN]\s*[:=]?\s*)?([+-]?\d[\d.,]*)(?:\s*m)?(\s*[EN])?/gi;
        let m;
        while ((m = numRe.exec(rest)) !== null) {
          const val = parseNumericValue(m[2]);
          if (isFinite(val)) {
            const tag = ((m[1] || '') + (m[3] || '')).replace(/[^EN]/gi, '').toUpperCase();
            taggedMatches.push({ val, tag });
          }
        }

        if (taggedMatches.length === 2 && (Math.abs(taggedMatches[0].val) > 1000 || Math.abs(taggedMatches[1].val) > 1000)) {
          let easting = taggedMatches[0].val;
          let northing = taggedMatches[1].val;
          if (taggedMatches[0].tag === 'N' && taggedMatches[1].tag === 'E') {
            easting = taggedMatches[1].val;
            northing = taggedMatches[0].val;
          }
          const projs = getProjections();
          if (projs && typeof projs.utmToLonLat === 'function') {
            const lonLat = projs.utmToLonLat(easting, northing, zone, hemi);
            if (
              lonLat &&
              isFinite(lonLat[0]) &&
              isFinite(lonLat[1]) &&
              Math.abs(lonLat[0]) <= 180 &&
              Math.abs(lonLat[1]) <= 90
            ) {
              return {
                lat: lonLat[1],
                lon: lonLat[0],
                format: 'utm',
                utm: { easting, northing, zone, hemi },
              };
            }
          }
        }
      }
    }

    // 2. Separação de par geográfico (GMS ou DD)
    let tokA = '';
    let tokB = '';

    if (/[;/|]/.test(raw)) {
      const parts = raw.split(/[;/|]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length !== 2) return null;
      tokA = parts[0];
      tokB = parts[1];
    } else if (raw.indexOf(',') !== -1) {
      const commaParts = raw.split(',').map((s) => s.trim());
      if (commaParts.length === 2 && commaParts[0] && commaParts[1]) {
        // Evita confundir um único decimal brasileiro ("-20,385") com par
        const looksLikeSingleBrDecimal =
          /^[+-]?\d+$/.test(commaParts[0]) &&
          /^\d+$/.test(commaParts[1]) &&
          !/,\s/.test(raw);
        if (!looksLikeSingleBrDecimal) {
          tokA = commaParts[0];
          tokB = commaParts[1];
        }
      } else {
        // Ex.: "-20,385 -43,503" (dois decimais brasileiros separados por espaço)
        const ws = raw.split(/\s+/).filter(Boolean);
        if (ws.length === 2) {
          tokA = ws[0];
          tokB = ws[1];
        }
      }
    }

    if (!tokA || !tokB) {
      // Tenta extrair dois blocos com hemisfério (ex.: "20° 23' 08\" S 43° 30' 12\" W")
      const dmsGroups = raw.match(
        /[+-]?\s*\d+(?:[.,]\d+)?(?:\s*[°º]\s*\d+(?:[.,]\d+)?(?:\s*[′']\s*\d+(?:[.,]\d+)?(?:\s*[″"])?)?)?\s*[NSEWO]/gi
      );
      if (dmsGroups && dmsGroups.length === 2) {
        tokA = dmsGroups[0].trim();
        tokB = dmsGroups[1].trim();
      } else {
        const ws = raw.split(/\s+/).filter(Boolean);
        if (ws.length === 2) {
          tokA = ws[0];
          tokB = ws[1];
        } else {
          return null;
        }
      }
    }

    let valA = parseCoordinateSingle(tokA);
    let valB = parseCoordinateSingle(tokB);
    if (!isFinite(valA) || !isFinite(valB)) return null;

    // Respeita indicação explícita de eixo via hemisfério (E/W/O = lon, N/S = lat)
    const upperA = tokA.toUpperCase();
    const upperB = tokB.toUpperCase();
    const aIsLon = /[EWO]/.test(upperA) && !/[NS]/.test(upperA);
    const bIsLat = /[NS]/.test(upperB) && !/[EWO]/.test(upperB);
    let lat = valA;
    let lon = valB;
    if (aIsLon && bIsLat) {
      lat = valB;
      lon = valA;
    }

    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

    const isDMS = /[°º′'″"]/.test(raw);
    return {
      lat,
      lon,
      format: isDMS ? 'dms' : 'dd',
    };
  }

  /* ========================================================================
     8. Detecção Geométrica de Oceano no Viewport (Grade 6x6)
     ======================================================================== */

  /**
   * Amostra grade 6x6 dentro de `rect`, reprojeta para [lon, lat] e verifica
   * se >= 10% dos pontos caem em mar aberto (fora de todos os polígonos terrestres).
   */
  function detectOceanInViewport(pr, landFeatures, rect) {
    if (!pr || typeof pr.inv !== 'function' || !rect || !landFeatures) return false;
    const feats = Array.isArray(landFeatures)
      ? landFeatures
      : landFeatures.type === 'FeatureCollection' && Array.isArray(landFeatures.features)
        ? landFeatures.features
        : [landFeatures];
    if (!feats.length) return false;

    const prepared = [];
    for (let i = 0; i < feats.length; i++) {
      const f = feats[i];
      if (!f) continue;
      const bbox = rawBBox(f);
      if (!isFinite(bbox[0])) continue;
      const polys = extractPolygons(f);
      if (polys.length) prepared.push({ bbox, polys });
    }
    if (!prepared.length) return false;

    const GRID = 6;
    let validSamples = 0;
    let oceanSamples = 0;

    for (let ix = 0; ix < GRID; ix++) {
      const px = rect.x + ((ix + 0.5) / GRID) * rect.w;
      for (let iy = 0; iy < GRID; iy++) {
        const py = rect.y + ((iy + 0.5) / GRID) * rect.h;
        const pt = pr.inv([px, py]);
        if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
        validSamples++;

        const lon = pt[0];
        const lat = pt[1];
        let onLand = false;
        for (let fIdx = 0; fIdx < prepared.length && !onLand; fIdx++) {
          const item = prepared[fIdx];
          const b = item.bbox;
          if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
          const polys = item.polys;
          for (let pIdx = 0; pIdx < polys.length; pIdx++) {
            if (pointInPolygon(pt, polys[pIdx])) {
              onLand = true;
              break;
            }
          }
        }
        if (!onLand) oceanSamples++;
      }
    }

    return validSamples > 0 && oceanSamples / validSamples >= 0.1;
  }

  /**
   * Localiza a primeira feição poligonal contendo [lon, lat] usando pré-filtro
   * de BBox memoizado + teste exato pointInPolygon (O(N) rápido para hover/clique).
   */
  function findFeatureAtPoint(lon, lat, features) {
    if (!isFinite(lon) || !isFinite(lat) || !Array.isArray(features) || !features.length) {
      return null;
    }
    const pt = [lon, lat];
    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      if (!f) continue;
      const b = rawBBox(f);
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      const polys = extractPolygons(f);
      for (let p = 0; p < polys.length; p++) {
        if (pointInPolygon(pt, polys[p])) return f;
      }
    }
    return null;
  }

  /* ========================================================================
     9. Quebra Tipográfica e Posicionamento de Rótulos sem Colisão
     ======================================================================== */

  /**
   * Quebra um topônimo em 1 a 3 linhas equilibradas respeitando fronteiras de palavras.
   */
  function wrapLabelText(text, maxCharsPerLine) {
    const maxChars = maxCharsPerLine && maxCharsPerLine > 0 ? maxCharsPerLine : 14;
    const clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) return [];
    if (clean.length <= maxChars) return [clean];

    const words = clean.split(' ');
    if (words.length === 1) return [clean];

    let longestWord = 0;
    for (let i = 0; i < words.length; i++) {
      if (words[i].length > longestWord) longestWord = words[i].length;
    }

    // Avalia melhor divisão em 2 linhas
    let best2 = null;
    let best2Max = Infinity;
    let best2Diff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const l1 = words.slice(0, i).join(' ');
      const l2 = words.slice(i).join(' ');
      const mx = Math.max(l1.length, l2.length);
      const diff = Math.abs(l1.length - l2.length);
      if (mx < best2Max || (mx === best2Max && diff < best2Diff)) {
        best2Max = mx;
        best2Diff = diff;
        best2 = [l1, l2];
      }
    }

    const twoLineLimit = Math.max(maxChars, longestWord);
    if (words.length === 2 || best2Max <= twoLineLimit) {
      return best2;
    }

    // Avalia melhor divisão em 3 linhas minimizando largura máxima e variância
    let best3 = best2;
    let best3Max = Infinity;
    let best3Var = Infinity;
    for (let i = 1; i < words.length - 1; i++) {
      const l1 = words.slice(0, i).join(' ');
      for (let j = i + 1; j < words.length; j++) {
        const l2 = words.slice(i, j).join(' ');
        const l3 = words.slice(j).join(' ');
        const mx = Math.max(l1.length, l2.length, l3.length);
        const mean = (l1.length + l2.length + l3.length) / 3;
        const variance =
          (l1.length - mean) * (l1.length - mean) +
          (l2.length - mean) * (l2.length - mean) +
          (l3.length - mean) * (l3.length - mean);
        if (mx < best3Max || (mx === best3Max && variance < best3Var)) {
          best3Max = mx;
          best3Var = variance;
          best3 = [l1, l2, l3];
        }
      }
    }

    return best3;
  }

  function normalizeRect(r) {
    if (!r) return null;
    if (Array.isArray(r) && r.length >= 4) {
      return {
        x0: Math.min(r[0], r[2]),
        y0: Math.min(r[1], r[3]),
        x1: Math.max(r[0], r[2]),
        y1: Math.max(r[1], r[3]),
      };
    }
    if (typeof r === 'object') {
      if (isFinite(r.x0) && isFinite(r.y0) && isFinite(r.x1) && isFinite(r.y1)) {
        return {
          x0: Math.min(r.x0, r.x1),
          y0: Math.min(r.y0, r.y1),
          x1: Math.max(r.x0, r.x1),
          y1: Math.max(r.y0, r.y1),
        };
      }
      if (isFinite(r.x) && isFinite(r.y) && isFinite(r.w) && isFinite(r.h)) {
        return {
          x0: Math.min(r.x, r.x + r.w),
          y0: Math.min(r.y, r.y + r.h),
          x1: Math.max(r.x, r.x + r.w),
          y1: Math.max(r.y, r.y + r.h),
        };
      }
    }
    return null;
  }

  /**
   * Motor de alocação de rótulos cartográficos com detecção de colisão AABB,
   * respeito a moldura (`boundsRect`) e busca radial em 8 direções com linha de chamada.
   */
  function createLabelPlacer(blockedRects, boundsRect) {
    const rects = [];
    if (Array.isArray(blockedRects)) {
      for (let i = 0; i < blockedRects.length; i++) {
        const nr = normalizeRect(blockedRects[i]);
        if (nr) rects.push(nr);
      }
    }
    const bounds = normalizeRect(boundsRect);

    function reserve(x0, y0, x1, y1) {
      let nr;
      if (typeof x0 === 'object' && x0 !== null) {
        nr = normalizeRect(x0);
      } else if (isFinite(x0) && isFinite(y0) && isFinite(x1) && isFinite(y1)) {
        nr = {
          x0: Math.min(x0, x1),
          y0: Math.min(y0, y1),
          x1: Math.max(x0, x1),
          y1: Math.max(y0, y1),
        };
      }
      if (nr) rects.push(nr);
      return nr;
    }

    function collides(box) {
      const b = normalizeRect(box);
      if (!b) return true;
      if (bounds) {
        if (b.x0 < bounds.x0 || b.x1 > bounds.x1 || b.y0 < bounds.y0 || b.y1 > bounds.y1) {
          return true;
        }
      }
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (!(b.x1 <= r.x0 || b.x0 >= r.x1 || b.y1 <= r.y0 || b.y0 >= r.y1)) {
          return true;
        }
      }
      return false;
    }

    function computeLabelBox(cx, cy, linesArr, fontSize, pad, charWidthRatio) {
      const fs = fontSize && isFinite(fontSize) ? fontSize : 10;
      const p = pad !== undefined && isFinite(pad) ? pad : 3;
      const cw = charWidthRatio && isFinite(charWidthRatio) ? charWidthRatio : 0.62;
      let maxChars = 0;
      for (let i = 0; i < linesArr.length; i++) {
        if (linesArr[i].length > maxChars) maxChars = linesArr[i].length;
      }
      const w = maxChars * fs * cw + p * 2;
      const h = linesArr.length * fs * 1.18 + p * 2;
      return {
        x0: cx - w / 2,
        y0: cy - h / 2,
        x1: cx + w / 2,
        y1: cy + h / 2,
      };
    }

    function tryPlaceAt(cx, cy, lines, fontSize, pad, charWidthRatio) {
      if (!isFinite(cx) || !isFinite(cy)) return null;
      const arr = Array.isArray(lines) ? lines : [String(lines || '')];
      if (!arr.length || !arr[0]) return null;
      const box = computeLabelBox(cx, cy, arr, fontSize, pad, charWidthRatio);
      if (collides(box)) return null;
      reserve(box.x0, box.y0, box.x1, box.y1);
      return { x: cx, y: cy, lines: arr, box };
    }

    // 8 direções radiais (ordem cartográfica clássica de Imhof)
    const DIRS = [
      [1, 0],                   // E
      [0, -1],                  // N
      [0.70710678, -0.70710678], // NE
      [0.70710678, 0.70710678],  // SE
      [-1, 0],                  // W
      [0, 1],                   // S
      [-0.70710678, -0.70710678], // NW
      [-0.70710678, 0.70710678],  // SW
    ];

    function tryPlaceSmart(cx, cy, lines, fontSize, opts) {
      if (!isFinite(cx) || !isFinite(cy)) return null;
      const o = opts || {};
      const pad = o.pad !== undefined && isFinite(o.pad) ? o.pad : 3;
      const maxRadius = o.maxRadius !== undefined && isFinite(o.maxRadius) ? o.maxRadius : 48;
      const leaderThreshold =
        o.leaderThreshold !== undefined && isFinite(o.leaderThreshold) ? o.leaderThreshold : 10;
      const charWidthRatio = o.charWidthRatio || 0.62;
      const arr = Array.isArray(lines) ? lines : [String(lines || '')];
      if (!arr.length || !arr[0]) return null;

      // 1. Tenta posição central direta
      const direct = tryPlaceAt(cx, cy, arr, fontSize, pad, charWidthRatio);
      if (direct) {
        return {
          x: cx,
          y: cy,
          lines: arr,
          usedLeader: false,
          anchorX: cx,
          anchorY: cy,
        };
      }

      // 2. Tenta 8 direções radiais em anéis crescentes até maxRadius
      const radii =
        Array.isArray(o.radii) && o.radii.length
          ? o.radii
          : maxRadius > 0
            ? [maxRadius * 0.4, maxRadius * 0.7, maxRadius]
            : [];

      for (let ri = 0; ri < radii.length; ri++) {
        const r = radii[ri];
        if (!isFinite(r) || r <= 0 || r > maxRadius + 1e-6) continue;
        for (let di = 0; di < DIRS.length; di++) {
          const tx = cx + DIRS[di][0] * r;
          const ty = cy + DIRS[di][1] * r;
          const placed = tryPlaceAt(tx, ty, arr, fontSize, pad, charWidthRatio);
          if (placed) {
            return {
              x: tx,
              y: ty,
              lines: arr,
              usedLeader: r >= leaderThreshold,
              anchorX: cx,
              anchorY: cy,
            };
          }
        }
      }

      return null;
    }

    return {
      reserve,
      collides,
      tryPlaceAt,
      tryPlaceSmart,
    };
  }

  return {
    walkCoords,
    extractPolygons,
    ringBBox,
    rawBBox,
    smartBBox,
    unionBBoxes,
    bboxesIntersect,
    haversineKm,
    geodesicAzimuthDeg,
    ringGeodesicAreaKm2,
    geodesicMetrics,
    utmInfo,
    pointInPolygon,
    minDistSqToEdges,
    signedDistToPolygon,
    visualCenter,
    simplifyProjectedPoints,
    geoToPath,
    detectDirectNeighbors,
    createProjection,
    graticuleStep,
    metricGridStep,
    formatDMS,
    formatDD,
    formatUTMCoord,
    niceRound,
    parseCoordinateSingle,
    parseCoordinatePair,
    detectOceanInViewport,
    findFeatureAtPoint,
    wrapLabelText,
    createLabelPlacer,
  };
});
