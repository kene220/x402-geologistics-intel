const USER_AGENT =
  "GeoLogistics-x402-Intel/1.0 (+https://x402-geologistics-intel.xtladf8.workers.dev; mailto:xtladf8@gmail.com)";

export class ProviderValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ProviderValidationError";
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    if (!headers.has("User-Agent")) {
      headers.set("User-Agent", USER_AGENT);
    }
    return await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 10000): Promise<T> {
  const res = await fetchWithTimeout(
    url,
    {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    },
    timeoutMs
  );
  if (!res.ok) {
    throw new Error(`Upstream HTTP ${res.status} for ${new URL(url).hostname}`);
  }
  return (await res.json()) as T;
}

function clampInt(raw: string | number | undefined, fallback: number, min: number, max: number): number {
  const parsed = typeof raw === "number" ? Math.trunc(raw) : Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parseLatLon(latRaw: string | number | undefined, lonRaw: string | number | undefined, label = ""): { lat: number; lon: number } {
  const lat = Number.parseFloat(String(latRaw ?? ""));
  const lon = Number.parseFloat(String(lonRaw ?? ""));
  const prefix = label ? `${label} ` : "";
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new ProviderValidationError(`Invalid ${prefix}latitude (must be between -90 and 90)`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new ProviderValidationError(`Invalid ${prefix}longitude (must be between -180 and 180)`);
  }
  return { lat, lon };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((2 * R * Math.asin(Math.sqrt(a))).toFixed(3));
}

// ============================================================================
// 1. Global Forward Geocoding (Photon OSM + Open-Meteo Geocoding Fallback)
// ============================================================================

export async function fetchGeocode(queryRaw: string, limitRaw?: string | number, langRaw?: string) {
  const query = (queryRaw || "").trim();
  if (!query || query.length < 2 || query.length > 200) {
    throw new ProviderValidationError("Provide a place or address 'query' (2-200 chars, e.g. 'Tokyo Station')");
  }
  const limit = clampInt(limitRaw, 5, 1, 15);
  const lang = /^(en|de|fr|it)$/i.test((langRaw || "").trim()) ? langRaw!.trim().toLowerCase() : "en";

  try {
    const photon = await fetchJson<{
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          country?: string;
          countrycode?: string;
          state?: string;
          city?: string;
          street?: string;
          postcode?: string;
          osm_value?: string;
          osm_key?: string;
        };
      }>;
    }>(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=${limit}&lang=${lang}`,
      {},
      9000
    );

    const results = (photon.features ?? []).slice(0, limit).map((f) => ({
      name: f.properties?.name ?? query,
      lat: f.geometry?.coordinates?.[1] ?? null,
      lon: f.geometry?.coordinates?.[0] ?? null,
      city: f.properties?.city ?? null,
      state: f.properties?.state ?? null,
      country: f.properties?.country ?? null,
      countryCode: f.properties?.countrycode ?? null,
      postcode: f.properties?.postcode ?? null,
      street: f.properties?.street ?? null,
      placeType: f.properties?.osm_value ?? f.properties?.osm_key ?? null,
    }));

    if (results.length > 0) {
      return {
        source: "photon-osm-geocoder",
        query,
        count: results.length,
        results,
        fetchedAt: new Date().toISOString(),
      };
    }
  } catch {
    // Fallback to Open-Meteo Geocoding API
  }

  const om = await fetchJson<{
    results?: Array<{
      name?: string;
      latitude?: number;
      longitude?: number;
      country?: string;
      country_code?: string;
      admin1?: string;
      timezone?: string;
      elevation?: number;
      population?: number;
      feature_code?: string;
    }>;
  }>(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=${limit}&language=en&format=json`,
    {},
    9000
  );

  const results = (om.results ?? []).slice(0, limit).map((r) => ({
    name: r.name ?? query,
    lat: r.latitude ?? null,
    lon: r.longitude ?? null,
    city: r.name ?? null,
    state: r.admin1 ?? null,
    country: r.country ?? null,
    countryCode: r.country_code ?? null,
    postcode: null,
    street: null,
    placeType: r.feature_code ?? null,
    timezone: r.timezone ?? null,
    elevationM: r.elevation ?? null,
  }));

  return {
    source: "open-meteo-geocoder",
    query,
    count: results.length,
    results,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 2. Global Reverse Geocoding (Photon OSM + BigDataCloud Fallback)
// ============================================================================

export async function fetchReverseGeocode(latRaw: string | number | undefined, lonRaw: string | number | undefined) {
  const { lat, lon } = parseLatLon(latRaw, lonRaw);

  try {
    const photon = await fetchJson<{
      features?: Array<{
        properties?: {
          name?: string;
          street?: string;
          housenumber?: string;
          city?: string;
          district?: string;
          state?: string;
          country?: string;
          countrycode?: string;
          postcode?: string;
          osm_value?: string;
        };
      }>;
    }>(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&limit=1`, {}, 8500);

    const p = photon.features?.[0]?.properties;
    if (p) {
      return {
        source: "photon-osm-reverse",
        lat,
        lon,
        location: {
          name: p.name ?? null,
          street: [p.housenumber, p.street].filter(Boolean).join(" ") || null,
          district: p.district ?? null,
          city: p.city ?? null,
          state: p.state ?? null,
          country: p.country ?? null,
          countryCode: p.countrycode ?? null,
          postcode: p.postcode ?? null,
          placeType: p.osm_value ?? null,
        },
        fetchedAt: new Date().toISOString(),
      };
    }
  } catch {
    // Fallback to BigDataCloud free client reverse-geocode
  }

  const bdc = await fetchJson<{
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    countryName?: string;
    countryCode?: string;
    postcode?: string;
  }>(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
    {},
    8500
  );

  return {
    source: "bigdatacloud-reverse",
    lat,
    lon,
    location: {
      name: bdc.locality ?? bdc.city ?? null,
      street: null,
      district: bdc.locality ?? null,
      city: bdc.city ?? null,
      state: bdc.principalSubdivision ?? null,
      country: bdc.countryName ?? null,
      countryCode: bdc.countryCode ?? null,
      postcode: bdc.postcode || null,
      placeType: null,
    },
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 3. Real Road Distance, ETA & Route Summary (OSRM Public Router)
// ============================================================================

export async function fetchRoadRoute(
  fromLatRaw: string | number | undefined,
  fromLonRaw: string | number | undefined,
  toLatRaw: string | number | undefined,
  toLonRaw: string | number | undefined,
  profileRaw?: string
) {
  const from = parseLatLon(fromLatRaw, fromLonRaw, "origin");
  const to = parseLatLon(toLatRaw, toLonRaw, "destination");
  const profile = ["driving", "walking", "cycling"].includes((profileRaw || "").toLowerCase())
    ? profileRaw!.toLowerCase()
    : "driving";

  const straightLineKm = haversineKm(from.lat, from.lon, to.lat, to.lon);

  const osrm = await fetchJson<{
    code?: string;
    routes?: Array<{
      distance?: number;
      duration?: number;
      legs?: Array<{
        summary?: string;
        steps?: Array<{ name?: string; distance?: number; duration?: number; maneuver?: { type?: string; modifier?: string } }>;
      }>;
    }>;
  }>(
    `https://router.project-osrm.org/route/v1/${profile}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false&steps=true`,
    {},
    10000
  );

  const route = osrm.routes?.[0];
  if (!route) {
    return {
      source: "osrm-haversine-fallback",
      profile,
      origin: from,
      destination: to,
      routableByRoad: false,
      straightLineKm,
      roadDistanceKm: null,
      roadDistanceMiles: null,
      estimatedMinutes: null,
      summary: "No continuous road route found (e.g. ocean/island crossing)",
      keySteps: [],
      fetchedAt: new Date().toISOString(),
    };
  }

  const distKm = Number(((route.distance ?? 0) / 1000).toFixed(2));
  const distMiles = Number((distKm * 0.621371).toFixed(2));
  const durationMin = Number(((route.duration ?? 0) / 60).toFixed(1));
  const steps = (route.legs?.[0]?.steps ?? [])
    .filter((s) => (s.distance ?? 0) > 0)
    .slice(0, 12)
    .map((s) => ({
      instruction: [s.maneuver?.type, s.maneuver?.modifier].filter(Boolean).join(" ") || "continue",
      road: s.name || "unnamed road",
      distanceKm: Number(((s.distance ?? 0) / 1000).toFixed(2)),
      durationMin: Number(((s.duration ?? 0) / 60).toFixed(1)),
    }));

  return {
    source: "osrm-public-router",
    profile,
    origin: from,
    destination: to,
    routableByRoad: true,
    straightLineKm,
    roadDistanceKm: distKm,
    roadDistanceMiles: distMiles,
    estimatedMinutes: durationMin,
    summary: route.legs?.[0]?.summary || "",
    keySteps: steps,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 4. Multi-Stop Road Distance & Travel-Time Matrix (2-8 Coordinates)
// ============================================================================

export async function fetchRoutingMatrix(
  pointsRaw: Array<{ lat?: number; lon?: number; label?: string }> | undefined,
  profileRaw?: string
) {
  if (!Array.isArray(pointsRaw) || pointsRaw.length < 2 || pointsRaw.length > 8) {
    throw new ProviderValidationError("Field 'points' must be an array of 2 to 8 {lat, lon, label?} objects");
  }
  const points = pointsRaw.map((p, idx) => {
    const coords = parseLatLon(p?.lat, p?.lon, `points[${idx}]`);
    return { ...coords, label: p?.label || `P${idx + 1}` };
  });
  const profile = ["driving", "walking", "cycling"].includes((profileRaw || "").toLowerCase())
    ? profileRaw!.toLowerCase()
    : "driving";

  const coordStr = points.map((p) => `${p.lon},${p.lat}`).join(";");
  const osrm = await fetchJson<{
    code?: string;
    durations?: Array<Array<number | null>>;
    distances?: Array<Array<number | null>>;
  }>(
    `https://router.project-osrm.org/table/v1/${profile}/${coordStr}?annotations=duration,distance`,
    {},
    10000
  );

  const durationsMin = (osrm.durations ?? []).map((row) =>
    row.map((v) => (typeof v === "number" ? Number((v / 60).toFixed(1)) : null))
  );
  const distancesKm = (osrm.distances ?? []).map((row) =>
    row.map((v) => (typeof v === "number" ? Number((v / 1000).toFixed(2)) : null))
  );

  // Greedy nearest-neighbor visit order starting from points[0]
  const visited = new Set<number>([0]);
  const order = [0];
  let totalKm = 0;
  let totalMin = 0;
  while (order.length < points.length) {
    const curr = order[order.length - 1];
    let bestIdx = -1;
    let bestDur = Infinity;
    for (let j = 0; j < points.length; j++) {
      if (visited.has(j)) continue;
      const d = durationsMin[curr]?.[j];
      if (typeof d === "number" && d < bestDur) {
        bestDur = d;
        bestIdx = j;
      }
    }
    if (bestIdx === -1) break;
    visited.add(bestIdx);
    order.push(bestIdx);
    totalMin += bestDur;
    totalKm += distancesKm[curr]?.[bestIdx] ?? 0;
  }

  return {
    source: "osrm-table-matrix",
    profile,
    pointCount: points.length,
    points,
    durationsMinutesMatrix: durationsMin,
    distancesKmMatrix: distancesKm,
    suggestedVisitOrder: order.map((idx) => points[idx].label),
    suggestedTotalKm: Number(totalKm.toFixed(2)),
    suggestedTotalMinutes: Number(totalMin.toFixed(1)),
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 5. Global Air Quality, AQI, PM2.5, PM10, Ozone & UV Index
// ============================================================================

function classifyUsAqi(aqi: number | null): string {
  if (aqi === null) return "unknown";
  if (aqi <= 50) return "good";
  if (aqi <= 100) return "moderate";
  if (aqi <= 150) return "unhealthy-for-sensitive-groups";
  if (aqi <= 200) return "unhealthy";
  if (aqi <= 300) return "very-unhealthy";
  return "hazardous";
}

export async function fetchAirQuality(latRaw: string | number | undefined, lonRaw: string | number | undefined) {
  const { lat, lon } = parseLatLon(latRaw, lonRaw);

  const data = await fetchJson<{
    timezone?: string;
    current?: {
      time?: string;
      us_aqi?: number;
      european_aqi?: number;
      pm2_5?: number;
      pm10?: number;
      ozone?: number;
      nitrogen_dioxide?: number;
      carbon_monoxide?: number;
      uv_index?: number;
    };
  }>(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,carbon_monoxide,uv_index&timezone=auto`,
    {},
    9000
  );

  const cur = data.current ?? {};
  const usAqi = cur.us_aqi ?? null;

  return {
    source: "open-meteo-air-quality",
    lat,
    lon,
    timezone: data.timezone ?? null,
    observedAt: cur.time ?? null,
    usAqi,
    europeanAqi: cur.european_aqi ?? null,
    advisory: classifyUsAqi(usAqi),
    pollutants: {
      pm2_5_ugm3: cur.pm2_5 ?? null,
      pm10_ugm3: cur.pm10 ?? null,
      ozone_ugm3: cur.ozone ?? null,
      no2_ugm3: cur.nitrogen_dioxide ?? null,
      co_ugm3: cur.carbon_monoxide ?? null,
      uvIndex: cur.uv_index ?? null,
    },
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 6. Global Marine, Port Shipping Wave Height, Swell & Sea Surface Temp
// ============================================================================

export async function fetchMarineConditions(latRaw: string | number | undefined, lonRaw: string | number | undefined) {
  const { lat, lon } = parseLatLon(latRaw, lonRaw);

  const data = await fetchJson<{
    timezone?: string;
    current?: {
      time?: string;
      wave_height?: number | null;
      wave_direction?: number | null;
      wave_period?: number | null;
      swell_wave_height?: number | null;
      sea_surface_temperature?: number | null;
    };
    daily?: {
      time?: string[];
      wave_height_max?: Array<number | null>;
      wave_period_max?: Array<number | null>;
    };
  }>(
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=wave_height,wave_direction,wave_period,swell_wave_height,sea_surface_temperature&daily=wave_height_max,wave_period_max&forecast_days=3&timezone=auto`,
    {},
    9000
  );

  const cur = data.current ?? {};
  const waveM = cur.wave_height ?? null;
  const seaState =
    waveM === null
      ? "inland-or-unavailable"
      : waveM < 0.5
        ? "calm"
        : waveM < 1.25
          ? "smooth-to-slight"
          : waveM < 2.5
            ? "moderate"
            : waveM < 4.0
              ? "rough"
              : "very-rough-or-high";

  const forecast3d = (data.daily?.time ?? []).map((date, idx) => ({
    date,
    maxWaveHeightM: data.daily?.wave_height_max?.[idx] ?? null,
    maxWavePeriodSec: data.daily?.wave_period_max?.[idx] ?? null,
  }));

  return {
    source: "open-meteo-marine",
    lat,
    lon,
    timezone: data.timezone ?? null,
    observedAt: cur.time ?? null,
    seaState,
    current: {
      waveHeightM: waveM,
      waveDirectionDeg: cur.wave_direction ?? null,
      wavePeriodSec: cur.wave_period ?? null,
      swellHeightM: cur.swell_wave_height ?? null,
      seaSurfaceTempC: cur.sea_surface_temperature ?? null,
    },
    forecast3d,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 7. Coordinate-Based River Flood & Seismic Proximity Risk Check
// ============================================================================

export async function fetchFloodSeismicRisk(
  latRaw: string | number | undefined,
  lonRaw: string | number | undefined,
  radiusKmRaw?: string | number
) {
  const { lat, lon } = parseLatLon(latRaw, lonRaw);
  const radiusKm = clampInt(radiusKmRaw, 300, 25, 1000);
  const startDate = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);

  const [floodRes, quakeRes] = await Promise.allSettled([
    fetchJson<{
      daily?: { time?: string[]; river_discharge?: Array<number | null>; river_discharge_mean?: Array<number | null> };
    }>(
      `https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lon}&daily=river_discharge,river_discharge_mean&forecast_days=5`,
      {},
      9000
    ),
    fetchJson<{
      features?: Array<{
        id?: string;
        properties?: { mag?: number; place?: string; time?: number; tsunami?: number };
        geometry?: { coordinates?: [number, number, number] };
      }>;
    }>(
      `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${lat}&longitude=${lon}&maxradiuskm=${radiusKm}&starttime=${startDate}&minmagnitude=3.0&limit=10&orderby=time`,
      {},
      9500
    ),
  ]);

  const floodDaily =
    floodRes.status === "fulfilled"
      ? (floodRes.value.daily?.time ?? []).map((date, idx) => ({
          date,
          riverDischargeM3s: floodRes.value.daily?.river_discharge?.[idx] ?? null,
          historicalMeanM3s: floodRes.value.daily?.river_discharge_mean?.[idx] ?? null,
        }))
      : [];

  const nearbyQuakes =
    quakeRes.status === "fulfilled"
      ? (quakeRes.value.features ?? []).map((f) => {
          const qLon = f.geometry?.coordinates?.[0];
          const qLat = f.geometry?.coordinates?.[1];
          return {
            id: f.id ?? "",
            magnitude: f.properties?.mag ?? null,
            place: f.properties?.place ?? "",
            timeUtc: f.properties?.time ? new Date(f.properties.time).toISOString() : null,
            distanceKm: typeof qLat === "number" && typeof qLon === "number" ? haversineKm(lat, lon, qLat, qLon) : null,
            tsunamiAlert: Boolean(f.properties?.tsunami),
          };
        })
      : [];

  const maxMag = nearbyQuakes.reduce((m, q) => Math.max(m, q.magnitude ?? 0), 0);
  const riskLevel =
    maxMag >= 6.0 || nearbyQuakes.some((q) => q.tsunamiAlert)
      ? "high"
      : maxMag >= 4.5
        ? "elevated"
        : "normal";

  return {
    source: "open-meteo-flood-usgs-seismic",
    lat,
    lon,
    searchRadiusKm: radiusKm,
    lookbackDays: 14,
    riskLevel,
    seismic: {
      recentCount: nearbyQuakes.length,
      maxMagnitude: maxMag || null,
      events: nearbyQuakes,
    },
    riverFloodForecast5d: floodDaily,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 8. 110+ Country Public Holidays & Business-Day Calculator (Nager.Date)
// ============================================================================

function formatUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isWeekendUtc(d: Date): boolean {
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

export async function fetchHolidaysCalendar(
  countryRaw: string,
  yearRaw?: string | number,
  checkDateRaw?: string
) {
  const country = (countryRaw || "US").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) {
    throw new ProviderValidationError("Invalid ISO-2 country code (e.g. US, GB, JP, DE, SG, CN, AU)");
  }
  const currentYear = new Date().getUTCFullYear();
  const year = clampInt(yearRaw, currentYear, 2000, 2035);

  const checkDateStr = (checkDateRaw || "").trim() || formatUtcDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkDateStr)) {
    throw new ProviderValidationError("Invalid 'date' format. Use YYYY-MM-DD (e.g. 2026-12-25)");
  }

  const res = await fetchWithTimeout(
    `https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`,
    { headers: { Accept: "application/json" } },
    9000
  );
  if (res.status === 404) {
    throw new ProviderValidationError(`Country code '${country}' not supported by public holidays directory`);
  }
  if (!res.ok) {
    throw new Error(`Nager.Date HTTP ${res.status}`);
  }
  const rawList = (await res.json()) as Array<{
    date?: string;
    localName?: string;
    name?: string;
    global?: boolean;
    types?: string[];
  }>;

  const holidays = (rawList ?? []).map((h) => ({
    date: h.date ?? "",
    name: h.name ?? "",
    localName: h.localName ?? "",
    global: Boolean(h.global),
    types: h.types ?? [],
  }));

  const holidayDateSet = new Set(holidays.filter((h) => h.global || h.types.includes("Public")).map((h) => h.date));
  const checkDt = new Date(`${checkDateStr}T00:00:00Z`);
  const matchedHoliday = holidays.find((h) => h.date === checkDateStr) ?? null;
  const isBusinessDay = !isWeekendUtc(checkDt) && !holidayDateSet.has(checkDateStr);

  // Compute next business day strictly after checkDateStr
  const cursor = new Date(checkDt.getTime() + 86_400_000);
  for (let i = 0; i < 15; i++) {
    const iso = formatUtcDate(cursor);
    if (!isWeekendUtc(cursor) && !holidayDateSet.has(iso)) break;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return {
    source: "nager-date-holidays-v3",
    countryCode: country,
    year,
    totalHolidays: holidays.length,
    dateCheck: {
      date: checkDateStr,
      isWeekend: isWeekendUtc(checkDt),
      isPublicHoliday: Boolean(matchedHoliday),
      holidayName: matchedHoliday?.name ?? null,
      isBusinessDay,
      nextBusinessDay: formatUtcDate(cursor),
    },
    holidays,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 9. 1-Call Country Travel & Operational Briefing (Nager + WorldBank + Live FX)
// ============================================================================

const COUNTRY_META: Record<
  string,
  { name: string; capital: string; currency: string; dialing: string; driving: string }
> = {
  US: { name: "United States", capital: "Washington, D.C.", currency: "USD", dialing: "+1", driving: "right" },
  GB: { name: "United Kingdom", capital: "London", currency: "GBP", dialing: "+44", driving: "left" },
  JP: { name: "Japan", capital: "Tokyo", currency: "JPY", dialing: "+81", driving: "left" },
  CN: { name: "China", capital: "Beijing", currency: "CNY", dialing: "+86", driving: "right" },
  HK: { name: "Hong Kong", capital: "Hong Kong", currency: "HKD", dialing: "+852", driving: "left" },
  SG: { name: "Singapore", capital: "Singapore", currency: "SGD", dialing: "+65", driving: "left" },
  KR: { name: "South Korea", capital: "Seoul", currency: "KRW", dialing: "+82", driving: "right" },
  TW: { name: "Taiwan", capital: "Taipei", currency: "TWD", dialing: "+886", driving: "right" },
  DE: { name: "Germany", capital: "Berlin", currency: "EUR", dialing: "+49", driving: "right" },
  FR: { name: "France", capital: "Paris", currency: "EUR", dialing: "+33", driving: "right" },
  IT: { name: "Italy", capital: "Rome", currency: "EUR", dialing: "+39", driving: "right" },
  ES: { name: "Spain", capital: "Madrid", currency: "EUR", dialing: "+34", driving: "right" },
  NL: { name: "Netherlands", capital: "Amsterdam", currency: "EUR", dialing: "+31", driving: "right" },
  CH: { name: "Switzerland", capital: "Bern", currency: "CHF", dialing: "+41", driving: "right" },
  SE: { name: "Sweden", capital: "Stockholm", currency: "SEK", dialing: "+46", driving: "right" },
  NO: { name: "Norway", capital: "Oslo", currency: "NOK", dialing: "+47", driving: "right" },
  CA: { name: "Canada", capital: "Ottawa", currency: "CAD", dialing: "+1", driving: "right" },
  AU: { name: "Australia", capital: "Canberra", currency: "AUD", dialing: "+61", driving: "left" },
  NZ: { name: "New Zealand", capital: "Wellington", currency: "NZD", dialing: "+64", driving: "left" },
  IN: { name: "India", capital: "New Delhi", currency: "INR", dialing: "+91", driving: "left" },
  ID: { name: "Indonesia", capital: "Jakarta", currency: "IDR", dialing: "+62", driving: "left" },
  TH: { name: "Thailand", capital: "Bangkok", currency: "THB", dialing: "+66", driving: "left" },
  VN: { name: "Vietnam", capital: "Hanoi", currency: "VND", dialing: "+84", driving: "right" },
  MY: { name: "Malaysia", capital: "Kuala Lumpur", currency: "MYR", dialing: "+60", driving: "left" },
  PH: { name: "Philippines", capital: "Manila", currency: "PHP", dialing: "+63", driving: "right" },
  AE: { name: "United Arab Emirates", capital: "Abu Dhabi", currency: "AED", dialing: "+971", driving: "right" },
  SA: { name: "Saudi Arabia", capital: "Riyadh", currency: "SAR", dialing: "+966", driving: "right" },
  BR: { name: "Brazil", capital: "Brasilia", currency: "BRL", dialing: "+55", driving: "right" },
  MX: { name: "Mexico", capital: "Mexico City", currency: "MXN", dialing: "+52", driving: "right" },
  ZA: { name: "South Africa", capital: "Pretoria", currency: "ZAR", dialing: "+27", driving: "left" },
  TR: { name: "Turkey", capital: "Ankara", currency: "TRY", dialing: "+90", driving: "right" },
  PL: { name: "Poland", capital: "Warsaw", currency: "PLN", dialing: "+48", driving: "right" },
  IE: { name: "Ireland", capital: "Dublin", currency: "EUR", dialing: "+353", driving: "left" },
  PT: { name: "Portugal", capital: "Lisbon", currency: "EUR", dialing: "+351", driving: "right" },
  AT: { name: "Austria", capital: "Vienna", currency: "EUR", dialing: "+43", driving: "right" },
  BE: { name: "Belgium", capital: "Brussels", currency: "EUR", dialing: "+32", driving: "right" },
};

function resolveIso2(input: string): string {
  const upper = input.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  for (const [code, meta] of Object.entries(COUNTRY_META)) {
    if (meta.name.toUpperCase() === upper) return code;
  }
  throw new ProviderValidationError(
    "Provide a valid ISO-2 country code or common country name (e.g. JP, US, SG, GB, DE, Japan, Germany)"
  );
}

export async function fetchCountryTravelBrief(countryRaw: string) {
  const input = (countryRaw || "").trim();
  if (!input || input.length < 2 || input.length > 60) {
    throw new ProviderValidationError("Provide a country ISO-2 code or name (e.g. JP, SG, US, Japan, Germany)");
  }

  const iso2 = resolveIso2(input);
  const meta = COUNTRY_META[iso2] ?? null;

  const [nagerInfoRes, nagerHolRes, wbRes, fxRes] = await Promise.allSettled([
    fetchJson<{
      commonName?: string;
      nativeName?: string;
      officialName?: string;
      countryCode?: string;
      region?: string;
      borders?: Array<{ countryCode?: string; commonName?: string }>;
    }>(`https://date.nager.at/api/v3/CountryInfo/${iso2}`, {}, 8500),
    fetchJson<Array<{ date?: string; name?: string; localName?: string }>>(
      `https://date.nager.at/api/v3/NextPublicHolidays/${iso2}`,
      {},
      8500
    ),
    fetchJson<
      [
        unknown,
        Array<{
          id?: string;
          iso2Code?: string;
          name?: string;
          region?: { value?: string };
          incomeLevel?: { value?: string };
          capitalCity?: string;
          longitude?: string;
          latitude?: string;
        }>
      ]
    >(`https://api.worldbank.org/v2/country/${iso2}?format=json`, {}, 8000),
    fetchJson<{ rates?: Record<string, number> }>("https://open.er-api.com/v6/latest/USD", {}, 8000),
  ]);

  const nagerInfo = nagerInfoRes.status === "fulfilled" ? nagerInfoRes.value : null;
  const wbRow = wbRes.status === "fulfilled" && Array.isArray(wbRes.value?.[1]) ? wbRes.value[1][0] : null;

  if (!nagerInfo && !wbRow && !meta) {
    throw new ProviderValidationError(`Country '${input}' not found`);
  }

  const currencyCode = meta?.currency ?? null;
  const usdRate =
    currencyCode && fxRes.status === "fulfilled" && fxRes.value?.rates
      ? (fxRes.value.rates[currencyCode] ?? null)
      : null;

  const upcomingHolidays =
    nagerHolRes.status === "fulfilled" && Array.isArray(nagerHolRes.value)
      ? nagerHolRes.value.slice(0, 6).map((h) => ({ date: h.date ?? "", name: h.name ?? "", localName: h.localName ?? "" }))
      : [];

  return {
    source: "nager-worldbank-fx-travel-brief",
    name: nagerInfo?.commonName ?? wbRow?.name ?? meta?.name ?? iso2,
    officialName: nagerInfo?.officialName ?? null,
    nativeName: nagerInfo?.nativeName ?? null,
    iso2,
    iso3: wbRow?.id ?? null,
    capital: wbRow?.capitalCity || meta?.capital || null,
    region: nagerInfo?.region ?? wbRow?.region?.value ?? null,
    incomeLevel: wbRow?.incomeLevel?.value ?? null,
    coordinates:
      wbRow?.latitude && wbRow?.longitude
        ? { lat: Number.parseFloat(wbRow.latitude), lon: Number.parseFloat(wbRow.longitude) }
        : null,
    currency: currencyCode
      ? {
          code: currencyCode,
          usdToLocalRate: usdRate,
        }
      : null,
    dialingCode: meta?.dialing ?? null,
    drivingSide: meta?.driving ?? null,
    neighborBorders: (nagerInfo?.borders ?? []).map((b) => ({
      code: b.countryCode ?? "",
      name: b.commonName ?? "",
    })),
    upcomingPublicHolidays: upcomingHolidays,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 10. Elevation, Timezone, Daylight & 3-Day Travel Weather Summary
// ============================================================================

export async function fetchDaylightElevationWeather(
  latRaw: string | number | undefined,
  lonRaw: string | number | undefined
) {
  const { lat, lon } = parseLatLon(latRaw, lonRaw);

  const data = await fetchJson<{
    elevation?: number;
    timezone?: string;
    timezone_abbreviation?: string;
    utc_offset_seconds?: number;
    current?: {
      time?: string;
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      precipitation?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
    daily?: {
      time?: string[];
      sunrise?: string[];
      sunset?: string[];
      daylight_duration?: number[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_probability_max?: number[];
    };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m,weather_code&daily=sunrise,sunset,daylight_duration,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`,
    {},
    9000
  );

  const days = (data.daily?.time ?? []).map((date, idx) => ({
    date,
    sunrise: data.daily?.sunrise?.[idx] ?? null,
    sunset: data.daily?.sunset?.[idx] ?? null,
    daylightHours:
      typeof data.daily?.daylight_duration?.[idx] === "number"
        ? Number((data.daily!.daylight_duration![idx] / 3600).toFixed(2))
        : null,
    tempMaxC: data.daily?.temperature_2m_max?.[idx] ?? null,
    tempMinC: data.daily?.temperature_2m_min?.[idx] ?? null,
    precipProbabilityMaxPct: data.daily?.precipitation_probability_max?.[idx] ?? null,
  }));

  return {
    source: "open-meteo-daylight-elevation",
    lat,
    lon,
    elevationMeters: data.elevation ?? null,
    timezone: data.timezone ?? null,
    timezoneAbbreviation: data.timezone_abbreviation ?? null,
    utcOffsetHours:
      typeof data.utc_offset_seconds === "number" ? Number((data.utc_offset_seconds / 3600).toFixed(2)) : null,
    current: {
      observedAt: data.current?.time ?? null,
      tempC: data.current?.temperature_2m ?? null,
      feelsLikeC: data.current?.apparent_temperature ?? null,
      humidityPct: data.current?.relative_humidity_2m ?? null,
      precipitationMm: data.current?.precipitation ?? null,
      windSpeedKmh: data.current?.wind_speed_10m ?? null,
      wmoWeatherCode: data.current?.weather_code ?? null,
    },
    forecast3d: days,
    fetchedAt: new Date().toISOString(),
  };
}
