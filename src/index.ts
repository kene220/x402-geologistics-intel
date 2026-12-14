import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { BatchFacilitatorClient, GatewayEvmScheme } from "@circle-fin/x402-batching/server";
import type { Network } from "@x402/core/types";
import { withEdgeCache } from "./cache.ts";
import { createMcpHandlers } from "./mcp.ts";
import {
  PAID_ENDPOINT_CATALOG,
  buildAgentCard,
  buildDocsHtml,
  buildLlmsTxt,
  buildOpenApiSpec,
  buildX402Manifest,
  buildX402ScanDiscovery,
} from "./openapi.ts";
import {
  ProviderValidationError,
  fetchAirQuality,
  fetchCountryTravelBrief,
  fetchDaylightElevationWeather,
  fetchFloodSeismicRisk,
  fetchGeocode,
  fetchHolidaysCalendar,
  fetchMarineConditions,
  fetchReverseGeocode,
  fetchRoadRoute,
  fetchRoutingMatrix,
} from "./providers.ts";

export interface Bindings {
  X402_GATEWAY_NETWORKS?: string;
  CIRCLE_GATEWAY_URL?: string;
  X402_ONCHAIN_NETWORKS?: string;
  X402_FACILITATOR_URL?: string;
  PAY_TO_ADDRESS?: string;
  SERVICE_PUBLIC_URL?: string;
  SELF_TEST_KEY?: string;
}

const DEFAULT_GATEWAY_NETWORKS: Network[] = [
  "eip155:5042",
  "eip155:137",
  "eip155:10",
  "eip155:43114",
];
const DEFAULT_ONCHAIN_NETWORKS: Network[] = ["eip155:8453", "eip155:42161"];
const DEFAULT_GATEWAY_URL = "https://gateway-api.circle.com";
const DEFAULT_FACILITATOR_URL = "https://facilitator.payai.network";
const DEFAULT_PAY_TO = "0xEb3fd321635A09e9e86269598edffA4e66997bEc";

const app = new Hono<{ Bindings: Bindings }>();

app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "PAYMENT-SIGNATURE", "X-PAYMENT", "Authorization", "Mcp-Session-Id", "MCP-Protocol-Version"],
    exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE", "X-Cache", "Mcp-Session-Id"],
  })
);

function parseNetworks(raw: string | undefined, fallback: Network[]): Network[] {
  const list = (raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Network => s.includes(":"));
  return list.length > 0 ? Array.from(new Set(list)) : fallback;
}

function scopeFacilitator(inner: FacilitatorClient, allowedNetworks: Set<string>): FacilitatorClient {
  return {
    verify: (payload, requirements) => inner.verify(payload, requirements),
    settle: (payload, requirements) => inner.settle(payload, requirements),
    getSupported: async () => {
      const supported = await inner.getSupported();
      return {
        ...supported,
        kinds: supported.kinds.filter((k) => allowedNetworks.has(k.network)),
      };
    },
  };
}

let cachedMiddlewareKey = "";
let cachedMiddleware: ReturnType<typeof paymentMiddleware> | null = null;

function getPaywallMiddleware(env: Bindings) {
  const gatewayUrl = (env.CIRCLE_GATEWAY_URL || DEFAULT_GATEWAY_URL).trim();
  const facilitatorUrl = (env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL).trim();
  const gatewayNetworks = parseNetworks(env.X402_GATEWAY_NETWORKS, DEFAULT_GATEWAY_NETWORKS);
  const onchainNetworks = parseNetworks(env.X402_ONCHAIN_NETWORKS, DEFAULT_ONCHAIN_NETWORKS).filter(
    (n) => !gatewayNetworks.includes(n)
  );
  const payTo = (env.PAY_TO_ADDRESS || DEFAULT_PAY_TO).trim();

  const key = `${gatewayUrl}|${facilitatorUrl}|${gatewayNetworks.join(",")}|${onchainNetworks.join(",")}|${payTo}`;
  if (cachedMiddleware && cachedMiddlewareKey === key) {
    return cachedMiddleware;
  }

  const facilitators: FacilitatorClient[] = [];
  if (gatewayNetworks.length > 0) {
    const circleBatch = new BatchFacilitatorClient({ url: gatewayUrl }) as unknown as FacilitatorClient;
    facilitators.push(scopeFacilitator(circleBatch, new Set(gatewayNetworks)));
  }
  if (onchainNetworks.length > 0) {
    const onchainClient = new HTTPFacilitatorClient({ url: facilitatorUrl });
    facilitators.push(scopeFacilitator(onchainClient, new Set(onchainNetworks)));
  }

  const server = new x402ResourceServer(facilitators);
  server.registerExtension(bazaarResourceServerExtension);

  const gatewayScheme = new GatewayEvmScheme();
  for (const net of gatewayNetworks) server.register(net, gatewayScheme);
  const exactScheme = new ExactEvmScheme();
  for (const net of onchainNetworks) server.register(net, exactScheme);

  const allNetworks = [...gatewayNetworks, ...onchainNetworks];
  const routes: Record<string, any> = {};
  for (const ep of PAID_ENDPOINT_CATALOG) {
    routes[`${ep.method} ${ep.path}`] = {
      accepts: allNetworks.map((net) => ({
        scheme: "exact" as const,
        price: ep.price,
        network: net,
        payTo,
      })),
      description: ep.description,
      mimeType: "application/json",
      extensions: ep.bazaarExtensions,
    };
  }

  cachedMiddlewareKey = key;
  cachedMiddleware = paymentMiddleware(routes, server);
  return cachedMiddleware;
}

