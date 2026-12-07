<div align="center">

<img src="assets/favicon.svg" alt="CartoBrasil Studio Logo" width="76" height="76">

# CartoBrasil Studio v3.3.1

**Plataforma Open-Source de Cartografia Acadêmica, Temática & SIG — Padrão IBGE / ABNT / Periódicos Q1**

[![Licença MIT](https://img.shields.io/badge/Licen%C3%A7a-MIT-2563eb.svg)](LICENSE)
[![SIRGAS 2000](https://img.shields.io/badge/Datum-SIRGAS%202000%20%2B%20UTM%20%2B%20Albers%20%2B%20Polic%C3%B4nica-059669.svg)](https://www.ibge.gov.br/geociencias/informacoes-sobre-posicionamento-geodesico/sirgas.html)
[![Plugin SDK](https://img.shields.io/badge/Extens%C3%ADvel-Plugin%20SDK%20v3-7c3aed.svg)](docs/PLUGIN-SDK.md)
[![Zero Build](https://img.shields.io/badge/Zero--Build-HTML5%20%2B%20SVG%20Vetorial-f59e0b.svg)](#como-usar-em-10-segundos)

*Crie pranchas cartográficas de localização, mapas temáticos coropléticos e composições SIG prontas para TCCs, Dissertações, Teses, Artigos Internacionais (Nature / Elsevier / Springer) e Projetos de Engenharia em segundos — direto no navegador, sem build e sem instalar softwares pesados.*

</div>

---

## Galeria Visual

| Fernando de Noronha · Oceano Profundo | Recife · Papel Antigo Litoral | Paraty · Carimbo Urbano Noturno |
|---|---|---|
| ![Fernando de Noronha em prancha oceânica](assets/screenshots/fernando-noronha-oceano-profundo.png) | ![Recife em estilo papel antigo com oceano azul-esverdeado](assets/screenshots/recife-papel-antigo-litoral.png) | ![Paraty em estilo urbano noturno com carimbo técnico](assets/screenshots/paraty-carimbo-urbano-noturno.png) |

---

## O que há de novo na v3

### Motor Geodésico & Projeções Cartográficas Reais (GRS80 / SIRGAS 2000)
- **4 Projeções Matemáticas Exatas** (com cálculo direto, inverso, gratículas curvas e convergência meridiana):
  1. **SIRGAS 2000 Geográfico (`EPSG:4674`)** — Cilíndrica Equidistante Secante no elipsoide GRS80.
  2. **SIRGAS 2000 / UTM Oficial (`EPSG:31972`–`31985`)** — Séries de Krüger de 4ª ordem (precisão submilimétrica), cálculo real de coordenadas **Este (E)** / **Norte (N)** em metros, **Convergência Meridiana ($\gamma$)** na rosa dos ventos (NV / NG) e grade métrica UTM.
  3. **Albers Cônica Equivalente (Brasil / IBGE)** — Projeção equivalente utilizada em mapas temáticos, Amazônia, recortes estaduais e no mini-mapa sul-americano.
  4. **Policônica Oficial do IBGE (`EPSG:5880`)** — Projeção clássica do mapeamento nacional brasileiro.
- **4 Modos de Grade de Coordenadas**: Geográfica GMS (`20°23′08″S`), Decimal (`-20.385°`), Métrica UTM (`650.000 m E`) e **Dupla (UTM + GMS)**.
- **Trava de Escala Nominal Padrão**: Escolha escala automática ou fixe escalas oficiais (`1:25.000`, `1:50.000`, `1:100.000`, `1:250.000`, `1:500.000`, `1:1.000.000` até `1:10.000.000`).

### Cartografia Temática & Camadas SIG Próprias
- **Motor Coroplético Estatístico**: Classifique municípios por indicadores ao vivo do **Censo IBGE 2022** (População, Densidade Demográfica, Área) ou **planilha CSV própria** usando **Quebras Naturais (Fisher-Jenks)**, **Quantis**, **Intervalos Iguais** ou **Desvio Padrão** com 8 rampas científicas acessíveis (*Viridis, Cividis, ColorBrewer YlOrRd, Blues, Greens, PuRd, RdBu, BrBG*).
- **Importação Multi-Formato (Arrastar & Soltar)**: Sobreponha arquivos **GeoJSON**, **KML**, **GPX** e **WKT** (bacias hidrográficas, rios, rodovias, CAR, unidades de conservação) com controle individual de cor, traço, opacidade e legenda automática.
- **Importação em Lote de Pontos (CSV / TSV / UTM)**: Cole tabelas em Graus Decimais, GMS ou **UTM (E, N, Fuso)** com conversão geodésica automática para SIRGAS 2000.
- **Recortes Territoriais Multi-Nível & Multi-UF**: Selecione um município, combine municípios de **estados diferentes** (ex.: *Petrolina–PE + Juazeiro–BA*), ou selecione em 1 clique toda uma **Região Imediata**, **Região Intermediária** ou **Estado (UF)**.

### Desempenho & Engenharia de Alta Precisão
- **Carregamento IBGE Multi-Resolução configurável**: usa `qualidade=maxima` por padrão para máxima fidelidade visual e permite voltar ao modo rápido/intermediário para o contexto estadual quando desempenho for prioritário, com retry com backoff exponencial e cache persistente **IndexedDB LRU**.
- **Web Worker + Algoritmo Polylabel (Heap Binário) + Simplificação Douglas-Peucker**: Topologia de limítrofes e centros visuais internos calculados fora da thread principal; simplificação adaptativa em espaço de tela reduz o DOM SVG em até 85% mantendo precisão absoluta em 600 DPI.
- **Palco Interativo a 60 FPS**: Arraste para mover o mapa (*pan*), use o scroll para ampliar, meça distâncias reais e azimutes com a **Régua Geodésica**, adicione anotações textuais, desfaça/refaça (`Ctrl+Z` / `Ctrl+Y`) e salve/abra projetos completos (`.carto.json`).

### Arquitetura Extensível para a Comunidade (Plugin SDK v3)
- **Sistema de Plugins Isolado (`CartoBrasil.plugins`)**: Adicione camadas, temas, layouts, projeções, idiomas ou novos formatos de exportação sem alterar o núcleo — com geração automática de controles de interface via `settingsSchema` e isolamento de erros.
- **4 Plugins Oficiais Integrados**:
  1. `brazil-capitals-overlay` — Capitais estaduais (`★`), siglas das UFs nos mini-mapas e siglas sul-americanas.
  2. `cartographic-auditor` — **Auditor Cartográfico ABNT/Q1** (10 critérios + correção em 1 clique) e **Simulador de Daltonismo / Impressão P&B** (Deuteranopia, Protanopia, Tritanopia, Escala de Cinza).
  3. `coord-table-plugin` — **Quadro de Coordenadas / Memorial UTM** direto na prancha + tabela LaTeX.
  4. `georef-exporter` — Exportação **KML (Google Earth)**, **CSV UTM** e **World File QGIS (`.pgw` + `.prj`)**.
- Veja o guia completo em [`docs/PLUGIN-SDK.md`](docs/PLUGIN-SDK.md) e [`CONTRIBUTING.md`](CONTRIBUTING.md).

### Novidades da revisão v3.3.1 — Inspeção de Fernando de Noronha e exportação tipográfica
- **Mini-mapas continentais e estaduais mais nítidos**: o halo batimétrico amplo foi reservado ao mapa principal, eliminando o aspecto embaçado nos mini-mapas.
- **Carimbo técnico ainda mais robusto**: autoria institucional longa pode ocupar até três linhas compactas sem perder o final do texto nem tocar a borda da célula.
- **Exportação SVG real pela UI corrigida**: o fluxo DOM usado pelo botão de exportação agora injeta a referência das fontes externas no arquivo final, assim como a serialização por string.
- **Matriz dedicada de Fernando de Noronha** em `tools/generate-fernando-tests.js`: 6 pranchas críticas para ilha pequena, oceano dominante, mini-inset remoto, retrato/paisagem, widescreen, A3, carimbo e inglês.

### Novidades da revisão v3.3 — Qualidade vetorial e inspeção de cenários críticos
- **Malha estadual municipal em precisão máxima por padrão**, com opção de desativar para desempenho; UFs nacionais e municípios limítrofes passam a usar a mesma qualidade selecionada.
- **América do Sul Natural Earth 1:10m** (recorte vetorial local de alta precisão) substituindo a base continental simplificada.
- **Mini-mapas corrigidos**: enquadramento completo da América do Sul, marcador preciso da área de estudo e mini-inset cartográfico para territórios insulares remotos como Fernando de Noronha.
- **Tipografia ampliada** com Inter, Space Grotesk, Cormorant Garamond e Libre Caslon Text; SVG exportado passa a carregar referência tipográfica independente.
- **Textos de prancha reformulados**: metadados com quebra dinâmica, carimbo técnico multilinha com ajuste de corpo e remoção de truncamentos agressivos.
- **Rótulos de países mais rigorosos** em fronteiras internacionais: validação territorial em múltiplos pontos e omissão segura em vez de deslocamento incorreto.
- **Estética oceânica elevada**: padrão vetorial de ondas, halos batimétricos, papel antigo com mar azul-esverdeado envelhecido e maior separação terra/água.
- **Cenários críticos de verificação** em `verification/cenarios-criticos`: nome longo, ilha, fronteira, município gigante, multi-UF, UF inteira, litoral denso e carimbo em inglês.

### Novidades da revisão v3.2 — Acabamento Artístico Premium
- **5 novos temas autorais**: Aquarela Atlântica, Relevo Imperial, Neon Aurora, Gravura em Cobre e Vitral Tropical, somando 19 estilos cartográficos.
- **6 acabamentos de renderização**: relevo editorial, aquarela fluida com distorção orgânica SVG, gravura técnica, neon luminoso, vitral contemporâneo ou saída técnica pura.
- **6 mapas de fundo vetoriais + imagem própria**: papel antigo, clássico, oceano profundo, satélite abstrato vetorial, urbano noturno, minimal claro ou textura PNG/JPG/WebP incorporada ao SVG/projeto.
- **Sombras e profundidade controláveis**: slider de intensidade, sombra da moldura, vinheta artística, brilho direcional e textura procedural sem depender de serviços externos.
- **UI inspirada na skill oficial `gemini-frontend-design`**: previews cartográficos vivos nos cartões de tema, hierarquia visual reforçada, transições explícitas, `prefers-reduced-motion` e correções responsivas mobile.
- **Matriz de 200 variações ampliada**: agora combina também acabamentos artísticos, basemaps e níveis de sombra.

### Novidades da revisão v3.1 — Paridade Total UI × Motor
- **Controles finos de grade e enquadramento**: escolha rótulos em 4 bordas, inferior+esquerda, superior+direita ou somente linhas; ajuste o respiro do enquadramento (4%–38%) diretamente na interface.
- **Legenda temática completa**: unidade do indicador coroplético editável; pontos amostrais agrupados automaticamente por categoria; camadas SIG ganham rótulo de legenda, inclusão/exclusão da legenda e estilos de traço contínuo/tracejado/pontilhado/traço-ponto.
- **Anotações cartográficas personalizáveis**: cor do texto e cor de fundo da etiqueta georreferenciada.
- **Pacote Acadêmico ZIP em 1 clique**: SVG vetorial, PNG 300 DPI, GeoJSON SIRGAS 2000, metodologia PT/EN, legenda ABNT, LaTeX, BibTeX, tabela UTM e projeto editável — sem dependências externas.
- **Matriz de 200 Variações**: exporta 200 SVGs reais combinando temas, layouts, projeções, grades, molduras, rosas dos ventos, escalas e cores, com manifesto CSV para QA cartográfico.

### 19 Estilos Cartográficos × 6 Layouts de Prancha
- **19 Estilos**: ABNT/IBGE Clássico, Periódico Internacional Q1, P&B Técnico Hachurado, Atlas Histórico Editorial, Hidro-Ambiental & Biomas, SIG Escuro, Blueprint Engenharia CAD, Minimalista Suíço, Carta Topográfica IBGE, Atlas Físico & Relevo, Revista Science, Swisstopo/Imhof, IBGE Atlas Nacional, Obsidian & Ouro, Aquarela Atlântica, Relevo Imperial, Neon Aurora, Gravura em Cobre e Vitral Tropical (+ importação/exportação de Temas JSON).
- **6 Layouts**: A4 Paisagem, A4 Retrato, Figura Compacta Q1 (`5:4`), Prancha Engenharia c/ Carimbo NBR 10068, **A3 Paisagem Atlas/Pôster** (`420 × 297 mm`) e **Apresentação Widescreen `16:9`**.
- **SVG Vetorial em Camadas Nomeadas**: Exporta grupos semânticos (`#layer-ocean`, `#layer-countries`, `#layer-neighbors`, `#layer-study`, `#layer-custom-vectors`, `#layer-graticule`, `#layer-labels`, `#layer-insets`, `#layer-legend`) prontos para edição direta no Inkscape e Illustrator.

---

## Como Usar em 10 Segundos

O projeto **não exige etapa de build, bundler ou banco de dados**:

1. **GitHub Pages**: Ative *Settings → Pages → GitHub Actions* (workflow `.github/workflows/deploy-pages.yml` já incluído).
2. **Uso Local Direto**: Abra `index.html` diretamente no navegador (`file://`) ou sirva localmente com `python -m http.server 8080`.
3. **Executar Testes Automatizados** (Node.js 20+):
   ```bash
   node --test tests/*.test.js
   ```

---

## Arquitetura do Projeto

```text
├── index.html                        # Interface Studio v3 (5 abas, palco interativo, modais)
├── docs/PLUGIN-SDK.md                # Documentação do SDK de Plugins e Temas da Comunidade
├── CONTRIBUTING.md                   # Guia para contribuidores (Plugins, Temas, Testes)
├── CITATION.cff                      # Metadados de citação científica (v3.3.1)
├── SECURITY.md                       # Política de segurança e uso responsável de plugins
├── CODE_OF_CONDUCT.md                # Código de conduta da comunidade
├── package.json                      # Scripts npm opcionais (zero dependências)
├── css/
│   ├── tokens.css                    # Design System (Light / Dark)
│   ├── studio.css                    # Interface do Estúdio, ferramentas SIG e gerenciador de plugins
│   └── print.css                     # Impressão vetorial dedicada A4 / A3
├── data/
│   ├── south-america.js              # América do Sul 1:10m (Natural Earth CC0)
│   └── brazil-capitals.js            # 27 Capitais Estaduais + centróides de UF (SIRGAS 2000)
├── js/
│   ├── projections.js                # GRS80: Geográfico, UTM (Krüger 4ª ordem), Albers IBGE, Policônica EPSG:5880
│   ├── geo.js                        # Polylabel (Binary Heap), Douglas-Peucker, topologia, rótulos anticolisão
│   ├── geo-worker.js                 # Blob Web Worker com fallback síncrono transparente
│   ├── i18n.js                       # Multilíngue extensível (PT-BR, EN, ES + registerLanguage)
│   ├── themes.js                     # 19 estilos, 11 tipografias, 6 layouts, presets + registro dinâmico JSON
│   ├── plugin-system.js              # Plugin SDK v3, hooks isolados, settingsSchema e carregador runtime
│   ├── choropleth.js                 # Fisher-Jenks, Quantis, Equal, StdDev, 8 rampas + join CSV
│   ├── layer-importer.js             # Parsers GeoJSON, KML, GPX, WKT e CSV (Lat/Lon & UTM)
│   ├── ibge-service.js               # Cliente IBGE multi-resolução, retry/backoff, IndexedDB LRU e Censo UF
│   ├── store.js                      # Estado reativo, Undo/Redo (50 passos), rascunho e projeto .carto.json
│   ├── svg-elements.js               # Gratículas curvas/UTM/duplas, rosa c/ convergência, legenda coroplética, carimbo NBR
│   ├── composer.js                   # Compositor multi-layout em camadas nomeadas + hooks de plugins
│   ├── exporter.js                   # PNG 150/300/600 DPI, SVG, PDF A4/A3, GeoJSON, ABNT/LaTeX/BibTeX
│   ├── stage-controller.js           # Pan/Zoom 60 FPS, régua geodésica, plotagem, anotações e drag-and-drop
│   └── app.js                        # Orquestrador da interface do Estúdio
├── plugins/
│   ├── brazil-capitals-overlay.js    # Plugin oficial: Capitais (★), siglas UF e países sul-americanos
│   ├── cartographic-auditor.js       # Plugin oficial: Auditor ABNT/Q1 (10 regras) + simulador daltonismo
│   ├── coord-table-plugin.js         # Plugin oficial: Quadro de Coordenadas UTM + tabela LaTeX
│   ├── georef-exporter.js            # Plugin oficial: Exportadores KML, CSV UTM e World File QGIS
│   └── TEMPLATE-plugin.js            # Modelo comentado pronto para novos plugins da comunidade
├── tools/
│   ├── generate-visual-scenarios.js  # Matriz de cenários críticos: ilha, fronteira, multi-UF, UF inteira, litoral
│   ├── generate-fernando-tests.js    # Matriz dedicada a Fernando de Noronha e mini-inset insular
│   └── generate-200-mapas.js         # Matriz de 200 variações para QA cartográfico visual
└── tests/
    ├── geo.test.js                   # Testes de precisão geodésica (UTM, Albers, Policônica, Polylabel)
    ├── gis-data.test.js              # Testes de Jenks, Quantis e parsers KML/GPX/WKT/CSV
    └── studio-v31-enhancements.test.js # Regressões UI×motor, exportação, fontes, carimbo e plugins
```

---

## Fontes de Dados & Licença

- **IBGE**: API de Malhas Territoriais v3 (`SIRGAS 2000 / EPSG:4674`), Localidades v1 e Agregados / Censo Demográfico 2022.
- **Natural Earth**: Base vetorial `1:10m Cultural Vectors` (CC0), recorte sul-americano incorporado localmente.
- Distribuído sob a licença **MIT** ([`LICENSE`](LICENSE)).
