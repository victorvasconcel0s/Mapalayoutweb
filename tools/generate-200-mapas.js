'use strict';
/* Gera 200 mapas SVG reais: 40 municípios brasileiros × 5 desenhos cartográficos. */
global.window = globalThis;
const fs = require('fs');
const path = require('path');
const vm = require('vm');

for (const m of ['i18n','projections','geo','geo-worker','themes','plugin-system','choropleth','layer-importer','ibge-service','store','svg-elements','composer','exporter']) {
  require('../js/' + m + '.js');
}
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../data/south-america.js'), 'utf8'));
for (const p of ['brazil-capitals-overlay','cartographic-auditor','coord-table-plugin','georef-exporter']) {
  require('../plugins/' + p + '.js');
}

const OUT = path.join(__dirname, '../verification/mapas-200');
const NAMES = [
  'Ouro Preto','Diamantina','Tiradentes','Belo Horizonte','Uberlândia',
  'Rio de Janeiro','Paraty','Petrópolis','São Paulo','Campos do Jordão',
  'Salvador','Porto Seguro','Chapada dos Guimarães','Recife','Olinda',
  'Fernando de Noronha','Natal','João Pessoa','Fortaleza','Jijoca de Jericoacoara',
  'São Luís','Barreirinhas','Manaus','Parintins','Belém',
  'Porto Velho','Rio Branco','Boa Vista','Macapá','Palmas',
  'Brasília','Goiás','Pirenópolis','Cuiabá','Campo Grande',
  'Curitiba','Florianópolis','Porto Alegre','Gramado','Foz do Iguaçu'
];

function esc(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function normalize(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()}
async function mapLimit(items, limit, worker){
  const out=new Array(items.length); let idx=0;
  async function run(){ while(idx<items.length){const i=idx++; out[i]=await worker(items[i],i)} }
  await Promise.all(Array.from({length:limit},run));
  return out;
}

(async()=>{
  fs.mkdirSync(OUT,{recursive:true});
  for (const f of fs.readdirSync(OUT)) if (/\.(svg|csv|html)$/.test(f)) fs.unlinkSync(path.join(OUT,f));
  const cb=globalThis.CartoBrasil;
  console.log('Carregando catálogo IBGE…');
  const catalog=await cb.ibge.loadNationalCatalog();
  const catalogById=new Map(catalog.map(x=>[String(x.id),x]));
  const byName=new Map(catalog.map(x=>[normalize(x.nome+' '+x.ufSigla),x]));
  const items=NAMES.map(name=>{
    const hits=catalog.filter(x=>normalize(x.nome)===normalize(name));
    if(!hits.length) throw new Error('Município não encontrado: '+name);
    return hits[0];
  });
  const base=cb.store.DEFAULT_CONFIG;
  const variations=cb.exporter.buildVariationConfigs(base,200);
  const rows=[];
  const cards=[];
  let done=0;
  await mapLimit(items,3,async(item,mIndex)=>{
    const bundle=await cb.ibge.loadCartographicBundle(item,[],()=>{},{highResStateMesh:true});
    for(let v=0;v<5;v++){
      const varIndex=mIndex*5+v;
      const variation=variations[varIndex];
      const config=Object.assign({},variation.config,{
        showNeighborLabels: varIndex%4!==0,
        showInsets:true,
        colorblindMode:'none',
        author:'CartoBrasil Studio v3.3 — Matriz de Verificação',
      });
      const meta=cb.composer.composeSheet({bundle,catalogById,config});
      const xml=cb.exporter.serializeSheetSVG(meta.svg,meta.width,meta.height);
      const fname=`mapa_${String(varIndex+1).padStart(3,'0')}_${cb.exporter.slugify(item.nome)}_${item.ufSigla.toLowerCase()}.svg`;
      fs.writeFileSync(path.join(OUT,fname),xml);
      rows.push({ i: varIndex, line: [fname,item.nome,item.ufSigla,item.id,variation.patch.themeId,variation.patch.layoutId,variation.patch.projectionId,variation.patch.patternMode,variation.patch.coordMode+'/'+variation.patch.coordSides,variation.patch.accentColor,variation.patch.artStyle,variation.patch.basemapStyle,variation.patch.shadowIntensity].join(';') });
      cards.push({ i: varIndex, html: `<figure><a href="${fname}" target="_blank"><img src="${fname}" loading="lazy" alt=""></a><figcaption><strong>${String(varIndex+1).padStart(3,'0')} · ${esc(item.nome)}–${item.ufSigla}</strong><span>${esc(variation.patch.themeId)} · ${esc(variation.patch.layoutId)} · ${esc(variation.patch.projectionId)}</span></figcaption></figure>` });
    }
    done++; console.log(`${done}/40 municípios concluídos`);
  });
  rows.sort((a,b)=>a.i-b.i);
  cards.sort((a,b)=>a.i-b.i);
  fs.writeFileSync(path.join(OUT,'manifesto.csv'),['arquivo;municipio;uf;ibge;tema;layout;projecao;padrao;grade;cor;acabamento;basemap;sombra'].concat(rows.map(r=>r.line)).join('\n'));
  fs.writeFileSync(path.join(OUT,'index.html'),`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CartoBrasil — Verificação de 200 Mapas</title><style>body{font-family:Inter,system-ui,sans-serif;margin:0;background:#f3f4f6;color:#172033}header{position:sticky;top:0;background:#172033;color:white;padding:14px 20px;z-index:2}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;padding:16px}figure{margin:0;background:white;border-radius:10px;overflow:hidden;box-shadow:0 2px 10px #0001}img{display:block;width:100%;height:205px;object-fit:contain;background:white}figcaption{padding:8px 10px;font-size:12px}figcaption span{display:block;color:#64748b;margin-top:3px}</style></head><body><header><h1>CartoBrasil Studio v3.3 — 200 mapas reais de verificação</h1><p>40 municípios × 5 combinações cartográficas · dados oficiais IBGE/SIRGAS 2000 · clique para abrir o SVG vetorial</p></header><main>${cards.map(c=>c.html).join('')}</main></body></html>`);
  console.log('200 mapas gerados em '+OUT);
})().catch(err=>{console.error(err.stack||err);process.exit(1)});
