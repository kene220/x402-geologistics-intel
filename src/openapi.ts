import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

export interface PaidEndpointSpec {
  method: "GET" | "POST";
  path: string;
  price: string;
  cacheTtlSec: number;
  description: string;
  bazaarExtensions: Record<string, unknown>;
}

export const PAID_ENDPOINT_CATALOG: PaidEndpointSpec[] = [
  {
    method: "GET",
    path: "/v1/geo/geocode",
    price: "$0.003",
    cacheTtlSec: 600,
    description: "Global forward geocoding & place search converting addresses, landmarks, or cities into coordinates",
    bazaarExtensions: declareDiscoveryExtension({
      input: { query: "Tokyo Station", limit: 3 },
      inputSchema: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", description: "Address, landmark, or city name (e.g. 'Tokyo Station')" },
          limit: { type: "integer", minimum: 1, maximum: 15, description: "Max matches (1-15)" },
          lang: { type: "string", enum: ["en", "de", "fr", "it"], description: "Preferred language" },
        },
      },
      output: {
        example: {
          source: "photon-osm-geocoder",
          query: "Tokyo Station",
          count: 1,
          results: [{ name: "Tokyo Station", lat: 35.6812, lon: 139.7671, countryCode: "JP" }],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "query", "count", "results", "fetchedAt"],
          properties: {
            source: { type: "string" },
            query: { type: "string" },
            count: { type: "integer" },
            results: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/geo/reverse",
    price: "$0.003",
    cacheTtlSec: 600,
    description: "Global reverse geocoding converting latitude & longitude into structured street, city, country & postcode",
    bazaarExtensions: declareDiscoveryExtension({
      input: { lat: 35.6812, lon: 139.7671 },
      inputSchema: {
        type: "object",
        required: ["lat", "lon"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90, description: "Latitude (-90 to 90)" },
          lon: { type: "number", minimum: -180, maximum: 180, description: "Longitude (-180 to 180)" },
        },
      },
      output: {
        example: {
          source: "photon-osm-reverse",
          lat: 35.6812,
          lon: 139.7671,
          location: { city: "Tokyo", country: "Japan", countryCode: "JP" },
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "lat", "lon", "location", "fetchedAt"],
          properties: {
            source: { type: "string" },
            lat: { type: "number" },
            lon: { type: "number" },
            location: { type: "object" },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/routing/route",
    price: "$0.005",
    cacheTtlSec: 300,
    description: "OSRM real road distance (km/miles), driving/walking/cycling ETA & key turn-by-turn steps",
    bazaarExtensions: declareDiscoveryExtension({
      input: { fromLat: 35.6812, fromLon: 139.7671, toLat: 35.5494, toLon: 139.7798, profile: "driving" },
      inputSchema: {
        type: "object",
        required: ["fromLat", "fromLon", "toLat", "toLon"],
        properties: {
          fromLat: { type: "number", minimum: -90, maximum: 90, description: "Origin latitude" },
          fromLon: { type: "number", minimum: -180, maximum: 180, description: "Origin longitude" },
          toLat: { type: "number", minimum: -90, maximum: 90, description: "Destination latitude" },
          toLon: { type: "number", minimum: -180, maximum: 180, description: "Destination longitude" },
          profile: { type: "string", enum: ["driving", "walking", "cycling"], description: "Travel mode" },
        },
      },
      output: {
        example: {
          source: "osrm-public-router",
          profile: "driving",
          routableByRoad: true,
          straightLineKm: 14.7,
          roadDistanceKm: 19.8,
          estimatedMinutes: 25.4,
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "profile", "routableByRoad", "straightLineKm", "fetchedAt"],
          properties: {
            source: { type: "string" },
            profile: { type: "string" },
            routableByRoad: { type: "boolean" },
            straightLineKm: { type: "number" },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "POST",
    path: "/v1/routing/matrix",
    price: "$0.008",
    cacheTtlSec: 0,
    description: "Multi-stop (2-8 points) OSRM road distance & travel-time matrix plus nearest-neighbor visit order",
    bazaarExtensions: declareDiscoveryExtension({
      bodyType: "json",
      input: {
        profile: "driving",
        points: [
          { lat: 35.6812, lon: 139.7671, label: "Tokyo Station" },
          { lat: 35.6586, lon: 139.7454, label: "Tokyo Tower" },
          { lat: 35.5494, lon: 139.7798, label: "Haneda Airport" },
        ],
      },
      inputSchema: {
        type: "object",
        required: ["points"],
        properties: {
          profile: { type: "string", enum: ["driving", "walking", "cycling"], description: "Travel mode" },
          points: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: {
              type: "object",
              required: ["lat", "lon"],
              properties: {
                lat: { type: "number" },
                lon: { type: "number" },
                label: { type: "string" },
              },
            },
            description: "2-8 stops with lat, lon, and optional label",
          },
        },
      },
      output: {
        example: {
          source: "osrm-table-matrix",
          profile: "driving",
          pointCount: 3,
          durationsMinutesMatrix: [[0, 10, 25]],
          distancesKmMatrix: [[0, 4.2, 19.8]],
          suggestedVisitOrder: ["Tokyo Station", "Tokyo Tower", "Haneda Airport"],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "profile", "pointCount", "durationsMinutesMatrix", "distancesKmMatrix", "suggestedVisitOrder", "fetchedAt"],
          properties: {
            source: { type: "string" },
            profile: { type: "string" },
            pointCount: { type: "integer" },
            durationsMinutesMatrix: { type: "array" },
            distancesKmMatrix: { type: "array" },
            suggestedVisitOrder: { type: "array", items: { type: "string" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/env/air-quality",
    price: "$0.003",
    cacheTtlSec: 300,
    description: "Real-time global US/EU AQI, PM2.5, PM10, Ozone, NO2, UV index & health advisory for any coordinate",
    bazaarExtensions: declareDiscoveryExtension({
      input: { lat: 1.3521, lon: 103.8198 },
      inputSchema: {
        type: "object",
        required: ["lat", "lon"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90, description: "Latitude" },
          lon: { type: "number", minimum: -180, maximum: 180, description: "Longitude" },
        },
      },
      output: {
        example: {
          source: "open-meteo-air-quality",
          lat: 1.3521,
          lon: 103.8198,
          usAqi: 42,
          advisory: "good",
          pollutants: { pm2_5_ugm3: 9.8, uvIndex: 6.2 },
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "lat", "lon", "advisory", "pollutants", "fetchedAt"],
          properties: {
            source: { type: "string" },
            lat: { type: "number" },
            lon: { type: "number" },
            advisory: { type: "string" },
            pollutants: { type: "object" },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/env/marine",
    price: "$0.004",
    cacheTtlSec: 300,
    description: "Global maritime & port conditions: wave height, swell, wave period, sea surface temp & 3-day outlook",
    bazaarExtensions: declareDiscoveryExtension({
      input: { lat: 1.2644, lon: 103.822 },
      inputSchema: {
        type: "object",
        required: ["lat", "lon"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90, description: "Coastal or ocean latitude" },
          lon: { type: "number", minimum: -180, maximum: 180, description: "Coastal or ocean longitude" },
        },
      },
      output: {
        example: {
          source: "open-meteo-marine",
          lat: 1.2644,
          lon: 103.822,
          seaState: "calm",
          current: { waveHeightM: 0.35, seaSurfaceTempC: 28.5 },
          forecast3d: [],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "lat", "lon", "seaState", "current", "forecast3d", "fetchedAt"],
          properties: {
            source: { type: "string" },
            lat: { type: "number" },
            lon: { type: "number" },
            seaState: { type: "string" },
            current: { type: "object" },
            forecast3d: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/env/flood-seismic",
    price: "$0.005",
    cacheTtlSec: 300,
    description: "Coordinate-based 5-day river flood discharge forecast & 14-day nearby USGS earthquake proximity check",
    bazaarExtensions: declareDiscoveryExtension({
      input: { lat: 35.6812, lon: 139.7671, radiusKm: 300 },
      inputSchema: {
        type: "object",
        required: ["lat", "lon"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90, description: "Target latitude" },
          lon: { type: "number", minimum: -180, maximum: 180, description: "Target longitude" },
          radiusKm: { type: "integer", minimum: 25, maximum: 1000, description: "Seismic search radius in km (25-1000)" },
        },
      },
      output: {
        example: {
          source: "open-meteo-flood-usgs-seismic",
          lat: 35.6812,
          lon: 139.7671,
          riskLevel: "normal",
          seismic: { recentCount: 2, maxMagnitude: 4.1, events: [] },
          riverFloodForecast5d: [],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "lat", "lon", "riskLevel", "seismic", "riverFloodForecast5d", "fetchedAt"],
          properties: {
            source: { type: "string" },
            lat: { type: "number" },
            lon: { type: "number" },
            riskLevel: { type: "string" },
            seismic: { type: "object" },
            riverFloodForecast5d: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/calendar/holidays",
    price: "$0.003",
    cacheTtlSec: 3600,
    description: "110+ country official public holidays, holiday/weekend checker & next business-day calculator",
    bazaarExtensions: declareDiscoveryExtension({
      input: { country: "US", year: 2026, date: "2026-12-25" },
      inputSchema: {
        type: "object",
        required: ["country"],
        properties: {
          country: { type: "string", description: "ISO-2 country code (e.g. US, GB, JP, DE, SG, CN, AU)" },
          year: { type: "integer", minimum: 2000, maximum: 2035, description: "Calendar year (default current year)" },
          date: { type: "string", description: "Optional YYYY-MM-DD date to check business-day status" },
        },
      },
      output: {
        example: {
          source: "nager-date-holidays-v3",
          countryCode: "US",
          year: 2026,
          totalHolidays: 16,
          dateCheck: { date: "2026-12-25", isBusinessDay: false, nextBusinessDay: "2026-12-28" },
          holidays: [{ date: "2026-12-25", name: "Christmas Day" }],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "countryCode", "year", "totalHolidays", "dateCheck", "holidays", "fetchedAt"],
          properties: {
            source: { type: "string" },
            countryCode: { type: "string" },
            year: { type: "integer" },
            totalHolidays: { type: "integer" },
            dateCheck: { type: "object" },
            holidays: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/travel/country-brief",
    price: "$0.004",
    cacheTtlSec: 1800,
    description: "1-call country travel & operational brief: capital, languages, live USD FX rate, dialing code, driving side & upcoming holidays",
    bazaarExtensions: declareDiscoveryExtension({
      input: { country: "JP" },
      inputSchema: {
        type: "object",
        required: ["country"],
        properties: {
          country: { type: "string", description: "Country ISO code or name (e.g. JP, SG, US, Japan, Germany)" },
        },
      },
      output: {
        example: {
          source: "restcountries-fx-holidays-brief",
          name: "Japan",
          iso2: "JP",
          capital: "Tokyo",
          currency: { code: "JPY", usdToLocalRate: 152.1 },
          upcomingPublicHolidays: [],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "name", "iso2", "capital", "currency", "upcomingPublicHolidays", "fetchedAt"],
          properties: {
            source: { type: "string" },
            name: { type: "string" },
            iso2: { type: ["string", "null"] },
            capital: { type: ["string", "null"] },
            currency: { type: ["object", "null"] },
            upcomingPublicHolidays: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
  {
    method: "GET",
    path: "/v1/geo/daylight-elevation",
    price: "$0.002",
    cacheTtlSec: 600,
    description: "Elevation (meters), IANA timezone, UTC offset, sunrise/sunset/daylight hours & 3-day travel weather outlook",
    bazaarExtensions: declareDiscoveryExtension({
      input: { lat: 35.6812, lon: 139.7671 },
      inputSchema: {
        type: "object",
        required: ["lat", "lon"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90, description: "Latitude" },
          lon: { type: "number", minimum: -180, maximum: 180, description: "Longitude" },
        },
      },
      output: {
        example: {
          source: "open-meteo-daylight-elevation",
          lat: 35.6812,
          lon: 139.7671,
          elevationMeters: 40,
          timezone: "Asia/Tokyo",
          current: { tempC: 11.4, humidityPct: 55 },
          forecast3d: [],
          fetchedAt: "2026-12-13T01:00:00.000Z",
        },
        schema: {
          type: "object",
          required: ["source", "lat", "lon", "elevationMeters", "timezone", "current", "forecast3d", "fetchedAt"],
          properties: {
            source: { type: "string" },
            lat: { type: "number" },
            lon: { type: "number" },
            elevationMeters: { type: ["number", "null"] },
            timezone: { type: ["string", "null"] },
            current: { type: "object" },
            forecast3d: { type: "array", items: { type: "object" } },
            fetchedAt: { type: "string" },
          },
        },
      },
    }),
  },
];

const PAYMENT_REQUIRED_RESPONSE = {
  description:
    "x402 v2 Payment Required — Base64 PAYMENT-REQUIRED header supporting gasless Circle Gateway Nanopayments (Arc, Polygon, Optimism, Avalanche) and standard on-chain USDC (Base, Arbitrum), with embedded Bazaar input/output JSON schemas",
  headers: {
    "PAYMENT-REQUIRED": {
      description: "Base64-encoded x402 v2 payment challenge payload with embedded discovery schema",
      schema: { type: "string" },
    },
  },
};

export function buildOpenApiSpec(
  baseUrl: string,
  allNetworks: string[],
  gatewayNetworks: string[]
) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    openapi: "3.1.0",
    info: {
      title: "GeoLogistics & Travel Planning Intelligence x402 API",
      version: "1.0.0",
      description:
        "Pay-per-call x402 v2 multi-chain USDC & Circle Gateway Gasless Nanopayments API for travel, logistics, scheduling, relocation, and field-operations AI agents. Delivers global forward/reverse geocoding, real OSRM road routing & multi-stop distance matrices, air quality/AQI, maritime wave conditions, river flood & seismic proximity checks, 110+ country public holidays & business-day calculators, 1-call country travel briefings, and daylight/elevation weather.",
      "x-guidance":
        "Returns global geocoding, real road distances/ETAs and multi-stop route matrices, air quality (US/EU AQI, PM2.5, UV), coastal/port marine wave forecasts, coordinate-based flood & seismic proximity risk, 110+ country public holidays with next business-day calculation, country travel briefings with live FX, and elevation/timezone/daylight weather. Call when an agent plans trips, routes deliveries, schedules cross-border operations, or evaluates site/port risks. Priced $0.002-$0.008 USDC via gasless Circle Gateway Nanopayments (Arc, Polygon, Optimism, Avalanche) or standard x402 on-chain USDC (Base, Arbitrum).",
      contact: {
        email: "xtladf8@gmail.com",
      },
    },
    externalDocs: {
      description: "API Documentation, Multi-Chain x402 & Circle Nanopayments Usage Guide",
      url: `${cleanBase}/docs`,
    },
    servers: [{ url: cleanBase }],
    "x-x402": {
      protocol: "x402",
      version: 2,
      asset: "USDC",
      networks: allNetworks,
      nanopayments: {
        provider: "Circle Gateway",
        gasless: true,
        networks: gatewayNetworks,
      },
    },
    paths: {
      "/health": {
        get: {
          operationId: "healthCheck",
          summary: "Free health and readiness probe",
          security: [],
          responses: {
            "200": {
              description: "Service healthy",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["status", "protocol", "version", "networks", "nanopayments", "timestamp"],
                    properties: {
                      status: { type: "string", example: "ok" },
                      protocol: { type: "string", example: "x402" },
                      version: { type: "string", example: "1.0.0" },
                      networks: { type: "array", items: { type: "string" } },
                      nanopayments: { type: "boolean", example: true },
                      timestamp: { type: "string", format: "date-time" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/v1/geo/geocode": {
        get: {
          operationId: "geocodePlace",
          summary: "Global forward geocoding & place search",
          "x-payment": { protocol: "x402", price: "$0.003", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "query", in: "query", required: true, description: "Place or address query", schema: { type: "string", example: "Tokyo Station" } },
            { name: "limit", in: "query", required: false, description: "Max results (1-15)", schema: { type: "integer", minimum: 1, maximum: 15, default: 5 } },
            { name: "lang", in: "query", required: false, description: "Preferred language (en, de, fr, it)", schema: { type: "string", default: "en" } },
          ],
          responses: { "200": { description: "Geocoded coordinates & place metadata" }, "400": { description: "Invalid query" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/geo/reverse": {
        get: {
          operationId: "reverseGeocode",
          summary: "Global reverse geocoding (lat/lon to structured address)",
          "x-payment": { protocol: "x402", price: "$0.003", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "lat", in: "query", required: true, description: "Latitude (-90 to 90)", schema: { type: "number", example: 35.6812 } },
            { name: "lon", in: "query", required: true, description: "Longitude (-180 to 180)", schema: { type: "number", example: 139.7671 } },
          ],
          responses: { "200": { description: "Structured address & city/country info" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/routing/route": {
        get: {
          operationId: "getRoadRoute",
          summary: "OSRM real road distance, ETA & key turn-by-turn steps",
          "x-payment": { protocol: "x402", price: "$0.005", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "fromLat", in: "query", required: true, description: "Origin latitude", schema: { type: "number", example: 35.6812 } },
            { name: "fromLon", in: "query", required: true, description: "Origin longitude", schema: { type: "number", example: 139.7671 } },
            { name: "toLat", in: "query", required: true, description: "Destination latitude", schema: { type: "number", example: 35.5494 } },
            { name: "toLon", in: "query", required: true, description: "Destination longitude", schema: { type: "number", example: 139.7798 } },
            { name: "profile", in: "query", required: false, description: "Mode: driving, walking, or cycling", schema: { type: "string", enum: ["driving", "walking", "cycling"], default: "driving" } },
          ],
          responses: { "200": { description: "Road route distance, duration & step summary" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/routing/matrix": {
        post: {
          operationId: "computeRoutingMatrix",
          summary: "Multi-stop (2-8 points) OSRM road distance/time matrix & visit order",
          "x-payment": { protocol: "x402", price: "$0.008", currency: "USDC", networks: allNetworks },
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["points"],
                  properties: {
                    profile: { type: "string", enum: ["driving", "walking", "cycling"], default: "driving" },
                    points: {
                      type: "array",
                      minItems: 2,
                      maxItems: 8,
                      items: {
                        type: "object",
                        required: ["lat", "lon"],
                        properties: {
                          lat: { type: "number" },
                          lon: { type: "number" },
                          label: { type: "string" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "N x N duration & distance matrix plus visit order" }, "400": { description: "Invalid points array" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/env/air-quality": {
        get: {
          operationId: "getAirQuality",
          summary: "Global US/EU AQI, PM2.5, PM10, Ozone, NO2 & UV index",
          "x-payment": { protocol: "x402", price: "$0.003", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "lat", in: "query", required: true, description: "Latitude", schema: { type: "number", example: 1.3521 } },
            { name: "lon", in: "query", required: true, description: "Longitude", schema: { type: "number", example: 103.8198 } },
          ],
          responses: { "200": { description: "Current air quality & health advisory JSON" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/env/marine": {
        get: {
          operationId: "getMarineConditions",
          summary: "Global maritime & port wave height, swell & sea surface temp",
          "x-payment": { protocol: "x402", price: "$0.004", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "lat", in: "query", required: true, description: "Coastal/ocean latitude", schema: { type: "number", example: 1.2644 } },
            { name: "lon", in: "query", required: true, description: "Coastal/ocean longitude", schema: { type: "number", example: 103.822 } },
          ],
          responses: { "200": { description: "Current marine state & 3-day wave forecast JSON" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/env/flood-seismic": {
        get: {
          operationId: "getFloodSeismicRisk",
          summary: "Coordinate-based 5-day river flood forecast & nearby seismic risk check",
          "x-payment": { protocol: "x402", price: "$0.005", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "lat", in: "query", required: true, description: "Target latitude", schema: { type: "number", example: 35.6812 } },
            { name: "lon", in: "query", required: true, description: "Target longitude", schema: { type: "number", example: 139.7671 } },
            { name: "radiusKm", in: "query", required: false, description: "Seismic radius km (25-1000)", schema: { type: "integer", minimum: 25, maximum: 1000, default: 300 } },
          ],
          responses: { "200": { description: "River flood & seismic proximity report JSON" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/calendar/holidays": {
        get: {
          operationId: "getPublicHolidays",
          summary: "110+ country public holidays & business-day calculator",
          "x-payment": { protocol: "x402", price: "$0.003", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "country", in: "query", required: true, description: "ISO-2 country code (US, GB, JP, DE, SG, CN)", schema: { type: "string", example: "US" } },
            { name: "year", in: "query", required: false, description: "Year (2000-2035)", schema: { type: "integer", example: 2026 } },
            { name: "date", in: "query", required: false, description: "Optional YYYY-MM-DD date to check business-day status", schema: { type: "string", example: "2026-12-25" } },
          ],
          responses: { "200": { description: "Public holidays list & business-day evaluation JSON" }, "400": { description: "Invalid country or date" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/travel/country-brief": {
        get: {
          operationId: "getCountryTravelBrief",
          summary: "1-call country travel & operational brief with live USD FX & upcoming holidays",
          "x-payment": { protocol: "x402", price: "$0.004", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "country", in: "query", required: true, description: "ISO code or country name (JP, SG, Japan)", schema: { type: "string", example: "JP" } },
          ],
          responses: { "200": { description: "Structured country travel & operations briefing JSON" }, "400": { description: "Country not found" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
      "/v1/geo/daylight-elevation": {
        get: {
          operationId: "getDaylightElevationWeather",
          summary: "Elevation, IANA timezone, sunrise/sunset/daylight & 3-day travel weather",
          "x-payment": { protocol: "x402", price: "$0.002", currency: "USDC", networks: allNetworks },
          parameters: [
            { name: "lat", in: "query", required: true, description: "Latitude", schema: { type: "number", example: 35.6812 } },
            { name: "lon", in: "query", required: true, description: "Longitude", schema: { type: "number", example: 139.7671 } },
          ],
          responses: { "200": { description: "Elevation, timezone, daylight & 3-day weather JSON" }, "400": { description: "Invalid coordinates" }, "402": PAYMENT_REQUIRED_RESPONSE },
        },
      },
    },
  };
}

export function buildX402ScanDiscovery(baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    version: 1,
    resources: PAID_ENDPOINT_CATALOG.map((ep) => `${cleanBase}${ep.path}`),
  };
}

export function buildX402Manifest(
  baseUrl: string,
  allNetworks: string[],
  gatewayNetworks: string[],
  onchainNetworks: string[],
  payTo: string
) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    protocol: "x402",
    version: 2,
    name: "GeoLogistics & Travel Planning Intelligence x402 API",
    description:
      "Multi-chain x402 v2 & Circle Gateway Gasless Nanopayments API for global geocoding, OSRM road routing & distance matrices, air quality/AQI, maritime wave forecasts, flood & seismic proximity risk, 110+ country public holidays & business-day calculators, country travel briefings, and daylight/elevation weather.",
    contact: "xtladf8@gmail.com",
    docsUrl: `${cleanBase}/docs`,
    openapiUrl: `${cleanBase}/openapi.json`,
    llmsUrl: `${cleanBase}/llms.txt`,
    agentCardUrl: `${cleanBase}/.well-known/agent-card.json`,
    payTo,
    asset: "USDC",
    networks: allNetworks,
    capabilities: {
      nanopayments: {
        supported: true,
        provider: "Circle Gateway",
        gasless: true,
        networks: gatewayNetworks,
      },
      onchainExact: {
        supported: true,
        facilitator: "https://facilitator.payai.network",
        networks: onchainNetworks,
      },
      schemaIn402: true,
      multiChain: allNetworks.length >= 2,
    },
    endpoints: PAID_ENDPOINT_CATALOG.map((ep) => ({
      method: ep.method,
      url: `${cleanBase}${ep.path}`,
      price: ep.price,
      currency: "USDC",
      cacheTtlSec: ep.cacheTtlSec,
      description: ep.description,
    })),
  };
}

export function buildAgentCard(baseUrl: string, allNetworks: string[]) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    name: "GeoLogistics & Travel Planning Intelligence x402 API",
    description:
      "Global geocoding, road routing & distance matrices, air quality, marine conditions, flood/seismic proximity checks, 110+ country holidays/business-day calendars & travel briefings over x402 v2.",
    url: cleanBase,
    version: "1.0.0",
    documentationUrl: `${cleanBase}/docs`,
    provider: { organization: "Claud Agent Services", url: cleanBase },
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    authentication: {
      schemes: ["x402"],
      credentials: "Pay-per-request USDC via x402 v2 (Circle Gateway Nanopayments or on-chain Base/Arbitrum)",
    },
    "x-x402": { version: 2, networks: allNetworks, nanopayments: true, schemaIn402: true },
    skills: PAID_ENDPOINT_CATALOG.map((ep) => ({
      id: ep.path.replace(/^\/v1\//, "").replace(/\//g, "-"),
      name: `${ep.method} ${ep.path}`,
      description: `${ep.description} (${ep.price} USDC)`,
      tags: ["x402", "usdc", "nanopayments", "geospatial", "travel", "logistics"],
    })),
  };
}

export function buildLlmsTxt(baseUrl: string, allNetworks: string[], gatewayNetworks: string[]) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return [
    "# GeoLogistics & Travel Planning Intelligence x402 API",
    "",
    "> Global geocoding, OSRM road routing & distance matrices, air quality, marine shipping conditions, flood/seismic proximity risk, 110+ country holidays/business-day calculators & travel briefings over x402 v2.",
    "",
    `- Base URL: ${cleanBase}`,
    `- OpenAPI 3.1: ${cleanBase}/openapi.json`,
    `- Docs: ${cleanBase}/docs`,
    `- x402 Discovery: ${cleanBase}/.well-known/x402`,
    `- Networks (${allNetworks.length}): ${allNetworks.join(", ")}`,
    `- Circle Gateway Gasless Nanopayments: ${gatewayNetworks.join(", ")}`,
    "",
    "## Paid Endpoints (USDC per request)",
    ...PAID_ENDPOINT_CATALOG.map(
      (ep) => `- ${ep.method} ${cleanBase}${ep.path} (${ep.price} USDC): ${ep.description}`
    ),
  ].join("\n");
}

export function buildDocsHtml(baseUrl: string, allNetworks: string[], gatewayNetworks: string[]) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const rows = PAID_ENDPOINT_CATALOG.map(
    (ep) => `<tr>
      <td><code>${ep.method}</code></td>
      <td><code>${ep.path}</code></td>
      <td><strong>${ep.price}</strong></td>
      <td>${ep.cacheTtlSec > 0 ? `${ep.cacheTtlSec}s` : "Live"}</td>
      <td>${ep.description}</td>
    </tr>`
  ).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GeoLogistics & Travel Planning Intelligence x402 API</title>
  <link rel="icon" href="/favicon.ico" />
  <style>
    body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:980px;margin:2rem auto;padding:0 1.25rem;color:#0f172a;line-height:1.6}
    h1{margin-bottom:.25rem}
    .badges{display:flex;gap:.5rem;flex-wrap:wrap;margin:.75rem 0 1.5rem}
    .badge{background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;padding:.2rem .6rem;border-radius:999px;font-size:.82rem;font-weight:600}
    table{width:100%;border-collapse:collapse;margin:1rem 0;font-size:.92rem}
    th,td{border:1px solid #e2e8f0;padding:.55rem .7rem;text-align:left}
    th{background:#f8fafc}
    code{background:#f1f5f9;padding:.12rem .32rem;border-radius:4px;font-size:.86em}
    pre{background:#0f172a;color:#e2e8f0;padding:1rem;border-radius:8px;overflow:auto;font-size:.85rem}
  </style>
</head>
<body>
  <h1>GeoLogistics &amp; Travel Planning Intelligence x402 API</h1>
  <p>Pay-per-call <strong>x402 v2</strong> geospatial, routing, environmental, holiday-calendar, and travel briefing API for autonomous AI agents. Zero API keys, zero subscriptions.</p>
  <div class="badges">
    <span class="badge">Circle Gateway Gasless Nanopayments</span>
    <span class="badge">Multi-chain (${allNetworks.length} Mainnets)</span>
    <span class="badge">Bazaar Schema-in-402</span>
    <span class="badge">OpenAPI 3.1</span>
  </div>
  <h2>Supported Networks</h2>
  <ul>
    <li><strong>Circle Gateway Gasless Nanopayments (<code>GatewayWalletBatched</code>)</strong>: <code>${gatewayNetworks.join(", ")}</code></li>
    <li><strong>Standard On-Chain USDC (<code>exact</code>)</strong>: <code>${allNetworks.filter((n) => !gatewayNetworks.includes(n)).join(", ")}</code></li>
  </ul>
  <h2>Paid Endpoints (10)</h2>
  <table>
    <thead><tr><th>Method</th><th>Path</th><th>Price (USDC)</th><th>Cache</th><th>Description</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <h2>Machine Discovery Links</h2>
  <ul>
    <li><a href="${cleanBase}/openapi.json">${cleanBase}/openapi.json</a> (OpenAPI 3.1)</li>
    <li><a href="${cleanBase}/.well-known/x402">${cleanBase}/.well-known/x402</a> (x402scan Discovery)</li>
    <li><a href="${cleanBase}/.well-known/x402.json">${cleanBase}/.well-known/x402.json</a> (x402 v2 Manifest)</li>
    <li><a href="${cleanBase}/.well-known/agent-card.json">${cleanBase}/.well-known/agent-card.json</a> (A2A v1.0 Agent Card)</li>
    <li><a href="${cleanBase}/llms.txt">${cleanBase}/llms.txt</a> (LLM Index)</li>
  </ul>
  <h2>Quick Test (Inspect 402 Payment Challenge)</h2>
  <pre>curl -i "${cleanBase}/v1/calendar/holidays?country=US&amp;year=2026&amp;date=2026-12-25"</pre>
</body>
</html>`;
}
