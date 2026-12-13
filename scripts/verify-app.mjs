import app from "../src/index.ts";
import {
  fetchAirQuality,
  fetchCountryTravelBrief,
  fetchDaylightElevationWeather,
  fetchGeocode,
  fetchHolidaysCalendar,
  fetchMarineConditions,
  fetchReverseGeocode,
  fetchRoadRoute,
  fetchRoutingMatrix,
} from "../src/providers.ts";

const ENV = {
  X402_GATEWAY_NETWORKS: "eip155:5042,eip155:137,eip155:10,eip155:43114",
  CIRCLE_GATEWAY_URL: "https://gateway-api.circle.com",
  X402_ONCHAIN_NETWORKS: "eip155:8453,eip155:42161",
  X402_FACILITATOR_URL: "https://facilitator.payai.network",
  PAY_TO_ADDRESS: "0xEb3fd321635A09e9e86269598edffA4e66997bEc",
  SERVICE_PUBLIC_URL: "https://x402-geologistics-intel.xtladf8.workers.dev",
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function req(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return await app.fetch(new Request(`https://x402-geologistics-intel.xtladf8.workers.dev${path}`, init), ENV);
}

console.log("=== PART A: Discovery (9) & x402 v2 6-Chain + Nanopayments + Bazaar Schema-in-402 (10) ===");

for (const path of [
  "/",
  "/docs",
  "/health",
  "/favicon.ico",
  "/openapi.json",
  "/.well-known/x402",
  "/.well-known/x402.json",
  "/.well-known/agent-card.json",
  "/llms.txt",
]) {
  const res = await req("GET", path);
  assert(res.status === 200, `GET ${path} expected 200, got ${res.status}`);
  console.log(`PASS [200 == 200] GET ${path}`);
  if (path === "/openapi.json") {
    const spec = await res.json();
    assert(spec.openapi === "3.1.0", "OpenAPI must be 3.1.0");
    assert(Boolean(spec.info["x-guidance"]), "Missing info.x-guidance");
    assert(Boolean(spec.info.contact?.email), "Missing info.contact.email");
    assert(Boolean(spec.externalDocs?.url), "Missing externalDocs.url");
    assert(Array.isArray(spec.paths["/health"]?.get?.security) && spec.paths["/health"].get.security.length === 0, "/health must declare security: []");
    console.log(`  OpenAPI ${spec.openapi} | paths: ${Object.keys(spec.paths).length} | /health security: []`);
  }
}

const paidTests = [
  ["GET", "/v1/geo/geocode?query=Tokyo+Station"],
  ["GET", "/v1/geo/reverse?lat=35.6812&lon=139.7671"],
  ["GET", "/v1/routing/route?fromLat=35.6812&fromLon=139.7671&toLat=35.5494&toLon=139.7798"],
  [
    "POST",
    "/v1/routing/matrix",
    {
      points: [
        { lat: 35.6812, lon: 139.7671, label: "A" },
        { lat: 35.5494, lon: 139.7798, label: "B" },
      ],
    },
  ],
  ["GET", "/v1/env/air-quality?lat=1.3521&lon=103.8198"],
  ["GET", "/v1/env/marine?lat=1.2644&lon=103.822"],
  ["GET", "/v1/env/flood-seismic?lat=35.6812&lon=139.7671"],
  ["GET", "/v1/calendar/holidays?country=US&year=2026&date=2026-12-25"],
  ["GET", "/v1/travel/country-brief?country=JP"],
  ["GET", "/v1/geo/daylight-elevation?lat=35.6812&lon=139.7671"],
];

let decodedSample = null;
for (const [method, path, body] of paidTests) {
  const res = await req(method, path, body);
  assert(res.status === 402, `${method} ${path} expected 402, got ${res.status}`);
  const header = res.headers.get("PAYMENT-REQUIRED");
  assert(Boolean(header), `${method} ${path} missing PAYMENT-REQUIRED`);
  const parsed = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  assert(parsed.x402Version === 2, "x402Version != 2");
  assert(Array.isArray(parsed.accepts) && parsed.accepts.length === 6, "accepts != 6");
  assert(Boolean(parsed.extensions?.bazaar), "missing Bazaar extension");
  if (!decodedSample) decodedSample = parsed;
  console.log(`PASS [402 == 402] ${method} ${path.split("?")[0]} -> 402 | PAYMENT-REQUIRED (${header.length}b)`);
}

console.log(
  `\n  Decoded x402 v2 | accepts (${decodedSample.accepts.length}):`,
  decodedSample.accepts.map((a) => `${a.network}(${a.extra?.name || "USDC"})`).join(", ")
);
console.log(
  `  Nanopayments: ${decodedSample.accepts.some((a) => a.extra?.name === "GatewayWalletBatched")} | Schema-in-402: ${Boolean(decodedSample.extensions?.bazaar)}`
);

console.log("\n=== PART B: Live Provider Smoke & Input Guards ===");

const hol = await fetchHolidaysCalendar("US", 2026, "2026-12-25");
assert(hol.totalHolidays > 5 && hol.dateCheck.isPublicHoliday === true && hol.dateCheck.isBusinessDay === false, "holidays check failed");
console.log(`PASS holidays: US 2026 (${hol.totalHolidays} holidays) | 2026-12-25=${hol.dateCheck.holidayName} | nextBiz=${hol.dateCheck.nextBusinessDay}`);

const aqi = await fetchAirQuality(1.3521, 103.8198);
assert(typeof aqi.usAqi === "number", "aqi failed");
console.log(`PASS air-quality: SG usAqi=${aqi.usAqi} (${aqi.advisory})`);

const geo = await fetchGeocode("Tokyo Station", 2);
assert(geo.count > 0, "geocode failed");
console.log(`PASS geocode: "${geo.results[0].name}" (${geo.results[0].lat}, ${geo.results[0].lon}) via ${geo.source}`);

const rev = await fetchReverseGeocode(35.6812, 139.7671);
assert(Boolean(rev.location.country), "reverse failed");
console.log(`PASS reverse: ${rev.location.city || rev.location.name}, ${rev.location.country} via ${rev.source}`);

const day = await fetchDaylightElevationWeather(35.6812, 139.7671);
assert(day.forecast3d.length === 3, "daylight failed");
console.log(`PASS daylight-elevation: Tokyo elev=${day.elevationMeters}m tz=${day.timezone} temp=${day.current.tempC}C`);

const mar = await fetchMarineConditions(1.2644, 103.822);
assert(mar.forecast3d.length === 3, "marine failed");
console.log(`PASS marine: Singapore Port wave=${mar.current.waveHeightM}m (${mar.seaState})`);

const ctry = await fetchCountryTravelBrief("JP");
assert(ctry.iso2 === "JP" && ctry.capital === "Tokyo", "country brief failed");
console.log(`PASS country-brief: ${ctry.name} (${ctry.capital}) | FX 1 USD=${ctry.currency?.usdToLocalRate} ${ctry.currency?.code}`);

async function expectReject(label, fn) {
  try {
    await fn();
    throw new Error(`Expected rejection for ${label}`);
  } catch (err) {
    if (String(err.message).startsWith("Expected rejection")) throw err;
    console.log(`PASS [rejected cleanly] ${label} -> ${err.message}`);
  }
}

await expectReject("Invalid latitude 999", () => fetchAirQuality(999, 10));
await expectReject("Invalid country code 123", () => fetchHolidaysCalendar("123", 2026));
await expectReject("Invalid date format", () => fetchHolidaysCalendar("US", 2026, "12/25/2026"));
await expectReject("Matrix < 2 points", () => fetchRoutingMatrix([{ lat: 1, lon: 1 }]));
await expectReject("Empty geocode query", () => fetchGeocode(""));
await expectReject("Invalid route destination", () => fetchRoadRoute(1, 1, 999, 1));

console.log("\nALL GEOLOGISTICS LOCAL VERIFICATION CHECKS PASSED!");
