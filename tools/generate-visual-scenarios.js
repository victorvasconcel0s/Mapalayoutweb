'use strict';
/* Gera pranchas de inspeção visual para cenários críticos de layout/cartografia. */
global.window = globalThis;
const fs = require('fs');
const path = require('path');
const vm = require('vm');
for (const m of ['i18n','projections','geo','geo-worker','themes','plugin-system','choropleth','layer-importer','ibge-service','store','svg-elements','composer','exporter']) require('../js/' + m + '.js');
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../data/south-america.js'), 'utf8'));
const OUT = path.join(__dirname, '../verification/cenarios-criticos');
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function find(catalog, name, uf) {
  const hit = catalog.find(x => norm(x.nome) === norm(name) && (!uf || x.ufSigla === uf));
  if (!hit) throw new Error('Município não encontrado: ' + name + ' ' + (uf || ''));
  return hit;
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/\.(svg|html)$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  const cb = globalThis.CartoBrasil;
  const catalog = await cb.ibge.loadNationalCatalog();
  const catalogById = new Map(catalog.map(x => [String(x.id), x]));
  const longest = catalog.slice().sort((a,b)=>b.nome.length-a.nome.length)[0];
  const rjMuns = catalog.filter(x => x.ufSigla === 'RJ');
  const scenarios = [
    {
      slug:'01_municipio_longo', title:'Nome municipal extremamente longo', items:[longest], extra:[],
      patch:{themeId:'atlas-editorial',layoutId:'a4-landscape',fontPairing:'museum-cormorant',artStyle:'gravura',basemapStyle:'papel-antigo'}
    },
    {
      slug:'02_ilha_oceano', title:'Ilha pequena com oceano e batimetria', items:[find(catalog,'Fernando de Noronha','PE')], extra:[],
      patch:{themeId:'hidro-ambiental',layoutId:'a4-landscape',fontPairing:'contemporary-inter',artStyle:'aquarela',basemapStyle:'oceano-profundo',patternMode:'solid'}
    },
    {
      slug:'03_fronteira_internacional', title:'Fronteira internacional e rótulos densos', items:[find(catalog,'Foz do Iguaçu','PR')], extra:[],
      patch:{themeId:'periodico-q1',layoutId:'slide-widescreen',fontPairing:'neo-grotesk',artStyle:'vitral',basemapStyle:'satelite-abstrato'}
    },
    {
      slug:'04_municipio_gigante', title:'Município territorialmente gigante', items:[find(catalog,'Manaus','AM')], extra:[],
      patch:{themeId:'abnt-classico',layoutId:'a3-landscape',fontPairing:'classic-caslon',artStyle:'relevo',basemapStyle:'classico'}
    },
    {
      slug:'05_multi_uf', title:'Área composta interestadual', items:[find(catalog,'Ouro Preto','MG')], extra:[find(catalog,'Rio de Janeiro','RJ')],
      patch:{themeId:'vitral-tropical',layoutId:'abnt-carimbo',fontPairing:'atlas-playfair',artStyle:'vitral',basemapStyle:'papel-antigo'}
    },
    {
      slug:'06_uf_inteira', title:'UF inteira com centenas de feições', items:[rjMuns[0]], extra:rjMuns.slice(1),
      patch:{themeId:'blueprint-cad',layoutId:'a4-portrait',fontPairing:'technical-cad',artStyle:'neon',basemapStyle:'urbano-noturno',patternMode:'solid'}
    },
    {
      slug:'07_litoral_denoso', title:'Litoral com oceano real e vizinhos densos', items:[find(catalog,'Recife','PE')], extra:[],
      patch:{themeId:'aquarela-atlantica',layoutId:'journal-compact',fontPairing:'journal-q1',artStyle:'aquarela',basemapStyle:'papel-antigo'}
    },
    {
      slug:'08_ingles_carimbo', title:'Inglês, carimbo técnico e data/escala', items:[find(catalog,'Paraty','RJ')], extra:[],
      patch:{themeId:'obsidian-ouro',layoutId:'abnt-carimbo',fontPairing:'contemporary-inter',lang:'en',artStyle:'neon',basemapStyle:'urbano-noturno'}
    },
  ];
  const cards=[];
  const only = process.env.SCENARIO_ONLY || '';
  for (const sc of scenarios) {
    if (only && !sc.slug.startsWith(only)) continue;
    console.log('Gerando', sc.slug, sc.title);
    const bundle = await cb.ibge.loadCartographicBundle(sc.items[0], sc.extra, () => {}, { highResStateMesh: true });
    const config = Object.assign({}, cb.store.DEFAULT_CONFIG, sc.patch, {
      author:'CartoBrasil Studio v3.3 — Inspeção Visual de Cenários Críticos com Nome Institucional Longo',
      highResStateMesh:true,
      showNeighborLabels:true,
      showInsets:true,
    });
    const meta = cb.composer.composeSheet({ bundle, catalogById, config });
    const xml = cb.exporter.serializeSheetSVG(meta.svg, meta.width, meta.height);
    const fname = sc.slug + '.svg';
    fs.writeFileSync(path.join(OUT, fname), xml);
    cards.push(`<section><h2>${esc(sc.title)}</h2><p>${esc(sc.items[0].nome)}–${sc.items[0].ufSigla}${sc.extra.length ? ' · +' + sc.extra.length + ' feições' : ''} · ${esc(sc.patch.layoutId)} · ${esc(sc.patch.fontPairing)}</p><a href="${fname}" target="_blank"><img src="${fname}"></a></section>`);
  }
  fs.writeFileSync(path.join(OUT,'index.html'),`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cenários críticos CartoBrasil</title><style>body{margin:0;background:#10151f;color:#eaf0f8;font-family:Inter,system-ui,sans-serif}header{padding:22px 28px;background:#172033}main{padding:22px;display:grid;gap:26px}section{background:#fff;color:#172033;border-radius:14px;padding:14px;box-shadow:0 18px 50px #0008}h1,h2,p{margin:0}h1{font-size:24px}h2{font-size:18px}p{color:#667085;font-size:12px;margin:5px 0 10px}img{width:100%;display:block;background:white;border:1px solid #d7dce5}</style></head><body><header><h1>CartoBrasil v3.3 — inspeção visual de cenários críticos</h1><p>Nomes longos, ilhas, fronteiras, gigantes territoriais, multi-UF, UF inteira, litoral e carimbo em inglês.</p></header><main>${cards.join('')}</main></body></html>`);
  console.log('Cenários gerados em ' + OUT);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
