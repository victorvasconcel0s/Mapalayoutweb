/* ==========================================================================
   CartoBrasil Studio — Plugin Oficial: Quadro de Coordenadas / Memorial Técnico
   --------------------------------------------------------------------------
   Renderiza um quadro técnico de coordenadas SIRGAS 2000 (Geográficas + UTM)
   dos pontos amostrais diretamente na prancha e adiciona exportação de tabela
   em formato LaTeX (\begin{tabular}) e Markdown.
   ========================================================================== */
(function (root) {
  'use strict';

  function buildCoordRows(points, geo, projections) {
    return (points || [])
      .filter((pt) => isFinite(pt.lat) && isFinite(pt.lon))
      .map((pt, idx) => {
        const utm =
          projections && projections.lonLatToUTM
            ? projections.lonLatToUTM(pt.lon, pt.lat)
            : geo.utmInfo(pt.lon, pt.lat);
        return {
          idx: idx + 1,
          name: pt.name || `P${String(idx + 1).padStart(2, '0')}`,
          latDms: geo.formatDMS(pt.lat, 'lat', true),
          lonDms: geo.formatDMS(pt.lon, 'lon', true),
          latDec: pt.lat.toFixed(5),
          lonDec: pt.lon.toFixed(5),
          utmE: utm && isFinite(utm.easting) ? Math.round(utm.easting) : null,
          utmN: utm && isFinite(utm.northing) ? Math.round(utm.northing) : null,
          zone: utm ? `${utm.zone}${utm.hemi}` : '—',
        };
      });
  }

  function generateLatexTable(points, geo, projections) {
    const rows = buildCoordRows(points, geo, projections);
    if (!rows.length) return '% Nenhum ponto amostral cadastrado.';
    const lines = [
      '\\begin{table}[htbp]',
      '  \\centering',
      '  \\caption{Coordenadas dos pontos amostrais (SIRGAS 2000 — Geográficas e UTM).}',
      '  \\label{tab:coordenadas_pontos}',
      '  \\begin{tabular}{clcccc}',
      '    \\hline',
      '    \\textbf{ID} & \\textbf{Ponto} & \\textbf{Latitude} & \\textbf{Longitude} & \\textbf{UTM E (m)} & \\textbf{UTM N (m)} \\\\',
      '    \\hline',
    ];
    for (const r of rows) {
      lines.push(
        `    ${r.idx} & ${r.name} & ${r.latDms} & ${r.lonDms} & ${r.utmE != null ? r.utmE : '-'} & ${r.utmN != null ? r.utmN : '-'} (${r.zone}) \\\\`
      );
    }
    lines.push('    \\hline', '  \\end{tabular}', '\\end{table}');
    return lines.join('\n');
  }

  const manifest = {
    id: 'coord-table-plugin',
    name: 'Quadro de Coordenadas (Memorial UTM)',
    version: '1.0.0',
    author: 'CartoBrasil Core Team',
    category: 'element',
    description:
      'Adiciona um quadro flutuante de coordenadas SIRGAS 2000 / UTM dos pontos amostrais diretamente sobre a prancha e exporta tabela LaTeX/CSV.',
    enabledByDefault: true,
    settingsSchema: [
      {
        key: 'renderOnSheet',
        type: 'boolean',
        label: 'Desenhar quadro de coordenadas na prancha (quando houver pontos)',
        default: false,
      },
      {
        key: 'position',
        type: 'select',
        label: 'Posição do quadro no mapa',
        options: [
          { value: 'bottom-right', label: 'Canto inferior direito' },
          { value: 'top-left', label: 'Canto superior esquerdo' },
        ],
        default: 'bottom-right',
      },
      {
        key: 'maxRows',
        type: 'range',
        label: 'Máximo de pontos no quadro',
        min: 3,
        max: 14,
        step: 1,
        default: 8,
      },
    ],
    api: {
      buildCoordRows,
      generateLatexTable,
    },
    hooks: {
      onSheetOverlay(ctx, settings) {
        if (!settings.renderOnSheet) return '';
        const pts = (ctx.config && ctx.config.samplingPoints) || [];
        if (!pts.length || !ctx.mainResult || !ctx.mainResult.rect) return '';

        const { geo, projections, elements, theme, dict } = ctx;
        const esc = elements.esc;
        const rows = buildCoordRows(pts, geo, projections).slice(0, Number(settings.maxRows) || 8);
        if (!rows.length) return '';

        const r = ctx.mainResult.rect;
        const tableW = Math.min(286, r.w - 30);
        const headerH = 18;
        const subHeaderH = 14;
        const rowH = 13.5;
        const tableH = headerH + subHeaderH + rows.length * rowH + 6;

        const tx =
          settings.position === 'top-left' ? r.x + 12 : r.x + r.w - tableW - 12;
        const ty =
          settings.position === 'top-left' ? r.y + 12 : r.y + r.h - tableH - 12;

        const title = (dict && dict.coordTableTitle) || 'QUADRO DE COORDENADAS (UTM)';
        let s = `<g id="plugin-coord-table">`;
        s += `<rect x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" width="${tableW.toFixed(1)}" height="${tableH.toFixed(1)}" rx="2" fill="${theme.boxBg}" fill-opacity="0.94" stroke="${theme.boxBorder}" stroke-width="0.9"/>`;
        s += `<rect x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" width="${tableW.toFixed(1)}" height="${headerH}" fill="${theme.boxHeaderBg}" stroke="${theme.boxBorder}" stroke-width="0.8"/>`;
        s += `<text x="${(tx + 7).toFixed(1)}" y="${(ty + 12.2).toFixed(1)}" font-family="${theme.fontHeading}" font-size="7.8" font-weight="700" letter-spacing="0.6" fill="${theme.textPrimary}">${esc(title)}</text>`;

        const col1 = tx + 7;
        const col2 = tx + 86;
        const col3 = tx + 160;
        const col4 = tx + 238;
        const sy = ty + headerH + 10.2;

        s += `<g font-family="${theme.fontCoord}" font-size="6.8" font-weight="700" fill="${theme.textMuted}">`;
        s += `<text x="${col1.toFixed(1)}" y="${sy.toFixed(1)}">PONTO</text>`;
        s += `<text x="${col2.toFixed(1)}" y="${sy.toFixed(1)}">ESTE (m)</text>`;
        s += `<text x="${col3.toFixed(1)}" y="${sy.toFixed(1)}">NORTE (m)</text>`;
        s += `<text x="${col4.toFixed(1)}" y="${sy.toFixed(1)}">FUSO</text>`;
        s += `</g>`;
        s += `<line x1="${tx.toFixed(1)}" y1="${(ty + headerH + subHeaderH).toFixed(1)}" x2="${(tx + tableW).toFixed(1)}" y2="${(ty + headerH + subHeaderH).toFixed(1)}" stroke="${theme.boxBorder}" stroke-width="0.6" opacity="0.6"/>`;

        s += `<g font-family="${theme.fontCoord}" font-size="7.1" fill="${theme.textSecondary}">`;
        rows.forEach((row, i) => {
          const ry = ty + headerH + subHeaderH + 10.5 + i * rowH;
          if (i % 2 === 1) {
            s += `<rect x="${(tx + 0.5).toFixed(1)}" y="${(ry - 9.2).toFixed(1)}" width="${(tableW - 1).toFixed(1)}" height="${rowH}" fill="${theme.boxHeaderBg}" fill-opacity="0.45"/>`;
          }
          s += `<text x="${col1.toFixed(1)}" y="${ry.toFixed(1)}" font-weight="600" fill="${theme.textPrimary}">${esc(elements.truncateText(row.name, 14))}</text>`;
          s += `<text x="${col2.toFixed(1)}" y="${ry.toFixed(1)}">${row.utmE != null ? row.utmE.toLocaleString('pt-BR') : row.lonDec}</text>`;
          s += `<text x="${col3.toFixed(1)}" y="${ry.toFixed(1)}">${row.utmN != null ? row.utmN.toLocaleString('pt-BR') : row.latDec}</text>`;
          s += `<text x="${col4.toFixed(1)}" y="${ry.toFixed(1)}">${esc(row.zone)}</text>`;
        });
        s += `</g></g>`;
        return s;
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
