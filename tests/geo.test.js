'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const capitals = require('../data/brazil-capitals.js');
const projections = require('../js/projections.js');
const geo = require('../js/geo.js');
const geoWorker = require('../js/geo-worker.js');

/* ==========================================================================
   1. Capitals Dataset (data/brazil-capitals.js)
   ========================================================================== */

describe('data/brazil-capitals.js — Brazilian State Capitals Dataset', () => {
  it('contains all 27 UFs with unique ufSigla, ufId, and munId', () => {
    assert.ok(Array.isArray(capitals), 'capitals should be an Array');
    assert.equal(capitals.length, 27, 'Brazil must have exactly 27 UFs (26 states + DF)');

    const siglas = new Set();
    const ufIds = new Set();
    const munIds = new Set();

    for (const c of capitals) {
      assert.equal(typeof c.ufId, 'number');
      assert.equal(typeof c.ufSigla, 'string');
      assert.match(c.ufSigla, /^[A-Z]{2}$/);
      assert.equal(typeof c.ufNome, 'string');
      assert.ok(c.ufNome.length > 0);
      assert.equal(typeof c.capital, 'string');
      assert.ok(c.capital.length > 0);
      assert.equal(String(c.munId).length, 7, `munId for ${c.ufSigla} must have 7 digits`);
      assert.ok(['N', 'NE', 'CO', 'SE', 'S'].includes(c.regiaoSigla));

      siglas.add(c.ufSigla);
      ufIds.add(c.ufId);
      munIds.add(c.munId);
    }

    assert.equal(siglas.size, 27, 'all ufSigla values must be unique');
    assert.equal(ufIds.size, 27, 'all ufId values must be unique');
    assert.equal(munIds.size, 27, 'all munId values must be unique');
  });

  it('has valid Brazilian geographic lat/lon and center coordinates', () => {
    for (const c of capitals) {
      assert.ok(
        c.lat >= -35 && c.lat <= 6,
        `${c.capital} (${c.ufSigla}) lat ${c.lat} out of Brazil bounds [-35, 6]`
      );
      assert.ok(
        c.lon >= -75 && c.lon <= -32,
        `${c.capital} (${c.ufSigla}) lon ${c.lon} out of Brazil bounds [-75, -32]`
      );
      assert.ok(
        c.centerLat >= -35 && c.centerLat <= 6,
        `${c.ufSigla} centerLat ${c.centerLat} out of Brazil bounds [-35, 6]`
      );
      assert.ok(
        c.centerLon >= -75 && c.centerLon <= -32,
        `${c.ufSigla} centerLon ${c.centerLon} out of Brazil bounds [-75, -32]`
      );
    }
  });
});

/* ==========================================================================
   2. Projections Engine (js/projections.js)
   ========================================================================== */

