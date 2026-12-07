'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Load projections first so globalThis.CartoBrasil.projections is available for UTM CSV conversion
const projections = require('../js/projections.js');
const choropleth = require('../js/choropleth.js');
const layerImporter = require('../js/layer-importer.js');
const store = require('../js/store.js');
const i18n = require('../js/i18n.js');
const themes = require('../js/themes.js');
const ibge = require('../js/ibge-service.js');

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;

/* ==========================================================================
   1. Choropleth Engine & CSV Tabular Parser (js/choropleth.js)
   ========================================================================== */

describe('js/choropleth.js — Classification, Color Ramps, CSV & Choropleth Model', () => {
  it('classifies bimodal datasets with Fisher-Jenks cleanly separating clusters, plus quantiles, equal interval, and stddev', () => {
    const bimodal = [10, 11, 12, 13, 14, 15, 100, 102, 104, 106, 108, 110];

    // Fisher-Jenks with k=2 MUST separate [10..15] from [100..110]
    const jenks2 = choropleth.classifyJenks(bimodal, 2);
    assert.equal(jenks2.length, 3);
    assert.equal(jenks2[0], 10);
    assert.equal(jenks2[2], 110);
    assert.ok(
      jenks2[1] >= 15 && jenks2[1] < 100,
      `Jenks k=2 break ${jenks2[1]} must cleanly separate clusters [10..15] and [100..110]`
    );

    const modelJ2 = choropleth.classify(bimodal, 'jenks', 2, 'viridis');
    assert.equal(modelJ2.numClasses, 2);
    assert.equal(modelJ2.classes[0].count, 6);
    assert.equal(modelJ2.classes[1].count, 6);
    assert.equal(modelJ2.getClassIndex(12), 0);
    assert.equal(modelJ2.getClassIndex(105), 1);

    // Equal interval k=4 on [10..110] -> breaks at 10, 35, 60, 85, 110
    const eq = choropleth.classifyEqualInterval(bimodal, 4);
    assert.deepEqual(eq, [10, 35, 60, 85, 110]);

    // Quantiles k=4 -> monotonic breaks bounded by min and max
    const qt = choropleth.classifyQuantiles(bimodal, 4);
    assert.equal(qt.length, 5);
    assert.equal(qt[0], 10);
    assert.equal(qt[4], 110);
    for (let i = 1; i < qt.length; i++) {
      assert.ok(qt[i] >= qt[i - 1], 'Quantile breaks must be non-decreasing');
    }

    // Standard deviation k=4 on spread data -> symmetric around mean, clamped to [min, max]
    const spread = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    const sd = choropleth.classifyStdDev(spread, 4);
    const stats = choropleth.computeStats(spread);
    assert.equal(sd.length, 5);
    assert.equal(sd[0], 10);
    assert.equal(sd[4], 90);
    assert.ok(Math.abs(sd[2] - stats.mean) < 1e-9, 'Middle break for even k must equal the mean');
    assert.ok(Math.abs((sd[3] - sd[2]) - (sd[2] - sd[1])) < 1e-9, 'StdDev breaks must be symmetric');
  });

  it('handles single-value and empty dataset edge cases across all classifiers', () => {
    const single = [42, 42, 42, 42];
    assert.deepEqual(choropleth.classifyJenks(single, 5), [42, 42]);
    assert.deepEqual(choropleth.classifyQuantiles(single, 5), [42, 42]);
    assert.deepEqual(choropleth.classifyEqualInterval(single, 5), [42, 42]);
    assert.deepEqual(choropleth.classifyStdDev(single, 5), [42, 42]);

    const singleClassified = choropleth.classify(single, 'jenks', 5, 'cividis');
    assert.equal(singleClassified.numClasses, 1);
    assert.equal(singleClassified.getClassIndex(42), 0);
    assert.match(singleClassified.getColor(42), HEX_COLOR_RE);

    assert.deepEqual(choropleth.classifyJenks([], 5), []);
    const emptyClassified = choropleth.classify([], 'jenks', 5, 'ylorrd');
    assert.equal(emptyClassified.numClasses, 0);
    assert.equal(emptyClassified.getColor(10), null);
  });

  it('exposes all 8 scientific COLOR_RAMPS and samples 5 valid hex colors for each', () => {
    const rampIds = Object.keys(choropleth.COLOR_RAMPS);
    assert.equal(rampIds.length, 8, 'Expected exactly 8 built-in scientific color ramps');

    for (const id of rampIds) {
      const ramp = choropleth.COLOR_RAMPS[id];
      assert.equal(ramp.id, id);
      assert.ok(typeof ramp.name === 'string' && ramp.name.length > 0);
      assert.ok(ramp.type === 'sequential' || ramp.type === 'diverging');
      assert.ok(Array.isArray(ramp.stops) && ramp.stops.length >= 5);
      for (const stop of ramp.stops) {
        assert.match(stop, HEX_COLOR_RE);
      }

      const sampled = choropleth.sampleRamp(id, 5);
      assert.equal(sampled.length, 5, `sampleRamp(${id}, 5) must return 5 colors`);
      for (const hex of sampled) {
        assert.match(hex, HEX_COLOR_RE);
      }
      assert.equal(sampled[0].toUpperCase(), ramp.stops[0].toUpperCase());
      assert.equal(sampled[4].toUpperCase(), ramp.stops[ramp.stops.length - 1].toUpperCase());
    }

    // Clamping bounds (2..9)
    assert.equal(choropleth.sampleRamp('viridis', 1).length, 2);
    assert.equal(choropleth.sampleRamp('viridis', 15).length, 9);
  });

  it('parses CSV with UTF-8 BOM, semicolon delimiter, Brazilian decimals, and matches 7-digit IBGE & name+UF', () => {
    const mockCatalog = [
      { id: '3146107', nome: 'Ouro Preto', ufSigla: 'MG' },
      { id: '3106200', nome: 'Belo Horizonte', ufSigla: 'MG' },
      { id: '3550308', nome: 'São Paulo', ufSigla: 'SP' },
      { id: '2611606', nome: 'Recife', ufSigla: 'PE' },
    ];

    const csv = [
      '\uFEFFcod_ibge;municipio;uf;pib_per_capita;idhm',
      '3146107;Ouro Preto;MG;1.234,56;0,741',
      '310620;Belo Horizonte;MG;45.678,90;0,810',
      ';Sao Paulo;SP;62.341,25;0,805',
      ';Recife - PE;;34.120,00;-',
      ';Cidade Inexistente;XX;100,00;0,500',
    ].join('\r\n');

    const table = choropleth.parseCSVDataTable(csv, mockCatalog);
    assert.deepEqual(table.headers, ['cod_ibge', 'municipio', 'uf', 'pib_per_capita', 'idhm']);
    assert.deepEqual(table.numericColumns, ['pib_per_capita', 'idhm']);
    assert.equal(table.defaultValueColumn, 'pib_per_capita');
    assert.equal(table.totalRows, 5);
    assert.equal(table.matchedCount, 4);
    assert.equal(table.unmatchedSample.length, 1);

    // 7-digit IBGE match + Brazilian decimal parsing (1.234,56 -> 1234.56)
    assert.equal(table.rowsById['3146107'].pib_per_capita, 1234.56);
    assert.equal(table.rowsById['3146107'].idhm, 0.741);

    // 6-digit IBGE prefix match
    assert.equal(table.rowsById['3106200'].pib_per_capita, 45678.9);

    // Name + separate UF column (accent-insensitive)
    assert.equal(table.rowsById['3550308'].pib_per_capita, 62341.25);

    // Inline "Name - UF" matching + missing marker '-' -> NaN
    assert.equal(table.rowsById['2611606'].pib_per_capita, 34120);
    assert.ok(Number.isNaN(table.rowsById['2611606'].idhm));
  });

  it('builds a choropleth model with valid getColor, 6-digit fallback, and noDataColor', () => {
    const model = choropleth.buildChoroplethModel(
      {
        '3146107': 12.5,
        '3106200': 48.0,
        '3550308': 95.3,
        '261160': 61.2, // 6-digit key to verify 7->6 fallback
      },
      {
        method: 'jenks',
        numClasses: 3,
        rampId: 'blues',
        label: 'Densidade',
        unit: 'hab/km²',
        noDataColor: '#CBD5E1',
      }
    );

    assert.equal(model.enabled, true);
    assert.equal(model.label, 'Densidade');
    assert.equal(model.unit, 'hab/km²');
    assert.equal(model.noDataColor, '#CBD5E1');
    assert.equal(model.numClasses, 3);

    const c1 = model.getColor('3146107');
    const c2 = model.getColor('3550308');
    const cFallback6 = model.getColor('2611606');
    assert.match(c1, HEX_COLOR_RE);
    assert.match(c2, HEX_COLOR_RE);
    assert.match(cFallback6, HEX_COLOR_RE);
    assert.notEqual(c1, model.noDataColor);
    assert.notEqual(c1, c2);
    assert.equal(cFallback6, model.colorById['261160']);

    // Missing / blank IDs return noDataColor
    assert.equal(model.getColor('9999999'), '#CBD5E1');
    assert.equal(model.getColor(''), '#CBD5E1');

    // Map input also supported
    const mapModel = choropleth.buildChoroplethModel(new Map([['3146107', '1.200,50'], ['3106200', '3.400,00']]), {
      numClasses: 2,
      rampId: 'greens',
    });
    assert.equal(mapModel.valueById['3146107'], 1200.5);
    assert.match(mapModel.getColor('3146107'), HEX_COLOR_RE);
  });
});

