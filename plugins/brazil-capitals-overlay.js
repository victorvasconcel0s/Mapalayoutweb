/* ==========================================================================
   CartoBrasil Studio — Plugin Oficial: Capitais, Siglas de UF & Rótulos Oceânicos
   --------------------------------------------------------------------------
   Exemplo de plugin de camada cartográfica da comunidade usando o Plugin SDK v3.
   Adiciona capitais estaduais (★), siglas das UFs nos mini-mapas e rótulos
   oceânicos detalhados com configuração automática via `settingsSchema`.
   ========================================================================== */
(function (root) {
  'use strict';

  const manifest = {
    id: 'brazil-capitals-overlay',
    name: 'Capitais Estaduais & Siglas de UF',
    version: '1.0.0',
    author: 'CartoBrasil Core Team',
    category: 'layer',
    description:
      'Plota capitais estaduais (★) no mapa principal, siglas de todas as UFs no mini-mapa do Brasil e rótulos oceânicos/países sul-americanos.',
    enabledByDefault: true,
    settingsSchema: [
      {
        key: 'showCapitalsMain',
        type: 'boolean',
        label: 'Exibir capitais (★) no mapa principal',
        default: true,
      },
      {
        key: 'showUfSiglasInset',
        type: 'boolean',
        label: 'Exibir siglas das UFs no mapa do Brasil',
        default: true,
      },
      {
        key: 'showSouthAmericaAcronyms',
        type: 'boolean',
        label: 'Exibir siglas de países sul-americanos (ARG, BOL, PAR…)',
        default: true,
      },
      {
        key: 'capitalMarkerSize',
        type: 'range',
        label: 'Tamanho do símbolo da capital',
        min: 3.5,
        max: 8,
        step: 0.5,
        default: 5.5,
      },
    ],

    hooks: {
      afterStudyLayer(ctx, settings) {
        if (!settings.showCapitalsMain) return '';
        const capitals = root.CARTO_BRAZIL_CAPITALS || [];
        if (!capitals.length || !ctx.pr || !ctx.rect) return '';

        const { x, y, w, h } = ctx.rect;
        const { theme, elements } = ctx;
        const esc = elements.esc;
        const r = Number(settings.capitalMarkerSize) || 5.5;
        const fill = theme.capitalColor || '#DC2626';
        const halo = theme.labelHalo || '#FFFFFF';

        const starPoints = (cx, cy, outerR) => {
          const innerR = outerR * 0.44;
          const pts = [];
          for (let i = 0; i < 10; i++) {
            const rad = (-Math.PI / 2) + (i * Math.PI) / 5;
            const rr = i % 2 === 0 ? outerR : innerR;
            pts.push(`${(cx + Math.cos(rad) * rr).toFixed(2)},${(cy + Math.sin(rad) * rr).toFixed(2)}`);
          }
          return pts.join(' ');
        };

        const studyIds = new Set(
          ((ctx.bundle && ctx.bundle.allItems) || []).map((it) => String(it.id))
        );
        const showStudyLabels = !(ctx.config && ctx.config.showStudyLabels === false);

        let out = '<g id="plugin-brazil-capitals">';
        for (let i = 0; i < capitals.length; i++) {
          const cap = capitals[i];
          const p = ctx.pr.proj([cap.lon, cap.lat]);
          if (!p || !isFinite(p[0]) || !isFinite(p[1])) continue;
          const [px, py] = p;
          if (px < x + 10 || px > x + w - 10 || py < y + 10 || py > y + h - 10) continue;

          out += `<polygon points="${starPoints(px, py, r)}" fill="${fill}" stroke="${halo}" stroke-width="1.2" stroke-linejoin="round"/>`;
          if (ctx.labelPlacer) {
            ctx.labelPlacer.reserve(px - r - 2, py - r - 2, px + r + 2, py + r + 2);
            const alreadyLabeledAsStudy = showStudyLabels && studyIds.has(String(cap.munId));
            if (!alreadyLabeledAsStudy) {
              const placed = ctx.labelPlacer.tryPlaceSmart(
                px,
                py - r - 6,
                [cap.capital],
                8.8,
                { pad: 2, maxRadius: 18 }
              );
              if (placed) {
                if (ctx.labeledMunIds && typeof ctx.labeledMunIds.add === 'function') {
                  ctx.labeledMunIds.add(String(cap.munId));
                }
                out += `<text x="${placed.x.toFixed(1)}" y="${placed.y.toFixed(1)}" text-anchor="middle" font-family="${theme.fontHeading}" font-size="8.8" font-weight="700" fill="${theme.textPrimary}" stroke="${halo}" stroke-width="2.6" paint-order="stroke" stroke-linejoin="round">${esc(cap.capital)}</text>`;
              }
            }
          }
        }
        out += '</g>';
        return out;
      },

      afterSouthAmericaInset(ctx, settings) {
        const capitals = root.CARTO_BRAZIL_CAPITALS || [];
        if (!ctx.pr || !ctx.rect) return '';
        const { x, y, w, h } = ctx.rect;
        const { theme, elements } = ctx;
        const esc = elements.esc;
        let out = '';

        if (settings.showUfSiglasInset && capitals.length && w >= 165) {
          const selectedUFs = new Set(
            (ctx.bundle && ctx.bundle.allItems ? ctx.bundle.allItems : []).map((it) => String(it.ufId))
          );
          const fontSize = w >= 280 ? 6.6 : 5.4;
          out += `<g id="plugin-inset-uf-siglas" font-family="${theme.fontCoord}" font-size="${fontSize}" font-weight="700" text-anchor="middle">`;
          for (let i = 0; i < capitals.length; i++) {
            const c = capitals[i];
            if (c.ufSigla === 'DF' || c.ufSigla === 'SE' || c.ufSigla === 'AL' || c.ufSigla === 'ES' || c.ufSigla === 'RJ' || c.ufSigla === 'RN' || c.ufSigla === 'PB') {
              if (w < 240 && !selectedUFs.has(String(c.ufId))) continue;
            }
            const pt = ctx.pr.proj([c.centerLon, c.centerLat]);
            if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
            if (pt[0] < x + 6 || pt[0] > x + w - 6 || pt[1] < y + 8 || pt[1] > y + h - 4) continue;
            const isSel = selectedUFs.has(String(c.ufId));
            out += `<text x="${pt[0].toFixed(1)}" y="${(pt[1] + 2).toFixed(1)}" fill="${isSel ? theme.textPrimary : theme.textMuted}" stroke="${theme.labelHalo}" stroke-width="${isSel ? 2.0 : 1.4}" paint-order="stroke" opacity="${isSel ? '1' : '0.82'}">${esc(c.ufSigla)}</text>`;
          }
          out += '</g>';
        }

        if (settings.showSouthAmericaAcronyms && w >= 180) {
          const saLabels = [
            { code: 'ARG', lon: -64.5, lat: -31.5 },
            { code: 'BOL', lon: -64.8, lat: -16.8 },
            { code: 'PER', lon: -74.5, lat: -10.5 },
            { code: 'COL', lon: -73.0, lat: 3.5 },
            { code: 'VEN', lon: -66.2, lat: 6.2 },
            { code: 'PRY', lon: -58.2, lat: -23.3 },
            { code: 'URY', lon: -55.8, lat: -32.8 },
          ];
          out += `<g id="plugin-inset-sa-codes" font-family="${theme.fontBody}" font-size="5.6" font-style="italic" text-anchor="middle" fill="${theme.textMuted}" opacity="0.72">`;
          for (const lb of saLabels) {
            const pt = ctx.pr.proj([lb.lon, lb.lat]);
            if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) continue;
            if (pt[0] > x + 10 && pt[0] < x + w - 10 && pt[1] > y + 10 && pt[1] < y + h - 8) {
              out += `<text x="${pt[0].toFixed(1)}" y="${pt[1].toFixed(1)}">${lb.code}</text>`;
            }
          }
          out += '</g>';
        }

        return out;
      },

      onLegendItems(ctx, settings) {
        if (!settings.showCapitalsMain || !ctx.pr || !ctx.rect) return [];
        const capitals = root.CARTO_BRAZIL_CAPITALS || [];
        const { x, y, w, h } = ctx.rect;
        const visible = capitals.some((cap) => {
          const p = ctx.pr.proj([cap.lon, cap.lat]);
          return p && p[0] >= x + 10 && p[0] <= x + w - 10 && p[1] >= y + 10 && p[1] <= y + h - 10;
        });
        if (!visible) return [];
        return [
          {
            type: 'star',
            color: (ctx.theme && ctx.theme.capitalColor) || '#DC2626',
            label: (ctx.dict && ctx.dict.legendCapital) || 'Capital estadual',
          },
        ];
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
