/* ==========================================================================
   CartoBrasil Studio — Plugin Oficial: Exportador SIG Avançado (KML / PGW / CSV)
   --------------------------------------------------------------------------
   Estende o menu de exportação da prancha com formatos de interoperabilidade:
   • KML (Google Earth Pro) com polígonos da área de estudo + pontos amostrais
   • CSV de Pontos Amostrais completo (Decimal, DMS e UTM SIRGAS 2000)
   • World File (.pgw + .prj WKT SIRGAS 2000) para georreferenciar a prancha no QGIS
   ========================================================================== */
(function (root) {
  'use strict';

  function escXml(str) {
    return String(str == null ? '' : str).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  function downloadText(content, filename, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function ringToKmlCoords(ring) {
    return ring.map((c) => `${Number(c[0]).toFixed(6)},${Number(c[1]).toFixed(6)},0`).join(' ');
  }

  function geometryToKml(geom) {
    if (!geom) return '';
    if (geom.type === 'Polygon') {
      const outer = `<outerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(geom.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs>`;
      const holes = geom.coordinates
        .slice(1)
        .map(
          (h) =>
            `<innerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(h)}</coordinates></LinearRing></innerBoundaryIs>`
        )
        .join('');
      return `<Polygon>${outer}${holes}</Polygon>`;
    }
    if (geom.type === 'MultiPolygon') {
      return `<MultiGeometry>${geom.coordinates
        .map((poly) => geometryToKml({ type: 'Polygon', coordinates: poly }))
        .join('')}</MultiGeometry>`;
    }
    if (geom.type === 'LineString') {
      return `<LineString><coordinates>${ringToKmlCoords(geom.coordinates)}</coordinates></LineString>`;
    }
    if (geom.type === 'Point') {
      return `<Point><coordinates>${geom.coordinates[0]},${geom.coordinates[1]},0</coordinates></Point>`;
    }
    return '';
  }

  function buildKML(bundle, config) {
    const name = bundle.primaryItem ? `${bundle.primaryItem.nome} - ${bundle.primaryItem.ufSigla}` : 'CartoBrasil';
    let placemarks = '';
    for (let i = 0; i < (bundle.studyFeatures || []).length; i++) {
      const f = bundle.studyFeatures[i];
      const item = (bundle.allItems && bundle.allItems[i]) || bundle.primaryItem;
      placemarks += `
    <Placemark>
      <name>${escXml(item ? `${item.nome} (${item.ufSigla})` : 'Área de Estudo')}</name>
      <description>${escXml(`IBGE: ${item ? item.id : ''} · Datum: SIRGAS 2000 (EPSG:4674)`)}</description>
      <styleUrl>#studyStyle</styleUrl>
      ${geometryToKml(f.geometry)}
    </Placemark>`;
    }
    for (const pt of (config && config.samplingPoints) || []) {
      if (!isFinite(pt.lat) || !isFinite(pt.lon)) continue;
      placemarks += `
    <Placemark>
      <name>${escXml(pt.name || 'Ponto')}</name>
      <description>${escXml(`Lat: ${pt.lat.toFixed(6)}, Lon: ${pt.lon.toFixed(6)}`)}</description>
      <Point><coordinates>${pt.lon.toFixed(6)},${pt.lat.toFixed(6)},0</coordinates></Point>
    </Placemark>`;
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escXml(name)} — CartoBrasil Studio</name>
    <Style id="studyStyle">
      <LineStyle><color>ff222222</color><width>2</width></LineStyle>
      <PolyStyle><color>662a33b8</color></PolyStyle>
    </Style>${placemarks}
  </Document>
</kml>`;
  }

  function buildPointsCSV(config, geo, projections) {
    const header = 'id;nome;latitude_dec;longitude_dec;latitude_dms;longitude_dms;utm_easting_m;utm_northing_m;utm_fuso;epsg_utm;simbolo;cor';
    const rows = ((config && config.samplingPoints) || [])
      .filter((pt) => isFinite(pt.lat) && isFinite(pt.lon))
      .map((pt, idx) => {
        const utm =
          projections && projections.lonLatToUTM
            ? projections.lonLatToUTM(pt.lon, pt.lat)
            : geo.utmInfo(pt.lon, pt.lat);
        return [
          idx + 1,
          `"${String(pt.name || `P${idx + 1}`).replace(/"/g, '""')}"`,
          pt.lat.toFixed(6),
          pt.lon.toFixed(6),
          `"${geo.formatDMS(pt.lat, 'lat', true)}"`,
          `"${geo.formatDMS(pt.lon, 'lon', true)}"`,
          utm && isFinite(utm.easting) ? utm.easting.toFixed(2) : '',
          utm && isFinite(utm.northing) ? utm.northing.toFixed(2) : '',
          utm ? `${utm.zone}${utm.hemi}` : '',
          utm ? utm.epsg : '',
          pt.shape || 'circle',
          pt.color || '#F59E0B',
        ].join(';');
      });
    return '\uFEFF' + [header, ...rows].join('\n');
  }

  function buildWorldFilePackage(sheetMeta, dpi = 300) {
    const pr = sheetMeta.mainResult.pr;
    const scaleFactor = dpi / 96;
    // Pixel origin at top-left of the ENTIRE sheet at target DPI
    const topLeftRaw = pr.pxToRaw([0, 0]);
    const stepXRaw = pr.pxToRaw([1 / scaleFactor, 0]);
    const stepYRaw = pr.pxToRaw([0, 1 / scaleFactor]);
    const dx = stepXRaw[0] - topLeftRaw[0];
    const dy = stepYRaw[1] - topLeftRaw[1];
    const pgw = [
      dx.toFixed(10),
      '0.0000000000',
      '0.0000000000',
      dy.toFixed(10),
      (topLeftRaw[0] + dx / 2).toFixed(10),
      (topLeftRaw[1] + dy / 2).toFixed(10),
    ].join('\n');

    const prjSirgas =
      'GEOGCS["SIRGAS 2000",DATUM["Sistema_de_Referencia_Geocentrico_para_las_AmericaS_2000",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4674"]]';
    return { pgw, prj: prjSirgas };
  }

  const manifest = {
    id: 'georef-exporter',
    name: 'Exportador SIG Avançado (KML / CSV UTM / World File)',
    version: '1.0.0',
    author: 'CartoBrasil Core Team',
    category: 'exporter',
    description:
      'Adiciona exportação KML (Google Earth), tabela CSV com coordenadas UTM SIRGAS 2000 e World File (.pgw/.prj) para QGIS.',
    enabledByDefault: true,
    api: {
      buildKML,
      buildPointsCSV,
      buildWorldFilePackage,
    },
    exporters: [
      {
        id: 'kml',
        label: 'KML (Google Earth Pro)',
        description: 'Área de estudo + pontos amostrais em SIRGAS 2000',
        run(ctx) {
          const xml = buildKML(ctx.bundle, ctx.config);
          const name = `${ctx.baseFilename}_sirgas2000.kml`;
          downloadText(xml, name, 'application/vnd.google-earth.kml+xml;charset=utf-8');
          return { filename: name };
        },
      },
      {
        id: 'csv-utm',
        label: 'CSV Coordenadas (Decimal + DMS + UTM)',
        description: 'Planilha compatível com Excel PT-BR e QGIS',
        run(ctx) {
          if (!ctx.config.samplingPoints || !ctx.config.samplingPoints.length) {
            throw new Error('Adicione ao menos 1 ponto amostral para exportar a tabela CSV.');
          }
          const csv = buildPointsCSV(ctx.config, ctx.geo, ctx.projections);
          const name = `${ctx.baseFilename}_pontos_utm.csv`;
          downloadText(csv, name, 'text/csv;charset=utf-8');
          return { filename: name };
        },
      },
      {
        id: 'worldfile-pgw',
        label: 'World File QGIS (.pgw 300 DPI + .prj)',
        description: 'Georreferenciamento para sobrepor o PNG 300 DPI no QGIS',
        run(ctx) {
          const pkg = buildWorldFilePackage(ctx.sheetMeta, 300);
          const pgwName = `${ctx.baseFilename}_300dpi.pgw`;
          const prjName = `${ctx.baseFilename}_300dpi.prj`;
          downloadText(pkg.pgw, pgwName, 'text/plain;charset=utf-8');
          downloadText(pkg.prj, prjName, 'text/plain;charset=utf-8');
          return { filename: `${pgwName} + ${prjName}` };
        },
      },
    ],
  };

  if (root.CartoBrasil && root.CartoBrasil.plugins) {
    root.CartoBrasil.plugins.register(manifest);
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = manifest;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