/* ==========================================================================
   2. Multi-Format Vector Layer Importer (js/layer-importer.js)
   ========================================================================== */

describe('js/layer-importer.js — GeoJSON, KML, GPX, WKT, CSV Points & Auto-Detection', () => {
  it('parses GeoJSON FeatureCollection, single Feature, and bare Polygon (auto-closing rings)', () => {
    // 1. FeatureCollection
    const fc = layerImporter.parseGeoJSON(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'f1',
            properties: { nome: 'Ouro Preto' },
            geometry: { type: 'Point', coordinates: [-43.5035, -20.3855] },
          },
          {
            type: 'Feature',
            properties: { nome: 'Rota' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [-43.6, -20.4],
                [-43.4, -20.3],
              ],
            },
          },
        ],
      })
    );
    assert.equal(fc.type, 'FeatureCollection');
    assert.equal(fc.features.length, 2);
    assert.deepEqual(fc.bbox, [-43.6, -20.4, -43.4, -20.3]);

    // 2. Single Feature
    const single = layerImporter.parseGeoJSON({
      type: 'Feature',
      properties: { tag: 'solo' },
      geometry: { type: 'Point', coordinates: [-47.8825, -15.7942] },
    });
    assert.equal(single.features.length, 1);
    assert.equal(single.features[0].properties.tag, 'solo');

    // 3. Bare Polygon (unclosed ring should be auto-closed)
    const bare = layerImporter.parseGeoJSON({
      type: 'Polygon',
      coordinates: [
        [
          [-44.0, -21.0],
          [-43.0, -21.0],
          [-43.0, -20.0],
          [-44.0, -20.0],
        ],
      ],
    });
    assert.equal(bare.features.length, 1);
    assert.equal(bare.features[0].geometry.type, 'Polygon');
    const ring = bare.features[0].geometry.coordinates[0];
    assert.equal(ring.length, 5);
    assert.deepEqual(ring[0], ring[ring.length - 1]);

    // Invalid JSON throws
    assert.throws(() => layerImporter.parseGeoJSON('{ bad json'), /malformado/i);
  });

  it('parses KML Placemarks with Point, LineString, Polygon with inner hole, MultiGeometry, and ExtendedData', () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document>
          <Placemark>
            <name>Pico do Itacolomi</name>
            <description>Marco geodésico</description>
            <ExtendedData>
              <Data name="elevacao"><value>1772</value></Data>
            </ExtendedData>
            <Point><coordinates>-43.467,-20.427,1772</coordinates></Point>
          </Placemark>
          <Placemark>
            <name>Trilha Principal</name>
            <LineString>
              <coordinates>-43.50,-20.38 -43.48,-20.40 -43.46,-20.42</coordinates>
            </LineString>
          </Placemark>
          <Placemark>
            <name>Parque com Clarea</name>
            <Polygon>
              <outerBoundaryIs>
                <LinearRing>
                  <coordinates>-44.0,-21.0 -43.0,-21.0 -43.0,-20.0 -44.0,-20.0 -44.0,-21.0</coordinates>
                </LinearRing>
              </outerBoundaryIs>
              <innerBoundaryIs>
                <LinearRing>
                  <coordinates>-43.7,-20.7 -43.3,-20.7 -43.3,-20.3 -43.7,-20.3 -43.7,-20.7</coordinates>
                </LinearRing>
              </innerBoundaryIs>
            </Polygon>
          </Placemark>
          <Placemark>
            <name>Multi Pontos</name>
            <MultiGeometry>
              <Point><coordinates>-43.51,-20.39</coordinates></Point>
              <Point><coordinates>-43.52,-20.40</coordinates></Point>
            </MultiGeometry>
          </Placemark>
          <Placemark>
            <name>Multi Misto</name>
            <MultiGeometry>
              <Point><coordinates>-43.55,-20.35</coordinates></Point>
              <LineString><coordinates>-43.55,-20.35 -43.56,-20.36</coordinates></LineString>
            </MultiGeometry>
          </Placemark>
        </Document>
      </kml>`;

    const fc = layerImporter.parseKML(kml);
    assert.equal(fc.features.length, 5);

    assert.equal(fc.features[0].geometry.type, 'Point');
    assert.deepEqual(fc.features[0].geometry.coordinates, [-43.467, -20.427, 1772]);
    assert.equal(fc.features[0].properties.name, 'Pico do Itacolomi');
    assert.equal(fc.features[0].properties.elevacao, '1772');

    assert.equal(fc.features[1].geometry.type, 'LineString');
    assert.equal(fc.features[1].geometry.coordinates.length, 3);

    assert.equal(fc.features[2].geometry.type, 'Polygon');
    assert.equal(fc.features[2].geometry.coordinates.length, 2, 'Polygon must preserve outer ring + inner hole');

    assert.equal(fc.features[3].geometry.type, 'MultiPoint');
    assert.equal(fc.features[3].geometry.coordinates.length, 2);

    assert.equal(fc.features[4].geometry.type, 'GeometryCollection');
    assert.equal(fc.features[4].geometry.geometries.length, 2);
  });

  it('parses GPX waypoints (wpt), single/multi-segment tracks (trk/trkseg/trkpt), and routes (rte/rtept)', () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1" creator="CartoBrasilTest">
        <wpt lat="-20.3855" lon="-43.5035">
          <ele>1179</ele>
          <name>Praça Tiradentes</name>
        </wpt>
        <trk>
          <name>Trilha Única</name>
          <trkseg>
            <trkpt lat="-20.38" lon="-43.50"><ele>1150</ele></trkpt>
            <trkpt lat="-20.39" lon="-43.49"><ele>1180</ele></trkpt>
          </trkseg>
        </trk>
        <trk>
          <name>Trilha Multi</name>
          <trkseg>
            <trkpt lat="-20.40" lon="-43.48"></trkpt>
            <trkpt lat="-20.41" lon="-43.47"></trkpt>
          </trkseg>
          <trkseg>
            <trkpt lat="-20.42" lon="-43.46"></trkpt>
            <trkpt lat="-20.43" lon="-43.45"></trkpt>
          </trkseg>
        </trk>
        <rte>
          <name>Rota Estradas</name>
          <rtept lat="-20.35" lon="-43.55"></rtept>
          <rtept lat="-20.36" lon="-43.52"></rtept>
          <rtept lat="-20.38" lon="-43.50"></rtept>
        </rte>
      </gpx>`;

    const fc = layerImporter.parseGPX(gpx);
    assert.equal(fc.features.length, 4);

    assert.equal(fc.features[0].geometry.type, 'Point');
    assert.equal(fc.features[0].properties.gpxType, 'waypoint');
    assert.equal(fc.features[0].properties.ele, 1179);
    assert.deepEqual(fc.features[0].geometry.coordinates, [-43.5035, -20.3855, 1179]);

    assert.equal(fc.features[1].geometry.type, 'LineString');
    assert.equal(fc.features[1].properties.gpxType, 'track');

    assert.equal(fc.features[2].geometry.type, 'MultiLineString');
    assert.equal(fc.features[2].geometry.coordinates.length, 2);

    assert.equal(fc.features[3].geometry.type, 'LineString');
    assert.equal(fc.features[3].properties.gpxType, 'route');
    assert.equal(fc.features[3].geometry.coordinates.length, 3);
  });

  it('parses WKT geometries including SRID=4674;POINT, LINESTRING, POLYGON with hole, and MULTIPOLYGON', () => {
    const wkt = [
      'SRID=4674;POINT(-43.5035 -20.3855)',
      'LINESTRING(-44.0 -20.5, -43.5 -20.3, -43.0 -20.1)',
      'POLYGON((-44.0 -21.0, -43.0 -21.0, -43.0 -20.0, -44.0 -20.0, -44.0 -21.0), (-43.7 -20.7, -43.3 -20.7, -43.3 -20.3, -43.7 -20.3, -43.7 -20.7))',
      'MULTIPOLYGON(((-45.0 -21.0, -44.5 -21.0, -44.5 -20.5, -45.0 -20.5, -45.0 -21.0)), ((-44.0 -20.0, -43.5 -20.0, -43.5 -19.5, -44.0 -19.5, -44.0 -20.0)))',
    ].join('\n');

    const fc = layerImporter.parseWKT(wkt);
    assert.equal(fc.features.length, 4);

    assert.equal(fc.features[0].geometry.type, 'Point');
    assert.deepEqual(fc.features[0].geometry.coordinates, [-43.5035, -20.3855]);
    assert.equal(fc.features[0].properties.srid, 4674);

    assert.equal(fc.features[1].geometry.type, 'LineString');
    assert.equal(fc.features[1].geometry.coordinates.length, 3);

    assert.equal(fc.features[2].geometry.type, 'Polygon');
    assert.equal(fc.features[2].geometry.coordinates.length, 2, 'WKT Polygon should contain outer ring + hole');

    assert.equal(fc.features[3].geometry.type, 'MultiPolygon');
    assert.equal(fc.features[3].geometry.coordinates.length, 2);
  });

  it('parses CSV points in Geographic DD/DMS and converts UTM SIRGAS 2000 coordinates accurately', () => {
    // 1. Geographic DD + PT-BR decimal comma + DMS (W and O) + invalid row
    const geoCsv = [
      'nome;latitude;longitude;simbolo;cor;grupo',
      'P1;-20.3855;-43.5035;circle;#B8332A;Campo A',
      'P2;-20,3155;-40,3128;triangulo;#0072B2;Campo B',
      'P3;20°23\'08"S;43°30\'12"W;quadrado;#157F5A;Campo A',
      'P4;15°47\'38"S;47°52\'58"O;losango;#7C3AED;DF',
      'Invalido;nao_e_num;tambem_nao;circle;#000;Err',
    ].join('\n');

    const geoRes = layerImporter.parsePointsCSV(geoCsv);
    assert.equal(geoRes.detectedCRS, 'geo');
    assert.equal(geoRes.points.length, 4);
    assert.equal(geoRes.skippedRows, 1);
    assert.equal(geoRes.geojson.features.length, 4);

    assert.ok(Math.abs(geoRes.points[0].lat - -20.3855) < 1e-6);
    assert.ok(Math.abs(geoRes.points[1].lon - -40.3128) < 1e-6);
    assert.equal(geoRes.points[1].shape, 'triangle');
    assert.ok(Math.abs(geoRes.points[2].lat - -(20 + 23 / 60 + 8 / 3600)) < 1e-6);
    assert.ok(Math.abs(geoRes.points[3].lon - -(47 + 52 / 60 + 58 / 3600)) < 1e-6);

    // 2. UTM SIRGAS 2000 CSV conversion (Ouro Preto 23S + Boa Vista 20N)
    const opUtm = projections.lonLatToUTM(-43.5035, -20.3855);
    const bvUtm = projections.lonLatToUTM(-60.6758, 2.8235);
    const utmCsv = [
      'nome;easting;northing;fuso;hemisferio',
      `Ouro Preto;${opUtm.easting.toFixed(2)};${opUtm.northing.toFixed(2)};23;S`,
      `Boa Vista;${bvUtm.easting.toFixed(2)};${bvUtm.northing.toFixed(2)};20N;`,
    ].join('\n');

    const utmRes = layerImporter.parsePointsCSV(utmCsv);
    assert.equal(utmRes.detectedCRS, 'utm');
    assert.equal(utmRes.points.length, 2);
    assert.equal(utmRes.skippedRows, 0);

    assert.ok(Math.abs(utmRes.points[0].lon - -43.5035) < 1e-5);
    assert.ok(Math.abs(utmRes.points[0].lat - -20.3855) < 1e-5);
    assert.ok(Math.abs(utmRes.points[1].lon - -60.6758) < 1e-5);
    assert.ok(Math.abs(utmRes.points[1].lat - 2.8235) < 1e-5);
  });

  it('auto-detects formats in importVectorFile and throws informative errors on invalid input', () => {
    // Auto-detect by content even without matching extension
    const wktLayer = layerImporter.importVectorFile(
      'limite_fazenda.txt',
      'POLYGON((-44 -21, -43 -21, -43 -20, -44 -20, -44 -21))',
      { stroke: '#FF0000', strokeWidth: 2.5 }
    );
    assert.equal(wktLayer.format, 'wkt');
    assert.equal(wktLayer.geometryType, 'polygon');
    assert.equal(wktLayer.name, 'limite_fazenda');
    assert.equal(wktLayer.featureCount, 1);
    assert.equal(wktLayer.style.stroke, '#FF0000');
    assert.equal(wktLayer.style.strokeWidth, 2.5);
    assert.equal(wktLayer.visible, true);

    const kmlLayer = layerImporter.importVectorFile(
      'stream.dat',
      '<kml><Placemark><Point><coordinates>-43.5,-20.3</coordinates></Point></Placemark></kml>'
    );
    assert.equal(kmlLayer.format, 'kml');
    assert.equal(kmlLayer.geometryType, 'point');

    const csvLayer = layerImporter.importVectorFile(
      'amostras.csv',
      'nome,lat,lon\nA1,-20.3,-43.5\nA2,-20.4,-43.6'
    );
    assert.equal(csvLayer.format, 'csv');
    assert.equal(csvLayer.featureCount, 2);

    // Error handling
    assert.throws(() => layerImporter.importVectorFile('empty.geojson', '   '), /vazio/i);
    assert.throws(() => layerImporter.importVectorFile('mystery.bin', 'random gibberish content'), /não reconhecido/i);
    assert.throws(
      () => layerImporter.importVectorFile('empty.kml', '<kml><Document></Document></kml>'),
      /Nenhuma feição geográfica válida/i
    );
  });
});

