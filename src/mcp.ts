import type { Context } from "hono";

export interface McpCatalogItem {
  method: "GET" | "POST";
  path: string;
  price: string;
  description: string;
  bazaarExtensions?: Record<string, unknown>;
}

export interface McpHandlerConfig {
  serverName: string;
  serverVersion: string;
  serviceTitle: string;
  infoToolName: string;
  catalog: McpCatalogItem[];
  resolveBaseUrl: (c: Context<any>) => string;
  appFetch: (req: Request, env: any) => Promise<Response> | Response;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function toToolName(path: string): string {
  return path
    .replace(/^\/v\d+\//, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function extractInputSchema(ep: McpCatalogItem): Record<string, unknown> {
  const bazaar = ep.bazaarExtensions?.bazaar as
    | {
        schema?: {
          properties?: {
            input?: {
              properties?: {
                queryParams?: Record<string, unknown>;
                body?: Record<string, unknown>;
              };
            };
          };
        };
      }
    | undefined;

  const inputProps = bazaar?.schema?.properties?.input?.properties;
  const candidate = ep.method === "POST" ? inputProps?.body : inputProps?.queryParams;
  if (candidate && typeof candidate === "object" && candidate.type === "object") {
    return candidate;
  }
  return { type: "object", properties: {} };
}

function buildToolDefinitions(cfg: McpHandlerConfig) {
  return [
    {
      name: cfg.infoToolName,
      description: `Free service overview, health status, 6-chain payment options, and pricing catalog for ${cfg.serviceTitle}.`,
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { free: true, path: "/", method: "GET" as const, price: "$0" },
    },
    ...cfg.catalog.map((ep) => ({
      name: toToolName(ep.path),
      description: `${ep.description} (${ep.price} USDC via x402 v2 / Circle Gateway Gasless Nanopayments).`,
      inputSchema: extractInputSchema(ep),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { free: false, path: ep.path, method: ep.method, price: ep.price },
    })),
  ];
}

function decodeBase64Json(b64: string): unknown {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch {
    return null;
  }
}

export function createMcpHandlers(cfg: McpHandlerConfig) {
  const allTools = buildToolDefinitions(cfg);

  const handleGetInfo = (c: Context<any>) => {
    const baseUrl = cfg.resolveBaseUrl(c);
    const mcpUrl = `${baseUrl}/mcp`;
    return c.json({
      protocol: "mcp",
      transport: "streamable-http",
      protocolVersions: ["2025-03-26", "2024-11-05"],
      endpoint: mcpUrl,
      serverInfo: {
        name: cfg.serverName,
        version: cfg.serverVersion,
      },
      service: cfg.serviceTitle,
      x402: {
        version: 2,
        nanopayments: true,
        paymentHeader: "PAYMENT-SIGNATURE",
      },
      toolCount: allTools.length,
      tools: allTools.map((t) => ({
        name: t.name,
        description: t.description,
        free: t._meta.free,
        price: t._meta.free ? "$0" : t._meta.price,
      })),
      clientConfigExample: {
        mcpServers: {
          [cfg.serverName]: {
            url: mcpUrl,
          },
        },
      },
    });
  };

  async function processRpc(rpc: JsonRpcRequest, c: Context<any>): Promise<Record<string, unknown> | null> {
    const id = rpc.id ?? null;
    const method = rpc.method ?? "";
    const params = (rpc.params ?? {}) as Record<string, unknown>;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    if (method === "initialize") {
      const requestedVersion =
        typeof params.protocolVersion === "string" && params.protocolVersion.length > 0
          ? params.protocolVersion
          : "2025-03-26";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: cfg.serverName,
            version: cfg.serverVersion,
          },
          instructions: `${cfg.serviceTitle} — 1 free discovery tool (${cfg.infoToolName}) + ${cfg.catalog.length} pay-per-call x402 v2 tools supporting Circle Gateway Gasless Nanopayments (Arc, Polygon, Optimism, Avalanche) and Base/Arbitrum USDC. Pass PAYMENT-SIGNATURE header (or _meta["x402/payment"]) to settle paid tools; unpaid calls return structured HTTP 402 quotes and Bazaar schemas.`,
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: allTools.map(({ name, description, inputSchema, annotations }) => ({
            name,
            description,
            inputSchema,
            annotations,
          })),
        },
      };
    }

