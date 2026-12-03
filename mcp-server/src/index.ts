import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const PORT = Number(process.env.MCP_PORT ?? 4200);
const JANSEE_API_BASE = (process.env.JANSEE_API_BASE ?? "https://jansee.cn").replace(/\/$/, "");

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "jansee_upload_asset",
    description: "上传本地或远程图片/视频素材至简兮 COS 存储，返回 assetId 供后续出片使用。",
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "本地素材文件绝对路径（与 fileUrl 二选一）" },
        fileUrl: { type: "string", description: "远程素材 HTTPS URL（与 filePath 二选一）" },
        fileName: { type: "string", description: "可选文件名，如 photo.jpg" },
      },
    },
  },
  {
    name: "jansee_create_video",
    description: "传入已上传的 assetIds 与创作意图，调用 AI 导演规划并提交视频生成任务，返回 jobId。",
    inputSchema: {
      type: "object",
      required: ["assetIds", "prompt"],
      properties: {
        assetIds: { type: "array", items: { type: "string" }, description: "素材 assetId 列表（1-9 个）" },
        prompt: { type: "string", description: "创作意图或商品/门店描述" },
        mode: { type: "string", enum: ["image-film", "video-dub", "storyboard"], default: "image-film" },
        aspectRatio: { type: "string", enum: ["9:16", "16:9", "1:1"], default: "9:16" },
        creationScene: { type: "string", enum: ["ecommerce", "physical-store", "personal"], default: "physical-store" },
      },
    },
  },
  {
    name: "jansee_get_job_status",
    description: "查询出片任务进度；完成后返回成片 CDN 播放/下载直链及商业交付五件套（标题、封面大字、文案、置顶评论、发布时段）。",
    inputSchema: {
      type: "object",
      required: ["jobId"],
      properties: {
        jobId: { type: "string", description: "任务 ID" },
      },
    },
  },
  {
    name: "jansee_create_payment_qr",
    description: "创建简兮积分充值或套餐订单，返回 opcpay 扫码支付二维码链接供用户在对话内直接扫码付款。",
    inputSchema: {
      type: "object",
      required: ["planCode"],
      properties: {
        planCode: { type: "string", description: "套餐编码（如 starter、pro、enterprise）" },
      },
    },
  },
];

function extractBearer(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return process.env.JANSEE_ACCESS_TOKEN ?? null;
}

async function apiFetch(path: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Origin", JANSEE_API_BASE);
  const res = await fetch(`${JANSEE_API_BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(json)}`);
  }
  return json as Record<string, unknown>;
}

