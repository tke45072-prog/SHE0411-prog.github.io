/**
 * 真实天文与球面坐标转换模块 (js/astro.js)
 *
 * 球面直角坐标约定（与 Three.js SphereGeometry(R) 完全重合）：
 *   x = +R * cos(lat) * cos(lon)   // (0°N, 0°E 本初子午线) -> (+R, 0, 0)
 *   y = +R * sin(lat)              // 北极 +90°N -> (0, +R, 0)
 *   z = -R * cos(lat) * sin(lon)   // (0°N, 90°E 东经90°) -> (0, 0, -R)
 * 从球外朝球心观察、北极朝上时：东方在右，西方在左，与真实地球仪及等距圆柱卫星图完全一致。
 *
 * 天文计算：
 *   优先调用 vendor/astronomy.browser.min.js (Astronomy Engine v2.1.19, MIT) 获取高精度视赤经/视赤纬、
 *   格林尼治恒星时 (GAST) 与月球被照亮比例和月相角；同时内置 Meeus 解析公式兜底（无全局 Astronomy 时亦精确可用）。
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

export function wrapLonDeg(lon) {
  let l = ((lon + 180) % 360 + 360) % 360 - 180;
  if (l === -180) l = 180;
  return l;
}

/**
 * 地理纬度 latDeg [-90,90]、经度 lonDeg [-180,180] -> 地球固连系三维坐标
 */
export function latLonToVec3(latDeg, lonDeg, radius = 1.0, out = null) {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  const x = radius * cosLat * Math.cos(lon);
  const y = radius * Math.sin(lat);
  const z = -radius * cosLat * Math.sin(lon);
  if (out) {
    out.set(x, y, z);
    return out;
  }
  return { x, y, z };
}

/**
 * 地球固连系三维向量 -> { latDeg, lonDeg }
 */
export function vec3ToLatLon(v) {
  const r = Math.hypot(v.x, v.y, v.z) || 1;
  const latDeg = Math.asin(Math.max(-1, Math.min(1, v.y / r))) * RAD2DEG;
  const lonDeg = Math.atan2(-v.z, v.x) * RAD2DEG;
  return { latDeg, lonDeg };
}

/**
 * 赤道坐标 (RA 弧度, Dec 弧度) + 格林尼治恒星时 gastRad -> 地球固连系单位方向向量 + 星下点经纬度
 */
export function equatorialToEarthFixed(raRad, decRad, gastRad) {
  const lonRad = raRad - gastRad;
  const lonDeg = wrapLonDeg(lonRad * RAD2DEG);
  const latDeg = decRad * RAD2DEG;
  const dir = latLonToVec3(latDeg, lonDeg, 1.0);
  return { latDeg, lonDeg, dir };
}

/**
 * 月相角 phaseAngleDeg (0°=朔/新月, 90°=上弦月, 180°=望/满月, 270°=下弦月) -> 中文月相名称
 */
export function getMoonPhaseLabelZh(phaseAngleDeg) {
  const p = ((phaseAngleDeg % 360) + 360) % 360;
  if (p < 14 || p >= 346) return '新月';
  if (p < 76) return '蛾眉月';
  if (p < 104) return '上弦月';
  if (p < 166) return '盈凸月';
  if (p < 194) return '满月';
  if (p < 256) return '亏凸月';
  if (p < 284) return '下弦月';
  return '残月';
}

/**
 * 内置高精度解析天文兜底（Meeus Astronomical Algorithms 简化式，精度 < 0.02° 太阳 / < 0.3° 月亮）
 */
