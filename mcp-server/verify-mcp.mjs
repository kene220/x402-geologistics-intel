import { spawn } from "node:child_process";

const child = spawn(process.execPath, ["index.mjs"], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const pending = new Map();

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let idx;
  while ((idx = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg);
    }
  }
});

let nextId = 1;
function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout on ${method}`)), 15000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
}

try {
  const init = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "verify-mcp", version: "1.0.0" } });
  console.log("PASS initialize:", init.result.serverInfo);

  const list = await rpc("tools/list");
  if (list.result.tools.length !== 11) throw new Error(`Expected 11 tools, got ${list.result.tools.length}`);
  console.log(`PASS tools/list: ${list.result.tools.length} tools registered`);

  const info = await rpc("tools/call", { name: "geologistics_service_info", arguments: {} });
  const infoJson = JSON.parse(info.result.content[0].text);
  console.log("PASS geologistics_service_info (live 200):", infoJson.service, "| endpoints:", infoJson.endpoints.length);

  const quote = await rpc("tools/call", { name: "calendar_public_holidays", arguments: { country: "US", year: 2026 } });
  const quoteJson = JSON.parse(quote.result.content[0].text);
  if (quoteJson.status !== 402 || quoteJson.chains.length !== 6 || !quoteJson.bazaarSchemaAvailable) {
    throw new Error(`Unexpected 402 quote: ${JSON.stringify(quoteJson)}`);
  }
  console.log("PASS calendar_public_holidays (live 402 quote): status=", quoteJson.status, "| chains=", quoteJson.chains.length, "| bazaar=", quoteJson.bazaarSchemaAvailable);
  console.log("ALL GEOLOGISTICS MCP VERIFICATION CHECKS PASSED!");
} finally {
  child.kill();
}
