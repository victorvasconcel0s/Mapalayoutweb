/* ==========================================================================
   CartoBrasil Studio v3 — Dicionário Cartográfico Multilíngue (PT-BR / EN / ES)
   --------------------------------------------------------------------------
   • Suporte nativo para publicações nacionais (ABNT/IBGE) e periódicos Q1
   • Extensível pela comunidade via registerLanguage() com fallback em EN
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.i18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const LOCALES = {
    pt: 'pt-BR',
    en: 'en-US',
    es: 'es-ES',
  };

  const DICT = {
    pt: {
      langName: 'Português (ABNT)',
      autoTitleSingle: (mun, uf) => `Mapa de Localização do Município de ${mun} – ${uf}`,
      autoTitleMulti: (count, uf) => `Mapa de Localização da Área de Estudo (${count} Municípios) – ${uf}`,
      autoTitleMultiUF: (count, ufsStr) =>
        `Mapa de Localização da Área de Estudo (${count} Municípios) – ${ufsStr}`,
      autoTitleUF: (ufNome, ufSigla) =>
        `Mapa de Localização do Estado de ${ufNome} (${ufSigla})`,
      autoTitleRegion: (regionName, ufSigla) =>
        `Mapa de Localização da Região de ${regionName} – ${ufSigla}`,
      autoSubtitleSingle: (ufNome, regiaoNome) => `${ufNome} · Região ${regiaoNome} · Brasil`,
      autoSubtitleMulti: (ufNome) => `Recorte Territorial Composto · ${ufNome}, Brasil`,
      autoSubtitleMultiUF: (ufsListStr) =>
        `Recorte Territorial Interestadual · ${ufsListStr} · Brasil`,
      insetSouthAmerica: (ufSigla) => `Posição de ${ufSigla} no Brasil e América do Sul`,
      insetState: (ufNome) => `Enquadramento em ${ufNome}`,
      insetRegionalMultiUF: (ufsSiglas) => `Enquadramento Regional (${ufsSiglas})`,
      legendTitle: 'CONVENÇÕES CARTOGRÁFICAS',
      legendMunSingle: (mun) => `Município de ${mun}`,
      legendStudyArea: 'Área de estudo selecionada',
      legendDirectNeighbors: 'Municípios limítrofes',
      legendOtherMunicipalities: 'Demais municípios (UF)',
      legendNeighborStates: 'Unidades da Federação vizinhas',
      legendNeighborCountries: 'Países sul-americanos',
      legendStateBorder: 'Limite estadual (UF)',
      legendNationalBorder: 'Limite internacional',
      legendMunicipalBorder: 'Limite municipal',
      legendExtentBox: 'Enquadramento do mapa principal',
      legendOcean: 'Massa d’água oceânica',
      legendPointsDefault: 'Pontos amostrais / interesse',
      legendChoroplethDefault: 'Indicador temático (coroplético)',
      legendNoData: 'Sem dados',
      legendCustomLayer: 'Camada vetorial importada',
      legendCapital: 'Capital estadual',
      metaTitle: 'INFORMAÇÕES CARTOGRÁFICAS',
      metaDatum: 'SRC / Datum: Geográfico SIRGAS 2000 (EPSG:4674)',
      metaProjection: (crsName, epsg) =>
        `SRC / Projeção: ${crsName}${epsg ? ` (EPSG:${epsg})` : ''}`,
      metaConvergence: (degStr) => `Convergência meridiana: ${degStr}`,
      metaScaleLabel: (scaleStr) => `Escala 1:${scaleStr}`,
      metaUtm: (zone, hemi, cm, epsg) => `Ref. métrica: UTM Fuso ${zone}${hemi} (MC ${cm}°) · EPSG:${epsg}`,
      metaSource: (year) => `Fonte: IBGE — Malhas Territoriais v3 (${year}) & Natural Earth`,
      metaStats: (ibge, areaKm2, pop) =>
        `IBGE: ${ibge} · Área: ${areaKm2} km²${pop ? ` · Pop. (2022): ${pop} hab.` : ''}`,
      metaStatsMulti: (count, areaKm2, pop) =>
        `Recorte: ${count} mun. · Área: ${areaKm2} km²${pop ? ` · Pop. (2022): ${pop}` : ''}`,
      metaAuthor: (author) => `Elaboração: ${author || 'Autoria própria'}`,
      metaScaleDate: (scale, date) => `Escala numérica aprox.: 1:${scale}  ·  Data: ${date}`,
      oceanAtlantic: 'OCEANO ATLÂNTICO',
      oceanPacific: 'OCEANO PACÍFICO',
      equatorLine: 'Equador 0°',
      tropicCapricorn: 'Trópico de Capricórnio 23°26′S',
      northLetter: 'N',
      northTrue: 'NV',
      northGrid: 'NG',
      convergenceLabel: 'Convergência meridiana',
      scaleBarUnitsKm: 'km',
      scaleBarUnitsM: 'm',
      coordTableTitle: 'QUADRO DE COORDENADAS DOS PONTOS AMOSTRAIS',
      coordTableId: 'ID',
      coordTableName: 'Ponto / Descrição',
      coordTableLat: 'Latitude',
      coordTableLon: 'Longitude',
      coordTableUtmE: 'UTM E (m)',
      coordTableUtmN: 'UTM N (m)',
      coordTableZone: 'Fuso',
      carimboProject: 'PROJETO / TÍTULO',
      carimboArea: 'UNIDADE TERRITORIAL',
      carimboDatum: 'SISTEMA DE REFERÊNCIA',
      carimboUtm: 'FUSO UTM / EPSG',
      carimboScale: 'ESCALA INDICADA',
      carimboCodeArea: 'CÓDIGO IBGE / ÁREA',
      carimboAuthor: 'RESPONSÁVEL / INSTITUIÇÃO',
      carimboDateSheet: 'DATA / FOLHA',
      sheetOne: 'PRANCHA 01/01',
    },

    en: {
      langName: 'English (Journal Q1)',
      autoTitleSingle: (mun, uf) => `Location Map of ${mun} Municipality, ${uf}, Brazil`,
      autoTitleMulti: (count, uf) => `Study Area Location Map (${count} Municipalities) – ${uf}, Brazil`,
      autoTitleMultiUF: (count, ufsStr) =>
        `Study Area Location Map (${count} Municipalities) – ${ufsStr}, Brazil`,
      autoTitleUF: (ufNome, ufSigla) =>
        `Location Map of the State of ${ufNome} (${ufSigla}), Brazil`,
      autoTitleRegion: (regionName, ufSigla) =>
        `Location Map of ${regionName} Region – ${ufSigla}, Brazil`,
      autoSubtitleSingle: (ufNome, regiaoNome) => `State of ${ufNome} · ${regiaoNome} Region · Federative Republic of Brazil`,
      autoSubtitleMulti: (ufNome) => `Regional Study Area · State of ${ufNome}, Brazil`,
      autoSubtitleMultiUF: (ufsListStr) =>
        `Interstate Study Area · ${ufsListStr} · Brazil`,
      insetSouthAmerica: (ufSigla) => `Location of ${ufSigla} in Brazil & South America`,
      insetState: (ufNome) => `Location within ${ufNome} State`,
      insetRegionalMultiUF: (ufsSiglas) => `Regional Context (${ufsSiglas})`,
      legendTitle: 'MAP LEGEND',
      legendMunSingle: (mun) => `${mun} Municipality (Study Area)`,
      legendStudyArea: 'Selected Study Area',
      legendDirectNeighbors: 'Bordering municipalities',
      legendOtherMunicipalities: 'Other state municipalities',
      legendNeighborStates: 'Adjacent Brazilian states',
      legendNeighborCountries: 'South American countries',
      legendStateBorder: 'State boundary',
      legendNationalBorder: 'International boundary',
      legendMunicipalBorder: 'Municipal boundary',
      legendExtentBox: 'Main map extent',
      legendOcean: 'Ocean / Water bodies',
      legendPointsDefault: 'Sampling sites / Study points',
      legendChoroplethDefault: 'Thematic indicator (choropleth)',
      legendNoData: 'No data',
      legendCustomLayer: 'Imported vector layer',
      legendCapital: 'State capital',
      metaTitle: 'CARTOGRAPHIC METADATA',
      metaDatum: 'CRS / Datum: SIRGAS 2000 Geographic (EPSG:4674)',
      metaProjection: (crsName, epsg) =>
        `CRS / Projection: ${crsName}${epsg ? ` (EPSG:${epsg})` : ''}`,
      metaConvergence: (degStr) => `Meridian convergence: ${degStr}`,
      metaScaleLabel: (scaleStr) => `Scale 1:${scaleStr}`,
      metaUtm: (zone, hemi, cm, epsg) => `Local Metric Ref.: UTM Zone ${zone}${hemi} (CM ${cm}°) · EPSG:${epsg}`,
      metaSource: (year) => `Data Sources: IBGE Territorial Meshes v3 (${year}) & Natural Earth`,
      metaStats: (ibge, areaKm2, pop) =>
        `IBGE Code: ${ibge} · Area: ${areaKm2} km²${pop ? ` · Pop. (2022): ${pop}` : ''}`,
      metaStatsMulti: (count, areaKm2, pop) =>
        `Coverage: ${count} municipalities · Total Area: ${areaKm2} km²${pop ? ` · Pop.: ${pop}` : ''}`,
      metaAuthor: (author) => `Cartography: ${author || 'The Authors'}`,
      metaScaleDate: (scale, date) => `Approx. Scale: 1:${scale}  ·  Date: ${date}`,
      oceanAtlantic: 'ATLANTIC OCEAN',
      oceanPacific: 'PACIFIC OCEAN',
      equatorLine: 'Equator 0°',
      tropicCapricorn: 'Tropic of Capricorn 23°26′S',
      northLetter: 'N',
      northTrue: 'TN',
      northGrid: 'GN',
      convergenceLabel: 'Meridian convergence',
      scaleBarUnitsKm: 'km',
      scaleBarUnitsM: 'm',
      coordTableTitle: 'SAMPLING POINTS COORDINATE TABLE',
      coordTableId: 'ID',
      coordTableName: 'Point / Name',
      coordTableLat: 'Latitude',
      coordTableLon: 'Longitude',
      coordTableUtmE: 'UTM E (m)',
      coordTableUtmN: 'UTM N (m)',
      coordTableZone: 'Zone',
      carimboProject: 'PROJECT / MAP TITLE',
      carimboArea: 'STUDY AREA',
      carimboDatum: 'COORDINATE SYSTEM',
      carimboUtm: 'UTM ZONE / EPSG',
      carimboScale: 'NOMINAL SCALE',
      carimboCodeArea: 'IBGE ID / AREA',
      carimboAuthor: 'AUTHOR / AFFILIATION',
      carimboDateSheet: 'DATE / SHEET',
      sheetOne: 'SHEET 01/01',
    },

    es: {
      langName: 'Español (LatAm)',
      autoTitleSingle: (mun, uf) => `Mapa de Ubicación del Municipio de ${mun} – ${uf}, Brasil`,
      autoTitleMulti: (count, uf) => `Mapa de Ubicación del Área de Estudio (${count} Municipios) – ${uf}`,
      autoTitleMultiUF: (count, ufsStr) =>
        `Mapa de Ubicación del Área de Estudio (${count} Municipios) – ${ufsStr}`,
      autoTitleUF: (ufNome, ufSigla) =>
        `Mapa de Ubicación del Estado de ${ufNome} (${ufSigla}), Brasil`,
      autoTitleRegion: (regionName, ufSigla) =>
        `Mapa de Ubicación de la Región de ${regionName} – ${ufSigla}, Brasil`,
      autoSubtitleSingle: (ufNome, regiaoNome) => `Estado de ${ufNome} · Región ${regiaoNome} · Brasil`,
      autoSubtitleMulti: (ufNome) => `Recorte Territorial · Estado de ${ufNome}, Brasil`,
      autoSubtitleMultiUF: (ufsListStr) =>
        `Recorte Territorial Interestatal · ${ufsListStr} · Brasil`,
      insetSouthAmerica: (ufSigla) => `Ubicación de ${ufSigla} en Brasil y Sudamérica`,
      insetState: (ufNome) => `Encuadre en ${ufNome}`,
      insetRegionalMultiUF: (ufsSiglas) => `Encuadre Regional (${ufsSiglas})`,
      legendTitle: 'LEYENDA CARTOGRÁFICA',
      legendMunSingle: (mun) => `Municipio de ${mun}`,
      legendStudyArea: 'Área de estudio seleccionada',
      legendDirectNeighbors: 'Municipios limítrofes',
      legendOtherMunicipalities: 'Otros municipios (UF)',
      legendNeighborStates: 'Estados vecinos',
      legendNeighborCountries: 'Países sudamericanos',
      legendStateBorder: 'Límite estatal',
      legendNationalBorder: 'Límite internacional',
      legendMunicipalBorder: 'Límite municipal',
      legendExtentBox: 'Extensión del mapa principal',
      legendOcean: 'Océano / Masa de agua',
      legendPointsDefault: 'Puntos de muestreo',
      legendChoroplethDefault: 'Indicador temático (coroplético)',
      legendNoData: 'Sin datos',
      legendCustomLayer: 'Capa vectorial importada',
      legendCapital: 'Capital estatal',
      metaTitle: 'INFORMACIÓN CARTOGRÁFICA',
      metaDatum: 'SRC / Datum: SIRGAS 2000 Geográfico (EPSG:4674)',
      metaProjection: (crsName, epsg) =>
        `SRC / Proyección: ${crsName}${epsg ? ` (EPSG:${epsg})` : ''}`,
      metaConvergence: (degStr) => `Convergencia meridiana: ${degStr}`,
      metaScaleLabel: (scaleStr) => `Escala 1:${scaleStr}`,
      metaUtm: (zone, hemi, cm, epsg) => `Ref. métrica: UTM Zona ${zone}${hemi} (MC ${cm}°) · EPSG:${epsg}`,
      metaSource: (year) => `Fuente: IBGE — Mallas Territoriales v3 (${year}) & Natural Earth`,
      metaStats: (ibge, areaKm2, pop) =>
        `Código IBGE: ${ibge} · Área: ${areaKm2} km²${pop ? ` · Pob. (2022): ${pop}` : ''}`,
      metaStatsMulti: (count, areaKm2, pop) =>
        `Cobertura: ${count} municipios · Área total: ${areaKm2} km²${pop ? ` · Pob.: ${pop}` : ''}`,
      metaAuthor: (author) => `Elaboración: ${author || 'Autoría propia'}`,
      metaScaleDate: (scale, date) => `Escala aprox.: 1:${scale}  ·  Fecha: ${date}`,
      oceanAtlantic: 'OCÉANO ATLÁNTICO',
      oceanPacific: 'OCÉANO PACÍFICO',
      equatorLine: 'Ecuador 0°',
      tropicCapricorn: 'Trópico de Capricornio 23°26′S',
      northLetter: 'N',
      northTrue: 'NV',
      northGrid: 'NC',
      convergenceLabel: 'Convergencia meridiana',
      scaleBarUnitsKm: 'km',
      scaleBarUnitsM: 'm',
      coordTableTitle: 'CUADRO DE COORDENADAS DE PUNTOS DE MUESTREO',
      coordTableId: 'ID',
      coordTableName: 'Punto / Nombre',
      coordTableLat: 'Latitud',
      coordTableLon: 'Longitud',
      coordTableUtmE: 'UTM E (m)',
      coordTableUtmN: 'UTM N (m)',
      coordTableZone: 'Zona',
      carimboProject: 'PROYECTO / TÍTULO',
      carimboArea: 'UNIDAD TERRITORIAL',
      carimboDatum: 'SISTEMA DE REFERENCIA',
      carimboUtm: 'ZONA UTM / EPSG',
      carimboScale: 'ESCALA NUMÉRICA',
      carimboCodeArea: 'CÓDIGO IBGE / ÁREA',
      carimboAuthor: 'AUTOR / INSTITUCIÓN',
      carimboDateSheet: 'FECHA / LÁMINA',
      sheetOne: 'LÁMINA 01/01',
    },
  };

  /**
   * Registra um novo idioma ou sobrescreve chaves de um idioma existente.
   * Chaves ausentes herdam automaticamente do dicionário inglês (`en`) para
   * garantir que traduções parciais da comunidade nunca quebrem a renderização.
   */
  function registerLanguage(code, dictObj) {
    if (typeof code !== 'string' || !code.trim()) {
      throw new Error('registerLanguage: código de idioma inválido.');
    }
    if (!dictObj || typeof dictObj !== 'object') {
      throw new Error('registerLanguage: objeto de tradução inválido.');
    }
    const cleanCode = code.trim().toLowerCase();
    const base = DICT[cleanCode] || DICT.en;
    const merged = Object.assign({}, DICT.en, base, dictObj);
    if (!merged.langName) {
      merged.langName = cleanCode.toUpperCase();
    }
    DICT[cleanCode] = merged;
    if (typeof dictObj.locale === 'string' && dictObj.locale.trim()) {
      LOCALES[cleanCode] = dictObj.locale.trim();
    } else if (!LOCALES[cleanCode]) {
      LOCALES[cleanCode] = cleanCode;
    }
    return merged;
  }

  /** Lista todos os idiomas registrados (nativos + comunidade). */
  function listLanguages() {
    return Object.keys(DICT).map((code) => ({
      code,
      name: DICT[code].langName || code.toUpperCase(),
    }));
  }

  function get(lang) {
    const key = typeof lang === 'string' ? lang.trim().toLowerCase() : 'pt';
    return DICT[key] || DICT.pt;
  }

  function resolveLocale(lang) {
    const key = typeof lang === 'string' ? lang.trim().toLowerCase() : 'pt';
    return LOCALES[key] || 'pt-BR';
  }

  function formatDate(lang) {
    const locale = resolveLocale(lang);
    try {
      return new Date().toLocaleDateString(locale);
    } catch (_e) {
      return new Date().toLocaleDateString('en-US');
    }
  }

  function formatNumber(n, lang, decimals = 0) {
    const locale = resolveLocale(lang);
    const num = Number(n);
    if (!isFinite(num)) return String(n);
    try {
      return num.toLocaleString(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
    } catch (_e) {
      return num.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
    }
  }

  return {
    get,
    registerLanguage,
    listLanguages,
    formatDate,
    formatNumber,
  };
});