async function callTool(name: string, args: Record<string, unknown>, token: string | null) {
  if (!token) {
    throw new Error("未授权：请先通过 OAuth 登录授权简兮账号（缺少 Bearer Token）。");
  }

  if (name === "jansee_upload_asset") {
    const filePath = typeof args.filePath === "string" ? args.filePath : "";
    const fileUrl = typeof args.fileUrl === "string" ? args.fileUrl : "";
    if (!filePath && !fileUrl) throw new Error("必须提供 filePath 或 fileUrl");

    let buffer: Buffer;
    let filename = typeof args.fileName === "string" && args.fileName ? args.fileName : "asset.bin";
    if (filePath) {
      buffer = await readFile(filePath);
      if (!args.fileName) filename = basename(filePath);
    } else {
      const resp = await fetch(fileUrl);
      if (!resp.ok) throw new Error(`拉取远程素材失败: HTTP ${resp.status}`);
      buffer = Buffer.from(await resp.arrayBuffer());
      if (!args.fileName) filename = basename(new URL(fileUrl).pathname) || "remote.bin";
    }

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)]), filename);
    const data = await apiFetch("/api/v1/assets", token, { method: "POST", body: form });
    return { assetId: (data.asset as { id?: string } | undefined)?.id ?? data.id, raw: data };
  }

  if (name === "jansee_create_video") {
    const assetIds = Array.isArray(args.assetIds) ? args.assetIds.map(String) : [];
    const prompt = String(args.prompt ?? "").trim();
    const mode = String(args.mode ?? "image-film");
    const aspectRatio = String(args.aspectRatio ?? "9:16");
    const creationScene = String(args.creationScene ?? "physical-store");

    const planRes = await apiFetch("/api/v1/director/plan", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, prompt, aspectRatio, assetIds, creationScene }),
    });
    const jobRes = await apiFetch("/api/v1/jobs", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        prompt,
        aspectRatio,
        assetIds,
        creationScene,
        idempotencyKey: randomUUID(),
        directorPlan: planRes.plan,
      }),
    });
    return { job: jobRes.job, directorPlan: planRes.plan };
  }

  if (name === "jansee_get_job_status") {
    const jobId = String(args.jobId ?? "").trim();
    if (!jobId) throw new Error("缺少 jobId");
    const data = await apiFetch(`/api/v1/jobs/${encodeURIComponent(jobId)}`, token);
    const job = data.job as Record<string, unknown> | undefined;
    const output = data.output as Record<string, unknown> | undefined;
    return {
      status: job?.status,
      progress: job?.progress,
      outputUrl: output?.id ? `${JANSEE_API_BASE}/api/v1/outputs/${encodeURIComponent(String(output.id))}/file` : null,
      publish: (job?.directorPlan as Record<string, unknown> | undefined)?.publish ?? null,
      raw: data,
    };
  }

  if (name === "jansee_create_payment_qr") {
    const planCode = String(args.planCode ?? "").trim();
    if (!planCode) throw new Error("缺少 planCode");
    const orderRes = await apiFetch("/api/v1/billing/orders", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode }),
    });
    const orderId = (orderRes.order as { id?: string } | undefined)?.id ?? String(orderRes.id ?? "");
    const checkoutRes = await apiFetch(`/api/v1/billing/orders/${encodeURIComponent(orderId)}/checkout`, token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return {
      orderId,
      qrCodeUrl: checkoutRes.qrCodeUrl ?? checkoutRes.payUrl ?? null,
      raw: checkoutRes,
    };
  }

  throw new Error(`未知工具: ${name}`);
}

async function handleRpc(req: JsonRpcRequest, token: string | null) {
  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: req.id ?? null,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "jansee-mcp-server", version: "1.0.0" },
      },
    };
  }
  if (req.method === "notifications/initialized") {
    return null;
  }
  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id: req.id ?? null, result: { tools: TOOLS } };
  }
  if (req.method === "tools/call") {
    const params = (req.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
    try {
      const result = await callTool(String(params.name ?? ""), params.arguments ?? {}, token);
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id: req.id ?? null,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

const sseClients = new Map<string, ServerResponse>();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "jansee-mcp-server" }));
    return;
  }

  // SSE 传输入口：GET /sse
  if (req.method === "GET" && url.pathname === "/sse") {
    const sessionId = randomUUID();
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    });
    sseClients.set(sessionId, res);
    res.write(`event: endpoint\ndata: /messages?sessionId=${sessionId}\n\n`);
    req.on("close", () => sseClients.delete(sessionId));
    return;
  }

  // Streamable HTTP (POST /mcp) 与 SSE 消息端点 (POST /messages)
  if (req.method === "POST" && (url.pathname === "/mcp" || url.pathname === "/messages")) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as JsonRpcRequest;
    const response = await handleRpc(body, extractBearer(req));
    if (url.pathname === "/messages") {
      const sessionId = url.searchParams.get("sessionId") ?? "";
      const client = sseClients.get(sessionId);
      if (client && response) client.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);
      res.writeHead(202).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(response ? JSON.stringify(response) : "");
    return;
  }

  res.writeHead(404).end();
});

server.listen(PORT, () => {
  console.log(`jansee-mcp-server listening on http://0.0.0.0:${PORT} (API: ${JANSEE_API_BASE})`);
});