function computeAnalyticalAstro(date) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const d = jd - 2451545.0;
  const T = d / 36525.0;

  // 格林尼治平恒星时 GMST (度 -> 弧度)
  const gmstDeg =
    280.46061837 +
    360.98564736629 * d +
    0.000387933 * T * T -
    (T * T * T) / 38710000.0;
  const gastRad = (((gmstDeg % 360) + 360) % 360) * DEG2RAD;

  // 太阳视黄经与黄赤交角
  const L0 = (280.46646 + 0.9856474 * d) * DEG2RAD;
  const M = (357.52911 + 0.98560028 * d) * DEG2RAD;
  const C =
    (1.914602 - 0.004817 * T) * Math.sin(M) +
    0.019993 * Math.sin(2 * M) +
    0.000289 * Math.sin(3 * M);
  const sunLonEcl = L0 + C * DEG2RAD;
  const eps = (23.439291 - 0.0130042 * T) * DEG2RAD;

  const sunRa = Math.atan2(Math.cos(eps) * Math.sin(sunLonEcl), Math.cos(sunLonEcl));
  const sunDec = Math.asin(Math.sin(eps) * Math.sin(sunLonEcl));

  // 月球地心黄道近似（含主要摄动项：出差、二均差、周年差）
  const Lm = (218.3165 + 13.17639648 * d) * DEG2RAD;
  const Mm = (134.9634 + 13.06499295 * d) * DEG2RAD;
  const F = (93.2721 + 13.22935024 * d) * DEG2RAD;
  const D = (297.8502 + 12.19074912 * d) * DEG2RAD;

  const moonLonEcl =
    Lm +
    (6.2888 * Math.sin(Mm) +
      1.2740 * Math.sin(2 * D - Mm) +
      0.6583 * Math.sin(2 * D) +
      0.2136 * Math.sin(2 * Mm) -
      0.1851 * Math.sin(M) -
      0.1143 * Math.sin(2 * F)) *
      DEG2RAD;

  const moonLatEcl =
    (5.1282 * Math.sin(F) +
      0.2806 * Math.sin(Mm + F) +
      0.2777 * Math.sin(Mm - F) +
      0.1732 * Math.sin(2 * D - F)) *
    DEG2RAD;

  const cosB = Math.cos(moonLatEcl);
  const sinB = Math.sin(moonLatEcl);
  const cosL = Math.cos(moonLonEcl);
  const sinL = Math.sin(moonLonEcl);

  const moonRa = Math.atan2(sinL * Math.cos(eps) - Math.tan(moonLatEcl) * Math.sin(eps), cosL);
  const moonDec = Math.asin(sinB * Math.cos(eps) + cosB * Math.sin(eps) * sinL);

  let phaseDeg = ((moonLonEcl - sunLonEcl) * RAD2DEG) % 360;
  if (phaseDeg < 0) phaseDeg += 360;
  const illumFraction = 0.5 * (1 - Math.cos(phaseDeg * DEG2RAD));

  return { gastRad, sunRa, sunDec, moonRa, moonDec, phaseDeg, illumFraction, engine: 'analytical' };
}

/**
 * 计算给定时刻（默认当前实时 UTC）的完整天文状态
 */
export function computeAstronomyState(date = new Date()) {
  const Astro = globalThis.Astronomy;
  let core;

  if (Astro && typeof Astro.SiderealTime === 'function') {
    const time = Astro.MakeTime(date);
    const gastHours = Astro.SiderealTime(time); // Greenwich Apparent Sidereal Time [0, 24)
    const gastRad = (gastHours / 24) * TWO_PI;

    const observerZero = new Astro.Observer(0, 0, 0);
    // ofdate = true -> 瞬时真赤道坐标系（与瞬时恒星时 GAST 严格自洽，直接对应地球星下点经纬度！）
    const sunEq = Astro.Equator(Astro.Body.Sun, time, observerZero, true, true);
    const moonEq = Astro.Equator(Astro.Body.Moon, time, observerZero, true, true);
    const phaseDeg = Astro.MoonPhase(time); // [0, 360): 0=New, 90=First Quarter, 180=Full, 270=Last Quarter
    const illum = Astro.Illumination(Astro.Body.Moon, time);

    // HYG 星表历元为 J2000，用平恒星时旋转星空即可（差值仅岁差 ~0.3°，肉眼完全一致）
    core = {
      gastRad,
      sunRa: (sunEq.ra / 24) * TWO_PI,
      sunDec: sunEq.dec * DEG2RAD,
      moonRa: (moonEq.ra / 24) * TWO_PI,
      moonDec: moonEq.dec * DEG2RAD,
      phaseDeg,
      illumFraction: illum.phase_fraction,
      engine: 'astronomy-engine',
    };
  } else {
    core = computeAnalyticalAstro(date);
  }

  const sun = equatorialToEarthFixed(core.sunRa, core.sunDec, core.gastRad);
  const moon = equatorialToEarthFixed(core.moonRa, core.moonDec, core.gastRad);
  const moonPhaseName = getMoonPhaseLabelZh(core.phaseDeg);

  return {
    utcIso: date.toISOString(),
    engine: core.engine,
    gastRad: core.gastRad,
    sunSubLatDeg: sun.latDeg,
    sunSubLonDeg: sun.lonDeg,
    sunDir: sun.dir, // 地球固连系中从地心指向太阳的单位向量
    moonSubLatDeg: moon.latDeg,
    moonSubLonDeg: moon.lonDeg,
    moonDir: moon.dir, // 地球固连系中从地心指向月亮的单位向量
    moonPhaseDeg: core.phaseDeg,
    moonIllumPct: Math.round(core.illumFraction * 100),
    moonPhaseName,
  };
}

export function formatLatLonZh(latDeg, lonDeg, decimals = 1) {
  const latStr = `${Math.abs(latDeg).toFixed(decimals)}°${latDeg >= 0 ? 'N' : 'S'}`;
  const lonStr = `${Math.abs(lonDeg).toFixed(decimals)}°${lonDeg >= 0 ? 'E' : 'W'}`;
  return `${latStr}  ${lonStr}`;
}