    if (method === "tools/call") {
      const toolName = String(params.name ?? "");
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const meta = (params._meta ?? {}) as Record<string, unknown>;
      const tool = allTools.find((t) => t.name === toolName);
      if (!tool) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
          },
        };
      }

      const baseUrl = cfg.resolveBaseUrl(c);
      let targetUrl = `${baseUrl}${tool._meta.path}`;
      const headers = new Headers({ Accept: "application/json" });

      const paymentSig =
        c.req.header("PAYMENT-SIGNATURE") ||
        c.req.header("X-PAYMENT") ||
        (typeof meta["x402/payment"] === "string" ? meta["x402/payment"] : "") ||
        (typeof meta["paymentSignature"] === "string" ? meta["paymentSignature"] : "");
      if (paymentSig) {
        headers.set("PAYMENT-SIGNATURE", paymentSig);
      }

      const init: RequestInit = { method: tool._meta.method, headers };
      if (tool._meta.method === "GET") {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(args)) {
          if (v !== undefined && v !== null && String(v).trim() !== "") {
            qs.set(k, String(v));
          }
        }
        const qStr = qs.toString();
        if (qStr) targetUrl += `?${qStr}`;
      } else {
        headers.set("Content-Type", "application/json");
        init.body = JSON.stringify(args);
      }

      const internalRes = await cfg.appFetch(new Request(targetUrl, init), c.env);

      if (internalRes.status === 402) {
        const rawHeader = internalRes.headers.get("PAYMENT-REQUIRED") || "";
        const decoded = rawHeader ? (decodeBase64Json(rawHeader) as Record<string, unknown> | null) : null;
        const accepts = Array.isArray(decoded?.accepts)
          ? (decoded!.accepts as Array<Record<string, unknown>>).map((a) => ({
              network: a.network,
              amount: a.amount,
              asset: a.asset,
              payTo: a.payTo,
              mode: (a.extra as Record<string, unknown> | undefined)?.name || "exact",
            }))
          : [];

        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    status: 402,
                    paymentRequired: true,
                    tool: toolName,
                    endpoint: `${tool._meta.method} ${targetUrl}`,
                    price: tool._meta.price,
                    currency: "USDC",
                    chains: accepts,
                    nanopaymentsSupported: accepts.some((a) => a.mode === "GatewayWalletBatched"),
                    bazaarSchemaAvailable: Boolean((decoded?.extensions as Record<string, unknown> | undefined)?.bazaar),
                    howToPay:
                      "Retry with x402 v2 PAYMENT-SIGNATURE header (or _meta['x402/payment']) using Circle Gateway Nanopayments (gasless on Arc/Polygon/Optimism/Avalanche) or on-chain USDC (Base/Arbitrum), or call the REST endpoint directly.",
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }

      const text = await internalRes.text();
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: !internalRes.ok,
          content: [{ type: "text", text }],
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  const handlePostRpc = async (c: Context<any>) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } }, 400);
    }

    if (Array.isArray(payload)) {
      const results = (await Promise.all(payload.map((item) => processRpc(item as JsonRpcRequest, c)))).filter(
        (r): r is Record<string, unknown> => r !== null
      );
      if (results.length === 0) return c.body(null, 202);
      return c.json(results);
    }

    const result = await processRpc(payload as JsonRpcRequest, c);
    if (result === null) return c.body(null, 202);
    return c.json(result);
  };

  return { handleGetInfo, handlePostRpc };
}
