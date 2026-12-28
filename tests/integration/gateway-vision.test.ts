import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, expect, test } from "vitest";
import { getDb } from "@/lib/db";
import { findGatewayByRole } from "@/modules/gateway/repo";
import { createVisionClient, saveGateway } from "@/modules/gateway/service";

/**
 * 视觉角色的网关选择（docs/prd/00-overview.md 第 7 节 `gateway`、07「模型网关」）：
 * 一个角色一条网关，`findGatewayByRole("vision")` 取那唯一一条；`createVisionClient` 用记录里的
 * 地址与解密后的密钥建客户端；密钥解不开时返回 `null`（文案与评审阶段据此降级，不让任务失败）。
 *
 * 这里用真实数据库与真实加密：单测里那两处边界是桩，这条链路是线上跑的那条。
 */

const NAME_PREFIX = "集成-视觉网关-";

beforeAll(async () => {
  // 角色唯一键是全局的：跑之前先清掉本用例可能残留的行，再腾空视觉角色。
  await getDb().gateway.deleteMany({ where: { name: { startsWith: NAME_PREFIX } } });
  await getDb().gateway.deleteMany({ where: { role: "vision" } });
});

afterEach(async () => {
  await getDb().gateway.deleteMany({ where: { role: "vision" } });
});

async function saveVisionGateway(input: {
  baseUrl: string;
  apiKey?: string;
  name?: string;
}): Promise<string> {
  await saveGateway("vision", {
    name: input.name ?? `${NAME_PREFIX}${randomUUID().slice(0, 8)}`,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey ?? "plain-vision-key",
  });
  const record = await findGatewayByRole("vision");
  return record?.id ?? "";
}

test("没有视觉网关时返回 null，评审与文案阶段据此降级", async () => {
  await expect(findGatewayByRole("vision")).resolves.toBeNull();
  await expect(createVisionClient()).resolves.toBeNull();
});

test("客户端用记录里的地址与解出来的密钥", async () => {
  await saveVisionGateway({ baseUrl: "https://new.example.com", apiKey: "new-key" });

  const selected = await findGatewayByRole("vision");
  expect(selected?.baseUrl).toBe("https://new.example.com");

  const calls: { url: string; headers: Record<string, string> }[] = [];
  const responses = [
    () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: { content: [{ type: "text", text: "一只橘猫" }], isError: false },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  ];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const next = responses.shift();
    if (!next) throw new Error("响应用完了");
    return next();
  }) as unknown as typeof fetch;

  const client = await createVisionClient({ fetchImpl });
  await expect(
    client?.analyzeImage({ image: "data:image/jpeg;base64,AAA", prompt: "描述" }),
  ).resolves.toBe("一只橘猫");

  expect(calls[1]?.url).toBe("https://new.example.com/mcp/magpie/vision");
  expect(calls[1]?.headers.authorization).toBe("Bearer new-key");
});

test("密钥解不开时返回 null，不抛错", async () => {
  // 直接写一条坏密文，模拟 AUTH_SECRET 变更后读不出来的记录。
  await getDb().gateway.create({
    data: {
      role: "vision",
      name: `${NAME_PREFIX}${randomUUID().slice(0, 8)}`,
      protocol: "magpie-vision",
      baseUrl: "https://broken.example.com",
      apiKeyCipher: "not-a-cipher",
    },
  });

  const selected = await findGatewayByRole("vision");
  expect(selected?.baseUrl).toBe("https://broken.example.com");

  await expect(createVisionClient()).resolves.toBeNull();
});
