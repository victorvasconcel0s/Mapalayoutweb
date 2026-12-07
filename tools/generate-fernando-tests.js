// Gera uma matriz real de pranchas de Fernando de Noronha para inspeção visual e regressão cartográfica.
// Uso: node tools/generate-fernando-tests.js

global.window = globalThis;

const fs = require('fs');
const path = require('path');
const vm = require('vm');

for (const mod of ['i18n', 'projections', 'geo', 'geo-worker', 'themes', 'plugin-system', 'choropleth', 'layer-importer', 'ibge-service', 'store', 'svg-elements', 'composer', 'exporter']) {
  require('../js/' + mod + '.js');
}
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'data', 'south-america.js'), 'utf8'));

const OUT = path.join(__dirname, '..', 'verification', 'fernando-noronha-tests');

const SCENARIOS = [
  {
    file: '01_a4_paisagem_oceano_profundo_aquarela',
    label: 'A4 paisagem · aquarela · oceano profundo',
    config: { themeId: 'hidro-ambiental', layoutId: 'a4-landscape', artStyle: 'aquarela', basemapStyle: 'oceano-profundo', fontPairing: 'contemporary-inter' },
  },
  {
    file: '02_a4_retrato_papel_antigo_relevo',
    label: 'A4 retrato · relevo editorial · papel antigo',
    config: { themeId: 'atlas-editorial', layoutId: 'a4-portrait', artStyle: 'relevo', basemapStyle: 'papel-antigo', fontPairing: 'museum-cormorant' },
  },
  {
    file: '03_slide_minimal_claro_novo_grotesk',
    label: 'Slide widescreen · minimalista claro',
    config: { themeId: 'minimal-suico', layoutId: 'slide-widescreen', artStyle: 'nenhum', basemapStyle: 'minimal-claro', fontPairing: 'neo-grotesk' },
  },
  {
    file: '04_a4_carimbo_urbano_noturno_neon',
    label: 'A4 carimbo ABNT · urbano noturno · neon',
    config: { themeId: 'neon-aurora', layoutId: 'abnt-carimbo', artStyle: 'neon', basemapStyle: 'urbano-noturno', fontPairing: 'neo-grotesk' },
  },
  {
    file: '05_a3_paisagem_atlas_classico',
    label: 'A3 paisagem · atlas histórico clássico',
    config: { themeId: 'abnt-classico', layoutId: 'a3-landscape', artStyle: 'gravura', basemapStyle: 'papel-antigo', fontPairing: 'classic-caslon' },
  },
  {
    file: '06_a4_paisagem_ingles_sem_insets',
    label: 'A4 paisagem · inglês · sem mini-mapas',
    config: { themeId: 'sig-escuro', layoutId: 'a4-landscape', artStyle: 'relevo', basemapStyle: 'oceano-profundo', fontPairing: 'contemporary-inter', showInsets: false },
    lang: 'en',
  },
];

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) {
    if (/\.(svg|html|json)$/i.test(f)) fs.unlinkSync(path.join(OUT, f));
  }

  const cb = globalThis.CartoBrasil;
  const catalog = await cb.ibge.loadNationalCatalog();
  const item = catalog.find((x) => x.nome === 'Fernando de Noronha' && x.ufSigla === 'PE');
  if (!item) throw new Error('Fernando de Noronha não encontrado no catálogo IBGE.');
  const bundle = await cb.ibge.loadCartographicBundle(item, [], () => {}, { highResStateMesh: true });
  const catalogById = new Map(catalog.map((x) => [String(x.id), x]));
  const results = [];

  for (const scenario of SCENARIOS) {
    const config = Object.assign({}, cb.store.DEFAULT_CONFIG, scenario.config, {
      lang: scenario.lang || 'pt',
      author: 'CartoBrasil Studio v3.3 — Teste Visual de Fernando de Noronha com Nome Institucional Longo',
      showInsets: scenario.config.showInsets !== false,
      showNeighborLabels: true,
      colorblindMode: 'none',
    });
    if (!cb.themes.THEMES[config.themeId]) throw new Error(`Tema inválido no cenário ${scenario.file}: ${config.themeId}`);
    if (!cb.themes.LAYOUTS[config.layoutId]) throw new Error(`Layout inválido no cenário ${scenario.file}: ${config.layoutId}`);
    if (config.fontPairing !== 'auto' && !cb.themes.FONT_PAIRINGS.some((fp) => fp.id === config.fontPairing)) throw new Error(`Fonte inválida no cenário ${scenario.file}: ${config.fontPairing}`);
    if (!['nenhum', 'relevo', 'aquarela', 'gravura', 'neon', 'vitral'].includes(config.artStyle)) throw new Error(`Estilo artístico inválido no cenário ${scenario.file}: ${config.artStyle}`);
    if (!['classico', 'papel-antigo', 'oceano-profundo', 'satelite-abstrato', 'urbano-noturno', 'minimal-claro'].includes(config.basemapStyle)) throw new Error(`Mapa de fundo inválido no cenário ${scenario.file}: ${config.basemapStyle}`);

    const meta = cb.composer.composeSheet({ bundle, catalogById, config });
    const xml = cb.exporter.serializeSheetSVG(meta.svg, meta.width, meta.height);
    fs.writeFileSync(path.join(OUT, scenario.file + '.svg'), xml);
    results.push({
      file: scenario.file + '.svg',
      label: scenario.label,
      width: meta.width,
      height: meta.height,
      bytes: Buffer.byteLength(xml),
      remoteInset: xml.includes('layer-inset-remote-island'),
      fontReference: xml.includes('fonts.googleapis.com/css2'),
      title: scenario.lang === 'en' ? 'Location Map of Fernando de Noronha' : 'Mapa de Localização do Município de Fernando de Noronha',
    });
  }

  const cards = results.map((r) => `
    <article class="card">
      <a href="${esc(r.file)}" target="_blank"><img src="${esc(r.file)}" alt="${esc(r.label)}"></a>
      <h2>${esc(r.label)}</h2>
      <p>${r.width}×${r.height} mm · ${(r.bytes / 1024).toFixed(0)} KB · inset insular: ${r.remoteInset ? 'sim' : 'não'} · fontes: ${r.fontReference ? 'sim' : 'não'}</p>
    </article>`).join('\n');
  fs.writeFileSync(path.join(OUT, 'manifesto.json'), JSON.stringify({ municipality: item, generatedAt: new Date().toISOString(), scenarios: results }, null, 2));
  fs.writeFileSync(path.join(OUT, 'index.html'), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Testes visuais — Fernando de Noronha</title><style>
    body{margin:0;font-family:Inter,system-ui,sans-serif;background:#eef1f4;color:#172033}header{padding:32px 5vw;background:#101d2d;color:white}h1{margin:0 0 8px;font-size:clamp(26px,4vw,44px)}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:24px;padding:28px 4vw}.card{background:white;border-radius:16px;padding:14px;box-shadow:0 10px 32px rgba(16,29,45,.12)}img{width:100%;height:auto;display:block;border:1px solid #d9e0e7;border-radius:8px;background:white}h2{font-size:17px;margin:12px 4px 4px}p{margin:4px;color:#526070;font-size:13px}a{text-decoration:none;color:inherit}
  </style></head><body><header><h1>Fernando de Noronha — matriz de testes visuais</h1><p>6 combinações críticas · malha IBGE máxima · validação de inset insular, mini-mapas, textos e fontes</p></header><main>${cards}</main></body></html>`);
  console.log('Matriz Fernando de Noronha gerada em ' + OUT);
}

main().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
