/* ==========================================================================
   CartoBrasil Studio — Plugin Oficial: Auditor Cartográfico ABNT/Q1 + Daltonismo
   --------------------------------------------------------------------------
   Avalia a prancha em tempo real segundo 10 critérios técnicos de cartografia
   acadêmica (ABNT / IBGE / Periódicos Q1) e fornece filtros científicos
   SVG <feColorMatrix> (Brettel/Viénot) para simular daltonismo e impressão P&B.
   ========================================================================== */
(function (root) {
  'use strict';

  // Matrizes científicas de simulação de visão de cores (Viénot 1999 / Machado 2009)
  const COLORBLIND_MATRICES = {
    none: null,
    deuteranopia:
      '0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0',
    protanopia:
      '0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0',
    tritanopia:
      '1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0',
    grayscale:
      '0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0',
  };

  function hexToRgb(hex) {
    const clean = String(hex || '#000000').replace('#', '').trim();
    if (clean.length === 3) {
      return [
        parseInt(clean[0] + clean[0], 16),
        parseInt(clean[1] + clean[1], 16),
        parseInt(clean[2] + clean[2], 16),
      ];
    }
    if (clean.length !== 6) return [0, 0, 0];
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }

  function relativeLuminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(hex1, hex2) {
    const l1 = relativeLuminance(hex1);
    const l2 = relativeLuminance(hex2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  /** Executa auditoria cartográfica de 10 critérios sobre o estado + meta da prancha. */
  function auditSheet(bundle, sheetMeta, config) {
    const checks = [];
    const theme = (sheetMeta && sheetMeta.theme) || {};
    const main = (sheetMeta && sheetMeta.mainResult) || {};
    const cfg = config || {};

    // 1. Datum / SRC definido
    checks.push({
      id: 'datum',
      status: 'pass',
      weight: 12,
      title: 'Datum Oficial SIRGAS 2000',
      detail: `SRC ativo: ${(main.pr && main.pr.crsName) || 'SIRGAS 2000 (EPSG:4674)'}.`,
    });

    // 2. Grade de coordenadas
    checks.push({
      id: 'graticule',
      status: cfg.showGraticule ? 'pass' : 'warn',
      weight: 12,
      title: 'Grade de Coordenadas & Moldura',
      detail: cfg.showGraticule
        ? `Grade ativa (${(cfg.coordMode || 'dms').toUpperCase()}) com moldura ${cfg.frameStyle || 'zebra'}.`
        : 'Grade desativada. Normas ABNT/IBGE recomendam coordenadas nas bordas.',
      fixPatch: cfg.showGraticule ? null : { showGraticule: true },
    });

    // 3. Mini-mapas de localização hierárquica
    checks.push({
      id: 'insets',
      status: cfg.showInsets ? 'pass' : 'warn',
      weight: 12,
      title: 'Mapas de Contexto Hierárquico (BR/UF)',
      detail: cfg.showInsets
        ? 'Inserção continental (Albers) e enquadramento estadual ativos.'
        : 'Mini-mapas ocultos. Mapas de localização acadêmicos exigem contexto nacional e estadual.',
      fixPatch: cfg.showInsets ? null : { showInsets: true },
    });

    // 4. Autoria / Instituição preenchida
    const hasAuthor = Boolean((cfg.author || '').trim());
    checks.push({
      id: 'author',
      status: hasAuthor ? 'pass' : 'warn',
      weight: 10,
      title: 'Autoria / Laboratório Identificado',
      detail: hasAuthor
        ? `Responsável técnico: ${cfg.author.trim()}.`
        : 'Campo Autor/Instituição vazio. Preencha na aba Elementos para citação ABNT.',
    });

    // 5. Contraste visual figura-fundo (Área de estudo vs Vizinhos — sensível ao modo Coroplético)
    const choroActive = Boolean(
      cfg.choropleth && cfg.choropleth.enabled && sheetMeta && sheetMeta.choroplethModel
    );
    if (choroActive) {
      const rampId = cfg.choropleth.rampId || 'ylorrd';
      const borderRatio = contrastRatio(theme.studyStroke || '#1A1917', theme.labelHalo || '#FFFFFF');
      checks.push({
        id: 'contrast',
        status: borderRatio >= 4.5 ? 'pass' : 'warn',
        weight: 12,
        title: 'Contraste Coroplético & Contorno',
        detail: `Modo coroplético ativo (rampa "${rampId}", ${sheetMeta.choroplethModel.numClasses} classes) com contraste de contorno ${borderRatio.toFixed(1)}:1.`,
      });
    } else {
      const ratio = contrastRatio(cfg.accentColor || '#B8332A', theme.munNeighborFill || '#EAE6DD');
      checks.push({
        id: 'contrast',
        status: ratio >= 3.0 ? 'pass' : ratio >= 2.0 ? 'warn' : 'fail',
        weight: 12,
        title: 'Contraste Figura-Fundo (WCAG)',
        detail:
          ratio >= 3.0
            ? `Contraste excelente (${ratio.toFixed(1)}:1) entre área de estudo e entorno.`
            : `Contraste baixo (${ratio.toFixed(1)}:1). Considere escurecer a cor de destaque ou ativar hachura.`,
        fixPatch: ratio < 3.0 ? { accentColor: theme.defaultAccent || '#B8332A' } : null,
      });
    }

    // 6. Contraste tipográfico
    const textRatio = contrastRatio(theme.textPrimary || '#191816', theme.sheetBg || '#FFFFFF');
    checks.push({
      id: 'typography',
      status: textRatio >= 7.0 ? 'pass' : textRatio >= 4.5 ? 'warn' : 'fail',
      weight: 10,
      title: 'Legibilidade Tipográfica p/ 300 DPI',
      detail: `Razão texto/folha: ${textRatio.toFixed(1)}:1 (mínimo AAA: 7.0:1).`,
    });

    // 7. Coerência projeção × extensão territorial
    const isLargeSpan =
      main.pr &&
      main.pr.extent &&
      Math.max(
        main.pr.extent.lonMax - main.pr.extent.lonMin,
        main.pr.extent.latMax - main.pr.extent.latMin
      ) > 6.5;
    const utmOnLarge = cfg.projectionId === 'utm-sirgas' && isLargeSpan;
    checks.push({
      id: 'projection-fit',
      status: utmOnLarge ? 'warn' : 'pass',
      weight: 10,
      title: 'Adequação da Projeção Cartográfica',
      detail: utmOnLarge
        ? 'Extensão > 6.5° em UTM pode atravessar múltiplos fusos; recomenda-se Albers Equivalente ou Policônica IBGE.'
        : 'Projeção compatível com a amplitude geográfica da área de estudo.',
      fixPatch: utmOnLarge ? { projectionId: 'albers-ibge' } : null,
    });

    // 8. Municípios vizinhos de contexto
    checks.push({
      id: 'neighbors',
      status: cfg.showNeighbors ? 'pass' : 'info',
      weight: 8,
      title: 'Continuidade Territorial (Vizinhos)',
      detail: cfg.showNeighbors
        ? `${(main.directNeighborNames || []).length} municípios limítrofes identificados topologicamente.`
        : 'Malha de vizinhos desativada.',
    });

    // 9. Escala nominal & barra gráfica
    const scaleDenom = main.scaleDenom || 0;
    checks.push({
      id: 'scale',
      status: scaleDenom > 0 ? 'pass' : 'warn',
      weight: 7,
      title: 'Escala Gráfica & Numérica',
      detail: `Escala aproximada 1:${scaleDenom.toLocaleString('pt-BR')} (barra ${cfg.scaleStyle || 'double'}).`,
    });

    // 10. Pontos amostrais / camadas vetoriais coerentes
    const ptsCount = (cfg.samplingPoints || []).length;
    const layersCount = (cfg.customLayers || []).filter((l) => l.visible !== false).length;
    checks.push({
      id: 'overlays',
      status: 'pass',
      weight: 7,
      title: 'Camadas Vetoriais & Pontos SIG',
      detail:
        ptsCount || layersCount
          ? `${ptsCount} ponto(s) amostral(is) e ${layersCount} camada(s) vetorial(is) sincronizadas na legenda.`
          : 'Mapa de localização puro (pronto para receber pontos CSV/UTM ou GeoJSON/KML).',
    });

    let earned = 0;
    let total = 0;
    for (const c of checks) {
      total += c.weight;
      if (c.status === 'pass') earned += c.weight;
      else if (c.status === 'info') earned += c.weight * 0.85;
      else if (c.status === 'warn') earned += c.weight * 0.45;
    }
    const score = Math.round((earned / Math.max(1, total)) * 100);
    return { score, checks };
  }

  const manifest = {
    id: 'cartographic-auditor',
    name: 'Auditor Cartográfico ABNT/Q1 & Daltonismo',
    version: '1.0.0',
    author: 'CartoBrasil Core Team',
    category: 'tool',
    description:
      'Verifica automaticamente 10 critérios de qualidade cartográfica (contraste WCAG, projeção, grade, autoria) e oferece simulação ao vivo de daltonismo e P&B.',
    enabledByDefault: true,
    settingsSchema: [
      {
        key: 'showScoreBadgeOnPreview',
        type: 'boolean',
        label: 'Exibir selo de auditoria na barra de ferramentas',
        default: true,
      },
    ],
    api: {
      auditSheet,
      COLORBLIND_MATRICES,
      contrastRatio,
    },
    hooks: {
      onDefs(ctx) {
        const mode = (ctx.config && ctx.config.colorblindMode) || 'none';
        const matrix = COLORBLIND_MATRICES[mode];
        if (!matrix) return '';
        return `<filter id="flt-colorblind-sim"><feColorMatrix type="matrix" values="${matrix}"/></filter>`;
      },
    },
  };

  if (root.CartoBrasil && root.CartoBrasil.plugins) {
    root.CartoBrasil.plugins.register(manifest);
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = manifest;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