describe('js/projections.js — SIRGAS 2000 / GRS80 Projections', () => {
  const BRAZIL_CITIES = [
    { name: 'Ouro Preto – MG', lon: -43.5035, lat: -20.3855, zone: 23, hemi: 'S', epsg: 31983, cm: -45 },
    { name: 'Manaus – AM', lon: -60.0217, lat: -3.1190, zone: 20, hemi: 'S', epsg: 31980, cm: -63 },
    { name: 'Boa Vista – RR', lon: -60.6758, lat: 2.8235, zone: 20, hemi: 'N', epsg: 31974, cm: -63 },
    { name: 'Recife – PE', lon: -34.8770, lat: -8.0476, zone: 25, hemi: 'S', epsg: 31985, cm: -33 },
    { name: 'Rio Branco – AC', lon: -67.8249, lat: -9.9754, zone: 19, hemi: 'S', epsg: 31979, cm: -69 },
    { name: 'Macapá – AP', lon: -51.0694, lat: 0.0349, zone: 22, hemi: 'N', epsg: 31976, cm: -51 },
  ];

  it('exposes official GRS80 / SIRGAS 2000 ellipsoid parameters', () => {
    assert.equal(projections.GRS80.a, 6378137.0);
    assert.ok(Math.abs(projections.GRS80.f - 1 / 298.257222101) < 1e-15);
    assert.ok(projections.GRS80.e2 > 0.00669 && projections.GRS80.e2 < 0.0067);
  });

  it('performs UTM forward/inverse roundtrip across 6 diverse Brazilian locations with < 0.001 m error', () => {
    for (const city of BRAZIL_CITIES) {
      const zInfo = projections.utmZoneFromLonLat(city.lon, city.lat);
      assert.equal(zInfo.zone, city.zone, `${city.name} zone mismatch`);
      assert.equal(zInfo.hemi, city.hemi, `${city.name} hemisphere mismatch`);
      assert.equal(zInfo.epsg, city.epsg, `${city.name} EPSG mismatch`);
      assert.equal(zInfo.centralMeridian, city.cm, `${city.name} central meridian mismatch`);

      const utm = projections.lonLatToUTM(city.lon, city.lat);
      assert.equal(utm.zone, city.zone);
      assert.equal(utm.hemi, city.hemi);
      assert.equal(utm.epsg, city.epsg);
      assert.ok(
        utm.easting >= 100000 && utm.easting <= 900000,
        `${city.name} Easting ${utm.easting} outside [100000, 900000]`
      );
      assert.ok(
        utm.northing >= 0 && utm.northing <= 10000000,
        `${city.name} Northing ${utm.northing} outside [0, 10000000]`
      );
      assert.ok(
        utm.scaleFactorK >= 0.9996 && utm.scaleFactorK < 1.002,
        `${city.name} unexpected scaleFactorK=${utm.scaleFactorK}`
      );
      // All 6 cities are off their central meridian and off exact Equator => non-zero convergence
      assert.ok(
        Math.abs(utm.convergenceDeg) > 0,
        `${city.name} convergence should be non-zero away from central meridian`
      );

      // Inverse roundtrip check
      const [lonBack, latBack] = projections.utmToLonLat(utm.easting, utm.northing, utm.zone, utm.hemi);
      const dLon = Math.abs(lonBack - city.lon);
      const dLat = Math.abs(latBack - city.lat);
      assert.ok(dLon < 1e-8, `${city.name} lon roundtrip error ${dLon} >= 1e-8°`);
      assert.ok(dLat < 1e-8, `${city.name} lat roundtrip error ${dLat} >= 1e-8°`);

      // Metric roundtrip accuracy < 0.001 m (1 mm)
      const reUtm = projections.lonLatToUTM(lonBack, latBack, utm.zone, utm.hemi);
      const metricErr = Math.hypot(reUtm.easting - utm.easting, reUtm.northing - utm.northing);
      assert.ok(metricErr < 0.001, `${city.name} UTM metric roundtrip error ${metricErr} m >= 0.001 m`);
    }
  });

  it('maintains UTM Equator crossing continuity around Macapá when hemisphere is forced', () => {
    const north = projections.lonLatToUTM(-51.0694, 0.0349, 22, 'S');
    const south = projections.lonLatToUTM(-51.0694, -0.0349, 22, 'S');

    // Continuous across Equator (no 10,000,000 m jump): ~7.72 km apart
    const deltaN = north.northing - south.northing;
    assert.ok(deltaN > 7500 && deltaN < 8000, `Expected ~7720 m across Equator, got ${deltaN}`);

    const [lonN, latN] = projections.utmToLonLat(north.easting, north.northing, 22, 'S');
    const [lonS, latS] = projections.utmToLonLat(south.easting, south.northing, 22, 'S');
    assert.ok(Math.abs(lonN - -51.0694) < 1e-8 && Math.abs(latN - 0.0349) < 1e-8);
    assert.ok(Math.abs(lonS - -51.0694) < 1e-8 && Math.abs(latS - -0.0349) < 1e-8);
  });

  it('performs Albers Equal-Area Conic roundtrip with < 1e-6° error across Brazil', () => {
    const testPoints = [
      ...BRAZIL_CITIES.map((c) => [c.lon, c.lat, c.name]),
      [-51.0694, 0.0, 'Equator at Macapá'],
      [-53.368, -33.751, 'Chuí – RS'],
      [-51.835, 3.843, 'Oiapoque – AP'],
    ];

    for (const [lon, lat, label] of testPoints) {
      const [x, y] = projections.albersForward(lon, lat);
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Albers forward NaN for ${label}`);
      const [lonBack, latBack] = projections.albersInverse(x, y);
      assert.ok(Math.abs(lonBack - lon) < 1e-6, `Albers lon error for ${label}: ${Math.abs(lonBack - lon)}`);
      assert.ok(Math.abs(latBack - lat) < 1e-6, `Albers lat error for ${label}: ${Math.abs(latBack - lat)}`);
    }

    // Also test cylindrical limit (phi1 = -phi2)
    const cylParams = { phi1: -10, phi2: 10, phi0: 0, lam0: -54, falseE: 0, falseN: 0 };
    const [cx, cy] = projections.albersForward(-47.88, -15.79, cylParams);
    const [clon, clat] = projections.albersInverse(cx, cy, cylParams);
    assert.ok(Math.abs(clon - -47.88) < 1e-6 && Math.abs(clat - -15.79) < 1e-6);
  });

  it('performs IBGE Polyconic (EPSG:5880) roundtrip with < 1e-6° error including exact Equator (lat = 0)', () => {
    const testPoints = [
      ...BRAZIL_CITIES.map((c) => [c.lon, c.lat, c.name]),
      [-54.0, 0.0, 'Origin on Equator'],
      [-51.0694, 0.0, 'Exact Equator (Macapá lon)'],
      [-60.0, 0.0, 'Exact Equator (Amazonas)'],
      [-53.368, -33.751, 'Chuí – RS'],
      [-51.835, 3.843, 'Oiapoque – AP'],
    ];

    // Exact origin check: (-54, 0) -> [falseE=5000000, falseN=10000000]
    const [ox, oy] = projections.polyconicForward(-54, 0);
    assert.equal(ox, 5000000);
    assert.equal(oy, 10000000);

    for (const [lon, lat, label] of testPoints) {
      const [x, y] = projections.polyconicForward(lon, lat);
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Polyconic forward NaN for ${label}`);
      const [lonBack, latBack] = projections.polyconicInverse(x, y);
      assert.ok(
        Math.abs(lonBack - lon) < 1e-6,
        `Polyconic lon error for ${label}: ${Math.abs(lonBack - lon)}`
      );
      assert.ok(
        Math.abs(latBack - lat) < 1e-6,
        `Polyconic lat error for ${label}: ${Math.abs(latBack - lat)}`
      );
    }
  });

  it('creates valid map projections for all 4 built-in CRS including fixedScaleDenom = 250000 and proj/inv roundtrip', () => {
    const bbox = [-44.0, -20.8, -43.0, -19.9]; // Ouro Preto region
    const rect = { x: 40, y: 60, w: 800, h: 600 };
    const projIds = ['geo-sirgas', 'utm-sirgas', 'albers-ibge', 'polyconic-ibge'];

    const sampleGeoPts = [
      [-43.5, -20.35],
      [-43.75, -20.55],
      [-43.25, -20.15],
    ];

    for (const projectionId of projIds) {
      // Auto-fitted projection
      const pr = projections.createMapProjection(bbox, rect, { projectionId });
      assert.equal(pr.projectionId, projectionId);
      assert.ok(pr.nominalScaleDenom > 0);
      assert.ok(pr.mPerPx > 0 && pr.kmPerPx > 0);
      assert.ok(pr.extent.lonMax > pr.extent.lonMin);
      assert.ok(pr.extent.latMax > pr.extent.latMin);

      for (const pt of sampleGeoPts) {
        const px = pr.proj(pt);
        assert.ok(
          px[0] >= rect.x && px[0] <= rect.x + rect.w,
          `${projectionId}: projected X=${px[0]} outside viewport`
        );
        assert.ok(
          px[1] >= rect.y && px[1] <= rect.y + rect.h,
          `${projectionId}: projected Y=${px[1]} outside viewport`
        );
        const back = pr.inv(px);
        assert.ok(
          Math.abs(back[0] - pt[0]) < 1e-5 && Math.abs(back[1] - pt[1]) < 1e-5,
          `${projectionId}: proj/inv roundtrip failed`
        );
      }

      // Fixed scale 1:250,000 verification (within 1%)
      const prFixed = projections.createMapProjection(bbox, rect, {
        projectionId,
        fixedScaleDenom: 250000,
      });
      const relErr = Math.abs(prFixed.nominalScaleDenom - 250000) / 250000;
      assert.ok(
        relErr < 0.01,
        `${projectionId}: fixedScaleDenom=250000 produced nominalScaleDenom=${prFixed.nominalScaleDenom} (relErr=${relErr})`
      );
    }

    // Verify geo.createProjection delegates identically
    const delegated = geo.createProjection(bbox, rect, { projectionId: 'utm-sirgas' });
    assert.equal(delegated.projectionId, 'utm-sirgas');
    assert.equal(delegated.epsg, 31983);
  });

  it('lists all 4 built-in projections and validates registration API', () => {
    const list = projections.listProjections();
    const ids = list.map((p) => p.id);
    assert.ok(ids.includes('geo-sirgas'));
    assert.ok(ids.includes('utm-sirgas'));
    assert.ok(ids.includes('albers-ibge'));
    assert.ok(ids.includes('polyconic-ibge'));
    assert.throws(() => projections.registerProjection({}), /id/);
  });
});

