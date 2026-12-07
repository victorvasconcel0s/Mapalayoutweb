'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.window = globalThis;

const store = require('../js/store.js');
const themes = require('../js/themes.js');
const i18n = require('../js/i18n.js');
const projections = require('../js/projections.js');
const geo = require('../js/geo.js');
require('../js/plugin-system.js');
require('../js/choropleth.js');
require('../js/layer-importer.js');
require('../js/ibge-service.js');
const elements = require('../js/svg-elements.js');
require('../js/composer.js');
const exporter = require('../js/exporter.js');
const fs = require('fs');
const vm = require('vm');

describe('v3.1 — paridade da UI, ZIP e matriz de variações', () => {
  it('exposes new framing/grid defaults used by the web UI', () => {
    assert.equal(store.DEFAULT_CONFIG.coordSides, 'all');
    assert.equal(store.DEFAULT_CONFIG.mapMargin, 0.18);
    assert.ok('unit' in store.DEFAULT_CONFIG.choropleth);
  });

  it('builds exactly 200 unique deterministic variation configurations', () => {
    const vars = exporter.buildVariationConfigs(store.DEFAULT_CONFIG, 200);
    assert.equal(vars.length, 200);
    const signatures = new Set(vars.map((v) => JSON.stringify(v.patch)));
    assert.equal(signatures.size, 200);
    assert.ok(vars.some((v) => v.patch.coordSides === 'none'));
    assert.ok(vars.some((v) => v.patch.layoutId !== store.DEFAULT_CONFIG.layoutId));
    assert.ok(vars.some((v) => v.patch.projectionId !== store.DEFAULT_CONFIG.projectionId));
  });

  it('creates structurally valid ZIP archives without external dependencies', async () => {
    const blob = await exporter.createZipBlob([
      { name: 'pasta/olá.txt', data: 'conteúdo acentuado' },
      { name: 'pasta/bin.bin', data: new Uint8Array([1, 2, 3, 255]) },
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(bytes.length > 100, true);
    assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
    assert.deepEqual(Array.from(bytes.slice(bytes.length - 22, bytes.length - 18)), [0x50, 0x4b, 0x05, 0x06]);
    const eocd = new DataView(bytes.buffer, bytes.length - 22);
    assert.equal(eocd.getUint16(10, true), 2);
  });

  it('renders categorized sampling-point groups as independent legend entries', () => {
    const theme = themes.getTheme('abnt-classico');
    const dict = i18n.get('pt');
    const svg = elements.renderLegendBox({
      x: 0,
      y: 0,
      w: 360,
      h: 220,
      theme,
      dict,
      lang: 'pt',
      studyLabel: 'Área de estudo',
      accent: '#B8332A',
      patternMode: 'solid',
      showNeighbors: false,
      hasOceanInView: false,
      showInsets: false,
      samplingPoints: [
        { name: 'P1', lat: -20, lon: -43, shape: 'circle', color: '#ff0000', group: 'Hidrologia' },
        { name: 'P2', lat: -20.1, lon: -43.1, shape: 'triangle', color: '#0000ff', group: 'Solos' },
      ],
      customLayers: [],
      pluginLegendItems: [],
    });
    assert.ok(svg.includes('Hidrologia'));
    assert.ok(svg.includes('Solos'));
  });
});

describe('v3.2 — acabamentos artísticos e basemaps personalizados', () => {
  it('registra os novos temas artísticos premium', () => {
    const ids = themes.listThemes().map((t) => t.id);
    for (const id of ['aquarela-atlantica', 'relevo-imperial', 'neon-aurora', 'gravura-cobre', 'vitral-tropical']) {
      assert.ok(ids.includes(id), id);
    }
  });

  it('resolve basemaps sem mutar o tema original', () => {
    const base = themes.getTheme('abnt-classico');
    const night = themes.resolveArtisticTheme(base, 'urbano-noturno');
    assert.equal(base.mapBg, '#DCEAF5');
    assert.notEqual(night.mapBg, base.mapBg);
    assert.equal(themes.resolveArtisticTheme(base, 'classico'), base);
  });

  it('inclui estilos artísticos diversos na matriz de 200 variações', () => {
    const vars = exporter.buildVariationConfigs(store.DEFAULT_CONFIG, 200);
    assert.equal(vars.length, 200);
    assert.ok(vars.some((v) => v.patch.artStyle === 'aquarela'));
    assert.ok(vars.some((v) => v.patch.artStyle === 'neon'));
    assert.ok(vars.some((v) => v.patch.basemapStyle === 'satelite-abstrato'));
    assert.ok(vars.some((v) => v.patch.shadowIntensity > 0.5));
  });
});


describe('v3.3 — qualidade vetorial, fontes e cenários críticos', () => {
  it('usa malha estadual máxima por padrão e registra novas tipografias', () => {
    assert.equal(store.DEFAULT_CONFIG.highResStateMesh, true);
    const ids = themes.FONT_PAIRINGS.map((f) => f.id);
    for (const id of ['contemporary-inter', 'museum-cormorant', 'neo-grotesk', 'classic-caslon']) {
      assert.ok(ids.includes(id), id);
    }
  });

  it('serializa SVG com referência tipográfica para visualização independente', () => {
    const xml = exporter.serializeSheetSVG('<svg xmlns="http://www.w3.org/2000/svg"><text>teste</text></svg>', 100, 80);
    assert.ok(xml.includes('fonts.googleapis.com/css2'));
    assert.ok(xml.includes('Space+Grotesk'));
  });

  it('usa recorte Natural Earth 1:10m mais detalhado para a América do Sul', () => {
    vm.runInThisContext(fs.readFileSync(require('path').join(__dirname, '../data/south-america.js'), 'utf8'));
    assert.ok(globalThis.CARTO_SA_GEOJSON.features.length >= 12);
    assert.ok(fs.statSync(require('path').join(__dirname, '../data/south-america.js')).size > 700000);
  });

  it('carimbo técnico quebra textos longos em múltiplas linhas em vez de truncar na primeira', () => {
    const theme = themes.getTheme('abnt-classico');
    const dict = i18n.get('pt');
    const svg = elements.renderEngineeringTitleBlock({
      x: 0, y: 0, w: 346, h: 112, theme, dict, lang: 'pt',
      title: 'Mapa extremamente longo para verificação de quebra tipográfica em carimbo',
      studyName: '2 Mun. (MG/RJ)', author: 'CartoBrasil Studio — Inspeção Visual com Nome Institucional Longo',
      scaleDenom: 500000, utm: { zone: 23, hemi: 'S', epsg: 31983 }, ibgeCode: null, areaKm2: 1000,
    });
    const texts = (svg.match(/<text /g) || []).length;
    assert.ok(texts >= 12, `esperava células multilinha, obteve ${texts}`);
    assert.ok(!svg.includes('01…'));
    assert.ok(svg.includes('Longo'), 'o final do nome institucional longo deve permanecer visível');
  });
});