function resolveBaseUrl(c: Context<{ Bindings: Bindings }>): string {
  if (c.env?.SERVICE_PUBLIC_URL && c.env.SERVICE_PUBLIC_URL.trim().length > 0) {
    return c.env.SERVICE_PUBLIC_URL.trim().replace(/\/+$/, "");
  }
  const url = new URL(c.req.url);
  return `${url.protocol}//${url.host}`;
}

function getNetworkSummary(env: Bindings) {
  const gatewayNetworks = parseNetworks(env.X402_GATEWAY_NETWORKS, DEFAULT_GATEWAY_NETWORKS);
  const onchainNetworks = parseNetworks(env.X402_ONCHAIN_NETWORKS, DEFAULT_ONCHAIN_NETWORKS).filter(
    (n) => !gatewayNetworks.includes(n)
  );
  return {
    gatewayNetworks,
    onchainNetworks,
    allNetworks: [...gatewayNetworks, ...onchainNetworks],
  };
}

// ============================================================================
// Free Discovery, Icon, Docs & Health Endpoints
// ============================================================================

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#16a34a"/><stop offset="100%" stop-color="#0284c7"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><circle cx="32" cy="32" r="18" fill="none" stroke="#fff" stroke-width="3.5"/><path d="M14 32h36M32 14a26 26 0 0 1 0 36M32 14a26 26 0 0 0 0 36" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`;

app.get("/favicon.ico", (c) =>
  c.body(FAVICON_SVG, 200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" })
);

app.get("/favicon.svg", (c) =>
  c.body(FAVICON_SVG, 200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" })
);

app.get("/", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks, gatewayNetworks } = getNetworkSummary(c.env);
  return c.json({
    service: "GeoLogistics & Travel Planning Intelligence x402 API",
    version: "1.0.0",
    protocol: "x402",
    nanopayments: true,
    schemaIn402: true,
    networks: allNetworks,
    circleGatewayNanopaymentsNetworks: gatewayNetworks,
    docs: {
      html: `${baseUrl}/docs`,
      mcp: `${baseUrl}/mcp`,
      openapi: `${baseUrl}/openapi.json`,
      x402Scan: `${baseUrl}/.well-known/x402`,
      manifest: `${baseUrl}/.well-known/x402.json`,
      agentCard: `${baseUrl}/.well-known/agent-card.json`,
      llms: `${baseUrl}/llms.txt`,
      health: `${baseUrl}/health`,
    },
    endpoints: PAID_ENDPOINT_CATALOG.map((ep) => ({
      method: ep.method,
      path: ep.path,
      price: `${ep.price} USDC`,
      description: ep.description,
    })),
  });
});

app.get("/docs", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks, gatewayNetworks } = getNetworkSummary(c.env);
  return c.html(buildDocsHtml(baseUrl, allNetworks, gatewayNetworks));
});

app.get("/health", (c) => {
  const { allNetworks, gatewayNetworks } = getNetworkSummary(c.env);
  return c.json({
    status: "ok",
    protocol: "x402",
    version: "1.0.0",
    networks: allNetworks,
    nanopayments: gatewayNetworks.length > 0,
    timestamp: new Date().toISOString(),
  });
});

app.get("/openapi.json", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks, gatewayNetworks } = getNetworkSummary(c.env);
  return c.json(buildOpenApiSpec(baseUrl, allNetworks, gatewayNetworks));
});