/* ==========================================================================
   3. Reactive Store, Undo/Redo & Project Serialization (js/store.js)
   ========================================================================== */

describe('js/store.js — State Management, Undo/Redo & Project Serialization', () => {
  it('manages setConfig, undo/redo stacks, subscriptions, and preserves customLayer GeoJSON references', () => {
    const s = store.createStore();
    const events = [];
    const unsubscribe = s.subscribe((snap, meta) => {
      events.push({ type: meta.type, themeId: snap.config.themeId });
    });

    assert.equal(s.canUndo(), false);
    assert.equal(s.canRedo(), false);
    assert.equal(s.undo(), false);
    assert.equal(s.redo(), false);

    const heavyGeoJSON = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-43.5, -20.3] } }],
    };

    s.setConfig({
      themeId: 'periodico-q1',
      lang: 'en',
      customLayers: [{ id: 'L1', name: 'Pontos', geojson: heavyGeoJSON, style: { stroke: '#000' } }],
    });
    assert.equal(s.getState().config.themeId, 'periodico-q1');
    assert.equal(s.canUndo(), true);
    assert.equal(s.canRedo(), false);

    // Second update via functional updater & nested choropleth patch
    s.setConfig((prev) => ({
      themeId: 'sig-escuro',
      mapZoom: prev.mapZoom * 2,
      choropleth: { enabled: true, rampId: 'viridis', numClasses: 6 },
    }));
    assert.equal(s.getState().config.themeId, 'sig-escuro');
    assert.equal(s.getState().config.mapZoom, 2);
    assert.equal(s.getState().config.choropleth.enabled, true);
    assert.equal(s.getState().config.choropleth.rampId, 'viridis');

    // Undo back to periodico-q1
    assert.equal(s.undo(), true);
    assert.equal(s.getState().config.themeId, 'periodico-q1');
    assert.equal(s.getState().config.choropleth.enabled, false);
    // Heavy GeoJSON reference must be preserved across undo/redo for performance
    assert.strictEqual(s.getState().config.customLayers[0].geojson, heavyGeoJSON);
    assert.equal(s.canRedo(), true);

    // Undo back to initial abnt-classico
    assert.equal(s.undo(), true);
    assert.equal(s.getState().config.themeId, 'abnt-classico');
    assert.equal(s.canUndo(), false);

    // Redo forward
    assert.equal(s.redo(), true);
    assert.equal(s.getState().config.themeId, 'periodico-q1');
    assert.equal(s.redo(), true);
    assert.equal(s.getState().config.themeId, 'sig-escuro');
    assert.equal(s.canRedo(), false);

    // New mutation after undo clears redo stack
    assert.equal(s.undo(), true);
    assert.equal(s.canRedo(), true);
    s.setConfig({ themeId: 'atlas-fisico' });
    assert.equal(s.canRedo(), false);

    // recordHistory: false should not add to undo stack
    s.clearHistory();
    s.setConfig({ author: 'Silent Author' }, { recordHistory: false });
    assert.equal(s.canUndo(), false);
    assert.equal(s.getState().config.author, 'Silent Author');

    unsubscribe();
    const countBefore = events.length;
    s.setConfig({ mapZoom: 3 });
    assert.equal(events.length, countBefore, 'unsubscribed listener should not fire');
  });

  it('roundtrips serializeProject -> JSON -> deserializeProject accurately and rejects invalid schemas', () => {
    const s = store.createStore();
    s.setSelection({
      primaryId: '3146107',
      extraIds: ['3140001', '3146107', '3140001', '3131901'], // contains duplicate & primaryId
      selectionMode: 'multi',
      regionName: 'Quadrilátero Ferrífero',
    });
    s.setConfig({
      themeId: 'topografica-ibge',
      layoutId: 'abnt-carimbo',
      projectionId: 'utm-sirgas',
      coordMode: 'utm',
      fixedScaleDenom: 100000,
      author: 'LabCarto UFOP',
      samplingPoints: [{ id: 'p1', name: 'P1', lat: -20.3855, lon: -43.5035, shape: 'circle', color: '#B8332A' }],
      annotations: [{ id: 'a1', text: 'Pico', lon: -43.47, lat: -20.43, color: '#111', bgColor: '#FFF', fontSize: 11 }],
      choropleth: { enabled: true, source: 'csv', method: 'quantiles', numClasses: 4, rampId: 'cividis' },
    });

    const project = s.serializeProject();
    assert.equal(project.schema, store.PROJECT_SCHEMA);
    assert.equal(project.version, store.PROJECT_VERSION);
    assert.equal(typeof project.exportedAt, 'string');
    assert.deepEqual(project.selection.extraIds, ['3140001', '3131901'], 'primaryId & duplicates must be deduplicated');

    const jsonStr = JSON.stringify(project);
    const restored = store.deserializeProject(jsonStr);

    assert.equal(restored.schema, store.PROJECT_SCHEMA);
    assert.equal(restored.version, 3);
    assert.deepEqual(restored.selection, project.selection);
    assert.deepEqual(restored.config, project.config);

    // Invalid schema / missing config throws
    assert.throws(() => store.deserializeProject({ schema: 'wrong-schema', config: {} }), /schema incompatível/i);
    assert.throws(() => store.deserializeProject({ schema: store.PROJECT_SCHEMA }), /config/i);
  });
});

