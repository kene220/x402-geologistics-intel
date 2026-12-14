# GeoLogistics & Travel Planning Intelligence x402 API (`v1.0.0`)

An **x402 v2** pay-per-request geospatial, road routing, environmental, holiday-calendar, and travel briefing API for autonomous AI agents — running globally on Cloudflare Workers.

- **Live Endpoint**: https://x402-geologistics-intel.xtladf8.workers.dev
- **Interactive Docs**: https://x402-geologistics-intel.xtladf8.workers.dev/docs
- **OpenAPI 3.1 Spec**: https://x402-geologistics-intel.xtladf8.workers.dev/openapi.json
- **Capabilities**: ✅ **Nanopayments** (Circle Gateway Gasless) · ✅ **Multi-chain** (6 Mainnets) · ✅ **Schema in 402** (Bazaar Extension)
- **Payout Address (all 6 EVM mainnets)**: `0xEb3fd321635A09e9e86269598edffA4e66997bEc`

---

## Paid Endpoints (10 · `$0.002` – `$0.008` USDC / call)

| # | Endpoint | Price | Cache | Description |
|---:|---|---:|---:|---|
| 1 | `GET /v1/geo/geocode` | `$0.003` | 600s | Global forward geocoding & place search (Photon OSM + Open-Meteo fallback) |
| 2 | `GET /v1/geo/reverse` | `$0.003` | 600s | Global reverse geocoding (`lat/lon` → street, city, region, country, postcode) |
| 3 | `GET /v1/routing/route` | `$0.005` | 300s | Real road distance, driving/walking/cycling ETA & key turn-by-turn steps (OSRM) |
| 4 | `POST /v1/routing/matrix` | `$0.008` | Live | Multi-stop (2–8 points) N×N road distance/duration matrix & nearest-neighbor order |
| 5 | `GET /v1/env/air-quality` | `$0.003` | 300s | Global US/EU AQI, PM2.5, PM10, Ozone, NO2, UV index & health advisory |
| 6 | `GET /v1/env/marine` | `$0.004` | 300s | Maritime & port wave height, swell, wave period, sea surface temp & 3-day outlook |
| 7 | `GET /v1/env/flood-seismic` | `$0.005` | 300s | Coordinate-based 5-day river flood discharge & 14-day nearby USGS seismic risk |
| 8 | `GET /v1/calendar/holidays` | `$0.003` | 3600s | 110+ country official public holidays, holiday/weekend checker & next business day |
| 9 | `GET /v1/travel/country-brief` | `$0.004` | 1800s | 1-call country travel & operational brief with live USD FX & upcoming holidays |
| 10 | `GET /v1/geo/daylight-elevation` | `$0.002` | 600s | Elevation (m), IANA timezone, sunrise/sunset/daylight hours & 3-day travel weather |

---

## MCP Server (Remote Streamable HTTP + Local Stdio)

Connect directly with **zero local install** via the hosted remote MCP endpoint:

```json
{
  "mcpServers": {
    "geologistics-intel": {
      "url": "https://x402-geologistics-intel.xtladf8.workers.dev/mcp"
    }
  }
}
```

Or run the local stdio MCP wrapper in [`mcp-server/`](./mcp-server/README.md) with automatic Circle Gateway Gasless Nanopayments settlement.

## License

MIT
