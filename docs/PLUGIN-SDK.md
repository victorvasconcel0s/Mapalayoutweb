# CartoBrasil Studio v3 — Plugin & Extension SDK

O **CartoBrasil Studio v3** foi arquitetado para permitir que pesquisadores, geógrafos, engenheiros e desenvolvedores estendam o estúdio sem modificar o código principal.

Você pode contribuir com:
- **Camadas vetoriais e elementos cartográficos** (hidrografia, rodovias, unidades de conservação, selos institucionais, tabelas técnicas)
- **Estilos cartográficos (Temas)** via arquivo `.json` ou plugin `.js`
- **Layouts de prancha** (A2, Pôster, Relatório técnico específico de universidade/órgão)
- **Projeções cartográficas** customizadas
- **Exportadores** (KML, DXF, World File, relatórios personalizados)
- **Idiomas adicionais** (`fr`, `de`, `it`, etc.)

---

## 1. Carregamento Rápido (Sem Build)

1. Copie `plugins/TEMPLATE-plugin.js` para `plugins/meu-plugin.js`.
2. Abra o CartoBrasil Studio, acesse a aba **5. Plugins** e clique em **Carregar Plugin (.js) ou Tema (.json)** — ou arraste o arquivo diretamente!
3. Para incluir oficialmente no repositório via Pull Request, adicione o `<script src="plugins/meu-plugin.js"></script>` em `index.html` e adicione testes em `tests/`.

---

## 2. Anatomia de um Manifesto de Plugin

```js
(function (root) {
  'use strict';

  const manifest = {
    id: 'meu-lab-selo',             // Identificador único (kebab-case)
    name: 'Selo do Meu Laboratório',
    version: '1.0.0',
    author: 'Nome (@github)',
    category: 'element',            // 'layer' | 'theme' | 'layout' | 'element' | 'exporter' | 'projection' | 'tool'
    description: 'Descrição objetiva exibida no Gerenciador de Plugins.',
    enabledByDefault: true,

    // Controles gerados automaticamente na aba 5. Plugins (sem precisar escrever HTML!)
    settingsSchema: [
      { key: 'ativo', type: 'boolean', label: 'Ativar marca', default: true },
      { key: 'texto', type: 'text', label: 'Texto exibido', default: 'LABGEO' },
      { key: 'opacidade', type: 'range', label: 'Opacidade', min: 0.1, max: 1, step: 0.05, default: 0.8 },
      { key: 'cor', type: 'color', label: 'Cor', default: '#1E293B' },
      {
        key: 'posicao',
        type: 'select',
        label: 'Posição',
        options: [
          { value: 'top-left', label: 'Superior Esquerdo' },
          { value: 'bottom-right', label: 'Inferior Direito' },
        ],
        default: 'bottom-right',
      },
    ],

    // Contribuições declarativas opcionais:
    themes: [],
    layouts: [],
    projections: [],
    languages: [],
    exporters: [],

    // Ganchos de ciclo de vida e renderização SVG (isolados com try/catch!)
    hooks: {
      onInit(api) {},
      onDefs(ctx, settings) { return ''; },
      beforeStudyLayer(ctx, settings) { return ''; },
      afterStudyLayer(ctx, settings) { return ''; },
      afterSouthAmericaInset(ctx, settings) { return ''; },
      afterStateInset(ctx, settings) { return ''; },
      onSheetOverlay(ctx, settings) { return ''; },
      onLegendItems(ctx, settings) { return []; },
      onMetadataLines(ctx, settings) { return []; },
      onBundleLoaded(bundle, api) {},
      onSheetComposed(sheetMeta, api) {},
    },
  };

  if (root.CartoBrasil && root.CartoBrasil.plugins) {
    root.CartoBrasil.plugins.register(manifest);
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = manifest;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
```

---

## 3. Referência dos Hooks de Renderização

| Hook | Onde injeta no SVG | Contexto (`ctx`) disponível |
| :--- | :--- | :--- |
| `onDefs` | Dentro de `<defs>` da prancha | `{ theme, config, accent }` |
| `beforeStudyLayer` | Dentro do `<clipPath>` do mapa principal, **abaixo** da área de estudo | `{ rect, pr, bundle, theme, dict, lang, config, geo, projections, elements, labelPlacer }` |
| `afterStudyLayer` | Dentro do `<clipPath>` do mapa principal, **acima** da área de estudo | `{ rect, pr, bundle, theme, dict, lang, config, geo, projections, elements, labelPlacer }` |
| `afterSouthAmericaInset` | Dentro do mini-mapa América do Sul / Brasil | `{ rect, pr, bundle, theme, dict, lang, config, elements }` |
| `afterStateInset` | Dentro do mini-mapa Estadual / Regional | `{ rect, pr, bundle, theme, dict, lang, config, elements }` |
| `onSheetOverlay` | Acima de toda a prancha (coordenadas `0..W`, `0..H`) | `{ width, height, mainResult, bundle, theme, dict, lang, config, geo, projections, elements }` |
| `onLegendItems` | Retorna `Array<LegendItem>` inseridos na Legenda oficial | `{ rect, pr, bundle, theme, dict, config }` |
| `onMetadataLines` | Retorna `Array<string>` adicionadas ao Quadro de Metadados | `{ bundle, mainResult, theme, dict, config }` |

### Isolamento de Erros
Todos os hooks são executados dentro de um isolamento seguro (`try/catch`). Se um plugin lançar exceção, o erro é registrado em `plugin.lastError` e exibido no Gerenciador de Plugins sem interromper a geração da prancha.

---

## 4. Contribuindo com um Tema JSON (Zero JavaScript)

Você também pode criar e compartilhar um tema cartográfico apenas em JSON (e testá-lo instantaneamente clicando em **Importar Tema JSON** na aba **Estilo** ou **Plugins**):

```json
{
  "id": "cerrado-dourado",
  "name": "Cerrado Editorial",
  "badge": "Biomas BR",
  "description": "Paleta quente inspirada no bioma Cerrado para artigos de ecologia.",
  "defaultAccent": "#B45309",
  "defaultPattern": "solid",
  "defaultFrame": "zebra",
  "defaultCompass": "nautical",
  "defaultScale": "double",
  "sheetBg": "#FFFDF8",
  "mapBg": "#D2E8F2",
  "munNeighborFill": "#EFE6D5",
  "munOtherFill": "#FAF6EE",
  "textPrimary": "#292018"
}
```

Propriedades omitidas herdam automaticamente valores harmônicos do tema `abnt-classico`.

---

## 5. Adicionando um Exportador Customizado

```js
exporters: [
  {
    id: 'meu-formato',
    label: 'Meu Formato Customizado',
    description: 'Descrição curta no menu Exportar',
    run(ctx) {
      // ctx = { svgEl, sheetMeta, bundle, config, baseFilename, geo, projections, i18n }
      // Gere um Blob e acione download!
      return { filename: `${ctx.baseFilename}.txt` };
    },
  },
]
```

---

## 6. Adicionando uma Projeção Cartográfica

```js
projections: [
  {
    id: 'mercator-web',
    name: 'Mercator Auxiliar (Custom)',
    shortName: 'Mercator',
    epsg: '3857',
    units: 'm',
    isCurved: false,
    forward(lon, lat) {
      const R = 6378137;
      const x = R * (lon * Math.PI / 180);
      const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2));
      return [x, y];
    },
    inverse(x, y) {
      const R = 6378137;
      const lon = (x / R) * (180 / Math.PI);
      const lat = (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);
      return [lon, lat];
    },
  },
]
```
