# Guia de Contribuição — CartoBrasil Studio v3

Obrigado pelo interesse em evoluir o **CartoBrasil Studio**!
O projeto é **100% open-source, zero-build e extensível por plugins**, pensado para que geógrafos, engenheiros cartógrafos, pesquisadores, estudantes e desenvolvedores possam adicionar novos recursos com mínimo atrito.

---

## Formas Rápidas de Contribuir

### 1. Criar um Plugin da Comunidade (`plugins/`)
A maneira mais limpa de adicionar camadas, selos institucionais, tabelas técnicas, novos exportadores ou ferramentas de auditoria é via **Plugin SDK v3** (`CartoBrasil.plugins.register`).

1. Copie `plugins/TEMPLATE-plugin.js` para `plugins/seu-plugin.js`.
2. Teste diretamente no navegador clicando em **5. Plugins → Carregar Plugin (.js)** — sem recompilar nada!
3. Leia a referência completa de hooks e `settingsSchema` em [`docs/PLUGIN-SDK.md`](docs/PLUGIN-SDK.md).
4. Para envio oficial no repositório, registre o script em `index.html` e adicione testes em `tests/`.

### 2. Criar um Novo Estilo Cartográfico (Tema JSON ou `js/themes.js`)
Você pode montar um arquivo `.json` com sua paleta, testá-lo em tempo real na aba **2. Estilo → Importar Tema JSON**, ou adicioná-lo diretamente a `THEMES` em `js/themes.js`:

```js
'meu-novo-tema': {
  id: 'meu-novo-tema',
  name: 'Meu Novo Tema',
  badge: 'Temático',
  description: 'Descrição curta do propósito editorial/científico.',
  defaultAccent: '#2563EB',
  defaultPattern: 'solid',     // 'solid' | 'hatch' | 'crosshatch' | 'dots' | 'outline'
  defaultFrame: 'zebra',       // 'zebra' | 'ticks' | 'crosshairs' | 'double'
  defaultCompass: 'rose8',     // 'rose8' | 'needle4' | 'minimal' | 'nautical'
  defaultScale: 'double',      // 'double' | 'single' | 'scientific'
  // Propriedades omitidas herdam automaticamente do tema 'abnt-classico'
}
```

### 3. Adicionar um Novo Idioma Cartográfico (`js/i18n.js`)
Duplique um bloco em `js/i18n.js` ou registre dinamicamente via `CartoBrasil.i18n.registerLanguage('fr', { ... })`. Chaves omitidas herdam fallback em inglês automaticamente.

### 4. Adicionar uma Nova Projeção Cartográfica (`js/projections.js`)
Registre novas projeções elipsoidais GRS80 / SIRGAS 2000 usando `CartoBrasil.projections.registerProjection({ id, name, epsg, units, isCurved, forward, inverse })`.

---

## Executando a Suíte de Testes Automatizados

Requer apenas **Node.js 20+** (nenhum `npm install` necessário!):

```bash
node --test tests/*.test.js
```

Para servir localmente durante o desenvolvimento (ou abra `index.html` diretamente via `file://`):

```bash
python -m http.server 8080
```

---

## Padrões de Qualidade Cartográfica e de Engenharia

1. **Rigor Geodésico**: Mantenha fidelidade ao datum oficial brasileiro **SIRGAS 2000 (GRS80 / EPSG:4674)**, fusos UTM (`EPSG:31972`–`31985`), Albers IBGE e Policônica (`EPSG:5880`).
2. **Desempenho & Zero-Build**: Preserve compatibilidade com abertura direta (`file://`), GitHub Pages e Node.js (`module.exports` + `window.CartoBrasil`). Evite dependências externas pesadas.
3. **Casos Extremos Obrigatórios**: Valide mudanças em municípios de teste críticos:
   - Insulares / arquipélagos: *Vitória – ES* (Ilha da Trindade), *Fernando de Noronha – PE*, *Florianópolis – SC*
   - Fronteiras internacionais: *Foz do Iguaçu – PR*, *Chuí – RS*, *Oiapoque – AP*
   - Divisas interestaduais / multi-UF: *Petrolina – PE + Juazeiro – BA*, *Juiz de Fora – MG*
   - Grandes extensões amazônicas & equatorial: *Altamira – PA*, *Macapá – AP* (cruzamento do Equador `0°`!)
   - Metrópoles densas: *São Caetano do Sul – SP*, *Belo Horizonte – MG*, *Recife – PE*
4. **Acessibilidade Científica**: Verifique contraste WCAG e simulação de daltonismo (Deuteranopia / Protanopia / P&B) usando o Auditor Cartográfico integrado.