/* ==========================================================================
   3. Polylabel, Simplification, Geodesic Metrics, SmartBBox & Spatial Tools
   ========================================================================== */

describe('js/geo.js — Polylabel, Simplification, Geodesy & Spatial Algorithms', () => {
  it('places Polylabel visualCenter strictly inside a concave C-shaped polygon (where bbox centroid is outside)', () => {
    // C-shape opening to the east: bbox center (-43.5, -20.5) falls in the concave cutout
    const cOuter = [
      [-44.0, -21.0],
      [-43.0, -21.0],
      [-43.0, -20.8],
      [-43.8, -20.8],
      [-43.8, -20.2],
      [-43.0, -20.2],
      [-43.0, -20.0],
      [-44.0, -20.0],
      [-44.0, -21.0],
    ];
    const rings = [cOuter];
    const bboxCentroid = [-43.5, -20.5];

    assert.equal(
      geo.pointInPolygon(bboxCentroid, rings),
      false,
      'bbox centroid of C-shaped polygon must lie outside the polygon'
    );

    const polyGeo = { type: 'Polygon', coordinates: rings };
    const center = geo.visualCenter(polyGeo);
    assert.equal(
      geo.pointInPolygon(center, rings),
      true,
      `Polylabel visualCenter [${center}] must be strictly inside C-shaped polygon`
    );
    assert.ok(geo.signedDistToPolygon(center, rings) > 0, 'signed distance must be positive');
  });

  it('places Polylabel visualCenter strictly inside a square donut polygon (inside shell, outside hole)', () => {
    const outer = [
      [-45.0, -20.0],
      [-44.0, -20.0],
      [-44.0, -19.0],
      [-45.0, -19.0],
      [-45.0, -20.0],
    ];
    const hole = [
      [-44.7, -19.7],
      [-44.3, -19.7],
      [-44.3, -19.3],
      [-44.7, -19.3],
      [-44.7, -19.7],
    ];
    const donutRings = [outer, hole];

    // Confirm center of square falls inside the hole (i.e., outside the polygon)
    assert.equal(geo.pointInPolygon([-44.5, -19.5], donutRings), false);

    const donutGeo = { type: 'Polygon', coordinates: donutRings };
    const center = geo.visualCenter(donutGeo);
    assert.equal(
      geo.pointInPolygon(center, donutRings),
      true,
      `Polylabel visualCenter [${center}] must lie strictly inside shell and outside hole`
    );
    assert.ok(geo.signedDistToPolygon(center, donutRings) > 0.05);
  });

  it('simplifies high-vertex collinear rings cleanly via Douglas-Peucker and geoToPath', () => {
    // Build a 100-vertex square (25 collinear vertices per edge)
    const ring = [];
    const steps = 25;
    for (let i = 0; i < steps; i++) ring.push([i / steps, 0]);
    for (let i = 0; i < steps; i++) ring.push([1, i / steps]);
    for (let i = 0; i < steps; i++) ring.push([1 - i / steps, 1]);
    for (let i = 0; i < steps; i++) ring.push([0, 1 - i / steps]);
    ring.push([0, 0]);
    assert.equal(ring.length, 101);

    const screenPts = ring.map(([x, y]) => [x * 200, y * 200]);
    const simplified = geo.simplifyProjectedPoints(screenPts, 0.5, true);
    assert.equal(simplified.length, 4, `Expected 4 corner vertices, got ${simplified.length}`);

    const polyGeo = { type: 'Polygon', coordinates: [ring] };
    const d = geo.geoToPath(polyGeo, ([x, y]) => [x * 200, y * 200], 2, 0.5);
    assert.match(d, /^M[\d.-]+ [\d.-]+(L[\d.-]+ [\d.-]+)+Z$/, 'geoToPath must produce valid M...L...Z path');

    const lineCmds = (d.match(/L/g) || []).length;
    assert.ok(lineCmds <= 5, `Expected dramatically fewer L segments than 100, got ${lineCmds}`);
    assert.equal(lineCmds, 3, 'Simplified square path should have exactly 3 L commands (4 corners)');

    // Open polyline test
    const openLine = [];
    for (let i = 0; i <= 40; i++) openLine.push([i * 5, 10]);
    const simpOpen = geo.simplifyProjectedPoints(openLine, 0.2, false);
    assert.equal(simpOpen.length, 2);
  });

  it('computes accurate geodesic distance, azimuth, and area (Brasília -> Rio de Janeiro)', () => {
    const brasilia = [-47.8825, -15.7942];
    const rio = [-43.1729, -22.9068];

    const distKm = geo.haversineKm(brasilia, rio);
    assert.ok(
      distKm >= 920 && distKm <= 945,
      `Brasília–Rio distance ${distKm.toFixed(2)} km expected in [920, 945]`
    );

    const az = geo.geodesicAzimuthDeg(brasilia, rio);
    assert.ok(
      az >= 140 && az <= 155,
      `Brasília–Rio azimuth ${az.toFixed(2)}° expected in [140°, 155°]`
    );

    // Cardinal azimuth checks
    assert.ok(Math.abs(geo.geodesicAzimuthDeg([-50, -10], [-50, -5]) - 0) < 1e-6);
    assert.ok(Math.abs(geo.geodesicAzimuthDeg([-50, 0], [-45, 0]) - 90) < 1e-6);
    assert.ok(Math.abs(geo.geodesicAzimuthDeg([-50, -10], [-50, -15]) - 180) < 1e-6);
    assert.ok(Math.abs(geo.geodesicAzimuthDeg([-50, 0], [-55, 0]) - 270) < 1e-6);

    // Geodesic area & perimeter on a 1° x 1° equatorial cell (~12,300 km², ~444 km perimeter)
    const sqRing = [
      [-50, 0],
      [-49, 0],
      [-49, 1],
      [-50, 1],
      [-50, 0],
    ];
    const holeRing = [
      [-49.75, 0.25],
      [-49.25, 0.25],
      [-49.25, 0.75],
      [-49.75, 0.75],
      [-49.75, 0.25],
    ];

    const solidMetrics = geo.geodesicMetrics({ type: 'Polygon', coordinates: [sqRing] });
    assert.ok(solidMetrics.areaKm2 > 12000 && solidMetrics.areaKm2 < 12500);
    assert.ok(solidMetrics.perimeterKm > 440 && solidMetrics.perimeterKm < 450);

    const holedMetrics = geo.geodesicMetrics({ type: 'Polygon', coordinates: [sqRing, holeRing] });
    const holeArea = geo.ringGeodesicAreaKm2(holeRing);
    assert.ok(Math.abs(holedMetrics.areaKm2 - (solidMetrics.areaKm2 - holeArea)) < 1e-6);
  });

  it('filters distant tiny oceanic islands in smartBBox (Vitória + Trindade-like MultiPolygon)', () => {
    // Mainland Vitória-like polygon (~0.3° x 0.3°) + tiny island 10° east (~0.02° x 0.02°)
    const mainland = [
      [-40.5, -20.5],
      [-40.2, -20.5],
      [-40.2, -20.2],
      [-40.5, -20.2],
      [-40.5, -20.5],
    ];
    const distantIsland = [
      [-30.33, -20.52],
      [-30.31, -20.52],
      [-30.31, -20.50],
      [-30.33, -20.50],
      [-30.33, -20.52],
    ];
    const vitoriaLike = {
      type: 'MultiPolygon',
      coordinates: [[mainland], [distantIsland]],
    };

    const raw = geo.rawBBox(vitoriaLike);
    const smart = geo.smartBBox(vitoriaLike);

    assert.ok(raw[2] > -31, 'rawBBox must include the distant oceanic island');
    assert.deepEqual(smart, [-40.5, -20.5, -40.2, -20.2], 'smartBBox must ignore the distant tiny island');
  });

  it('detects ocean in coastal viewports and returns false for fully inland viewports', () => {
    const landFeature = {
      type: 'Feature',
      properties: { name: 'Continent' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-46, -24],
            [-42, -24],
            [-42, -18],
            [-46, -18],
            [-46, -24],
          ],
        ],
      },
    };
    const rect = { x: 0, y: 0, w: 400, h: 400 };

    // Coastal viewport spanning [-44, -22] to [-40, -20] (eastern half is ocean!)
    const coastalProj = geo.createProjection([-44, -22, -40, -20], rect, { margin: 0 });
    assert.equal(geo.detectOceanInViewport(coastalProj, [landFeature], rect), true);

    // Fully inland viewport well inside [-46..-42, -24..-18]
    const inlandProj = geo.createProjection([-45, -22, -43, -20], rect, { margin: 0 });
    assert.equal(geo.detectOceanInViewport(inlandProj, [landFeature], rect), false);
  });

  it('wraps labels cleanly into 1, 2, or 3 balanced lines', () => {
    assert.deepEqual(geo.wrapLabelText('', 14), []);
    assert.deepEqual(geo.wrapLabelText('Ouro Preto', 14), ['Ouro Preto']);
    assert.deepEqual(geo.wrapLabelText('Paranapiacaba', 8), ['Paranapiacaba']);

    const twoLines = geo.wrapLabelText('São José dos Campos', 14);
    assert.equal(twoLines.length, 2);
    assert.equal(twoLines.join(' '), 'São José dos Campos');

    const threeLines = geo.wrapLabelText('São Sebastião do Paraíso de Minas Gerais', 14);
    assert.equal(threeLines.length, 3);
    assert.equal(threeLines.join(' '), 'São Sebastião do Paraíso de Minas Gerais');
  });

  it('places labels without collision and falls back radially with leader lines', () => {
    const bounds = { x: 0, y: 0, w: 300, h: 200 };
    const placer = geo.createLabelPlacer([{ x: 0, y: 0, w: 40, h: 40 }], bounds);

    // Out-of-bounds box collides
    assert.equal(placer.collides({ x0: -5, y0: 50, x1: 20, y1: 70 }), true);
    // Overlapping blocked rect collides
    assert.equal(placer.collides({ x0: 20, y0: 20, x1: 50, y1: 50 }), true);

    // Direct placement at center succeeds without leader
    const first = placer.tryPlaceSmart(150, 100, ['Ouro Preto'], 10);
    assert.ok(first !== null);
    assert.equal(first.usedLeader, false);
    assert.equal(first.x, 150);
    assert.equal(first.y, 100);

    // Exact same spot fails direct tryPlaceAt
    assert.equal(placer.tryPlaceAt(150, 100, ['Mariana'], 10), null);

    // Smart placement at same anchor finds free radial slot and enables leader line
    const second = placer.tryPlaceSmart(150, 100, ['Mariana'], 10, {
      maxRadius: 80,
      leaderThreshold: 10,
    });
    assert.ok(second !== null, 'tryPlaceSmart should relocate label radially');
    assert.equal(second.usedLeader, true);
    assert.equal(second.anchorX, 150);
    assert.equal(second.anchorY, 100);
    assert.ok(Math.hypot(second.x - 150, second.y - 100) >= 10);
  });

  it('formats and parses DMS, DD, and UTM coordinates accurately', () => {
    // Formatters
    assert.equal(geo.formatDMS(-20.3855, 'lat', true), '20°23′08″S');
    assert.equal(geo.formatDMS(-20.3855, 'lat', false), '20°23′S');
    assert.equal(geo.formatDMS(-43.5, 'lon', true), '43°30′W');
    assert.equal(geo.formatDMS(0, 'lat', true), '0°00′');

    assert.equal(geo.formatDD(-20.3855, 'lat', 3), '20.386°S');
    assert.equal(geo.formatDD(-43.5035, 'lon', 2), '43.50°W');
    assert.equal(geo.formatDD(-20.385, null, 3), '-20.385°');

    assert.equal(geo.formatUTMCoord(650000, 'E', 'pt'), '650.000 m E');
    assert.equal(geo.formatUTMCoord(650000, 'E', 'en'), '650,000 m E');
    assert.equal(geo.formatUTMCoord(650000, 'E', { lang: 'pt', compact: true }), '650 km E');
    assert.equal(geo.formatUTMCoord(7744500, 'N', { lang: 'pt', compact: true }), '7.744,5 km N');

    assert.ok(geo.graticuleStep(4, 4) === 1);
    assert.ok(geo.metricGridStep(40000, 4) === 10000);
    assert.equal(geo.niceRound(23), 25);

    // Single coordinate parser
    assert.ok(Math.abs(geo.parseCoordinateSingle('-20.3855') - -20.3855) < 1e-6);
    assert.ok(Math.abs(geo.parseCoordinateSingle('-20,3855') - -20.3855) < 1e-6);
    assert.ok(Math.abs(geo.parseCoordinateSingle("20°23'08\"S") - -(20 + 23 / 60 + 8 / 3600)) < 1e-6);
    assert.ok(Math.abs(geo.parseCoordinateSingle("43°30'12\"O") - -(43 + 30 / 60 + 12 / 3600)) < 1e-6);

    // Pair parser: DD
    const dd = geo.parseCoordinatePair('-20.3855, -43.5035');
    assert.ok(dd);
    assert.equal(dd.format, 'dd');
    assert.ok(Math.abs(dd.lat - -20.3855) < 1e-6);
    assert.ok(Math.abs(dd.lon - -43.5035) < 1e-6);

    // Pair parser: DMS (standard & lon-first with explicit hemisphere)
    const dms = geo.parseCoordinatePair("20°23'08\"S 43°30'12\"W");
    assert.ok(dms);
    assert.equal(dms.format, 'dms');
    assert.ok(Math.abs(dms.lat - -20.385555) < 1e-4);
    assert.ok(Math.abs(dms.lon - -43.503333) < 1e-4);

    const dmsSwapped = geo.parseCoordinatePair("43°30'12\"W 20°23'08\"S");
    assert.ok(dmsSwapped);
    assert.ok(Math.abs(dmsSwapped.lat - dms.lat) < 1e-6);
    assert.ok(Math.abs(dmsSwapped.lon - dms.lon) < 1e-6);

    // Pair parser: UTM (exact Ouro Preto UTM coordinates)
    const opUtm = projections.lonLatToUTM(-43.5035, -20.3855);
    const utmStr = `${opUtm.easting.toFixed(2)} ${opUtm.northing.toFixed(2)} 23S`;
    const parsedUtm = geo.parseCoordinatePair(utmStr);
    assert.ok(parsedUtm);
    assert.equal(parsedUtm.format, 'utm');
    assert.equal(parsedUtm.utm.zone, 23);
    assert.equal(parsedUtm.utm.hemi, 'S');
    assert.ok(Math.abs(parsedUtm.lon - -43.5035) < 1e-5);
    assert.ok(Math.abs(parsedUtm.lat - -20.3855) < 1e-5);

    // Pair parser: UTM with MGRS band & reversed N/E tags (comma-separated per documented syntax)
    const parsedTagged = geo.parseCoordinatePair(
      `${opUtm.northing.toFixed(1)}m N, ${opUtm.easting.toFixed(1)}m E, 23K`
    );
    assert.ok(parsedTagged);
    assert.equal(parsedTagged.format, 'utm');
    assert.equal(parsedTagged.utm.hemi, 'S');
    assert.ok(Math.abs(parsedTagged.lon - -43.5035) < 1e-4);
    assert.ok(Math.abs(parsedTagged.lat - -20.3855) < 1e-4);

    // Pair parser: UTM with leading MGRS band ("23K E N")
    const parsedMgrs = geo.parseCoordinatePair(
      `23K ${opUtm.easting.toFixed(1)} ${opUtm.northing.toFixed(1)}`
    );
    assert.ok(parsedMgrs);
    assert.equal(parsedMgrs.format, 'utm');
    assert.equal(parsedMgrs.utm.zone, 23);
    assert.equal(parsedMgrs.utm.hemi, 'S');
    assert.ok(Math.abs(parsedMgrs.lon - -43.5035) < 1e-4);

    assert.equal(geo.parseCoordinatePair('not a coord'), null);
  });
});