/* ==========================================================================
   4. i18n & Themes Extensibility (js/i18n.js, js/themes.js)
   ========================================================================== */

describe('js/i18n.js & js/themes.js — Multilanguage & Theme/Layout Extensibility', () => {
  it('supports built-in PT/EN/ES and registers custom languages inheriting fallback keys from EN', () => {
    const pt = i18n.get('pt');
    const en = i18n.get('en');
    const es = i18n.get('es');
    assert.equal(pt.legendTitle, 'CONVENÇÕES CARTOGRÁFICAS');
    assert.equal(en.legendTitle, 'MAP LEGEND');
    assert.equal(es.legendTitle, 'LEYENDA CARTOGRÁFICA');
    assert.strictEqual(i18n.get('xx-unknown'), pt, 'Unknown language should fall back to PT');

    const fr = i18n.registerLanguage('fr', { legendTitle: 'LÉGENDE' });
    assert.equal(fr.legendTitle, 'LÉGENDE');
    assert.equal(i18n.get('fr').legendTitle, 'LÉGENDE');
    // Unspecified keys must cleanly inherit from EN
    assert.equal(fr.metaTitle, en.metaTitle);
    assert.equal(fr.northTrue, en.northTrue);
    assert.equal(typeof fr.autoTitleSingle, 'function');
    assert.equal(fr.autoTitleSingle('Ouro Preto', 'MG'), en.autoTitleSingle('Ouro Preto', 'MG'));

    const langs = i18n.listLanguages().map((l) => l.code);
    assert.ok(langs.includes('pt') && langs.includes('en') && langs.includes('es') && langs.includes('fr'));

    assert.ok(typeof i18n.formatNumber(12345.67, 'pt', 2) === 'string');
    assert.throws(() => i18n.registerLanguage('', {}), /inválido/i);
  });

  it('validates all 14 built-in themes, font pairings, all 6 built-in layouts, and registerTheme/registerLayout inheritance', () => {
    const BUILTIN_THEMES = [
      'abnt-classico',
      'periodico-q1',
      'pb-hachurado',
      'atlas-editorial',
      'hidro-ambiental',
      'sig-escuro',
      'blueprint-cad',
      'minimal-suico',
      'topografica-ibge',
      'atlas-fisico',
      'revista-science',
      'swisstopo-imhof',
      'ibge-atlas-nacional',
      'obsidian-ouro',
    ];
    const BUILTIN_LAYOUTS = [
      'a4-landscape',
      'a4-portrait',
      'journal-compact',
      'abnt-carimbo',
      'a3-landscape',
      'slide-widescreen',
    ];

    assert.equal(BUILTIN_THEMES.length, 14);
    assert.equal(BUILTIN_LAYOUTS.length, 6);
    assert.ok(Array.isArray(themes.FONT_PAIRINGS) && themes.FONT_PAIRINGS.length >= 6);
    const resolvedTypo = themes.resolveThemeTypography(themes.getTheme('abnt-classico'), 'atlas-playfair');
    assert.ok(resolvedTypo.fontHeading.includes('Playfair Display'));

    const requiredThemeKeys = [
      'id',
      'name',
      'defaultAccent',
      'defaultPattern',
      'defaultFrame',
      'defaultCompass',
      'defaultScale',
      'fontHeading',
      'fontBody',
      'fontCoord',
      'sheetBg',
      'outerStroke',
      'mapBg',
      'studyStroke',
      'textPrimary',
      'graticule',
      'extentStroke',
    ];

    for (const id of BUILTIN_THEMES) {
      const t = themes.THEMES[id];
      assert.ok(t, `Built-in theme "${id}" must exist`);
      assert.equal(t.id, id);
      for (const k of requiredThemeKeys) {
        assert.ok(t[k] !== undefined && t[k] !== '', `Theme "${id}" missing token "${k}"`);
      }
    }

    for (const id of BUILTIN_LAYOUTS) {
      const l = themes.LAYOUTS[id];
      assert.ok(l, `Built-in layout "${id}" must exist`);
      assert.equal(l.id, id);
      assert.ok(Number.isFinite(l.width) && l.width > 0);
      assert.ok(Number.isFinite(l.height) && l.height > 0);
      assert.ok(l.orientation === 'landscape' || l.orientation === 'portrait');
    }

    // registerTheme inherits missing tokens from abnt-classico
    const base = themes.getTheme('abnt-classico');
    const customTheme = themes.registerTheme({
      id: 'tema-teste-unit',
      name: 'Tema Teste Unitário',
      mapBg: '#A1C4D8',
      defaultAccent: '#1D4ED8',
    });

    assert.equal(customTheme.id, 'tema-teste-unit');
    assert.equal(customTheme.mapBg, '#A1C4D8');
    assert.equal(customTheme.defaultAccent, '#1D4ED8');
    assert.equal(customTheme.sheetBg, base.sheetBg, 'missing sheetBg must inherit from abnt-classico');
    assert.equal(customTheme.fontHeading, base.fontHeading, 'missing fontHeading must inherit from abnt-classico');
    assert.equal(customTheme.studyStroke, base.studyStroke, 'missing studyStroke must inherit from abnt-classico');
    assert.equal(themes.getTheme('tema-teste-unit').mapBg, '#A1C4D8');

    const exported = themes.exportThemeJSON('tema-teste-unit');
    assert.equal(exported.id, 'tema-teste-unit');
    assert.equal(exported.sheetBg, base.sheetBg);
    assert.equal(themes.exportThemeJSON('non-existent-theme'), null);

    // registerLayout infers metadata and validates positive dimensions
    const customLayout = themes.registerLayout({
      id: 'poster-custom-test',
      name: 'Pôster Custom',
      width: 1600,
      height: 1200,
    });
    assert.equal(customLayout.paperSize, 'A3');
    assert.equal(customLayout.orientation, 'landscape');
    assert.throws(() => themes.registerLayout({ id: 'bad', name: 'Bad', width: -10, height: 100 }), /positivos/i);
    assert.throws(() => themes.registerTheme({ name: 'No ID' }), /id/i);

    // Clean up test registrations so global catalog stays clean
    delete themes.THEMES['tema-teste-unit'];
    delete themes.LAYOUTS['poster-custom-test'];
  });
});

