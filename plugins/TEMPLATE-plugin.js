/* ==========================================================================
   CartoBrasil Studio — Template Oficial de Plugin da Comunidade
   --------------------------------------------------------------------------
   Copie este arquivo para `plugins/meu-plugin.js`, personalize o manifesto
   e carregue-o diretamente pela aba "5. Plugins" do Estúdio ou registre-o
   em `index.html` ao abrir um Pull Request!

   Documentação completa: docs/PLUGIN-SDK.md
   ========================================================================== */
(function (root) {
  'use strict';

  const manifest = {
    id: 'comunidade-exemplo-marca-dagua',
    name: 'Exemplo: Selo Institucional / Marca d’Água',
    version: '1.0.0',
    author: 'Seu Nome (@seu-github)',
    category: 'element', // 'layer' | 'theme' | 'layout' | 'element' | 'exporter' | 'projection' | 'tool'
    description:
      'Template comentado mostrando como adicionar um elemento vetorial customizado, configurações automáticas e entrada na legenda.',
    enabledByDefault: false,

    // Controles gerados automaticamente na aba "Plugins" da interface Studio:
    settingsSchema: [
      {
        key: 'label',
        type: 'text',
        label: 'Texto do selo institucional',
        default: 'LABGEO · UNIVERSIDADE',
      },
      {
        key: 'opacity',
        type: 'range',
        label: 'Opacidade do selo',
        min: 0.1,
        max: 1,
        step: 0.05,
        default: 0.65,
      },
      {
        key: 'color',
        type: 'color',
        label: 'Cor do selo',
        default: '#1E293B',
      },
    ],

    // Opcional: contribua com novos temas, layouts ou projeções declarativamente!
    // themes: [ { id: 'meu-tema', name: '...', defaultAccent: '#2563EB', ... } ],
    // layouts: [ { id: 'meu-layout', name: '...', width: 1123, height: 794 } ],
    // projections: [ { id: 'minha-proj', name: '...', forward(lon, lat) {}, inverse(x, y) {} } ],

    hooks: {
      // Executado após toda a prancha ser montada (coordenadas do SVG da folha inteira)
      onSheetOverlay(ctx, settings) {
        const text = String(settings.label || '').trim();
        if (!text || !ctx.elements) return '';
        const esc = ctx.elements.esc;
        const x = ctx.width - 28;
        const y = ctx.height - 23;
        return `<text x="${x}" y="${y}" text-anchor="end" font-family="${ctx.theme.fontCoord}" font-size="8" font-weight="700" letter-spacing="0.8" fill="${settings.color || ctx.theme.textMuted}" opacity="${settings.opacity || 0.65}">${esc(text)}</text>`;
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