app.get("/.well-known/x402", (c) => c.json(buildX402ScanDiscovery(resolveBaseUrl(c))));

app.get("/.well-known/x402.json", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks, gatewayNetworks, onchainNetworks } = getNetworkSummary(c.env);
  const payTo = (c.env?.PAY_TO_ADDRESS || DEFAULT_PAY_TO).trim();
  return c.json(buildX402Manifest(baseUrl, allNetworks, gatewayNetworks, onchainNetworks, payTo));
});

app.get("/.well-known/402index-verify.txt", (c) =>
  c.text("b10414987d077154f9c4c27e93a2ba8419fc2792cb3eb99dfa359a33cfa97bf4", 200, { "Content-Type": "text/plain; charset=utf-8" })
);

app.get("/.well-known/agent-card.json", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks } = getNetworkSummary(c.env);
  return c.json(buildAgentCard(baseUrl, allNetworks));
});

app.get("/llms.txt", (c) => {
  const baseUrl = resolveBaseUrl(c);
  const { allNetworks, gatewayNetworks } = getNetworkSummary(c.env);
  return c.text(buildLlmsTxt(baseUrl, allNetworks, gatewayNetworks), 200, {
    "Content-Type": "text/plain; charset=utf-8",
  });
});

const mcpHandlers = createMcpHandlers({
  serverName: "geologistics-intel-mcp",
  serverVersion: "1.0.0",
  serviceTitle: "GeoLogistics & Travel Planning Intelligence x402 API",
  infoToolName: "geologistics_service_info",
  catalog: PAID_ENDPOINT_CATALOG,
  resolveBaseUrl,
  appFetch: (req, env) => app.fetch(req, env),
});

app.get("/mcp", mcpHandlers.handleGetInfo);
app.post("/mcp", mcpHandlers.handlePostRpc);

// ============================================================================
// Secret-Gated Cloudflare Edge Diagnostic Probe (404 publicly)
// ============================================================================

app.get("/_internal/self-test", async (c) => {
  const expectedKey = (c.env?.SELF_TEST_KEY || "").trim();
  const providedKey = (c.req.header("x-self-test-key") || "").trim();
  if (!expectedKey || providedKey !== expectedKey) {
    return c.json({ error: "Not Found" }, 404);
  }

  const tests: Array<{ name: string; fn: () => Promise<unknown> }> = [
    { name: "1_geocode", fn: () => fetchGeocode("Tokyo Station", 2) },
    { name: "2_reverse", fn: () => fetchReverseGeocode(35.6812, 139.7671) },
    { name: "3_route", fn: () => fetchRoadRoute(35.6812, 139.7671, 35.5494, 139.7798, "driving") },
    {
      name: "4_matrix",
      fn: () =>
        fetchRoutingMatrix(
          [
            { lat: 35.6812, lon: 139.7671, label: "Tokyo Station" },
            { lat: 35.6586, lon: 139.7454, label: "Tokyo Tower" },
            { lat: 35.5494, lon: 139.7798, label: "Haneda Airport" },
          ],
          "driving"
        ),
    },
    { name: "5_air_quality", fn: () => fetchAirQuality(1.3521, 103.8198) },
    { name: "6_marine", fn: () => fetchMarineConditions(1.2644, 103.822) },
    { name: "7_flood_seismic", fn: () => fetchFloodSeismicRisk(35.6812, 139.7671, 300) },
    { name: "8_holidays", fn: () => fetchHolidaysCalendar("US", 2026, "2026-12-25") },
    { name: "9_country_brief", fn: () => fetchCountryTravelBrief("JP") },
    { name: "10_daylight_elev", fn: () => fetchDaylightElevationWeather(35.6812, 139.7671) },
  ];

  const results = await Promise.all(
    tests.map(async (t) => {
      const start = Date.now();
      try {
        const data = await t.fn();
        return { name: t.name, ok: true, ms: Date.now() - start, sample: JSON.stringify(data).slice(0, 180) };
      } catch (err) {
        return { name: t.name, ok: false, ms: Date.now() - start, error: err instanceof Error ? err.message : String(err) };
      }
    })
  );

  const passed = results.filter((r) => r.ok).length;
  const colo = (c.req.raw as unknown as { cf?: { colo?: string } })?.cf?.colo ?? "local";
  return c.json({ colo, passed, total: results.length, results });
});

// ============================================================================
// x402 v2 Multi-Chain + Circle Gateway Nanopayments Paywall for /v1/*
// ============================================================================

app.use("/v1/*", async (c, next) => {
  const mw = getPaywallMiddleware(c.env ?? {});
  return mw(c, next);
});

