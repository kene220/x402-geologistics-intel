# GeoLogistics Intel MCP Server (`geologistics-intel-mcp`)

Zero-dependency stdio **Model Context Protocol (MCP)** server connecting Claude Desktop, Cursor, Windsurf, and OpenClaw to the **GeoLogistics & Travel Planning Intelligence x402 API** with **Circle Gateway Gasless Nanopayments**.

## Setup

```bash
cd mcp-server
npm install
npm run verify
```

Add to `claude_desktop_config.json` or `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "geologistics-intel": {
      "command": "node",
      "args": ["/absolute/path/to/x402-geologistics-intel/mcp-server/index.mjs"],
      "env": {
        "GEOLOGISTICS_API_URL": "https://x402-geologistics-intel.xtladf8.workers.dev",
        "CIRCLE_GATEWAY_CHAIN": "polygon",
        "CIRCLE_GATEWAY_PRIVATE_KEY": "0xYOUR_AGENT_WALLET_PRIVATE_KEY"
      }
    }
  }
}
```
