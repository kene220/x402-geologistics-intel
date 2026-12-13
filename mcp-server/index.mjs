#!/usr/bin/env node
import readline from "node:readline";

const BASE_URL = (process.env.GEOLOGISTICS_API_URL || "https://x402-geologistics-intel.xtladf8.workers.dev").replace(/\/+$/, "");
const GATEWAY_CHAIN = process.env.CIRCLE_GATEWAY_CHAIN || "polygon";
const PRIVATE_KEY = process.env.CIRCLE_GATEWAY_PRIVATE_KEY || "";

let gatewayClientPromise = null;
async function getGatewayClient() {
  if (!PRIVATE_KEY) return null;
  if (!gatewayClientPromise) {
    gatewayClientPromise = (async () => {
      const { GatewayClient } = await import("@circle-fin/x402-batching/client");
      return new GatewayClient({ chain: GATEWAY_CHAIN, privateKey: PRIVATE_KEY });
    })();
  }
  return gatewayClientPromise;
}

const TOOLS = [
  {
    name: "geologistics_service_info",
    description: "Free health check and pricing catalog for GeoLogistics & Travel Planning Intelligence x402 API.",
    inputSchema: { type: "object", properties: {} },
    method: "GET",
    path: "/",
    free: true,
  },
  {
    name: "geo_geocode",
    description: "Global forward geocoding & place search ($0.003 USDC).",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" }, limit: { type: "integer" }, lang: { type: "string" } },
    },
    method: "GET",
    path: "/v1/geo/geocode",
  },
  {
    name: "geo_reverse",
    description: "Global reverse geocoding from lat/lon ($0.003 USDC).",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: { lat: { type: "number" }, lon: { type: "number" } },
    },
    method: "GET",
    path: "/v1/geo/reverse",
  },
  {
    name: "routing_road_route",
    description: "OSRM real road distance, driving/walking/cycling ETA & turn-by-turn steps ($0.005 USDC).",
    inputSchema: {
      type: "object",
      required: ["fromLat", "fromLon", "toLat", "toLon"],
      properties: {
        fromLat: { type: "number" },
        fromLon: { type: "number" },
        toLat: { type: "number" },
        toLon: { type: "number" },
        profile: { type: "string", enum: ["driving", "walking", "cycling"] },
      },
    },
    method: "GET",
    path: "/v1/routing/route",
  },
  {
    name: "routing_distance_matrix",
    description: "Multi-stop (2-8 points) OSRM road distance & duration matrix + visit order ($0.008 USDC).",
    inputSchema: {
      type: "object",
      required: ["points"],
      properties: {
        profile: { type: "string", enum: ["driving", "walking", "cycling"] },
        points: { type: "array", minItems: 2, maxItems: 8, items: { type: "object" } },
      },
    },
    method: "POST",
    path: "/v1/routing/matrix",
  },
  {
    name: "env_air_quality",
    description: "Global US/EU AQI, PM2.5, PM10, Ozone, NO2 & UV index ($0.003 USDC).",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: { lat: { type: "number" }, lon: { type: "number" } },
    },
    method: "GET",
    path: "/v1/env/air-quality",
  },
  {
    name: "env_marine_conditions",
    description: "Maritime & port wave height, swell & sea surface temp ($0.004 USDC).",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: { lat: { type: "number" }, lon: { type: "number" } },
    },
    method: "GET",
    path: "/v1/env/marine",
  },
  {
    name: "env_flood_seismic_risk",
    description: "Coordinate-based 5-day river flood discharge & 14-day nearby USGS earthquake check ($0.005 USDC).",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: { lat: { type: "number" }, lon: { type: "number" }, radiusKm: { type: "integer" } },
    },
    method: "GET",
    path: "/v1/env/flood-seismic",
  },
  {
    name: "calendar_public_holidays",
    description: "110+ country public holidays & business-day calculator ($0.003 USDC).",
    inputSchema: {
      type: "object",
      required: ["country"],
      properties: { country: { type: "string" }, year: { type: "integer" }, date: { type: "string" } },
    },
    method: "GET",
    path: "/v1/calendar/holidays",
  },
  {
    name: "travel_country_brief",
    description: "1-call country travel & operational brief with live USD FX & upcoming holidays ($0.004 USDC).",
    inputSchema: {
      type: "object",
      required: ["country"],
      properties: { country: { type: "string" } },
    },
    method: "GET",
    path: "/v1/travel/country-brief",
  },
  {
    name: "geo_daylight_elevation",
    description: "Elevation, IANA timezone, sunrise/sunset/daylight & 3-day travel weather ($0.002 USDC).",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: { lat: { type: "number" }, lon: { type: "number" } },
    },
    method: "GET",
    path: "/v1/geo/daylight-elevation",
  },
];

async function callTool(name, args = {}) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };

  let url = `${BASE_URL}${tool.path}`;
  const init = { method: tool.method, headers: { Accept: "application/json" } };
  if (tool.method === "GET") {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(args || {})) {
      if (v !== undefined && v !== null && String(v).trim() !== "") qs.set(k, String(v));
    }
    if (qs.toString()) url += `?${qs.toString()}`;
  } else {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(args || {});
  }

  if (!tool.free) {
    const client = await getGatewayClient();
    if (client) {
      const paid = await client.pay(url, init);
      return {
        content: [{ type: "text", text: JSON.stringify({ status: paid.status, settledVia: `Circle Gateway (${GATEWAY_CHAIN})`, data: paid.data }, null, 2) }],
      };
    }
  }

  const res = await fetch(url, init);
  if (res.status === 402) {
    const header = res.headers.get("PAYMENT-REQUIRED");
    const decoded = header ? JSON.parse(Buffer.from(header, "base64").toString("utf8")) : null;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              status: 402,
              paymentRequired: true,
              hint: "Set CIRCLE_GATEWAY_PRIVATE_KEY (funded on Arc/Polygon/Optimism/Avalanche) for gasless settlement.",
              chains: decoded?.accepts?.map((a) => ({ network: a.network, amount: a.amount, mode: a.extra?.name || "exact" })) ?? [],
              bazaarSchemaAvailable: Boolean(decoded?.extensions?.bazaar),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  return { isError: !res.ok, content: [{ type: "text", text: await res.text() }] };
}

function writeMsg(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === "notifications/initialized") return;
  try {
    if (method === "initialize") {
      writeMsg({ jsonrpc: "2.0", id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "geologistics-intel-mcp", version: "1.0.0" } } });
    } else if (method === "tools/list") {
      writeMsg({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    } else if (method === "tools/call") {
      writeMsg({ jsonrpc: "2.0", id, result: await callTool(params?.name, params?.arguments) });
    } else if (id !== undefined) {
      writeMsg({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) writeMsg({ jsonrpc: "2.0", id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
  }
});