/* ==========================================================================
   4. Geo Worker Synchronous Fallback in Node.js (js/geo-worker.js)
   ========================================================================== */

describe('js/geo-worker.js — Topology Analysis Fallback in Node.js', () => {
  const makeSquareFeature = (codarea, x0, y0, x1, y1) => ({
    type: 'Feature',
    properties: { codarea },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ],
      ],
    },
  });

  it('detects direct neighbors and computes visual centers via synchronous Node.js fallback', async () => {
    assert.equal(geoWorker.isWorkerSupported(), false, 'Web Worker should be unsupported in Node.js');

    const study = makeSquareFeature('3146107', -44.0, -21.0, -43.0, -20.0);
    const touchingEast = makeSquareFeature('3140001', -43.0, -21.0, -42.0, -20.0);
    const touchingNorth = makeSquareFeature('3131901', -44.0, -20.0, -43.0, -19.0);
    const distant = makeSquareFeature('3106200', -47.0, -18.0, -46.0, -17.0);

    const allFeats = [study, touchingEast, touchingNorth, distant];
    const res = await geoWorker.analyzeBundleTopology([study], allFeats);

    assert.deepEqual(res.directNeighborIds.sort(), ['3131901', '3140001']);
    assert.ok(!res.directNeighborIds.includes('3146107'), 'study area must not be listed as neighbor');
    assert.ok(!res.directNeighborIds.includes('3106200'), 'distant polygon must not be listed as neighbor');

    // Centers must lie strictly inside their polygons
    assert.equal(geo.pointInPolygon(res.studyCenters['3146107'], study.geometry.coordinates), true);
    assert.equal(geo.pointInPolygon(res.neighborCenters['3140001'], touchingEast.geometry.coordinates), true);
    assert.equal(geo.pointInPolygon(res.neighborCenters['3131901'], touchingNorth.geometry.coordinates), true);
    assert.equal(res.neighborCenters['3106200'], undefined);

    // Empty input & terminate safety
    const emptyRes = await geoWorker.analyzeBundleTopology([], []);
    assert.deepEqual(emptyRes, { directNeighborIds: [], studyCenters: {}, neighborCenters: {} });
    assert.doesNotThrow(() => geoWorker.terminate());
  });

  it('finds polygon features via geo.findFeatureAtPoint (BBox pre-filter + pointInPolygon)', () => {
    const a = makeSquareFeature('3146107', -44.0, -21.0, -43.0, -20.0);
    const b = makeSquareFeature('3140001', -43.0, -21.0, -42.0, -20.0);
    const list = [a, b];

    assert.equal(geo.findFeatureAtPoint(-43.5, -20.5, list).properties.codarea, '3146107');
    assert.equal(geo.findFeatureAtPoint(-42.5, -20.5, list).properties.codarea, '3140001');
    assert.equal(geo.findFeatureAtPoint(-46.0, -18.0, list), null);
    assert.equal(geo.findFeatureAtPoint(NaN, -20.5, list), null);
  });

  it('composes sheets with #main-map-pan-layer, cached insets, and choropleth-aware audit', () => {
    require('../js/i18n.js');
    require('../js/themes.js');
    require('../js/svg-elements.js');
    const composer = require('../js/composer.js');
    const auditor = require('../plugins/cartographic-auditor.js');
    const stageController = require('../js/stage-controller.js');

    const study = makeSquareFeature('3146107', -44.0, -21.0, -43.0, -20.0);
    const neigh = makeSquareFeature('3140001', -43.0, -21.0, -42.0, -20.0);
    const bundle = {
      primaryItem: {
        id: '3146107',
        nome: 'Ouro Preto',
        ufId: '31',
        ufSigla: 'MG',
        ufNome: 'Minas Gerais',
        regiaoNome: 'Sudeste',
      },
      allItems: [
        { id: '3146107', nome: 'Ouro Preto', ufId: '31', ufSigla: 'MG', ufNome: 'Minas Gerais', regiaoNome: 'Sudeste' },
      ],
      studyFeatures: [study],
      allStateMunicipios: [study, neigh],
      malhaEstado: { type: 'FeatureCollection', features: [study, neigh] },
      malhaMunicipios: { type: 'FeatureCollection', features: [study, neigh] },
      malhaBrasil: { type: 'FeatureCollection', features: [study, neigh] },
      malhaBrasilUFs: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { codarea: '31' }, geometry: study.geometry }] },
      involvedUFIds: ['31'],
      censoStats: { populacao: 74821, areaOficialKm2: 1245.8, densidade: 60.05 },
    };

    const meta1 = composer.composeSheet({
      bundle,
      catalogById: new Map(),
      config: { themeId: 'abnt-classico', layoutId: 'a4-landscape', lang: 'pt', accentColor: '#B8332A' },
    });
    const meta2 = composer.composeSheet({
      bundle,
      catalogById: new Map(),
      config: { themeId: 'abnt-classico', layoutId: 'a4-landscape', lang: 'pt', accentColor: '#B8332A', panLon: 0.05 },
    });
    assert.ok(meta1.svg.includes('id="main-map-pan-layer"'));
    assert.ok(meta2.svg.includes('id="layer-inset-south-america"'));
    assert.ok(meta2.svg.includes('id="layer-inset-state"'));

    // Choropleth-aware auditor check
    const choroAudit = auditor.api.auditSheet(
      bundle,
      Object.assign({}, meta1, { choroplethModel: { enabled: true, numClasses: 5 } }),
      {
        showGraticule: true,
        showInsets: true,
        showNeighbors: true,
        author: 'LabCarto',
        accentColor: '#EEEEEE',
        choropleth: { enabled: true, rampId: 'viridis' },
      }
    );
    const contrastCheck = choroAudit.checks.find((c) => c.id === 'contrast');
    assert.equal(contrastCheck.status, 'pass', 'Choropleth mode should not falsely fail on accentColor');

    // Stage controller supports select tool & undoMeasurePoint safely without DOM
    const ctrl = stageController.createStageController({});
    assert.equal(ctrl.setTool('select'), 'select');
    assert.equal(ctrl.getTool(), 'select');
    assert.equal(ctrl.undoMeasurePoint(), false);
    ctrl.destroy();
  });
});