async function handleProvider<T>(
  c: Context<{ Bindings: Bindings }>,
  cacheKey: string | null,
  cacheTtlSec: number,
  producer: () => Promise<T>
) {
  try {
    if (cacheKey && cacheTtlSec > 0) {
      const { data, cacheHit } = await withEdgeCache(cacheKey, cacheTtlSec, producer);
      c.header("X-Cache", cacheHit ? "HIT" : "MISS");
      return c.json(data);
    }
    const data = await producer();
    c.header("X-Cache", "BYPASS");
    return c.json(data);
  } catch (err) {
    if (err instanceof ProviderValidationError) return c.json({ error: err.message }, 400);
    return c.json({ error: err instanceof Error ? err.message : "Upstream data provider error" }, 502);
  }
}

// ============================================================================
// 10 Paid Intelligence Endpoints
// ============================================================================

app.get("/v1/geo/geocode", (c) => {
  const q = c.req.query("query") ?? "";
  const limit = c.req.query("limit") ?? "5";
  const lang = c.req.query("lang") ?? "en";
  const key = `https://cache.geolog/geocode?q=${encodeURIComponent(q.toLowerCase())}&l=${limit}&lg=${lang}`;
  return handleProvider(c, key, 600, () => fetchGeocode(q, limit, lang));
});

app.get("/v1/geo/reverse", (c) => {
  const lat = c.req.query("lat");
  const lon = c.req.query("lon");
  const key = `https://cache.geolog/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`;
  return handleProvider(c, key, 600, () => fetchReverseGeocode(lat, lon));
});

app.get("/v1/routing/route", (c) => {
  const fromLat = c.req.query("fromLat");
  const fromLon = c.req.query("fromLon");
  const toLat = c.req.query("toLat");
  const toLon = c.req.query("toLon");
  const profile = c.req.query("profile") ?? "driving";
  const key = `https://cache.geolog/route?a=${fromLat},${fromLon}&b=${toLat},${toLon}&p=${profile}`;
  return handleProvider(c, key, 300, () => fetchRoadRoute(fromLat, fromLon, toLat, toLon, profile));
});

app.post("/v1/routing/matrix", async (c) => {
  let body: { points?: Array<{ lat?: number; lon?: number; label?: string }>; profile?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "Invalid JSON request body" }, 400);
  }
  return handleProvider(c, null, 0, () => fetchRoutingMatrix(body?.points, body?.profile));
});

app.get("/v1/env/air-quality", (c) => {
  const lat = c.req.query("lat");
  const lon = c.req.query("lon");
  const key = `https://cache.geolog/aqi?lat=${lat}&lon=${lon}`;
  return handleProvider(c, key, 300, () => fetchAirQuality(lat, lon));
});

app.get("/v1/env/marine", (c) => {
  const lat = c.req.query("lat");
  const lon = c.req.query("lon");
  const key = `https://cache.geolog/marine?lat=${lat}&lon=${lon}`;
  return handleProvider(c, key, 300, () => fetchMarineConditions(lat, lon));
});

app.get("/v1/env/flood-seismic", (c) => {
  const lat = c.req.query("lat");
  const lon = c.req.query("lon");
  const radius = c.req.query("radiusKm") ?? "300";
  const key = `https://cache.geolog/flood?lat=${lat}&lon=${lon}&r=${radius}`;
  return handleProvider(c, key, 300, () => fetchFloodSeismicRisk(lat, lon, radius));
});

app.get("/v1/calendar/holidays", (c) => {
  const country = c.req.query("country") ?? "US";
  const year = c.req.query("year");
  const date = c.req.query("date");
  const key = `https://cache.geolog/holidays?c=${country.toUpperCase()}&y=${year ?? ""}&d=${date ?? ""}`;
  return handleProvider(c, key, 3600, () => fetchHolidaysCalendar(country, year, date));
});

app.get("/v1/travel/country-brief", (c) => {
  const country = c.req.query("country") ?? "";
  const key = `https://cache.geolog/country?c=${encodeURIComponent(country.toLowerCase())}`;
  return handleProvider(c, key, 1800, () => fetchCountryTravelBrief(country));
});

app.get("/v1/geo/daylight-elevation", (c) => {
  const lat = c.req.query("lat");
  const lon = c.req.query("lon");
  const key = `https://cache.geolog/daylight?lat=${lat}&lon=${lon}`;
  return handleProvider(c, key, 600, () => fetchDaylightElevationWeather(lat, lon));
});

export default app;
