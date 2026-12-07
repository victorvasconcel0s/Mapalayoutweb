/* ==========================================================================
   CartoBrasil Studio v3 — Controlador Interativo do Palco Cartográfico
   --------------------------------------------------------------------------
   • 4 ferramentas diretas sobre o mapa principal (#sheetSvg):
       1. pan      — Arraste fluido 60 FPS (rAF + _fastPreview) & scroll zoom
       2. pick     — Plotagem de pontos amostrais por clique georreferenciado
       3. measure  — Régua Geodésica ao vivo (distância Haversine + azimute)
       4. annotate — Inserção de anotações textuais georreferenciadas
   • Leitura geodésica em tempo real (GMS, Decimal e UTM SIRGAS 2000 E/N)
   • Arrastar e soltar arquivos SIG/Projetos sobre a área de trabalho
   • Zero dependências externas · Compatível com Browser (file://, HTTP) e Node
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.stageController = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VALID_TOOLS = new Set(['pan', 'select', 'pick', 'measure', 'annotate']);
  const MIN_ZOOM = 0.45;
  const MAX_ZOOM = 6.0;
  const WHEEL_FACTOR = 1.16;
  const WHEEL_COMMIT_DELAY_MS = 190;
  const DRAG_THRESHOLD_PX = 3;

  function clamp(val, lo, hi) {
    return val < lo ? lo : val > hi ? hi : val;
  }

  function azimuthToCardinal(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
    return dirs[idx];
  }

  function formatDistancePt(km) {
    if (!isFinite(km) || km < 0) return '0 m';
    if (km < 1) {
      return `${Math.round(km * 1000).toLocaleString('pt-BR')} m`;
    }
    const decimals = km >= 100 ? 1 : 2;
    return `${km.toLocaleString('pt-BR', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })} km`;
  }

  function formatAreaPt(km2) {
    if (!isFinite(km2) || km2 <= 0) return '';
    if (km2 < 1) {
      const ha = km2 * 100;
      return `${ha.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ha`;
    }
    const decimals = km2 >= 100 ? 1 : 2;
    return `${km2.toLocaleString('pt-BR', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })} km²`;
  }

  function formatUtmMeters(val) {
    if (!isFinite(val)) return '—';
    return Math.round(val).toLocaleString('pt-BR');
  }

  function createSvgEl(doc, tag, attrs) {
    const el = doc.createElementNS(SVG_NS, tag);
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return el;
  }

  function createStageController(opts) {
    const o = opts || {};
    const svgEl = o.svgEl || null;
    const viewportEl = o.viewportEl || null;
    const workspaceEl = o.workspaceEl || null;
    const measurePillEl = o.measurePillEl || null;
    const measureTextEl = o.measureTextEl || null;
    const dropOverlayEl = o.dropOverlayEl || o.overlayEl || null;
    const cursorCoordsEl = o.cursorCoordsEl || null;

    const getSheetMeta = typeof o.getSheetMeta === 'function' ? o.getSheetMeta : () => null;
    const getConfig = typeof o.getConfig === 'function' ? o.getConfig : () => ({});
    const onPanZoomPreview = typeof o.onPanZoomPreview === 'function' ? o.onPanZoomPreview : () => {};
    const onPanZoomCommit = typeof o.onPanZoomCommit === 'function' ? o.onPanZoomCommit : () => {};
    const onPickPoint = typeof o.onPickPoint === 'function' ? o.onPickPoint : () => {};
    const onSelectTerritory = typeof o.onSelectTerritory === 'function' ? o.onSelectTerritory : () => {};
    const onAddAnnotation = typeof o.onAddAnnotation === 'function' ? o.onAddAnnotation : () => {};
    const onDropFiles = typeof o.onDropFiles === 'function' ? o.onDropFiles : () => {};
    const onToolChange = typeof o.onToolChange === 'function' ? o.onToolChange : () => {};
    const onResetView = typeof o.onResetView === 'function' ? o.onResetView : () => {};
    const onCursorMove = typeof o.onCursorMove === 'function' ? o.onCursorMove : null;
    const onMeasureChange = typeof o.onMeasureChange === 'function' ? o.onMeasureChange : null;

    const doc = (svgEl && svgEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : root);
    const raf =
      win && typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (cb) => setTimeout(cb, 16);
    const caf =
      win && typeof win.cancelAnimationFrame === 'function'
        ? win.cancelAnimationFrame.bind(win)
        : clearTimeout;

    let activeTool = 'pan';
    let destroyed = false;

    // Estado da régua geodésica
    const measurePoints = [];

    // Estado de arraste (pan)
    let panState = null;
    let panRafId = null;
    let pendingPanArgs = null;

    // Estado de zoom por scroll (wheel)
    let wheelBurst = null;
    let wheelRafId = null;
    let wheelCommitTimer = null;

    // Profundidade de drag-and-drop de arquivos na workspace
    let dragDepth = 0;

    function getModules() {
      const cb = (root && root.CartoBrasil) || {};
      return {
        geo: cb.geo || null,
        projections: cb.projections || null,
      };
    }

    function readConfigZoom(cfg) {
      if (cfg && isFinite(cfg.mapZoom) && cfg.mapZoom > 0) return cfg.mapZoom;
      if (cfg && isFinite(cfg.zoomFactor) && cfg.zoomFactor > 0) return cfg.zoomFactor;
      return 1;
    }

    function eventToSheetCoords(evt) {
      if (!svgEl) return null;
      if (typeof svgEl.createSVGPoint === 'function' && typeof svgEl.getScreenCTM === 'function') {
        const ctm = svgEl.getScreenCTM();
        if (ctm && typeof ctm.inverse === 'function') {
          try {
            const pt = svgEl.createSVGPoint();
            pt.x = evt.clientX;
            pt.y = evt.clientY;
            const local = pt.matrixTransform(ctm.inverse());
            if (isFinite(local.x) && isFinite(local.y)) {
              return [local.x, local.y];
            }
          } catch (_e) {
            // fallback para getBoundingClientRect
          }
        }
      }
      const meta = getSheetMeta();
      const rect = svgEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const w = (meta && meta.width) || 1123;
      const h = (meta && meta.height) || 794;
      return [
        ((evt.clientX - rect.left) / rect.width) * w,
        ((evt.clientY - rect.top) / rect.height) * h,
      ];
    }

    function isInsideRect(sx, sy, r) {
      return Boolean(r && sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h);
    }

    /* ==================== FERRAMENTAS & CURSOR ==================== */

    function applyViewportToolClass(tool) {
      if (!viewportEl) return;
      viewportEl.classList.remove('tool-pan', 'tool-select', 'tool-pick', 'tool-measure', 'tool-annotate', 'is-panning');
      viewportEl.classList.add(`tool-${tool}`);
    }

    function setTool(tool) {
      const next = VALID_TOOLS.has(tool) ? tool : 'pan';
      activeTool = next;
      applyViewportToolClass(next);

      if (measurePillEl) {
        if (next === 'measure') {
          updateMeasureHUD();
          measurePillEl.hidden = false;
        } else if (measurePoints.length === 0) {
          measurePillEl.hidden = true;
        }
      }

      onToolChange(activeTool);
      return activeTool;
    }

    function getTool() {
      return activeTool;
    }

    /* ==================== RÉGUA GEODÉSICA ==================== */

    function computeTotalDistanceKm() {
      if (measurePoints.length < 2) return 0;
      const { geo } = getModules();
      if (!geo || typeof geo.haversineKm !== 'function') return 0;
      let totalKm = 0;
      for (let i = 1; i < measurePoints.length; i++) {
        totalKm += geo.haversineKm(measurePoints[i - 1], measurePoints[i]);
      }
      return totalKm;
    }

    function updateMeasureHUD() {
      const totalKm = computeTotalDistanceKm();
      if (onMeasureChange) onMeasureChange(totalKm, measurePoints.length);

      if (!measureTextEl) return;
      if (measurePoints.length === 0) {
        measureTextEl.textContent = 'Clique em 2 ou mais pontos no mapa para medir…';
        return;
      }
      if (measurePoints.length === 1) {
        measureTextEl.textContent = 'Ponto 1 marcado — clique no próximo ponto para medir…';
        if (measurePillEl) measurePillEl.hidden = false;
        return;
      }

      const { geo } = getModules();
      const prev = measurePoints[measurePoints.length - 2];
      const last = measurePoints[measurePoints.length - 1];
      const az =
        geo && typeof geo.geodesicAzimuthDeg === 'function'
          ? geo.geodesicAzimuthDeg(prev, last)
          : 0;
      const cardinal = azimuthToCardinal(az);
      const segCount = measurePoints.length - 1;
      const segSuffix = segCount > 1 ? ` (${segCount} seg.)` : '';
      let areaPart = '';
      if (measurePoints.length >= 3 && geo && typeof geo.ringGeodesicAreaKm2 === 'function') {
        const areaKm2 = geo.ringGeodesicAreaKm2(measurePoints);
        if (areaKm2 > 0) {
          areaPart = ` · Área: ${formatAreaPt(areaKm2)}`;
        }
      }

      measureTextEl.textContent =
        `Distância: ${formatDistancePt(totalKm)}${segSuffix}${areaPart} · Az: ${az.toFixed(1)}° (${cardinal})`;
      if (measurePillEl) measurePillEl.hidden = false;
    }

    function undoMeasurePoint() {
      if (measurePoints.length === 0) return false;
      measurePoints.pop();
      renderMeasureOverlay();
      updateMeasureHUD();
      if (measurePoints.length === 0 && activeTool !== 'measure' && measurePillEl) {
        measurePillEl.hidden = true;
      }
      return true;
    }

    function renderMeasureOverlay() {
      if (!svgEl || !doc) return;
      const existing = svgEl.querySelector('#stage-measure-overlay');
      if (existing) existing.remove();
      if (measurePoints.length === 0) return;

      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.pr || typeof mr.pr.proj !== 'function') return;

      const { geo } = getModules();
      const pr = mr.pr;
      const projected = [];
      for (let i = 0; i < measurePoints.length; i++) {
        const pt = pr.proj(measurePoints[i]);
        if (pt && isFinite(pt[0]) && isFinite(pt[1])) {
          projected.push({ sx: pt[0], sy: pt[1], lonLat: measurePoints[i], idx: i });
        }
      }
      if (!projected.length) return;

      const rootGroup = createSvgEl(doc, 'g', {
        id: 'stage-measure-overlay',
        'pointer-events': 'none',
      });

      const hasMainClip = Boolean(svgEl.querySelector('#clip-main-map'));
      const drawGroup = hasMainClip
        ? createSvgEl(doc, 'g', { 'clip-path': 'url(#clip-main-map)' })
        : rootGroup;
      if (drawGroup !== rootGroup) rootGroup.appendChild(drawGroup);

      // Polilinha geodésica (+ polígono translúcido quando >= 3 pontos) + rótulos por segmento
      if (projected.length >= 2) {
        const ptsAttr = projected
          .map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`)
          .join(' ');

        if (projected.length >= 3) {
          drawGroup.appendChild(
            createSvgEl(doc, 'polygon', {
              points: ptsAttr,
              fill: '#DC2626',
              'fill-opacity': '0.11',
              stroke: '#DC2626',
              'stroke-width': '1',
              'stroke-dasharray': '3 3',
              'stroke-opacity': '0.45',
            })
          );
        }

        drawGroup.appendChild(
          createSvgEl(doc, 'polyline', {
            points: ptsAttr,
            fill: 'none',
            stroke: '#FFFFFF',
            'stroke-width': '4.2',
            'stroke-opacity': '0.88',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          })
        );
        drawGroup.appendChild(
          createSvgEl(doc, 'polyline', {
            points: ptsAttr,
            fill: 'none',
            stroke: '#DC2626',
            'stroke-width': '2.2',
            'stroke-dasharray': '6 3.5',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          })
        );

        for (let i = 1; i < projected.length; i++) {
          const a = projected[i - 1];
          const b = projected[i];
          const segDistPx = Math.hypot(b.sx - a.sx, b.sy - a.sy);
          if (segDistPx < 22) continue;

          const segKm =
            geo && typeof geo.haversineKm === 'function'
              ? geo.haversineKm(a.lonLat, b.lonLat)
              : 0;
          const label = formatDistancePt(segKm);
          const mx = (a.sx + b.sx) / 2;
          const my = (a.sy + b.sy) / 2 - 6;
          const pillW = Math.max(36, label.length * 6.2 + 10);

          drawGroup.appendChild(
            createSvgEl(doc, 'rect', {
              x: (mx - pillW / 2).toFixed(1),
              y: (my - 10.5).toFixed(1),
              width: pillW.toFixed(1),
              height: '14',
              rx: '7',
              fill: '#0F172A',
              'fill-opacity': '0.86',
              stroke: '#FFFFFF',
              'stroke-width': '1',
            })
          );
          const txt = createSvgEl(doc, 'text', {
            x: mx.toFixed(1),
            y: (my - 0.5).toFixed(1),
            'text-anchor': 'middle',
            'font-family': "Consolas, 'SFMono-Regular', monospace",
            'font-size': '8.8',
            'font-weight': '700',
            fill: '#FFFFFF',
          });
          txt.textContent = label;
          drawGroup.appendChild(txt);
        }
      }

      // Vértices numerados
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        drawGroup.appendChild(
          createSvgEl(doc, 'circle', {
            cx: p.sx.toFixed(1),
            cy: p.sy.toFixed(1),
            r: '5.5',
            fill: '#DC2626',
            stroke: '#FFFFFF',
            'stroke-width': '2',
          })
        );
        const vLbl = createSvgEl(doc, 'text', {
          x: p.sx.toFixed(1),
          y: (p.sy - 9).toFixed(1),
          'text-anchor': 'middle',
          'font-family': "Consolas, 'SFMono-Regular', monospace",
          'font-size': '8.5',
          'font-weight': '700',
          fill: '#991B1B',
          stroke: '#FFFFFF',
          'stroke-width': '2.6',
          'paint-order': 'stroke',
          'stroke-linejoin': 'round',
        });
        vLbl.textContent = `M${i + 1}`;
        drawGroup.appendChild(vLbl);
      }

      svgEl.appendChild(rootGroup);
    }

    function clearMeasure() {
      measurePoints.length = 0;
      if (svgEl) {
        const existing = svgEl.querySelector('#stage-measure-overlay');
        if (existing) existing.remove();
      }
      if (measureTextEl) {
        measureTextEl.textContent = 'Clique em 2 ou mais pontos no mapa para medir…';
      }
      if (measurePillEl) {
        measurePillEl.hidden = true;
      }
      if (onMeasureChange) onMeasureChange(0, 0);
    }

    /* ==================== LEITURA GEODÉSICA EM TEMPO REAL ==================== */

    function handleMouseMove(evt) {
      if (destroyed) return;
      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.rect || !mr.pr || typeof mr.pr.inv !== 'function') return;

      const coords = eventToSheetCoords(evt);
      if (!coords) return;
      const [sx, sy] = coords;

      if (!isInsideRect(sx, sy, mr.rect)) {
        if (cursorCoordsEl) cursorCoordsEl.textContent = 'Fora do quadro do mapa principal';
        if (onCursorMove) onCursorMove(null, evt);
        return;
      }

      const geoPt = mr.pr.inv([sx, sy]);
      if (!geoPt || !isFinite(geoPt[0]) || !isFinite(geoPt[1])) return;
      const [lon, lat] = geoPt;

      if (onCursorMove) onCursorMove(geoPt, evt);
      if (!cursorCoordsEl) return;

      const { geo, projections } = getModules();
      const latDms =
        geo && typeof geo.formatDMS === 'function'
          ? geo.formatDMS(lat, 'lat', true)
          : `${lat.toFixed(4)}°`;
      const lonDms =
        geo && typeof geo.formatDMS === 'function'
          ? geo.formatDMS(lon, 'lon', true)
          : `${lon.toFixed(4)}°`;

      let utmPart = '';
      if (projections && typeof projections.lonLatToUTM === 'function') {
        const utm = projections.lonLatToUTM(lon, lat);
        if (utm && isFinite(utm.easting) && isFinite(utm.northing)) {
          utmPart = ` · UTM ${utm.zone}${utm.hemi}: ${formatUtmMeters(utm.easting)} E, ${formatUtmMeters(utm.northing)} N`;
        }
      } else if (geo && typeof geo.utmInfo === 'function') {
        const utm = geo.utmInfo(lon, lat);
        if (utm) {
          utmPart =
            isFinite(utm.easting) && isFinite(utm.northing)
              ? ` · UTM ${utm.zone}${utm.hemi}: ${formatUtmMeters(utm.easting)} E, ${formatUtmMeters(utm.northing)} N`
              : ` · UTM ${utm.zone}${utm.hemi}`;
        }
      }

      cursorCoordsEl.textContent =
        `Lat: ${latDms} (${lat.toFixed(4)}°) · Lon: ${lonDms} (${lon.toFixed(4)}°)${utmPart}`;
    }

    /* ==================== ARRASTE 60-120 FPS (GPU TRANSFORM + COMMIT) ==================== */

    function getPanLayer() {
      return svgEl && typeof svgEl.querySelector === 'function'
        ? svgEl.querySelector('#main-map-pan-layer')
        : null;
    }

    function clearPanLayerTransform() {
      const layer = getPanLayer();
      if (layer) layer.removeAttribute('transform');
    }

    function cancelWheelBurst(commitNow) {
      if (wheelRafId !== null) {
        caf(wheelRafId);
        wheelRafId = null;
      }
      if (wheelCommitTimer !== null) {
        clearTimeout(wheelCommitTimer);
        wheelCommitTimer = null;
      }
      clearPanLayerTransform();
      if (commitNow && wheelBurst) {
        const b = wheelBurst;
        wheelBurst = null;
        onPanZoomCommit(b.panLon, b.panLat, b.zoom, { isZoom: true });
      } else {
        wheelBurst = null;
      }
    }

    function handlePointerDown(evt) {
      if (destroyed || activeTool !== 'pan') return;
      if (evt.button !== undefined && evt.button !== 0) return;
      if (evt.shiftKey) return; // Shift+Click seleciona município vizinho

      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.rect || !mr.pr || typeof mr.pr.inv !== 'function') return;

      const sheetPt = eventToSheetCoords(evt);
      if (!sheetPt || !isInsideRect(sheetPt[0], sheetPt[1], mr.rect)) return;

      if (wheelBurst) cancelWheelBurst(true);

      const cfg = getConfig() || {};
      const r = mr.rect;
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const centerGeo = mr.pr.inv([cx, cy]);
      if (!centerGeo || !isFinite(centerGeo[0]) || !isFinite(centerGeo[1])) return;

      panState = {
        pointerId: evt.pointerId,
        startClientX: evt.clientX,
        startClientY: evt.clientY,
        startSx: sheetPt[0],
        startSy: sheetPt[1],
        cx,
        cy,
        centerLon: centerGeo[0],
        centerLat: centerGeo[1],
        startPr: mr.pr,
        startPanLon: isFinite(cfg.panLon) ? cfg.panLon : 0,
        startPanLat: isFinite(cfg.panLat) ? cfg.panLat : 0,
        startZoom: readConfigZoom(cfg),
        lastPanLon: isFinite(cfg.panLon) ? cfg.panLon : 0,
        lastPanLat: isFinite(cfg.panLat) ? cfg.panLat : 0,
        lastDx: 0,
        lastDy: 0,
        hasMoved: false,
      };

      if (viewportEl) viewportEl.classList.add('is-panning');
      if (svgEl && typeof svgEl.setPointerCapture === 'function' && evt.pointerId !== undefined) {
        try {
          svgEl.setPointerCapture(evt.pointerId);
        } catch (_e) {
          // Alguns ambientes/testes não suportam setPointerCapture
        }
      }
    }

    function handlePointerMove(evt) {
      if (destroyed || !panState) return;
      if (
        panState.pointerId !== undefined &&
        evt.pointerId !== undefined &&
        evt.pointerId !== panState.pointerId
      ) {
        return;
      }

      const clientDist = Math.hypot(
        evt.clientX - panState.startClientX,
        evt.clientY - panState.startClientY
      );
      if (!panState.hasMoved && clientDist < DRAG_THRESHOLD_PX) return;
      panState.hasMoved = true;

      const curSheet = eventToSheetCoords(evt);
      if (!curSheet) return;
      const dx = curSheet[0] - panState.startSx;
      const dy = curSheet[1] - panState.startSy;

      const shiftedCenter = panState.startPr.inv([panState.cx - dx, panState.cy - dy]);
      if (!shiftedCenter || !isFinite(shiftedCenter[0]) || !isFinite(shiftedCenter[1])) return;

      const dLon = shiftedCenter[0] - panState.centerLon;
      const dLat = shiftedCenter[1] - panState.centerLat;
      if (!isFinite(dLon) || !isFinite(dLat)) return;

      const nextPanLon = clamp(panState.startPanLon + dLon, -120, 120);
      const nextPanLat = clamp(panState.startPanLat + dLat, -60, 60);
      panState.lastPanLon = nextPanLon;
      panState.lastPanLat = nextPanLat;
      panState.lastDx = dx;
      panState.lastDy = dy;

      pendingPanArgs = {
        panLon: nextPanLon,
        panLat: nextPanLat,
        zoom: panState.startZoom,
        dx,
        dy,
      };

      if (panRafId === null) {
        panRafId = raf(() => {
          panRafId = null;
          if (destroyed || !pendingPanArgs) return;
          const args = pendingPanArgs;
          pendingPanArgs = null;
          const panLayer = getPanLayer();
          if (panLayer) {
            panLayer.setAttribute('transform', `translate(${args.dx.toFixed(1)},${args.dy.toFixed(1)})`);
          } else {
            onPanZoomPreview(args.panLon, args.panLat, args.zoom, { isZoom: false });
          }
        });
      }
    }

    function finishPan(evt) {
      if (!panState) return;
      if (
        evt &&
        panState.pointerId !== undefined &&
        evt.pointerId !== undefined &&
        evt.pointerId !== panState.pointerId
      ) {
        return;
      }

      const stateSnap = panState;
      panState = null;

      if (panRafId !== null) {
        caf(panRafId);
        panRafId = null;
      }
      pendingPanArgs = null;
      clearPanLayerTransform();

      if (viewportEl) viewportEl.classList.remove('is-panning');
      if (svgEl && typeof svgEl.releasePointerCapture === 'function' && stateSnap.pointerId !== undefined) {
        try {
          if (
            typeof svgEl.hasPointerCapture !== 'function' ||
            svgEl.hasPointerCapture(stateSnap.pointerId)
          ) {
            svgEl.releasePointerCapture(stateSnap.pointerId);
          }
        } catch (_e) {
          // Ignora caso já tenha sido liberado
        }
      }

      if (stateSnap.hasMoved) {
        onPanZoomCommit(stateSnap.lastPanLon, stateSnap.lastPanLat, stateSnap.startZoom, { isZoom: false });
      }
    }

    /* ==================== ZOOM POR SCROLL (ZOOM-TO-CURSOR + GPU) ==================== */

    function handleWheel(evt) {
      if (destroyed || evt.ctrlKey || evt.metaKey) return;

      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.rect) return;

      const sheetPt = eventToSheetCoords(evt);
      if (!sheetPt || !isInsideRect(sheetPt[0], sheetPt[1], mr.rect)) return;

      evt.preventDefault();

      const cfg = getConfig() || {};
      const startZoom = wheelBurst ? wheelBurst.startZoom : readConfigZoom(cfg);
      const baseZoom = wheelBurst ? wheelBurst.zoom : startZoom;
      const basePanLon = wheelBurst ? wheelBurst.panLon : isFinite(cfg.panLon) ? cfg.panLon : 0;
      const basePanLat = wheelBurst ? wheelBurst.panLat : isFinite(cfg.panLat) ? cfg.panLat : 0;

      const factor = evt.deltaY < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR;
      const nextZoom = Number(clamp(baseZoom * factor, MIN_ZOOM, MAX_ZOOM).toFixed(3));
      if (Math.abs(nextZoom - baseZoom) < 1e-4) return;

      // Zoom-to-cursor: desloca suavemente o centro na direção do ponto sob o cursor
      let nextPanLon = basePanLon;
      let nextPanLat = basePanLat;
      const r = mr.rect;
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      if (mr.pr && typeof mr.pr.inv === 'function') {
        const cursorGeo = mr.pr.inv(sheetPt);
        const centerGeo = mr.pr.inv([cx, cy]);
        if (
          cursorGeo && centerGeo &&
          isFinite(cursorGeo[0]) && isFinite(cursorGeo[1]) &&
          isFinite(centerGeo[0]) && isFinite(centerGeo[1])
        ) {
          const stepRatio = 1 - baseZoom / nextZoom;
          const scaleComp = startZoom / baseZoom;
          nextPanLon = clamp(basePanLon + (cursorGeo[0] - centerGeo[0]) * stepRatio * scaleComp, -120, 120);
          nextPanLat = clamp(basePanLat + (cursorGeo[1] - centerGeo[1]) * stepRatio * scaleComp, -60, 60);
        }
      }

      const anchorX = wheelBurst ? wheelBurst.anchorX : sheetPt[0];
      const anchorY = wheelBurst ? wheelBurst.anchorY : sheetPt[1];
      wheelBurst = {
        startZoom,
        panLon: nextPanLon,
        panLat: nextPanLat,
        zoom: nextZoom,
        anchorX,
        anchorY,
      };

      if (wheelRafId === null) {
        wheelRafId = raf(() => {
          wheelRafId = null;
          if (destroyed || !wheelBurst) return;
          const panLayer = getPanLayer();
          if (panLayer && wheelBurst.startZoom > 0) {
            const relScale = wheelBurst.zoom / wheelBurst.startZoom;
            const ax = wheelBurst.anchorX;
            const ay = wheelBurst.anchorY;
            panLayer.setAttribute(
              'transform',
              `translate(${ax.toFixed(1)},${ay.toFixed(1)}) scale(${relScale.toFixed(4)}) translate(${(-ax).toFixed(1)},${(-ay).toFixed(1)})`
            );
            onPanZoomPreview(wheelBurst.panLon, wheelBurst.panLat, wheelBurst.zoom, {
              isZoom: true,
              gpuOnly: true,
            });
          } else {
            onPanZoomPreview(wheelBurst.panLon, wheelBurst.panLat, wheelBurst.zoom, { isZoom: true });
          }
        });
      }

      if (wheelCommitTimer !== null) clearTimeout(wheelCommitTimer);
      wheelCommitTimer = setTimeout(() => {
        wheelCommitTimer = null;
        if (destroyed || !wheelBurst) return;
        const finalState = wheelBurst;
        wheelBurst = null;
        clearPanLayerTransform();
        onPanZoomCommit(finalState.panLon, finalState.panLat, finalState.zoom, { isZoom: true });
      }, WHEEL_COMMIT_DELAY_MS);
    }

    /* ==================== CLIQUES (SELECT / PICK / MEASURE / ANNOTATE) & DBLCLICK ==================== */

    function handleClick(evt) {
      if (destroyed) return;
      const isShiftSelect = activeTool === 'pan' && evt.shiftKey;
      if (activeTool === 'pan' && !isShiftSelect) return;

      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.rect || !mr.pr || typeof mr.pr.inv !== 'function') return;

      const sheetPt = eventToSheetCoords(evt);
      if (!sheetPt || !isInsideRect(sheetPt[0], sheetPt[1], mr.rect)) return;

      const geoPt = mr.pr.inv(sheetPt);
      if (!geoPt || !isFinite(geoPt[0]) || !isFinite(geoPt[1])) return;
      const [lon, lat] = geoPt;

      if (activeTool === 'select' || isShiftSelect) {
        onSelectTerritory(lon, lat);
      } else if (activeTool === 'pick') {
        onPickPoint(lon, lat);
      } else if (activeTool === 'measure') {
        const last = measurePoints[measurePoints.length - 1];
        if (last && Math.hypot(last[0] - lon, last[1] - lat) < 1e-6) return;
        measurePoints.push([lon, lat]);
        renderMeasureOverlay();
        updateMeasureHUD();
      } else if (activeTool === 'annotate') {
        onAddAnnotation(lon, lat, evt.clientX, evt.clientY);
      }
    }

    function handleContextMenu(evt) {
      if (destroyed || activeTool !== 'measure' || measurePoints.length === 0) return;
      evt.preventDefault();
      undoMeasurePoint();
    }

    function handleDblClick(evt) {
      if (destroyed || activeTool !== 'pan') return;
      const meta = getSheetMeta();
      const mr = meta && meta.mainResult;
      if (!mr || !mr.rect) return;

      const sheetPt = eventToSheetCoords(evt);
      if (!sheetPt || !isInsideRect(sheetPt[0], sheetPt[1], mr.rect)) return;

      cancelWheelBurst(false);
      onResetView();
    }

    /* ==================== ARRASTAR & SOLTAR ARQUIVOS (WORKSPACE) ==================== */

    function hasFileTransfer(evt) {
      const dt = evt && evt.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (let i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') return true;
        }
      }
      return Boolean(dt.files && dt.files.length > 0);
    }

    function handleDragEnter(evt) {
      if (destroyed || !hasFileTransfer(evt)) return;
      evt.preventDefault();
      dragDepth++;
      if (dropOverlayEl) dropOverlayEl.hidden = false;
    }

    function handleDragOver(evt) {
      if (destroyed || !hasFileTransfer(evt)) return;
      evt.preventDefault();
      if (evt.dataTransfer) evt.dataTransfer.dropEffect = 'copy';
      if (dropOverlayEl) dropOverlayEl.hidden = false;
    }

    function handleDragLeave(evt) {
      if (destroyed || dragDepth === 0) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 && dropOverlayEl) {
        dropOverlayEl.hidden = true;
      }
    }

    function handleDrop(evt) {
      if (destroyed) return;
      const hadFiles = hasFileTransfer(evt);
      dragDepth = 0;
      if (dropOverlayEl) dropOverlayEl.hidden = true;
      if (!hadFiles) return;

      evt.preventDefault();
      if (evt.dataTransfer && evt.dataTransfer.files && evt.dataTransfer.files.length > 0) {
        onDropFiles(evt.dataTransfer.files);
      }
    }

    /* ==================== REGISTRO E LIMPEZA DE EVENTOS ==================== */

    if (svgEl) {
      svgEl.addEventListener('mousemove', handleMouseMove);
      svgEl.addEventListener('pointerdown', handlePointerDown);
      svgEl.addEventListener('pointermove', handlePointerMove);
      svgEl.addEventListener('pointerup', finishPan);
      svgEl.addEventListener('pointercancel', finishPan);
      svgEl.addEventListener('wheel', handleWheel, { passive: false });
      svgEl.addEventListener('click', handleClick);
      svgEl.addEventListener('dblclick', handleDblClick);
      svgEl.addEventListener('contextmenu', handleContextMenu);
    }

    if (workspaceEl) {
      workspaceEl.addEventListener('dragenter', handleDragEnter);
      workspaceEl.addEventListener('dragover', handleDragOver);
      workspaceEl.addEventListener('dragleave', handleDragLeave);
      workspaceEl.addEventListener('drop', handleDrop);
    }

    applyViewportToolClass(activeTool);

    function destroy() {
      if (destroyed) return;
      destroyed = true;

      if (panRafId !== null) {
        caf(panRafId);
        panRafId = null;
      }
      cancelWheelBurst(false);
      clearMeasure();

      if (svgEl) {
        svgEl.removeEventListener('mousemove', handleMouseMove);
        svgEl.removeEventListener('pointerdown', handlePointerDown);
        svgEl.removeEventListener('pointermove', handlePointerMove);
        svgEl.removeEventListener('pointerup', finishPan);
        svgEl.removeEventListener('pointercancel', finishPan);
        svgEl.removeEventListener('wheel', handleWheel);
        svgEl.removeEventListener('click', handleClick);
        svgEl.removeEventListener('dblclick', handleDblClick);
        svgEl.removeEventListener('contextmenu', handleContextMenu);
      }

      if (workspaceEl) {
        workspaceEl.removeEventListener('dragenter', handleDragEnter);
        workspaceEl.removeEventListener('dragover', handleDragOver);
        workspaceEl.removeEventListener('dragleave', handleDragLeave);
        workspaceEl.removeEventListener('drop', handleDrop);
      }
    }

    return {
      setTool,
      getTool,
      clearMeasure,
      undoMeasurePoint,
      getMeasurePoints: () => measurePoints.slice(),
      renderMeasureOverlay,
      destroy,
    };
  }

  return {
    createStageController,
  };
});
