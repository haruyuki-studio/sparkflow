import { expect, type APIRequestContext } from "@playwright/test";
import { createServer, type Server } from "node:http";

/**
 * 视觉理解（magpie MCP）桩服务：`initialize` 照常握手，`tools/call` 按脚本次序回话。
 *
 * 评审相关的用例必须配一个真网关：`GENERATION_ADAPTER=mock` 只管出图与文案，
 * 视觉评审仍然走 HTTP（`src/modules/gateway/service.ts` 的 `createVisionClient`）。
 */

export interface StubVision {
  baseUrl: string;
  calls: string[];
  close(): Promise<void>;
}

export async function startStubVision(script: string[]): Promise<StubVision> {
  const queue = [...script];
  const calls: string[] = [];

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number | string;
        method?: string;
        params?: { arguments?: { prompt?: string } };
      };

      response.setHeader("content-type", "application/json");

      if (payload.method === "initialize") {
        response.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "stub-vision", version: "0.0.0" },
            },
          }),
        );
        return;
      }

      if (payload.method === "tools/call") {
        calls.push(payload.params?.arguments?.prompt ?? "");
        const text = queue.shift() ?? passAll;
        response.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: { content: [{ type: "text", text }], isError: false },
          }),
        );
        return;
      }

      response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: {} }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("桩服务没有拿到端口");

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        // 应用侧会保持连接，先断开再关，避免收尾挂住。
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export const passAll = JSON.stringify({
  checks: [
    { key: "texture-even", passed: true, reason: "" },
    { key: "no-fragment", passed: true, reason: "" },
    { key: "pattern-scale", passed: true, reason: "" },
  ],
});

export const reviewsOnce = JSON.stringify({
  reviews: [
    { severity: "high", direction: "肌理轻重", body: "右上角肌理被抹平，平铺后能看出重复" },
    { severity: "suggest", direction: "图案大小", body: "花纹缩小一号更耐看" },
  ],
});

/**
 * 让「没有视觉能力」成为用例自己造出来的前提：网关被 Agent 绑着时删除会被拒（GATEWAY_IN_USE），
 * 所以先全部解绑再删。用例收尾也要调一次，避免把网关留给后面的用例。
 */
export async function clearVisionGateway(request: APIRequestContext): Promise<void> {
  for (const role of ["image_creator", "vision_reviewer", "copy"]) {
    const unbound = await request.patch(`/api/agents/${role}`, { data: { gatewayId: null } });
    expect(unbound.status(), `解绑 ${role}`).toBe(200);
  }

  const removed = await request.delete("/api/gateways/vision");
  expect([200, 404], "清掉视觉网关（没配过也算清掉）").toContain(removed.status());
}
