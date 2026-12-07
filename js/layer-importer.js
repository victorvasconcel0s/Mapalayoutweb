/* ==========================================================================
   CartoBrasil Studio — Importador Vetorial Multi-Formato SIG (Zero Deps)
   --------------------------------------------------------------------------
   • Suporta GeoJSON, KML, GPX, WKT (incl. SRID / Z / M / ZM) e tabelas CSV
   • Parser XML híbrido: DOMParser nativo no navegador + parser em árvore
     tolerante a falhas para Node.js e arquivos malformados
   • CSV de coordenadas geográficas (graus decimais `.` / `,` e GMS/DMS)
     OU coordenadas UTM SIRGAS 2000 com conversão via CartoBrasil.projections
   • Normalização RFC 7946, cálculo de BBox e estilização cartográfica inteligente
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.layerImporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  let layerSeq = 0;

  /* ==================== UTILITÁRIOS DE TEXTO E COORDENADAS ==================== */

  function stripBOM(text) {
    return typeof text === 'string' ? text.replace(/^\uFEFF/, '') : '';
  }

  function normalizeText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function normalizeHeaderKey(header) {
    return normalizeText(header)
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function isValidLonLat(lon, lat) {
    return (
      typeof lon === 'number' &&
      typeof lat === 'number' &&
      Number.isFinite(lon) &&
      Number.isFinite(lat) &&
      lon >= -180 &&
      lon <= 180 &&
      lat >= -90 &&
      lat <= 90
    );
  }

  function cleanPosition(pos) {
    if (!Array.isArray(pos) || pos.length < 2) return null;
    const lon = Number(pos[0]);
    const lat = Number(pos[1]);
    if (!isValidLonLat(lon, lat)) return null;
    if (pos.length >= 3 && pos[2] !== null && pos[2] !== undefined && pos[2] !== '') {
      const z = Number(pos[2]);
      if (Number.isFinite(z)) return [lon, lat, z];
    }
    return [lon, lat];
  }

  function cleanPositionsArray(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const p = cleanPosition(arr[i]);
      if (p) out.push(p);
    }
    return out;
  }

  function cleanLinearRing(arr) {
    const pts = cleanPositionsArray(arr);
    if (pts.length < 3) return null;
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      pts.push(first.slice());
    }
    return pts.length >= 4 ? pts : null;
  }

  function normalizeGeometry(geom) {
    if (!geom || typeof geom !== 'object' || typeof geom.type !== 'string') return null;

    switch (geom.type) {
      case 'Point': {
        const pt = cleanPosition(geom.coordinates);
        return pt ? { type: 'Point', coordinates: pt } : null;
      }
      case 'MultiPoint': {
        const pts = cleanPositionsArray(geom.coordinates);
        return pts.length >= 1 ? { type: 'MultiPoint', coordinates: pts } : null;
      }
      case 'LineString': {
        const pts = cleanPositionsArray(geom.coordinates);
        return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
      }
      case 'MultiLineString': {
        if (!Array.isArray(geom.coordinates)) return null;
        const lines = [];
        for (let i = 0; i < geom.coordinates.length; i++) {
          const line = cleanPositionsArray(geom.coordinates[i]);
          if (line.length >= 2) lines.push(line);
        }
        return lines.length >= 1 ? { type: 'MultiLineString', coordinates: lines } : null;
      }
      case 'Polygon': {
        if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) return null;
        const outer = cleanLinearRing(geom.coordinates[0]);
        if (!outer) return null;
        const rings = [outer];
        for (let i = 1; i < geom.coordinates.length; i++) {
          const hole = cleanLinearRing(geom.coordinates[i]);
          if (hole) rings.push(hole);
        }
        return { type: 'Polygon', coordinates: rings };
      }
      case 'MultiPolygon': {
        if (!Array.isArray(geom.coordinates)) return null;
        const polys = [];
        for (let i = 0; i < geom.coordinates.length; i++) {
          const rawPoly = geom.coordinates[i];
          if (!Array.isArray(rawPoly) || rawPoly.length === 0) continue;
          const outer = cleanLinearRing(rawPoly[0]);
          if (!outer) continue;
          const rings = [outer];
          for (let h = 1; h < rawPoly.length; h++) {
            const hole = cleanLinearRing(rawPoly[h]);
            if (hole) rings.push(hole);
          }
          polys.push(rings);
        }
        return polys.length >= 1 ? { type: 'MultiPolygon', coordinates: polys } : null;
      }
      case 'GeometryCollection': {
        if (!Array.isArray(geom.geometries)) return null;
        const geoms = [];
        for (let i = 0; i < geom.geometries.length; i++) {
          const g = normalizeGeometry(geom.geometries[i]);
          if (g) geoms.push(g);
        }
        return geoms.length >= 1 ? { type: 'GeometryCollection', geometries: geoms } : null;
      }
      default:
        return null;
    }
  }

  function walkGeometryPositions(geom, fn) {
    if (!geom) return;
    if (geom.type === 'GeometryCollection') {
      for (let i = 0; i < geom.geometries.length; i++) walkGeometryPositions(geom.geometries[i], fn);
      return;
    }
    const coords = geom.coordinates;
    if (!coords) return;
    if (geom.type === 'Point') {
      fn(coords);
    } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
      for (let i = 0; i < coords.length; i++) fn(coords[i]);
    } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
      for (let i = 0; i < coords.length; i++) {
        for (let j = 0; j < coords[i].length; j++) fn(coords[i][j]);
      }
    } else if (geom.type === 'MultiPolygon') {
      for (let i = 0; i < coords.length; i++) {
        for (let j = 0; j < coords[i].length; j++) {
          for (let k = 0; k < coords[i][j].length; k++) fn(coords[i][j][k]);
        }
      }
    }
  }

  function computeBBox(features) {
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    let found = false;

    for (let i = 0; i < features.length; i++) {
      walkGeometryPositions(features[i].geometry, (p) => {
        found = true;
        if (p[0] < minLon) minLon = p[0];
        if (p[1] < minLat) minLat = p[1];
        if (p[0] > maxLon) maxLon = p[0];
        if (p[1] > maxLat) maxLat = p[1];
      });
    }

    return found ? [minLon, minLat, maxLon, maxLat] : null;
  }

  function buildFeatureCollection(rawFeatures) {
    const features = [];
    for (let i = 0; i < rawFeatures.length; i++) {
      const f = rawFeatures[i];
      if (!f || !f.geometry) continue;
      const cleanGeom = normalizeGeometry(f.geometry);
      if (!cleanGeom) continue;
      const props =
        f.properties && typeof f.properties === 'object' && !Array.isArray(f.properties)
          ? Object.assign({}, f.properties)
          : {};
      const feat = { type: 'Feature', properties: props, geometry: cleanGeom };
      if (f.id !== undefined && f.id !== null) feat.id = f.id;
      features.push(feat);
    }
    return {
      type: 'FeatureCollection',
      bbox: computeBBox(features),
      features,
    };
  }

  /* ==================== DETECÇÃO DE FORMATO ==================== */

  const WKT_HEAD_RE =
    /^(?:SRID\s*=\s*\d+\s*;\s*)?(?:POINT|MULTIPOINT|LINESTRING|MULTILINESTRING|POLYGON|MULTIPOLYGON|GEOMETRYCOLLECTION)\s*(?:ZM|Z|M)?\s*(?:\(|EMPTY\b)/i;

  function detectFormat(filename = '', text = '') {
    const cleanName = String(filename || '').trim().toLowerCase();
    const extMatch = cleanName.match(/\.([a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    const sample = stripBOM(String(text || '')).trim();

    if (ext === 'geojson') return 'geojson';
    if (ext === 'kml') return 'kml';
    if (ext === 'gpx') return 'gpx';
    if (ext === 'wkt') return 'wkt';
    if (ext === 'csv' || ext === 'tsv') return 'csv';
    if (ext === 'json') {
      if (!sample || sample.startsWith('{') || sample.startsWith('[')) return 'geojson';
    }

    if (!sample) return 'unknown';

    // Checagem de GeoJSON por conteúdo
    if (sample.startsWith('{')) {
      if (
        /"type"\s*:\s*"(?:FeatureCollection|Feature|Point|MultiPoint|LineString|MultiLineString|Polygon|MultiPolygon|GeometryCollection)"/.test(
          sample
        )
      ) {
        return 'geojson';
      }
    }

    // Checagem de XML (KML / GPX)
    if (sample.startsWith('<')) {
      if (/<(?:[a-z0-9_-]+:)?kml\b|opengis\.net\/kml|<(?:[a-z0-9_-]+:)?Placemark\b/i.test(sample)) {
        return 'kml';
      }
      if (
        /<(?:[a-z0-9_-]+:)?gpx\b|topografix\.com\/GPX|<(?:[a-z0-9_-]+:)?(?:wpt|trk|rte)\b/i.test(
          sample
        )
      ) {
        return 'gpx';
      }
    }

    // Checagem de WKT
    const firstNonEmpty = sample
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (firstNonEmpty && WKT_HEAD_RE.test(firstNonEmpty)) {
      return 'wkt';
    }

    // Checagem de CSV / tabela delimitada
    const lines = sample
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length >= 2) {
      const header = lines[0];
      if (header.includes(';') || header.includes(',') || header.includes('\t')) {
        return 'csv';
      }
    }

    return 'unknown';
  }

  /* ==================== PARSER GEOJSON ==================== */

  function parseGeoJSON(input) {
    let obj = input;
    if (typeof input === 'string') {
      const cleaned = stripBOM(input).trim();
      if (!cleaned) {
        throw new Error('Conteúdo GeoJSON vazio.');
      }
      try {
        obj = JSON.parse(cleaned);
      } catch (_err) {
        throw new Error('GeoJSON malformado: não foi possível interpretar o JSON.');
      }
    }

    if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string') {
      throw new Error('Objeto GeoJSON inválido: propriedade "type" ausente ou inválida.');
    }

    if (obj.type === 'FeatureCollection') {
      if (!Array.isArray(obj.features)) {
        throw new Error('FeatureCollection GeoJSON inválido: propriedade "features" ausente.');
      }
      return buildFeatureCollection(obj.features);
    }

    if (obj.type === 'Feature') {
      return buildFeatureCollection([obj]);
    }

    // Geometria avulsa
    const geom = normalizeGeometry(obj);
    if (!geom) {
      throw new Error(`Geometria GeoJSON inválida ou não suportada ("${obj.type}").`);
    }
    return buildFeatureCollection([{ type: 'Feature', properties: {}, geometry: geom }]);
  }

  /* ==================== PARSER XML HÍBRIDO (BROWSER + NODE.JS) ==================== */

  function decodeXmlEntities(str) {
    if (!str || str.indexOf('&') === -1) return str || '';
    return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, ent) => {
      switch (ent) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (ent.startsWith('#x') || ent.startsWith('#X')) {
            const code = parseInt(ent.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : full;
          }
          if (ent.startsWith('#')) {
            const code = parseInt(ent.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : full;
          }
          return full;
        }
      }
    });
  }

  function localTagName(rawName) {
    const s = String(rawName || '').trim();
    const colon = s.lastIndexOf(':');
    return (colon >= 0 ? s.slice(colon + 1) : s).toLowerCase();
  }

  function makeXmlNode(tag, attrs) {
    return {
      tag,
      attrs: attrs || {},
      children: [],
      textParts: [],
      textContent() {
        let out = this.textParts.join('');
        for (let i = 0; i < this.children.length; i++) {
          out += this.children[i].textContent();
        }
        return out;
      },
      getChild(name) {
        const target = name.toLowerCase();
        for (let i = 0; i < this.children.length; i++) {
          if (this.children[i].tag === target) return this.children[i];
        }
        return null;
      },
      getChildren(name) {
        const target = name.toLowerCase();
        const out = [];
        for (let i = 0; i < this.children.length; i++) {
          if (this.children[i].tag === target) out.push(this.children[i]);
        }
        return out;
      },
      findAll(name) {
        const target = name.toLowerCase();
        const out = [];
        const stack = [...this.children].reverse();
        while (stack.length > 0) {
          const cur = stack.pop();
          if (cur.tag === target) out.push(cur);
          for (let i = cur.children.length - 1; i >= 0; i--) {
            stack.push(cur.children[i]);
          }
        }
        return out;
      },
    };
  }

  function parseXmlAttributes(attrStr) {
    const attrs = {};
    if (!attrStr || !attrStr.trim()) return attrs;
    const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
      const key = localTagName(m[1]);
      const val = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '';
      attrs[key] = decodeXmlEntities(val);
    }
    return attrs;
  }

  /** Parser XML em árvore tolerante a falhas (sem dependências, funciona em Node.js). */
  function parseXmlFallback(xmlText) {
    const doc = makeXmlNode('#document', {});
    const stack = [doc];
    const src = stripBOM(String(xmlText || ''));
    const len = src.length;
    let pos = 0;

    while (pos < len) {
      const lt = src.indexOf('<', pos);
      if (lt === -1) {
        const tail = src.slice(pos);
        if (tail) stack[stack.length - 1].textParts.push(decodeXmlEntities(tail));
        break;
      }

      if (lt > pos) {
        const txt = src.slice(pos, lt);
        stack[stack.length - 1].textParts.push(decodeXmlEntities(txt));
      }

      // Comentário XML <!-- ... -->
      if (src.startsWith('<!--', lt)) {
        const end = src.indexOf('-->', lt + 4);
        pos = end === -1 ? len : end + 3;
        continue;
      }

      // Seção CDATA <![CDATA[ ... ]]>
      if (src.startsWith('<![CDATA[', lt)) {
        const end = src.indexOf(']]>', lt + 9);
        const content = end === -1 ? src.slice(lt + 9) : src.slice(lt + 9, end);
        stack[stack.length - 1].textParts.push(content);
        pos = end === -1 ? len : end + 3;
        continue;
      }

      // Instrução de processamento <? ... ?>
      if (src.startsWith('<?', lt)) {
        const end = src.indexOf('?>', lt + 2);
        pos = end === -1 ? len : end + 2;
        continue;
      }

      // Declaração <!DOCTYPE ...> ou similar
      if (src.startsWith('<!', lt)) {
        const end = src.indexOf('>', lt + 2);
        pos = end === -1 ? len : end + 1;
        continue;
      }

      // Localiza o fim da tag respeitando aspas em atributos
      let gt = lt + 1;
      let quote = '';
      while (gt < len) {
        const ch = src[gt];
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        gt++;
      }
      if (gt >= len) break;

      const rawTag = src.slice(lt + 1, gt).trim();
      pos = gt + 1;
      if (!rawTag) continue;

      // Tag de fechamento </tag>
      if (rawTag[0] === '/') {
        const closeName = localTagName(rawTag.slice(1).split(/\s+/)[0]);
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tag === closeName) {
            stack.length = s;
            break;
          }
        }
        continue;
      }

      // Tag de abertura <tag ...> ou auto-fechada <tag .../>
      const selfClosing = rawTag.endsWith('/');
      const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
      const spaceIdx = body.search(/[\s\t\r\n]/);
      const rawTagName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
      const attrPart = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);
      const tag = localTagName(rawTagName);
      if (!tag || !/^[a-z0-9_.-]+$/.test(tag)) continue;

      const node = makeXmlNode(tag, parseXmlAttributes(attrPart));
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    }

    return doc;
  }

  function wrapDomElement(el) {
    const tag = localTagName(el.localName || el.tagName || el.nodeName);
    const attrs = {};
    if (el.attributes) {
      for (let i = 0; i < el.attributes.length; i++) {
        const a = el.attributes[i];
        attrs[localTagName(a.localName || a.name)] = a.value;
      }
    }
    const node = makeXmlNode(tag, attrs);
    const childNodes = el.childNodes || [];
    for (let i = 0; i < childNodes.length; i++) {
      const ch = childNodes[i];
      if (ch.nodeType === 1) {
        node.children.push(wrapDomElement(ch));
      } else if (ch.nodeType === 3 || ch.nodeType === 4) {
        node.textParts.push(ch.nodeValue || '');
      }
    }
    return node;
  }

  function parseXmlTree(xmlText) {
    const cleaned = stripBOM(String(xmlText || '')).trim();
    if (!cleaned) return makeXmlNode('#document', {});

    const DomParserCtor =
      (root && typeof root.DOMParser === 'function' && root.DOMParser) ||
      (typeof DOMParser === 'function' && DOMParser) ||
      null;

    if (DomParserCtor) {
      try {
        const parser = new DomParserCtor();
        const dom = parser.parseFromString(cleaned, 'application/xml');
        const hasError =
          !dom ||
          !dom.documentElement ||
          dom.getElementsByTagName('parsererror').length > 0;
        if (!hasError) {
          const doc = makeXmlNode('#document', {});
          doc.children.push(wrapDomElement(dom.documentElement));
          return doc;
        }
      } catch (_e) {
        // Recai para o parser tolerante em árvore
      }
    }

    return parseXmlFallback(cleaned);
  }

  /* ==================== PARSER KML ==================== */

  function parseKMLCoordinateString(raw) {
    if (!raw) return [];
    // Normaliza espaços acidentais ao redor de vírgulas sem juntar tuplas separadas por espaço
    const normalized = String(raw)
      .trim()
      .replace(/\s*,\s*/g, ',');
    if (!normalized) return [];

    const tokens = normalized.split(/\s+/);
    const coords = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) continue;
      const parts = tok.split(',');
      if (parts.length < 2) continue;
      const lon = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!isValidLonLat(lon, lat)) continue;
      if (parts.length >= 3 && parts[2] !== '') {
        const alt = Number(parts[2]);
        if (Number.isFinite(alt)) {
          coords.push([lon, lat, alt]);
          continue;
        }
      }
      coords.push([lon, lat]);
    }
    return coords;
  }

  function parseKMLGeometryNode(node) {
    if (!node) return null;
    const tag = node.tag;

    if (tag === 'point') {
      const coordNode = node.getChild('coordinates');
      const pts = parseKMLCoordinateString(coordNode ? coordNode.textContent() : '');
      return pts.length > 0 ? { type: 'Point', coordinates: pts[0] } : null;
    }

    if (tag === 'linestring') {
      const coordNode = node.getChild('coordinates');
      const pts = parseKMLCoordinateString(coordNode ? coordNode.textContent() : '');
      return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
    }

    if (tag === 'linearring') {
      const coordNode = node.getChild('coordinates');
      const ring = cleanLinearRing(parseKMLCoordinateString(coordNode ? coordNode.textContent() : ''));
      return ring ? { type: 'Polygon', coordinates: [ring] } : null;
    }

    if (tag === 'polygon') {
      const outerWrap = node.getChild('outerboundaryis');
      const outerRingNode = outerWrap ? outerWrap.findAll('coordinates')[0] : null;
      const outerRing = cleanLinearRing(
        parseKMLCoordinateString(outerRingNode ? outerRingNode.textContent() : '')
      );
      if (!outerRing) return null;

      const rings = [outerRing];
      const innerWraps = node.getChildren('innerboundaryis');
      for (let i = 0; i < innerWraps.length; i++) {
        const coordNodes = innerWraps[i].findAll('coordinates');
        for (let j = 0; j < coordNodes.length; j++) {
          const hole = cleanLinearRing(parseKMLCoordinateString(coordNodes[j].textContent()));
          if (hole) rings.push(hole);
        }
      }
      return { type: 'Polygon', coordinates: rings };
    }

    if (tag === 'multigeometry') {
      const geoms = [];
      for (let i = 0; i < node.children.length; i++) {
        const g = parseKMLGeometryNode(node.children[i]);
        if (g) geoms.push(g);
      }
      if (geoms.length === 0) return null;
      if (geoms.length === 1) return geoms[0];

      // Consolida geometrias homogêneas em MultiPoint / MultiLineString / MultiPolygon
      if (geoms.every((g) => g.type === 'Point')) {
        return { type: 'MultiPoint', coordinates: geoms.map((g) => g.coordinates) };
      }
      if (geoms.every((g) => g.type === 'LineString')) {
        return { type: 'MultiLineString', coordinates: geoms.map((g) => g.coordinates) };
      }
      if (geoms.every((g) => g.type === 'Polygon')) {
        return { type: 'MultiPolygon', coordinates: geoms.map((g) => g.coordinates) };
      }
      return { type: 'GeometryCollection', geometries: geoms };
    }

    return null;
  }

  function extractKMLGeometryFromPlacemark(pm) {
    const geomTags = new Set(['multigeometry', 'polygon', 'linestring', 'point', 'linearring']);
    const found = [];
    for (let i = 0; i < pm.children.length; i++) {
      if (geomTags.has(pm.children[i].tag)) {
        const g = parseKMLGeometryNode(pm.children[i]);
        if (g) found.push(g);
      }
    }
    if (found.length === 0) return null;
    if (found.length === 1) return found[0];
    return { type: 'GeometryCollection', geometries: found };
  }

  function parseKML(xmlText) {
    if (typeof xmlText !== 'string' || !xmlText.trim()) {
      return buildFeatureCollection([]);
    }
    const doc = parseXmlTree(xmlText);
    const placemarks = doc.findAll('placemark');
    const features = [];

    for (let i = 0; i < placemarks.length; i++) {
      const pm = placemarks[i];
      const geom = extractKMLGeometryFromPlacemark(pm);
      if (!geom) continue;

      const props = {};
      const nameNode = pm.getChild('name');
      const descNode = pm.getChild('description');
      if (nameNode) {
        const v = nameNode.textContent().trim();
        if (v) props.name = v;
      }
      if (descNode) {
        const v = descNode.textContent().trim();
        if (v) props.description = v;
      }

      // Preserva atributos de ExtendedData (SimpleData / Data)
      const extData = pm.getChild('extendeddata');
      if (extData) {
        const simpleDatas = extData.findAll('simpledata');
        for (let s = 0; s < simpleDatas.length; s++) {
          const key = simpleDatas[s].attrs.name;
          if (key) props[key] = simpleDatas[s].textContent().trim();
        }
        const dataNodes = extData.findAll('data');
        for (let d = 0; d < dataNodes.length; d++) {
          const key = dataNodes[d].attrs.name;
          const valNode = dataNodes[d].getChild('value');
          if (key && valNode) props[key] = valNode.textContent().trim();
        }
      }

      features.push({ type: 'Feature', properties: props, geometry: geom });
    }

    return buildFeatureCollection(features);
  }

  /* ==================== PARSER GPX ==================== */

  function readGpxPointCoords(ptNode) {
    const lat = Number(ptNode.attrs.lat);
    const lon = Number(ptNode.attrs.lon);
    if (!isValidLonLat(lon, lat)) return null;
    const eleNode = ptNode.getChild('ele');
    if (eleNode) {
      const ele = Number(eleNode.textContent().trim());
      if (Number.isFinite(ele)) return [lon, lat, ele];
    }
    return [lon, lat];
  }

  function extractGpxMeta(node, baseType) {
    const props = { gpxType: baseType };
    const fields = ['name', 'desc', 'cmt', 'sym', 'type', 'time'];
    for (let i = 0; i < fields.length; i++) {
      const child = node.getChild(fields[i]);
      if (child) {
        const v = child.textContent().trim();
        if (v) props[fields[i]] = v;
      }
    }
    return props;
  }

  function parseGPX(xmlText) {
    if (typeof xmlText !== 'string' || !xmlText.trim()) {
      return buildFeatureCollection([]);
    }
    const doc = parseXmlTree(xmlText);
    const features = [];

    // 1. Waypoints (<wpt>)
    const wpts = doc.findAll('wpt');
    for (let i = 0; i < wpts.length; i++) {
      const coord = readGpxPointCoords(wpts[i]);
      if (!coord) continue;
      const props = extractGpxMeta(wpts[i], 'waypoint');
      if (coord.length === 3) props.ele = coord[2];
      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'Point', coordinates: coord },
      });
    }

    // 2. Tracks (<trk> -> <trkseg> -> <trkpt>)
    const trks = doc.findAll('trk');
    for (let i = 0; i < trks.length; i++) {
      const trk = trks[i];
      const segNodes = trk.getChildren('trkseg');
      const segments = [];
      for (let s = 0; s < segNodes.length; s++) {
        const ptNodes = segNodes[s].getChildren('trkpt');
        const coords = [];
        for (let p = 0; p < ptNodes.length; p++) {
          const c = readGpxPointCoords(ptNodes[p]);
          if (c) coords.push(c);
        }
        if (coords.length >= 2) segments.push(coords);
      }
      if (segments.length === 0) continue;

      const props = extractGpxMeta(trk, 'track');
      const geometry =
        segments.length === 1
          ? { type: 'LineString', coordinates: segments[0] }
          : { type: 'MultiLineString', coordinates: segments };

      features.push({ type: 'Feature', properties: props, geometry });
    }

    // 3. Routes (<rte> -> <rtept>)
    const rtes = doc.findAll('rte');
    for (let i = 0; i < rtes.length; i++) {
      const rte = rtes[i];
      const ptNodes = rte.getChildren('rtept');
      const coords = [];
      for (let p = 0; p < ptNodes.length; p++) {
        const c = readGpxPointCoords(ptNodes[p]);
        if (c) coords.push(c);
      }
      if (coords.length < 2) continue;

      const props = extractGpxMeta(rte, 'route');
      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'LineString', coordinates: coords },
      });
    }

    return buildFeatureCollection(features);
  }

  /* ==================== PARSER WKT (RECURSIVE DESCENT) ==================== */

  function tokenizeWKT(text) {
    const tokens = [];
    const re = /\s*([(),;=]|[A-Za-z_][A-Za-z0-9_]*|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      tokens.push(m[1]);
    }
    return tokens;
  }

  function parseWKT(wktText) {
    const cleaned = stripBOM(String(wktText || '')).trim();
    if (!cleaned) return buildFeatureCollection([]);

    const tokens = tokenizeWKT(cleaned);
    let idx = 0;

    const peek = () => (idx < tokens.length ? tokens[idx] : null);
    const next = () => (idx < tokens.length ? tokens[idx++] : null);

    function expect(sym) {
      if (peek() === sym) {
        idx++;
        return true;
      }
      return false;
    }

    function readNumber() {
      const t = peek();
      if (t === null) return NaN;
      const n = Number(t);
      if (!Number.isFinite(n)) return NaN;
      idx++;
      return n;
    }

    function readPosition(dim) {
      const x = readNumber();
      const y = readNumber();
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

      // Lê coordenadas extras (Z, M ou ZM) se presentes antes de `,` ou `)`
      const extras = [];
      while (peek() !== null && peek() !== ',' && peek() !== ')' && peek() !== '(' && peek() !== ';') {
        const extra = readNumber();
        if (!Number.isFinite(extra)) break;
        extras.push(extra);
      }

      if (!isValidLonLat(x, y)) return null;
      if ((dim === 'Z' || dim === 'ZM') && extras.length >= 1) {
        return [x, y, extras[0]];
      }
      if (!dim && extras.length >= 1) {
        return [x, y, extras[0]];
      }
      return [x, y];
    }

    function readCoordList(dim) {
      if (!expect('(')) return null;
      const pts = [];
      while (peek() !== null && peek() !== ')') {
        const pt = readPosition(dim);
        if (pt) pts.push(pt);
        if (!expect(',')) break;
      }
      if (!expect(')')) return null;
      return pts;
    }

    function readPolygonRings(dim) {
      if (!expect('(')) return null;
      const rings = [];
      while (peek() !== null && peek() !== ')') {
        const rawRing = readCoordList(dim);
        if (!rawRing) break;
        const ring = cleanLinearRing(rawRing);
        if (ring) rings.push(ring);
        if (!expect(',')) break;
      }
      if (!expect(')')) return null;
      return rings;
    }

    function parseWKTGeometry() {
      const rawType = next();
      if (!rawType) return null;
      let typeUpper = rawType.toUpperCase();
      let dim = '';

      // Trata formas concatenadas como POINTZ, LINESTRINGZM, POLYGONM
      const concatMatch = typeUpper.match(
        /^(POINT|MULTIPOINT|LINESTRING|MULTILINESTRING|POLYGON|MULTIPOLYGON|GEOMETRYCOLLECTION)(ZM|Z|M)$/
      );
      if (concatMatch) {
        typeUpper = concatMatch[1];
        dim = concatMatch[2];
      }

      // Trata modificador separado: POINT Z (...), POLYGON ZM ((...))
      const p = peek();
      if (p && /^(?:ZM|Z|M)$/i.test(p)) {
        dim = next().toUpperCase();
      }

      // Trata geometria EMPTY
      if (peek() && peek().toUpperCase() === 'EMPTY') {
        next();
        return null;
      }

      switch (typeUpper) {
        case 'POINT': {
          const pts = readCoordList(dim);
          return pts && pts.length >= 1 ? { type: 'Point', coordinates: pts[0] } : null;
        }

        case 'MULTIPOINT': {
          if (!expect('(')) return null;
          const pts = [];
          while (peek() !== null && peek() !== ')') {
            if (peek() === '(') {
              const sub = readCoordList(dim);
              if (sub && sub.length >= 1) pts.push(sub[0]);
            } else if (peek() && peek().toUpperCase() === 'EMPTY') {
              next();
            } else {
              const pt = readPosition(dim);
              if (pt) pts.push(pt);
            }
            if (!expect(',')) break;
          }
          expect(')');
          return pts.length >= 1 ? { type: 'MultiPoint', coordinates: pts } : null;
        }

        case 'LINESTRING': {
          const pts = readCoordList(dim);
          return pts && pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
        }

        case 'MULTILINESTRING': {
          if (!expect('(')) return null;
          const lines = [];
          while (peek() !== null && peek() !== ')') {
            const line = readCoordList(dim);
            if (!line) break;
            if (line.length >= 2) lines.push(line);
            if (!expect(',')) break;
          }
          expect(')');
          return lines.length >= 1 ? { type: 'MultiLineString', coordinates: lines } : null;
        }

        case 'POLYGON': {
          const rings = readPolygonRings(dim);
          return rings && rings.length >= 1 ? { type: 'Polygon', coordinates: rings } : null;
        }

        case 'MULTIPOLYGON': {
          if (!expect('(')) return null;
          const polys = [];
          while (peek() !== null && peek() !== ')') {
            const rings = readPolygonRings(dim);
            if (!rings) break;
            if (rings.length >= 1) polys.push(rings);
            if (!expect(',')) break;
          }
          expect(')');
          return polys.length >= 1 ? { type: 'MultiPolygon', coordinates: polys } : null;
        }

        case 'GEOMETRYCOLLECTION': {
          if (!expect('(')) return null;
          const geoms = [];
          while (peek() !== null && peek() !== ')') {
            const prevIdx = idx;
            const g = parseWKTGeometry();
            if (g) geoms.push(g);
            if (idx === prevIdx) idx++;
            if (!expect(',')) break;
          }
          expect(')');
          return geoms.length >= 1 ? { type: 'GeometryCollection', geometries: geoms } : null;
        }

        default:
          return null;
      }
    }

    const features = [];
    const WKT_TYPES = new Set([
      'POINT',
      'POINTZ',
      'POINTM',
      'POINTZM',
      'MULTIPOINT',
      'MULTIPOINTZ',
      'MULTIPOINTM',
      'MULTIPOINTZM',
      'LINESTRING',
      'LINESTRINGZ',
      'LINESTRINGM',
      'LINESTRINGZM',
      'MULTILINESTRING',
      'MULTILINESTRINGZ',
      'MULTILINESTRINGM',
      'MULTILINESTRINGZM',
      'POLYGON',
      'POLYGONZ',
      'POLYGONM',
      'POLYGONZM',
      'MULTIPOLYGON',
      'MULTIPOLYGONZ',
      'MULTIPOLYGONM',
      'MULTIPOLYGONZM',
      'GEOMETRYCOLLECTION',
      'GEOMETRYCOLLECTIONZ',
      'GEOMETRYCOLLECTIONM',
      'GEOMETRYCOLLECTIONZM',
    ]);

    while (idx < tokens.length) {
      if (peek() === ';') {
        idx++;
        continue;
      }

      let srid = null;
      if (peek() && peek().toUpperCase() === 'SRID') {
        const saved = idx;
        idx++;
        if (expect('=')) {
          const code = parseInt(next(), 10);
          if (Number.isFinite(code)) srid = code;
          expect(';');
        } else {
          idx = saved + 1;
          continue;
        }
      }

      const cur = peek();
      if (!cur || !WKT_TYPES.has(cur.toUpperCase())) {
        idx++;
        continue;
      }

      const before = idx;
      const geom = parseWKTGeometry();
      if (geom) {
        const props = srid !== null ? { srid } : {};
        features.push({ type: 'Feature', properties: props, geometry: geom });
      }
      if (idx === before) idx++;
    }

    return buildFeatureCollection(features);
  }

  /* ==================== PARSER CSV DE PONTOS (GEO & UTM SIRGAS 2000) ==================== */

  function detectCSVDelimiter(text) {
    const candidates = [';', ',', '\t'];
    const rawLines = text.split(/\r\n|\r|\n/);
    const sampleLines = [];
    for (let i = 0; i < rawLines.length && sampleLines.length < 12; i++) {
      if (rawLines[i].trim()) sampleLines.push(rawLines[i]);
    }
    if (sampleLines.length === 0) return ',';

    let bestDelim = ',';
    let bestScore = -Infinity;

    for (const delim of candidates) {
      const counts = sampleLines.map((line) => {
        let c = 0;
        let q = false;
        let atCellStart = true;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (q) {
            if (ch === '"') {
              if (line[i + 1] === '"') i++;
              else q = false;
            }
          } else if (ch === '"' && atCellStart) {
            q = true;
            atCellStart = false;
          } else if (ch === delim) {
            c++;
            atCellStart = true;
          } else if (ch !== ' ' && ch !== '\t') {
            atCellStart = false;
          }
        }
        return c;
      });
      const headerCount = counts[0];
      if (headerCount === 0) continue;
      let matches = 0;
      for (let i = 0; i < counts.length; i++) {
        if (counts[i] === headerCount) matches++;
      }
      const score = (matches / counts.length) * 100 + headerCount * 2;
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }
    return bestDelim;
  }

  function parseCSVRows(text, delimiter) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell.trim() === '') {
          inQuotes = true;
          cell = '';
        } else if (ch === delimiter) {
          row.push(cell);
          cell = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell);
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
  }

  /** Interpreta número decimal ou coordenada GMS/DMS (ex.: -20,385 ou 20°23'08"S ou 43°30'12"O). */
  function parseGeoCoordValue(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    const s = String(raw || '')
      .trim()
      .replace(/\u2212/g, '-')
      .toUpperCase();
    if (!s) return NaN;

    // Formato decimal simples (ponto ou vírgula)
    const decCandidate = s.replace(',', '.');
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/.test(decCandidate)) {
      const v = Number(decCandidate);
      return Number.isFinite(v) ? v : NaN;
    }

    // Formato DMS / GMS (ex.: 20°23'08"S, 20° 23' 08,5" S, S 20°23'08", 20 23 08 S)
    const hemiMatch = s.match(/[NSEWO]/);
    const hasDmsHint = /[°º′'″"D]/.test(s) || Boolean(hemiMatch);
    if (!hasDmsHint) return NaN;

    const numTokens = s.replace(/,/g, '.').match(/\d+(?:\.\d+)?/g);
    if (!numTokens || numTokens.length === 0 || numTokens.length > 3) return NaN;

    const deg = Number(numTokens[0]);
    const min = numTokens.length >= 2 ? Number(numTokens[1]) : 0;
    const sec = numTokens.length >= 3 ? Number(numTokens[2]) : 0;
    if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return NaN;

    let dec = deg + min / 60 + sec / 3600;
    if (s.startsWith('-') || (hemiMatch && (hemiMatch[0] === 'S' || hemiMatch[0] === 'W' || hemiMatch[0] === 'O'))) {
      dec = -Math.abs(dec);
    }
    return dec;
  }

  /** Interpreta coordenada métrica UTM (aceita 654.321,50 ou 654321.50 ou 654321,50). */
  function parseUtmNumber(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    let s = String(raw || '').trim().replace(/\u2212/g, '-');
    if (!s) return NaN;
    s = s.replace(/\s+/g, '');

    if (s.includes(',') && s.includes('.')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      const parts = s.split(',');
      s = parts.length === 2 ? s.replace(',', '.') : s.replace(/,/g, '');
    } else if (s.includes('.')) {
      const parts = s.split('.');
      if (parts.length > 2) s = s.replace(/\./g, '');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function parseUtmZoneAndHemi(rawZone, rawHemi, defaultZone, defaultHemi) {
    let zone = defaultZone;
    let hemi = defaultHemi;

    const zStr = String(rawZone || '').trim().toUpperCase();
    if (zStr) {
      const zm = zStr.match(/^(\d{1,2})\s*([A-Z])?$/);
      if (zm) {
        const parsedZ = parseInt(zm[1], 10);
        if (parsedZ >= 1 && parsedZ <= 60) zone = parsedZ;
        if (zm[2]) {
          const letter = zm[2];
          if (letter === 'N') hemi = 'N';
          else if (letter === 'S') hemi = 'S';
          else if (letter >= 'C' && letter <= 'M') hemi = 'S';
          else if (letter >= 'N' && letter <= 'X') hemi = 'N';
        }
      }
    }

    const hStr = String(rawHemi || '').trim().toUpperCase();
    if (hStr) {
      if (hStr.startsWith('N')) hemi = 'N';
      else if (hStr.startsWith('S')) hemi = 'S';
    }

    return { zone, hemi };
  }

  function normalizePointShape(raw, fallback = 'circle') {
    const s = normalizeText(raw);
    if (!s) return fallback;
    if (s === 'circle' || s === 'circulo' || s === 'ponto' || s === 'dot') return 'circle';
    if (s === 'triangle' || s === 'triangulo') return 'triangle';
    if (s === 'square' || s === 'quadrado') return 'square';
    if (s === 'diamond' || s === 'losango') return 'diamond';
    if (s === 'crosshair' || s === 'cruz' || s === 'alvo' || s === 'cross') return 'crosshair';
    return fallback;
  }

  /**
   * Analisa tabela CSV de pontos em coordenadas geográficas (DD/DMS) ou UTM SIRGAS 2000.
   */
  function parsePointsCSV(csvText, defaultOptions = {}) {
    const emptyOut = {
      points: [],
      geojson: buildFeatureCollection([]),
      detectedCRS: 'geo',
      skippedRows: 0,
    };

    const cleaned = stripBOM(String(csvText || ''));
    if (!cleaned.trim()) return emptyOut;

    const delimiter = detectCSVDelimiter(cleaned);
    const rows = parseCSVRows(cleaned, delimiter);
    if (rows.length < 2) return emptyOut;

    const headers = rows[0].map((h) => h.trim());
    const normHeaders = headers.map(normalizeHeaderKey);
    const dataRows = rows.slice(1);

    const LAT_EXACT = /^(lat|latitude|lat_?dd|lat_?dec|lat_?y|coord_?lat)$/;
    const LON_EXACT = /^(lon|lng|long|longitude|lon_?dd|lon_?dec|lon_?x|coord_?lon)$/;
    const UTM_E_RE = /^(easting|este|leste|utm_?e|x_?utm|e_?utm|utm_?x|coord_?e|coordenada_?e|e)$/;
    const UTM_N_RE = /^(northing|norte|utm_?n|y_?utm|n_?utm|utm_?y|coord_?n|coordenada_?n|n)$/;
    const ZONE_RE = /^(zone|fuso|zona|utm_?zone|fuso_?utm|zona_?utm)$/;
    const HEMI_RE = /^(hemi|hemisferio|hemisphere|hemisferio_?utm)$/;
    const X_RE = /^(x|coord_?x|coordenada_?x)$/;
    const Y_RE = /^(y|coord_?y|coordenada_?y)$/;

    const NAME_RE = /^(name|nome|id|ponto|estacao|estacao_?nome|codigo|label|rotulo|local|titulo)$/;
    const SHAPE_RE = /^(shape|simbolo|marcador|icone|marker)$/;
    const COLOR_RE = /^(color|cor|hex)$/;
    const GROUP_RE = /^(group|grupo|categoria|classe|tipo|category)$/;

    const latExactIdx = normHeaders.findIndex((k) => LAT_EXACT.test(k));
    const lonExactIdx = normHeaders.findIndex((k) => LON_EXACT.test(k));
    const utmEIdx = normHeaders.findIndex((k) => UTM_E_RE.test(k));
    const utmNIdx = normHeaders.findIndex((k) => UTM_N_RE.test(k));
    const zoneIdx = normHeaders.findIndex((k) => ZONE_RE.test(k));
    const hemiIdx = normHeaders.findIndex((k) => HEMI_RE.test(k));
    const xIdx = normHeaders.findIndex((k) => X_RE.test(k));
    const yIdx = normHeaders.findIndex((k) => Y_RE.test(k));

    const nameIdx = normHeaders.findIndex((k) => NAME_RE.test(k));
    const shapeIdx = normHeaders.findIndex((k) => SHAPE_RE.test(k));
    const colorIdx = normHeaders.findIndex((k) => COLOR_RE.test(k));
    const groupIdx = normHeaders.findIndex((k) => GROUP_RE.test(k));

    let detectedCRS = 'geo';
    let colA = -1; // lat (geo) ou easting (utm)
    let colB = -1; // lon (geo) ou northing (utm)

    if (latExactIdx >= 0 && lonExactIdx >= 0) {
      detectedCRS = 'geo';
      colA = latExactIdx;
      colB = lonExactIdx;
    } else if (utmEIdx >= 0 && utmNIdx >= 0) {
      detectedCRS = 'utm';
      colA = utmEIdx;
      colB = utmNIdx;
    } else if (xIdx >= 0 && yIdx >= 0) {
      // Desambiguação automática de X/Y pela ordem de grandeza dos valores
      let utmVotes = 0;
      let geoVotes = 0;
      const limit = Math.min(dataRows.length, 20);
      for (let r = 0; r < limit; r++) {
        const vx = parseUtmNumber(dataRows[r][xIdx]);
        const vy = parseUtmNumber(dataRows[r][yIdx]);
        if (Number.isFinite(vx) && Number.isFinite(vy)) {
          if (Math.abs(vx) <= 180 && Math.abs(vy) <= 90) geoVotes++;
          else if (vx >= 100000 && vx <= 900000 && vy >= 0 && vy <= 10000000) utmVotes++;
        }
      }
      if (utmVotes > geoVotes) {
        detectedCRS = 'utm';
        colA = xIdx;
        colB = yIdx;
      } else {
        detectedCRS = 'geo';
        colA = yIdx; // lat = Y
        colB = xIdx; // lon = X
      }
    } else {
      return {
        ...emptyOut,
        skippedRows: dataRows.length,
      };
    }

    const defaultZone = Number(defaultOptions.utmZone) || 23;
    const defaultHemi = String(defaultOptions.hemi || defaultOptions.hemisphere || 'S')
      .trim()
      .toUpperCase()
      .startsWith('N')
      ? 'N'
      : 'S';
    const defaultShape = normalizePointShape(defaultOptions.shape, 'circle');
    const defaultColor = defaultOptions.color || '#D97706';

    let utmConverter = null;
    if (detectedCRS === 'utm') {
      const projections = root && root.CartoBrasil && root.CartoBrasil.projections;
      if (!projections || typeof projections.utmToLonLat !== 'function') {
        throw new Error(
          'Módulo de projeções (CartoBrasil.projections.utmToLonLat) não carregado para converter coordenadas UTM.'
        );
      }
      utmConverter = projections.utmToLonLat;
    }

    const points = [];
    const features = [];
    let skippedRows = 0;

    for (let r = 0; r < dataRows.length; r++) {
      const cells = dataRows[r];
      let lat = NaN;
      let lon = NaN;

      if (detectedCRS === 'geo') {
        lat = parseGeoCoordValue(cells[colA]);
        lon = parseGeoCoordValue(cells[colB]);
      } else {
        const easting = parseUtmNumber(cells[colA]);
        const northing = parseUtmNumber(cells[colB]);
        if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
          skippedRows++;
          continue;
        }
        const { zone, hemi } = parseUtmZoneAndHemi(
          zoneIdx >= 0 ? cells[zoneIdx] : '',
          hemiIdx >= 0 ? cells[hemiIdx] : '',
          defaultZone,
          defaultHemi
        );
        const converted = utmConverter(easting, northing, zone, hemi);
        if (Array.isArray(converted)) {
          lon = Number(converted[0]);
          lat = Number(converted[1]);
        } else if (converted && typeof converted === 'object') {
          lon = Number(converted.lon !== undefined ? converted.lon : converted.lng);
          lat = Number(converted.lat);
        }
      }

      if (!isValidLonLat(lon, lat)) {
        skippedRows++;
        continue;
      }

      const rawName = nameIdx >= 0 ? String(cells[nameIdx] || '').trim() : '';
      const name = rawName || `P${points.length + 1}`;
      const shape = normalizePointShape(shapeIdx >= 0 ? cells[shapeIdx] : '', defaultShape);
      const rawColor = colorIdx >= 0 ? String(cells[colorIdx] || '').trim() : '';
      const color = rawColor || defaultColor;
      const group = groupIdx >= 0 ? String(cells[groupIdx] || '').trim() : '';

      const pt = { name, lat, lon, shape, color, group };
      points.push(pt);

      const props = { name, shape, color, group };
      for (let c = 0; c < headers.length; c++) {
        if (c === colA || c === colB || c === nameIdx || c === shapeIdx || c === colorIdx || c === groupIdx) {
          continue;
        }
        const key = headers[c];
        const val = cells[c] !== undefined ? String(cells[c]).trim() : '';
        if (key && val !== '') props[key] = val;
      }

      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'Point', coordinates: [lon, lat] },
      });
    }

    return {
      points,
      geojson: buildFeatureCollection(features),
      detectedCRS,
      skippedRows,
    };
  }

  /* ==================== CLASSIFICAÇÃO GEOMÉTRICA & IMPORTAÇÃO ==================== */

  function classifyGeometryType(featureCollection) {
    if (!featureCollection) return 'mixed';

    let hasPoint = false;
    let hasLine = false;
    let hasPolygon = false;

    const inspectGeom = (g) => {
      if (!g || !g.type) return;
      if (g.type === 'Point' || g.type === 'MultiPoint') hasPoint = true;
      else if (g.type === 'LineString' || g.type === 'MultiLineString') hasLine = true;
      else if (g.type === 'Polygon' || g.type === 'MultiPolygon') hasPolygon = true;
      else if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) {
        for (let i = 0; i < g.geometries.length; i++) inspectGeom(g.geometries[i]);
      }
    };

    if (featureCollection.type === 'FeatureCollection' && Array.isArray(featureCollection.features)) {
      for (let i = 0; i < featureCollection.features.length; i++) {
        inspectGeom(featureCollection.features[i] && featureCollection.features[i].geometry);
      }
    } else if (featureCollection.type === 'Feature') {
      inspectGeom(featureCollection.geometry);
    } else {
      inspectGeom(featureCollection);
    }

    const kinds = (hasPoint ? 1 : 0) + (hasLine ? 1 : 0) + (hasPolygon ? 1 : 0);
    if (kinds !== 1) return 'mixed';
    if (hasPoint) return 'point';
    if (hasLine) return 'line';
    return 'polygon';
  }

  function defaultStyleForGeometryType(geometryType) {
    if (geometryType === 'line') {
      return {
        fill: 'none',
        stroke: '#0284C7',
        strokeWidth: 1.6,
        fillOpacity: 0,
        strokeOpacity: 0.92,
        dash: '',
        pointRadius: 4,
      };
    }
    if (geometryType === 'polygon') {
      return {
        fill: '#059669',
        stroke: '#047857',
        strokeWidth: 1.2,
        fillOpacity: 0.28,
        strokeOpacity: 0.9,
        dash: '',
        pointRadius: 4,
      };
    }
    if (geometryType === 'point') {
      return {
        fill: '#D97706',
        stroke: '#FFFFFF',
        strokeWidth: 1.2,
        fillOpacity: 0.92,
        strokeOpacity: 1,
        dash: '',
        pointRadius: 4.5,
      };
    }
    return {
      fill: '#7C3AED',
      stroke: '#6D28D9',
      strokeWidth: 1.4,
      fillOpacity: 0.25,
      strokeOpacity: 0.9,
      dash: '',
      pointRadius: 4.2,
    };
  }

  function extractBaseName(filename) {
    const raw = String(filename || '').trim();
    if (!raw) return 'Camada Vetorial';
    const base = raw.split(/[\\/]/).pop() || raw;
    const stripped = base.replace(/\.[a-z0-9]+$/i, '').trim();
    return stripped || 'Camada Vetorial';
  }

  /**
   * Importa arquivo vetorial (GeoJSON, KML, GPX, WKT ou CSV de pontos),
   * valida feições e retorna objeto de camada pronto para composição cartográfica.
   */
  function importVectorFile(filename, text, customStyle = {}) {
    const cleaned = stripBOM(String(text || '')).trim();
    if (!cleaned) {
      throw new Error('O arquivo está vazio ou não contém dados legíveis.');
    }

    const format = detectFormat(filename, cleaned);
    if (format === 'unknown') {
      throw new Error(
        'Formato vetorial não reconhecido. Utilize arquivos GeoJSON, KML, GPX, WKT ou CSV com coordenadas.'
      );
    }

    let geojson;
    if (format === 'geojson') {
      geojson = parseGeoJSON(cleaned);
    } else if (format === 'kml') {
      geojson = parseKML(cleaned);
    } else if (format === 'gpx') {
      geojson = parseGPX(cleaned);
    } else if (format === 'wkt') {
      geojson = parseWKT(cleaned);
    } else if (format === 'csv') {
      const parsedCsv = parsePointsCSV(cleaned);
      geojson = parsedCsv.geojson;
    }

    if (!geojson || !Array.isArray(geojson.features) || geojson.features.length === 0) {
      throw new Error(
        `Nenhuma feição geográfica válida foi encontrada no arquivo ${format.toUpperCase()}.`
      );
    }

    const geometryType = classifyGeometryType(geojson);
    const baseStyle = defaultStyleForGeometryType(geometryType);
    const styleOverrides = customStyle && typeof customStyle === 'object' ? customStyle : {};
    const style = {
      fill: styleOverrides.fill !== undefined ? styleOverrides.fill : baseStyle.fill,
      stroke: styleOverrides.stroke !== undefined ? styleOverrides.stroke : baseStyle.stroke,
      strokeWidth:
        styleOverrides.strokeWidth !== undefined ? styleOverrides.strokeWidth : baseStyle.strokeWidth,
      fillOpacity:
        styleOverrides.fillOpacity !== undefined ? styleOverrides.fillOpacity : baseStyle.fillOpacity,
      strokeOpacity:
        styleOverrides.strokeOpacity !== undefined
          ? styleOverrides.strokeOpacity
          : baseStyle.strokeOpacity,
      dash: styleOverrides.dash !== undefined ? styleOverrides.dash : baseStyle.dash,
      pointRadius:
        styleOverrides.pointRadius !== undefined ? styleOverrides.pointRadius : baseStyle.pointRadius,
    };

    const name = extractBaseName(filename);
    const id = `layer_${Date.now().toString(36)}_${(++layerSeq).toString(36)}`;

    return {
      id,
      name,
      format,
      geometryType,
      featureCount: geojson.features.length,
      geojson,
      visible: true,
      showInLegend: true,
      legendLabel: name,
      style,
    };
  }

  return {
    detectFormat,
    parseGeoJSON,
    parseKML,
    parseGPX,
    parseWKT,
    parsePointsCSV,
    classifyGeometryType,
    importVectorFile,
  };
});