/* ==========================================================================
   5. IBGE Geospatial Data Service (js/ibge-service.js) — Offline Unit Tests
   ========================================================================== */

describe('js/ibge-service.js — Catalog Grouping, Mesh Lookup & Mocked Censo 2022 Parsing', () => {
  it('normalizes search text, builds endpoints, groups territorial hierarchies, and locates mesh features', () => {
    assert.equal(ibge.normalizeSearch('  São José dos Campos – SP  '), 'sao jose dos campos – sp');
    assert.equal(ibge.normalizeSearch('Uberlândia'), 'uberlandia');

    assert.ok(ibge.ENDPOINTS.malhaMunicipio('3146107', 'maxima').includes('/municipios/3146107'));
    assert.ok(ibge.ENDPOINTS.censo2022(['2611101', '2918407']).includes('N6[2611101,2918407]'));
    assert.ok(ibge.ENDPOINTS.censo2022UF('31').includes('N6[N3[31]]'));

    const mockCatalog = [
      {
        id: '3146107',
        nome: 'Ouro Preto',
        ufId: '31',
        ufSigla: 'MG',
        ufNome: 'Minas Gerais',
        regiaoSigla: 'SE',
        regiaoNome: 'Sudeste',
        imediataId: '310002',
        imediataNome: 'Santa Bárbara - Ouro Preto',
        intermediariaId: '3101',
        intermediariaNome: 'Belo Horizonte',
      },
      {
        id: '3140001',
        nome: 'Mariana',
        ufId: '31',
        ufSigla: 'MG',
        ufNome: 'Minas Gerais',
        regiaoSigla: 'SE',
        regiaoNome: 'Sudeste',
        imediataId: '310002',
        imediataNome: 'Santa Bárbara - Ouro Preto',
        intermediariaId: '3101',
        intermediariaNome: 'Belo Horizonte',
      },
      {
        id: '3550308',
        nome: 'São Paulo',
        ufId: '35',
        ufSigla: 'SP',
        ufNome: 'São Paulo',
        regiaoSigla: 'SE',
        regiaoNome: 'Sudeste',
        imediataId: '350001',
        imediataNome: 'São Paulo',
        intermediariaId: '3501',
        intermediariaNome: 'São Paulo',
      },
    ];

    const groups = ibge.getTerritorialGroups(mockCatalog);
    assert.equal(groups.ufs.length, 2);
    assert.equal(groups.ufs[0].sigla, 'MG');
    assert.equal(groups.ufs[0].count, 2);
    assert.deepEqual(groups.ufs[0].munIds, ['3146107', '3140001']);
    assert.equal(groups.imediatasByUF['31'][0].count, 2);
    assert.equal(groups.intermediariasByUF['35'][0].nome, 'São Paulo');

    const mockMesh = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { codarea: '3146107' }, geometry: null },
        { type: 'Feature', properties: { codarea: '314000' }, geometry: null }, // 6-digit fallback test
      ],
    };
    assert.equal(ibge.findMunicipalityFeature(mockMesh, '3146107').properties.codarea, '3146107');
    assert.equal(ibge.findMunicipalityFeature(mockMesh, '3140001').properties.codarea, '314000');
    assert.equal(ibge.findMunicipalityFeature(mockMesh, '9999999'), null);
  });

  it('parses Censo 2022 single/bulk responses and caches requests in memory via mocked fetch', async () => {
    const origFetch = globalThis.fetch;
    await ibge.clearPersistentCache();

    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls++;
      if (url.includes('N6[N3[31]]')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: '93',
              resultados: [
                {
                  series: [
                    { localidade: { id: '3146107' }, serie: { '2022': '74821' } },
                    { localidade: { id: '3140001' }, serie: { '2022': '61387' } },
                  ],
                },
              ],
            },
            {
              id: '6318',
              resultados: [
                {
                  series: [
                    { localidade: { id: '3146107' }, serie: { '2022': '1245.865' } },
                    { localidade: { id: '3140001' }, serie: { '2022': '1194.208' } },
                  ],
                },
              ],
            },
            {
              id: '614',
              resultados: [
                {
                  series: [
                    { localidade: { id: '3146107' }, serie: { '2022': '60.06' } },
                    // Omit 3140001 to verify automatic density = pop / area fallback
                  ],
                },
              ],
            },
          ],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    try {
      const bulk = await ibge.fetchUFCensoBulk(['31']);
      assert.equal(bulk.popById['3146107'], 74821);
      assert.equal(bulk.areaById['3146107'], 1245.865);
      assert.equal(bulk.densById['3146107'], 60.06);
      assert.ok(
        Math.abs(bulk.densById['3140001'] - 61387 / 1194.208) < 1e-6,
        'Density fallback pop/area must be computed when variable 614 is absent'
      );
      assert.equal(fetchCalls, 1);

      // Second call hits memory cache without re-fetching
      const bulkCached = await ibge.fetchUFCensoBulk(['31']);
      assert.equal(bulkCached.popById['3146107'], 74821);
      assert.equal(fetchCalls, 1);

      const stats = await ibge.getCacheStats();
      assert.equal(stats.count, 1);

      // 404 fails cleanly without retrying (noRetry)
      const failStats = await ibge.fetchCensoStats(['9999999']);
      assert.deepEqual(failStats, { populacao: null, areaOficialKm2: null, densidade: null });
      assert.equal(fetchCalls, 2);
    } finally {
      globalThis.fetch = origFetch;
      await ibge.clearPersistentCache();
    }
  });
});
