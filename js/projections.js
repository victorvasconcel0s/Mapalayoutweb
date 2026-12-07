/* ==========================================================================
   CartoBrasil Studio — Motor de Projeções Cartográficas (SIRGAS 2000 / GRS80)
   --------------------------------------------------------------------------
   • Elipsoide GRS80 / SIRGAS 2000 (a = 6378137.0 m, f = 1/298.257222101)
   • UTM oficial (séries exatas de Krüger/Karney de 4ª ordem, erro < 0.001 m)
   • Cônica Equivalente de Albers elipsoidal (padrão IBGE Brasil)
   • Policônica elipsoidal IBGE (EPSG:5880) com inversão Newton-Raphson
   • Registro dinâmico de projeções (extensível via plugins)
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CartoBrasil = root.CartoBrasil || {};
  root.CartoBrasil.projections = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const HALF_PI = Math.PI / 2;

  // Parâmetros oficiais do Elipsoide GRS80 / SIRGAS 2000
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const b = a * (1 - f);
  const e2 = 2 * f - f * f;
  const e = Math.sqrt(e2);
  const ep2 = e2 / (1 - e2);
  const n = f / (2 - f);

  const n2 = n * n;
  const n3 = n2 * n;
  const n4 = n2 * n2;
  const n6 = n3 * n3;

  // Raio retificador de Krüger (A) em metros
  const KRUGER_A = (a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256);

  // Coeficientes diretos de Krüger/Karney (4ª ordem em n)
  const ALPHA = [
    0,
    (1 / 2) * n - (2 / 3) * n2 + (5 / 16) * n3 + (41 / 180) * n4,
    (13 / 48) * n2 - (3 / 5) * n3 + (557 / 1440) * n4,
    (61 / 240) * n3 - (103 / 140) * n4,
    (49561 / 161280) * n4,
  ];

  // Coeficientes inversos de Krüger/Karney (4ª ordem em n)
  const BETA = [
    0,
    (1 / 2) * n - (2 / 3) * n2 + (37 / 96) * n3 - (1 / 360) * n4,
    (1 / 48) * n2 + (1 / 15) * n3 - (437 / 1440) * n4,
    (17 / 480) * n3 - (37 / 840) * n4,
    (4397 / 161280) * n4,
  ];

  // Série latitude conforme -> latitude geodésica (4ª ordem em n)
  const DELTA = [
    0,
    2 * n - (2 / 3) * n2 - 2 * n3 + (116 / 45) * n4,
    (7 / 3) * n2 - (8 / 5) * n3 - (227 / 45) * n4,
    (56 / 15) * n3 - (136 / 35) * n4,
    (4279 / 630) * n4,
  ];

  // Coeficientes do arco meridiano elipsoidal M(phi) até e^8
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const e8 = e4 * e4;
  const M_C0 = 1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256 - (175 * e8) / 16384;
  const M_C2 = (3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024 + (105 * e8) / 4096;
  const M_C4 = (15 * e4) / 256 + (45 * e6) / 1024 + (525 * e8) / 16384;
  const M_C6 = (35 * e6) / 3072 + (175 * e8) / 12288;
  const M_C8 = (315 * e8) / 131072;

  const GRS80 = Object.freeze({
    a,
    f,
    b,
    e2,
    e,
    ep2,
    n,
  });

  const UTM_K0 = 0.9996;
  const UTM_FALSE_E = 500000.0;

  const DEFAULT_ALBERS_PARAMS = Object.freeze({
    phi1: -2,
    phi2: -22,
    phi0: -12,
    lam0: -54,
    falseE: 0,
    falseN: 0,
  });

  const DEFAULT_POLYCONIC_PARAMS = Object.freeze({
    phi0: 0,
    lam0: -54,
    falseE: 5000000,
    falseN: 10000000,
  });

  function clamp(val, lo, hi) {
    return val < lo ? lo : val > hi ? hi : val;
  }

  function wrapDeltaDeg(dLon) {
    let d = dLon;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return d;
  }

  /** Arco meridiano elipsoidal M(phi) em metros a partir do Equador (GRS80). */
  function meridionalArc(phi) {
    return (
      a *
      (M_C0 * phi -
        M_C2 * Math.sin(2 * phi) +
        M_C4 * Math.sin(4 * phi) -
        M_C6 * Math.sin(6 * phi) +
        M_C8 * Math.sin(8 * phi))
    );
  }

  /** Função auxiliar autálica q(phi) para Albers elipsoidal. */
  function authalicQ(phi) {
    const s = Math.sin(phi);
    const es = e * s;
    const denom = 1 - es * es;
    // atanh(es) = 0.5 * ln((1 + es) / (1 - es))
    return (1 - e2) * (s / denom + Math.atanh(es) / e);
  }

  const Q_POLE = authalicQ(HALF_PI);

  /** Função auxiliar m(phi) = cos(phi) / sqrt(1 - e^2 sin^2(phi)). */
  function ellipsoidM(phi) {
    const s = Math.sin(phi);
    return Math.cos(phi) / Math.sqrt(1 - e2 * s * s);
  }

  /* ========================================================================
     1. SIRGAS 2000 / UTM (Séries de Krüger / Karney — 4ª ordem em n)
     ======================================================================== */

  /** Determina fuso UTM oficial SIRGAS 2000 e código EPSG a partir de (lon, lat). */
  function utmZoneFromLonLat(lon, lat) {
    const safeLon = isFinite(lon) ? lon : -54;
    const safeLat = isFinite(lat) ? lat : -14;
    const zone = Math.max(1, Math.min(60, Math.floor((safeLon + 180) / 6) + 1));
    const centralMeridian = zone * 6 - 183;
    const hemi = safeLat >= 0 ? 'N' : 'S';
    const epsg = safeLat >= 0 ? 31954 + zone : 31960 + zone;
    return { zone, hemi, centralMeridian, epsg };
  }

  /**
   * Converte (lon, lat) em graus SIRGAS 2000 para coordenadas UTM exatas (Krüger 4ª ordem).
   * @param {number} lon Longitude em graus decimais
   * @param {number} lat Latitude em graus decimais
   * @param {number} [forcedZone] Fuso UTM forçado (1..60)
   * @param {string} [forcedHemi] Hemisfério forçado ('N' ou 'S') para continuidade no Equador
   */
  function lonLatToUTM(lon, lat, forcedZone, forcedHemi) {
    const safeLon = isFinite(lon) ? lon : -54;
    const safeLat = isFinite(lat) ? clamp(lat, -89.999999, 89.999999) : -14;
    const base = utmZoneFromLonLat(safeLon, safeLat);

    const zone =
      forcedZone !== undefined && forcedZone !== null && isFinite(forcedZone)
        ? Math.max(1, Math.min(60, Math.round(forcedZone)))
        : base.zone;
    const centralMeridian = zone * 6 - 183;
    const hemi =
      forcedHemi === 'N' || forcedHemi === 'S'
        ? forcedHemi
        : safeLat >= 0
          ? 'N'
          : 'S';
    const epsg = hemi === 'N' ? 31954 + zone : 31960 + zone;
    const falseN = hemi === 'S' ? 10000000.0 : 0.0;

    const phi = safeLat * DEG2RAD;
    const dLam = clamp(wrapDeltaDeg(safeLon - centralMeridian), -89.5, 89.5) * DEG2RAD;

    const tau = Math.tan(phi);
    const tauHyp = Math.hypot(1, tau);
    const sigma = Math.sinh(e * Math.atanh((e * tau) / tauHyp));
    const taup = tau * Math.hypot(1, sigma) - sigma * tauHyp;

    const cosDL = Math.cos(dLam);
    const sinDL = Math.sin(dLam);
    const denom = Math.hypot(taup, cosDL);

    const xip = Math.atan2(taup, cosDL);
    const etap = Math.asinh(sinDL / denom);

    let xi = xip;
    let eta = etap;
    let p = 1.0;
    let q = 0.0;

    for (let j = 1; j <= 4; j++) {
      const aj = ALPHA[j];
      const ang = 2 * j * xip;
      const hyp = 2 * j * etap;
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);
      const sinhH = Math.sinh(hyp);
      const coshH = Math.cosh(hyp);

      xi += aj * sinA * coshH;
      eta += aj * cosA * sinhH;

      const c = 2 * j * aj;
      p += c * cosA * coshH;
      q += c * sinA * sinhH;
    }

    const easting = UTM_FALSE_E + UTM_K0 * KRUGER_A * eta;
    const northing = falseN + UTM_K0 * KRUGER_A * xi;

    // Convergência meridiana exata (sinal: tan(gamma) ≈ dLam * sin(phi))
    // No Hemisfério Sul a oeste do MC (dLam < 0, phi < 0), gamma > 0
    const gammaPrime = Math.atan2(taup * sinDL, Math.hypot(1, taup) * cosDL);
    const gammaDoublePrime = Math.atan2(q, p);
    const convergenceDeg = (gammaPrime + gammaDoublePrime) * RAD2DEG;

    // Fator de escala pontual k exato de Krüger
    const scaleFactorK =
      UTM_K0 *
      (KRUGER_A / a) *
      Math.hypot(p, q) *
      (Math.sqrt(1 + (1 - e2) * tau * tau) / denom);

    return {
      easting,
      northing,
      zone,
      hemi,
      epsg,
      centralMeridian,
      convergenceDeg,
      scaleFactorK,
    };
  }

  /**
   * Converte coordenadas UTM SIRGAS 2000 (E, N, zone, hemi) para [lon, lat] em graus.
   * Precisão de ida-e-volta < 0.0001 m em toda a extensão do Brasil.
   */
  function utmToLonLat(easting, northing, zone, hemi) {
    if (!isFinite(easting) || !isFinite(northing)) return [NaN, NaN];
    const z = Math.max(1, Math.min(60, Math.round(isFinite(zone) ? zone : 23)));
    const centralMeridian = z * 6 - 183;
    const isSouth = hemi === 'S' || hemi === 's';
    const falseN = isSouth ? 10000000.0 : 0.0;

    const xi = (northing - falseN) / (UTM_K0 * KRUGER_A);
    const eta = (easting - UTM_FALSE_E) / (UTM_K0 * KRUGER_A);

    let xip = xi;
    let etap = eta;
    for (let j = 1; j <= 4; j++) {
      const bj = BETA[j];
      const ang = 2 * j * xi;
      const hyp = 2 * j * eta;
      xip -= bj * Math.sin(ang) * Math.cosh(hyp);
      etap -= bj * Math.cos(ang) * Math.sinh(hyp);
    }

    const sinhEtap = Math.sinh(etap);
    const sinXip = Math.sin(xip);
    const cosXip = Math.cos(xip);

    const dLam = Math.atan2(sinhEtap, cosXip);
    const taup = sinXip / Math.hypot(sinhEtap, cosXip);

    // Estimativa inicial via série de 4ª ordem da latitude conforme
    const chi = Math.atan(taup);
    let phiInit = chi;
    for (let j = 1; j <= 4; j++) {
      phiInit += DELTA[j] * Math.sin(2 * j * chi);
    }

    // Refinamento exato de Newton-Raphson em tau = tan(phi) (Karney 2011)
    let tau = Math.tan(clamp(phiInit, -HALF_PI + 1e-10, HALF_PI - 1e-10));
    const oneMinusE2 = 1 - e2;
    for (let iter = 0; iter < 5; iter++) {
      const tauHyp = Math.hypot(1, tau);
      const sigma = Math.sinh(e * Math.atanh((e * tau) / tauHyp));
      const taupEst = tau * Math.hypot(1, sigma) - sigma * tauHyp;
      const dTau =
        ((taup - taupEst) / Math.hypot(1, taupEst)) *
        ((1 + oneMinusE2 * tau * tau) / (oneMinusE2 * tauHyp));
      tau += dTau;
      if (Math.abs(dTau) < 1e-15 * (1 + Math.abs(tau))) break;
    }

    const lat = Math.atan(tau) * RAD2DEG;
    const lon = centralMeridian + dLam * RAD2DEG;
    return [lon, lat];
  }

  /* ========================================================================
     2. Albers Cônica Equivalente Elipsoidal (GRS80 / IBGE Brasil)
     ======================================================================== */

  const albersParamCache = new Map();

  function resolveAlbersConstants(params) {
    const p = params || DEFAULT_ALBERS_PARAMS;
    const phi1Deg = p.phi1 !== undefined ? p.phi1 : DEFAULT_ALBERS_PARAMS.phi1;
    const phi2Deg = p.phi2 !== undefined ? p.phi2 : DEFAULT_ALBERS_PARAMS.phi2;
    const phi0Deg = p.phi0 !== undefined ? p.phi0 : DEFAULT_ALBERS_PARAMS.phi0;
    const lam0Deg = p.lam0 !== undefined ? p.lam0 : DEFAULT_ALBERS_PARAMS.lam0;
    const falseE = p.falseE !== undefined ? p.falseE : DEFAULT_ALBERS_PARAMS.falseE;
    const falseN = p.falseN !== undefined ? p.falseN : DEFAULT_ALBERS_PARAMS.falseN;

    const key = `${phi1Deg}|${phi2Deg}|${phi0Deg}|${lam0Deg}|${falseE}|${falseN}`;
    const cached = albersParamCache.get(key);
    if (cached) return cached;

    const phi1 = phi1Deg * DEG2RAD;
    const phi2 = phi2Deg * DEG2RAD;
    const phi0 = phi0Deg * DEG2RAD;
    const lam0 = lam0Deg * DEG2RAD;

    const m1 = ellipsoidM(phi1);
    const m2 = ellipsoidM(phi2);
    const q1 = authalicQ(phi1);
    const q2 = authalicQ(phi2);
    const q0 = authalicQ(phi0);

    const coneN =
      Math.abs(phi1 - phi2) < 1e-10
        ? Math.sin(phi1)
        : (m1 * m1 - m2 * m2) / (q2 - q1);

    const C = m1 * m1 + coneN * q1;
    const isCylindrical = Math.abs(coneN) < 1e-10;
    const rho0 = isCylindrical ? 0 : (a * Math.sqrt(Math.max(0, C - coneN * q0))) / coneN;

    const res = {
      phi1,
      phi2,
      phi0,
      lam0,
      falseE,
      falseN,
      coneN,
      C,
      rho0,
      q0,
      m1,
      isCylindrical,
    };
    if (albersParamCache.size < 64) albersParamCache.set(key, res);
    return res;
  }

  /** Projeção direta Albers Cônica Equivalente (GRS80) -> [x, y] em metros. */
  function albersForward(lon, lat, params) {
    if (!isFinite(lon) || !isFinite(lat)) return [NaN, NaN];
    const c = resolveAlbersConstants(params);
    const phi = clamp(lat, -90, 90) * DEG2RAD;
    const dLam = wrapDeltaDeg(lon - c.lam0 * RAD2DEG) * DEG2RAD;
    const q = authalicQ(phi);

    if (c.isCylindrical) {
      // Limite cilíndrico equivalente quando phi1 = -phi2
      const x = c.falseE + a * c.m1 * dLam;
      const y = c.falseN + (a * (q - c.q0)) / (2 * c.m1);
      return [x, y];
    }

    const disc = Math.max(0, c.C - c.coneN * q);
    const rho = (a * Math.sqrt(disc)) / c.coneN;
    const theta = c.coneN * dLam;
    const x = c.falseE + rho * Math.sin(theta);
    const y = c.falseN + c.rho0 - rho * Math.cos(theta);
    return [x, y];
  }

  /** Projeção inversa Albers Cônica Equivalente (GRS80) -> [lon, lat] em graus. */
  function albersInverse(x, y, params) {
    if (!isFinite(x) || !isFinite(y)) return [NaN, NaN];
    const c = resolveAlbersConstants(params);
    const dx = x - c.falseE;
    const dyRaw = y - c.falseN;

    let q;
    let lonRad;

    if (c.isCylindrical) {
      lonRad = c.lam0 + dx / (a * c.m1);
      q = c.q0 + (2 * c.m1 * dyRaw) / a;
    } else {
      const dy = c.rho0 - dyRaw;
      const sign = c.coneN < 0 ? -1 : 1;
      const rho = sign * Math.hypot(dx, dy);
      const theta = Math.atan2(sign * dx, sign * dy);
      lonRad = c.lam0 + theta / c.coneN;
      const rnOverA = (rho * c.coneN) / a;
      q = (c.C - rnOverA * rnOverA) / c.coneN;
    }

    // Inversão de q(phi) -> phi via Newton-Raphson (Snyder Eq. 3-16)
    let phi;
    if (Math.abs(q) >= Q_POLE - 1e-12) {
      phi = q >= 0 ? HALF_PI : -HALF_PI;
    } else {
      phi = Math.asin(clamp(q / Q_POLE, -1, 1));
      const target = q / (1 - e2);
      for (let iter = 0; iter < 10; iter++) {
        const s = Math.sin(phi);
        const cosP = Math.cos(phi);
        if (Math.abs(cosP) < 1e-12) break;
        const es = e * s;
        const denom = 1 - es * es;
        const dPhi =
          ((denom * denom) / (2 * cosP)) * (target - s / denom - Math.atanh(es) / e);
        phi += dPhi;
        if (Math.abs(dPhi) < 1e-13) break;
      }
    }

    return [lonRad * RAD2DEG, clamp(phi * RAD2DEG, -90, 90)];
  }

  /* ========================================================================
     3. Policônica Americana / IBGE (EPSG:5880) Elipsoidal (GRS80)
     ======================================================================== */

  function resolvePolyconicParams(params) {
    const p = params || DEFAULT_POLYCONIC_PARAMS;
    const phi0Deg = p.phi0 !== undefined ? p.phi0 : DEFAULT_POLYCONIC_PARAMS.phi0;
    const lam0Deg = p.lam0 !== undefined ? p.lam0 : DEFAULT_POLYCONIC_PARAMS.lam0;
    const falseE = p.falseE !== undefined ? p.falseE : DEFAULT_POLYCONIC_PARAMS.falseE;
    const falseN = p.falseN !== undefined ? p.falseN : DEFAULT_POLYCONIC_PARAMS.falseN;
    const phi0 = phi0Deg * DEG2RAD;
    const lam0 = lam0Deg * DEG2RAD;
    const M0 = meridionalArc(phi0);
    return { phi0, lam0, lam0Deg, falseE, falseN, M0 };
  }

  /** Projeção direta Policônica IBGE (EPSG:5880) -> [x, y] em metros. */
  function polyconicForward(lon, lat, params) {
    if (!isFinite(lon) || !isFinite(lat)) return [NaN, NaN];
    const c = resolvePolyconicParams(params);
    const phi = clamp(lat, -89.999999, 89.999999) * DEG2RAD;
    const dLam = wrapDeltaDeg(lon - c.lam0Deg) * DEG2RAD;

    // Caso limite no Equador (phi === 0) sem divisão por zero
    if (Math.abs(phi) < 1e-10) {
      return [c.falseE + a * dLam, c.falseN - c.M0];
    }

    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const N = a / Math.sqrt(1 - e2 * sinPhi * sinPhi);
    const cotPhi = cosPhi / sinPhi;
    const E = dLam * sinPhi;
    const sinHalfE = Math.sin(E / 2);

    const x = c.falseE + N * cotPhi * Math.sin(E);
    // Usa 2*sin^2(E/2) no lugar de (1 - cos E) para evitar cancelamento próximo ao Equador
    const y = c.falseN + meridionalArc(phi) - c.M0 + N * cotPhi * (2 * sinHalfE * sinHalfE);
    return [x, y];
  }

  /** Projeção inversa Policônica IBGE (EPSG:5880) -> [lon, lat] em graus via Newton-Raphson. */
  function polyconicInverse(x, y, params) {
    if (!isFinite(x) || !isFinite(y)) return [NaN, NaN];
    const c = resolvePolyconicParams(params);
    const dx = x - c.falseE;
    const dy = y - c.falseN;

    const A = (c.M0 + dy) / a;
    const dxOverA = dx / a;
    const B = dxOverA * dxOverA + A * A;

    if (Math.abs(A) < 1e-12) {
      return [c.lam0Deg + dxOverA * RAD2DEG, 0];
    }

    let phi = clamp(A, -HALF_PI + 1e-5, HALF_PI - 1e-5);
    const oneMinusE2 = 1 - e2;

    for (let iter = 0; iter < 15; iter++) {
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      if (Math.abs(cosPhi) < 1e-12) break;

      const W2 = 1 - e2 * sinPhi * sinPhi;
      const W = Math.sqrt(W2);
      const C = (W * sinPhi) / cosPhi;
      const dC = W / (cosPhi * cosPhi) - (e2 * sinPhi * sinPhi) / W;

      const Ma = meridionalArc(phi) / a;
      const Mp = oneMinusE2 / (W2 * W);

      // Equação escalar exata de Snyder (Eq. 18-21) e derivada analítica
      const F = A * (C * Ma + 1) - Ma - 0.5 * (Ma * Ma + B) * C;
      const dF =
        (A - Ma) * C * Mp -
        Mp +
        (A * Ma - 0.5 * (Ma * Ma + B)) * dC;

      if (Math.abs(dF) < 1e-15) break;
      const dPhi = F / dF;
      phi = clamp(phi - dPhi, -HALF_PI + 1e-7, HALF_PI - 1e-7);
      if (Math.abs(dPhi) < 1e-12) break;
    }

    if (Math.abs(phi) < 1e-10) {
      return [c.lam0Deg + dxOverA * RAD2DEG, 0];
    }

    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const C = (Math.sqrt(1 - e2 * sinPhi * sinPhi) * sinPhi) / cosPhi;
    const Ma = meridionalArc(phi) / a;

    // Usa atan2(sin E, cos E) para estabilidade numérica total
    const E = Math.atan2(dxOverA * C, 1 - (A - Ma) * C);
    const lon = c.lam0Deg + (E / sinPhi) * RAD2DEG;
    const lat = phi * RAD2DEG;
    return [lon, clamp(lat, -90, 90)];
  }

  /* ========================================================================
     4. Registro Dinâmico de Projeções
     ======================================================================== */

  const registry = new Map();

  function registerProjection(def) {
    if (!def || !def.id) {
      throw new Error('Projection definition requires an "id" property.');
    }
    const entry = {
      id: String(def.id),
      name: def.name || String(def.id),
      shortName: def.shortName || def.name || String(def.id),
      epsg: def.epsg !== undefined ? def.epsg : null,
      units: def.units === 'deg' ? 'deg' : 'm',
      isCurved: Boolean(def.isCurved),
      forward: typeof def.forward === 'function' ? def.forward : null,
      inverse: typeof def.inverse === 'function' ? def.inverse : null,
      mPerUnit: def.mPerUnit,
      builtin: Boolean(def.builtin),
    };
    registry.set(entry.id, entry);
    return entry;
  }

  function listProjections() {
    return Array.from(registry.values()).map((p) => ({
      id: p.id,
      name: p.name,
      shortName: p.shortName,
      epsg: p.epsg,
      units: p.units,
      isCurved: p.isCurved,
    }));
  }

  function getProjection(id) {
    return registry.get(id) || null;
  }

  // Registro das 4 projeções oficiais nativas
  registerProjection({
    id: 'geo-sirgas',
    name: 'SIRGAS 2000 Geográfico (EPSG:4674)',
    shortName: 'Geográfico',
    epsg: 4674,
    units: 'deg',
    isCurved: false,
    builtin: true,
  });

  registerProjection({
    id: 'utm-sirgas',
    name: 'SIRGAS 2000 / UTM Oficial',
    shortName: 'UTM Oficial',
    epsg: null, // dinâmico por fuso (31972..31985)
    units: 'm',
    isCurved: true,
    builtin: true,
  });

  registerProjection({
    id: 'albers-ibge',
    name: 'Albers Cônica Equivalente (Brasil / IBGE)',
    shortName: 'Albers Equivalente',
    epsg: 'IBGE-Albers',
    units: 'm',
    isCurved: true,
    builtin: true,
  });

  registerProjection({
    id: 'polyconic-ibge',
    name: 'Policônica IBGE (EPSG:5880)',
    shortName: 'Policônica IBGE',
    epsg: 5880,
    units: 'm',
    isCurved: true,
    builtin: true,
  });

  /* ========================================================================
     5. Construtor Unificado de Projeção Cartográfica para Quadro SVG
     ======================================================================== */

  /** Amostra o contorno de um retângulo [x0, y0, x1, y1] (cantos + pontos médios). */
  function sampleBoxPerimeter(x0, y0, x1, y1, stepsPerEdge) {
    const pts = [];
    const s = Math.max(2, stepsPerEdge || 4);
    for (let i = 0; i <= s; i++) {
      const t = i / s;
      pts.push([x0 + (x1 - x0) * t, y0]); // borda inferior
      pts.push([x0 + (x1 - x0) * t, y1]); // borda superior
    }
    for (let i = 1; i < s; i++) {
      const t = i / s;
      pts.push([x0, y0 + (y1 - y0) * t]); // borda esquerda
      pts.push([x1, y0 + (y1 - y0) * t]); // borda direita
    }
    return pts;
  }

  /**
   * Cria objeto de projeção ajustado ao retângulo de desenho (SVG/Canvas).
   * Suporta projeções geográficas, UTM (contínua no Equador), Albers, Policônica
   * e projeções customizadas registradas via registerProjection().
   */
  function createMapProjection(bbox, rect, options) {
    const opts = options || {};
    const rxRect = rect && isFinite(rect.x) ? rect.x : 0;
    const ryRect = rect && isFinite(rect.y) ? rect.y : 0;
    const w = rect && isFinite(rect.w) && rect.w > 0 ? rect.w : 600;
    const h = rect && isFinite(rect.h) && rect.h > 0 ? rect.h : 400;
    const safeRect = { x: rxRect, y: ryRect, w, h };

    const projectionId = opts.projectionId || 'geo-sirgas';
    const def = registry.get(projectionId) || registry.get('geo-sirgas');
    const resolvedId = def.id;

    const margin =
      opts.margin !== undefined && isFinite(opts.margin)
        ? clamp(opts.margin, 0, 0.45)
        : 0.18;
    const zoom = opts.zoom && isFinite(opts.zoom) && opts.zoom > 0 ? opts.zoom : 1;
    const panLon = isFinite(opts.panLon) ? opts.panLon : 0;
    const panLat = isFinite(opts.panLat) ? opts.panLat : 0;
    const fixedScaleDenom =
      opts.fixedScaleDenom && isFinite(opts.fixedScaleDenom) && opts.fixedScaleDenom > 0
        ? opts.fixedScaleDenom
        : 0;
    const mmPerPx =
      opts.mmPerPx && isFinite(opts.mmPerPx) && opts.mmPerPx > 0
        ? opts.mmPerPx
        : 25.4 / 96;

    // Normaliza bbox de entrada contra geometrias degeneradas
    let lon1 = bbox && isFinite(bbox[0]) ? bbox[0] : -74;
    let lat1 = bbox && isFinite(bbox[1]) ? bbox[1] : -34;
    let lon2 = bbox && isFinite(bbox[2]) ? bbox[2] : -34;
    let lat2 = bbox && isFinite(bbox[3]) ? bbox[3] : 5;
    if (lon1 > lon2) {
      const tmp = lon1;
      lon1 = lon2;
      lon2 = tmp;
    }
    if (lat1 > lat2) {
      const tmp = lat1;
      lat1 = lat2;
      lat2 = tmp;
    }
    if (lon2 - lon1 < 1e-6) {
      lon1 -= 0.005;
      lon2 += 0.005;
    }
    if (lat2 - lat1 < 1e-6) {
      lat1 -= 0.005;
      lat2 += 0.005;
    }

    const baseLam0 = (lon1 + lon2) / 2;
    const basePhi0 = (lat1 + lat2) / 2;
    const lam0 = baseLam0 + panLon;
    const phi0 = clamp(basePhi0 + panLat, -89.9, 89.9);

    // Informações UTM oficiais no centro do quadro (com fuso forçado opcional)
    const forcedZone = opts.forcedUtmZone;
    const utm = lonLatToUTM(lam0, phi0, forcedZone);

    // Raio meridional (M) e normal (N) do GRS80 no paralelo padrão
    const phiRef =
      opts.standardParallel !== undefined && isFinite(opts.standardParallel)
        ? clamp(opts.standardParallel, -89.9, 89.9)
        : phi0;
    const phiRefRad = phiRef * DEG2RAD;
    const sinPhiRef = Math.sin(phiRefRad);
    const W2Ref = 1 - e2 * sinPhiRef * sinPhiRef;
    const MRef = (a * (1 - e2)) / Math.pow(W2Ref, 1.5); // metros/rad
    const NRef = a / Math.sqrt(W2Ref); // metros/rad
    const mPerDegLat = MRef * DEG2RAD;
    const mPerDegLon = NRef * Math.cos(phiRefRad) * DEG2RAD;
    const geoAnisotropyK = Math.max(0.15, mPerDegLon / mPerDegLat);

    let forwardRaw;
    let inverseRaw;
    let epsg = def.epsg;
    let crsName = def.name;
    let units = def.units;
    let isCurved = def.isCurved;
    let k = 1.0;
    let mPerRawUnit = 1.0;

    if (resolvedId === 'geo-sirgas') {
      k = geoAnisotropyK;
      mPerRawUnit = mPerDegLat;
      epsg = 4674;
      units = 'deg';
      isCurved = false;
      crsName = def.name;

      forwardRaw = function (pt) {
        return [(pt[0] - lam0) * k, pt[1] - phi0];
      };
      inverseRaw = function (raw) {
        return [lam0 + raw[0] / k, phi0 + raw[1]];
      };
    } else if (resolvedId === 'utm-sirgas') {
      // Hemisfério único baseado no centro phi0 evita salto de 10.000.000 m no Equador
      const utmZone = utm.zone;
      const utmHemi = phi0 < 0 ? 'S' : 'N';
      epsg = utmHemi === 'N' ? 31954 + utmZone : 31960 + utmZone;
      crsName = `SIRGAS 2000 / UTM ${utmZone}${utmHemi} (EPSG:${epsg})`;
      units = 'm';
      isCurved = true;
      k = 1.0;
      mPerRawUnit = 1.0;

      forwardRaw = function (pt) {
        const res = lonLatToUTM(pt[0], pt[1], utmZone, utmHemi);
        return [res.easting, res.northing];
      };
      inverseRaw = function (raw) {
        return utmToLonLat(raw[0], raw[1], utmZone, utmHemi);
      };
    } else if (resolvedId === 'albers-ibge') {
      const albersParams = opts.albersParams || DEFAULT_ALBERS_PARAMS;
      epsg = 'IBGE-Albers';
      crsName = def.name;
      units = 'm';
      isCurved = true;
      k = 1.0;
      mPerRawUnit = 1.0;

      forwardRaw = function (pt) {
        return albersForward(pt[0], pt[1], albersParams);
      };
      inverseRaw = function (raw) {
        return albersInverse(raw[0], raw[1], albersParams);
      };
    } else if (resolvedId === 'polyconic-ibge') {
      const polyParams = opts.polyconicParams || DEFAULT_POLYCONIC_PARAMS;
      epsg = 5880;
      crsName = def.name;
      units = 'm';
      isCurved = true;
      k = 1.0;
      mPerRawUnit = 1.0;

      forwardRaw = function (pt) {
        return polyconicForward(pt[0], pt[1], polyParams);
      };
      inverseRaw = function (raw) {
        return polyconicInverse(raw[0], raw[1], polyParams);
      };
    } else {
      // Projeção plugin customizada registrada via registerProjection()
      const ctx = {
        bbox: [lon1, lat1, lon2, lat2],
        rect: safeRect,
        options: opts,
        lam0,
        phi0,
        utm,
        GRS80,
      };
      epsg = def.epsg;
      crsName = def.name;
      units = def.units;
      isCurved = def.isCurved;
      k = units === 'deg' ? geoAnisotropyK : 1.0;
      mPerRawUnit =
        def.mPerUnit && isFinite(def.mPerUnit) && def.mPerUnit > 0
          ? def.mPerUnit
          : units === 'deg'
            ? mPerDegLat
            : 1.0;

      forwardRaw = function (pt) {
        return def.forward ? def.forward(pt[0], pt[1], ctx) : [(pt[0] - lam0) * k, pt[1] - phi0];
      };
      inverseRaw = function (raw) {
        return def.inverse ? def.inverse(raw[0], raw[1], ctx) : [lam0 + raw[0] / k, phi0 + raw[1]];
      };
    }

    // Amostra cantos e pontos médios do bbox para enquadramento exato em projeções curvas
    let rx0, ry0, spanX, spanY;
    if (resolvedId === 'geo-sirgas') {
      rx0 = 0;
      ry0 = 0;
      spanX = Math.max((lon2 - lon1) * k, 1e-6);
      spanY = Math.max(lat2 - lat1, 1e-6);
    } else {
      const samples = sampleBoxPerimeter(lon1, lat1, lon2, lat2, 4);
      let minRx = Infinity;
      let minRy = Infinity;
      let maxRx = -Infinity;
      let maxRy = -Infinity;
      for (let i = 0; i < samples.length; i++) {
        const rp = forwardRaw(samples[i]);
        if (!rp || !isFinite(rp[0]) || !isFinite(rp[1])) continue;
        if (rp[0] < minRx) minRx = rp[0];
        if (rp[1] < minRy) minRy = rp[1];
        if (rp[0] > maxRx) maxRx = rp[0];
        if (rp[1] > maxRy) maxRy = rp[1];
      }
      if (!isFinite(minRx) || !isFinite(minRy)) {
        const cPt = forwardRaw([lam0, phi0]);
        minRx = cPt[0] - 1000;
        maxRx = cPt[0] + 1000;
        minRy = cPt[1] - 1000;
        maxRy = cPt[1] + 1000;
      }

      const baseRx0 = (minRx + maxRx) / 2;
      const baseRy0 = (minRy + maxRy) / 2;
      if (panLon !== 0 || panLat !== 0) {
        const pOrig = forwardRaw([baseLam0, basePhi0]);
        const pPanned = forwardRaw([lam0, phi0]);
        rx0 = baseRx0 + (pPanned[0] - pOrig[0]);
        ry0 = baseRy0 + (pPanned[1] - pOrig[1]);
      } else {
        rx0 = baseRx0;
        ry0 = baseRy0;
      }

      spanX = Math.max(maxRx - minRx, units === 'deg' ? 1e-6 : 1e-3);
      spanY = Math.max(maxRy - minRy, units === 'deg' ? 1e-6 : 1e-3);
    }

    // Cálculo de escala (px por unidade bruta) com suporte a zoom e escala fixa
    const availW = w * (1 - 2 * margin);
    const availH = h * (1 - 2 * margin);
    let S = Math.min(availW / (spanX / zoom), availH / (spanY / zoom));

    if (fixedScaleDenom > 0) {
      const targetMPerPx = fixedScaleDenom * (mmPerPx / 1000);
      S = mPerRawUnit / targetMPerPx;
    }
    if (!isFinite(S) || S <= 0) S = 1;

    const mPerPx = mPerRawUnit / S;
    const kmPerPx = mPerPx / 1000;
    const nominalScaleDenom = Math.max(1, Math.round(mPerPx / (mmPerPx / 1000)));

    const cx = rxRect + w / 2;
    const cy = ryRect + h / 2;

    const rawToPx = function (raw) {
      return [cx + (raw[0] - rx0) * S, cy + (ry0 - raw[1]) * S];
    };

    const pxToRaw = function (px) {
      return [rx0 + (px[0] - cx) / S, ry0 - (px[1] - cy) / S];
    };

    const proj = function (lonLat) {
      const raw = forwardRaw(lonLat);
      return [cx + (raw[0] - rx0) * S, cy + (ry0 - raw[1]) * S];
    };

    const inv = function (px) {
      const raw = [rx0 + (px[0] - cx) / S, ry0 - (px[1] - cy) / S];
      return inverseRaw(raw);
    };

    // Extensão bruta no plano projetado
    const rawBL = pxToRaw([rxRect, ryRect + h]);
    const rawTR = pxToRaw([rxRect + w, ryRect]);
    const rawExtent = {
      xMin: Math.min(rawBL[0], rawTR[0]),
      yMin: Math.min(rawBL[1], rawTR[1]),
      xMax: Math.max(rawBL[0], rawTR[0]),
      yMax: Math.max(rawBL[1], rawTR[1]),
    };

    // Extensão geográfica amostrando os 4 cantos E pontos médios das bordas do retângulo
    const rectSamples = sampleBoxPerimeter(rxRect, ryRect, rxRect + w, ryRect + h, 4);
    let lonMin = Infinity;
    let latMin = Infinity;
    let lonMax = -Infinity;
    let latMax = -Infinity;
    for (let i = 0; i < rectSamples.length; i++) {
      const g = inv(rectSamples[i]);
      if (!g || !isFinite(g[0]) || !isFinite(g[1])) continue;
      if (g[0] < lonMin) lonMin = g[0];
      if (g[1] < latMin) latMin = g[1];
      if (g[0] > lonMax) lonMax = g[0];
      if (g[1] > latMax) latMax = g[1];
    }
    if (!isFinite(lonMin)) {
      lonMin = lon1;
      latMin = lat1;
      lonMax = lon2;
      latMax = lat2;
    }

    return {
      projectionId: resolvedId,
      epsg,
      crsName,
      isCurved,
      units,
      utm,
      S,
      k,
      lam0,
      phi0,
      kmPerPx,
      mPerPx,
      nominalScaleDenom,
      proj,
      inv,
      forwardRaw,
      inverseRaw,
      rawToPx,
      pxToRaw,
      extent: { lonMin, latMin, lonMax, latMax },
      rawExtent,
      rect: safeRect,
    };
  }

  return {
    GRS80,
    utmZoneFromLonLat,
    lonLatToUTM,
    utmToLonLat,
    albersForward,
    albersInverse,
    polyconicForward,
    polyconicInverse,
    registerProjection,
    listProjections,
    getProjection,
    createMapProjection,
  };
});
