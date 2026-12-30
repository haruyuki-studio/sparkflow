# 验收规范

> 每个功能点都必须有可自动执行的验收方案；全部功能完成后另有一次性全量验收。

## 1. 三层验收

| 层 | 工具 | 位置 | 管什么 |
| --- | --- | --- | --- |
| 单元 | Vitest | `src/**/*.test.ts` | 纯逻辑：派生状态、解析、拼装、加密脱敏、分批、开关生效规则 |
| 集成 | Vitest + 真实 PostgreSQL | `tests/integration/*.test.ts` | 落库与文件：迁移、级联删除、幂等 upsert、落盘 |
| 端到端 | Playwright | `tests/e2e/<功能>.spec.ts` | 用户看得见的行为：页面操作 + 接口结果 |

## 2. 每个功能一份 spec

| 功能 | 文档 | e2e 文件 |
| --- | --- | --- |
| 产品总览与领域模型 | [prd/00](prd/00-overview.md) | 单测为主 |
| 工作台 | [prd/01](prd/01-workbench.md) | `workbench.spec.ts` |
| 素材库 | [prd/02](prd/02-library.md) | `library.spec.ts` |
| 任务列表、任务详情与五步向导 | [prd/03](prd/03-tasks.md) | `tasks.spec.ts` |
| 执行链路四阶段 | [prd/04](prd/04-pipeline.md) | `pipeline.spec.ts` |
| 校验与评审 | [prd/05](prd/05-validation.md) | `validation.spec.ts` |
| 配套文案 | [prd/06](prd/06-copy.md) | `copy.spec.ts` |
| 设置（含网关与 Agent 绑定） | [prd/07](prd/07-settings.md) | `settings.spec.ts` |
| 全量 | 本文第 5 节 | `full-flow.spec.ts` |

表中 e2e 文件名是各节点的交付目标：文件由对应节点在自己的 issue 里创建，本表先定名字，保证各节点按同一名字补齐。

写用例的要求：

1. 用例标题带上 AC 编号，例如 `test("AC-04-2 第 2 段失败后后续段不开始")`。
2. 只断言用户可观测量：页面文字、可见状态、接口字段与状态码。
3. 每个用例自带数据准备与清理（素材名带随机后缀），不依赖执行顺序。
4. 涉及外部模型的自动化用例一律用 `GENERATION_ADAPTER=mock`；自动化验收的判据只到功能与数据正确，
   不判定真实出图质量。
5. **界面源码检查**：`src/` 里不得出现 Tailwind 默认色阶（`zinc-*` / `gray-*` / `slate-*` /
   `red-*` / `amber-*` 等）或默认字号阶梯；颜色与字号只能来自 `globals.css` 的设计变量。
   该检查由单测 `src/components/ui/design-tokens.test.ts` 自动执行，`pnpm test` 覆盖，无需单列命令。

## 3. 外部依赖

- **magpie 三个角色**：图片生成走 magpie REST（`gateway.role = 'image'`）、视觉理解与评审走 magpie MCP
  （`role = 'vision'`）、文案生成走 magpie chat（`role = 'copy'`）。CI 不真实调用，各适配器旁提供 `mock.ts`，
  按脚本返回固定图片与文案（图片用仓内小 PNG 字节），由 `GENERATION_ADAPTER=mock` 启用。
- **真实连通性**：真实网关的连通性与出图效果由项目负责人手动验收，不写进自动化验收判据，也不作为节点收口条件。

## 4. 合并协议（PL 执行）

1. Coder 提 PR，CI（lint / typecheck / 单测 / e2e）全绿。
2. Reviewer 评审通过（`in_review`），QA 功能检测通过（`in_validator`）。
3. 进入 `in_merge`：PL 检查可合并、无冲突、目标分支正确。
4. **PL 在 PR 分支追加最后一个提交**：只改 `docs/acceptance/records.md`，追加一行
   （功能、PR、AC 覆盖、人工验证结论、日期），提交信息 `chore(acceptance): 记录 <功能> 验收结果`。
5. 合并 PR。合并后 PR 的最后一个提交就是这条记录提交。
6. Issue 里贴合并提交 SHA，状态改 `done`。

验收记录不得并进功能提交，也不得由 Coder 代写 —— 它是「验收确实发生过」的证据。

### 记录行怎么写

- 「合并提交」填合并后 `main` 上实际存在的 SHA，用 `git log --oneline -3 origin/main` 当场核对；不要填 PR head，rebase 合并之后 head 已经不在 `main` 上。
- 需要同时给出代码提交时，两者都取自 `main` 的提交列表，例如「rebase 合并 `5c440ec`，代码提交 `f8538fc`」。
- 写完用 `awk -F'|' '{print NF-2}' docs/acceptance/records.md` 自查：除表头与分隔行外每行都必须是 6；单元格里出现竖线要写成 `\|`。
- 记录行的文字以 PL 给的原文为准；要改措辞先问 PL，不要自行补写实现细节。

## 5. 全量验收（所有功能完成后执行一次）

前置：`docs/prd/` 的 00–07 全部 `done`，`main` 是最新代码。

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test:e2e
docker compose up -d --build        # 从零部署一次
```

`tests/e2e/full-flow.spec.ts` 覆盖的完整链路（mock 适配器）：

0. 首次访问：注册第一个账号并登录（`accounts.spec.ts` 已有覆盖，此处串联）。
1. 设置页：配置三个网关（`image` / `vision` / `copy`），断言密钥不回显、测试连接给出四类结论之一；
   配置三个 Agent 绑定；检查通用规则 7 个开关与功能开关 3 个的默认值；切一次主题并刷新确认保持。
2. 素材库：上传 1 张图案源图、1 张场景底图、1 张白底底图，三种类型角标正确；
   搜索与类型 chip 叠加生效；上传一个 GIF 断言被拒且无残留文件。
3. 点场景底图详情的主操作，落在向导第一步且用途与槽位已预填；只配图案源图时「下一步」为 `disabled`。
4. 确认参数步：比例 / 材质质感 / 输出尺寸按设置页默认值预填，品类预填「桌布」、承载物预填「餐桌」；
   改比例后进下一步。
5. 执行步：等四阶段走完，断言每段状态有文字、进度显示 n/4。
6. 自检有未通过项时断言「按建议重做」与「仍然通过」同时出现；点「按建议重做」后断言 `run` 多一条、
   旧执行的成品图仍在。
7. 点「仍然通过」→ 任务 `done`，`review.mode = 'manual'`。
8. 用图案源图跑四方连续，断言接缝落差条显示「阈值 1.3」与通过 / 未通过结论。
9. 文案页：断言四块文案齐全、商品名四字与五字各一、材质名三字且不含禁用字；
   点「复制全部」比对剪贴板文本与页面逐字一致。
10. 工作台：四项统计与列表条数与实际数据一致；关掉「大促提醒条」开关后提示条消失。
11. 任务列表：状态 chip 与搜索叠加生效；删除任务二次确认后任务、成品图文件、文案都不再存在。
12. 重启服务（`docker compose restart app`），确认数据与图片仍可读，且 `/api/health` 的结构版本
    与 `_prisma_migrations` 已应用条数一致。

人工部分（一次性，写入验收记录）：

- 真实 magpie REST 图片网关：跑通贴图合成与四方连续各一次，确认成品图落盘、可预览、可下载。
- 真实 magpie MCP 视觉网关：跑一次评审，确认意见带严重度与建议方向。
- 真实 magpie chat 文案网关：生成一次四块文案，核对不照搬原文、无编造参数。
- 全新部署：空库执行 `prisma migrate deploy` 后 `init` 与之后新增的迁移全部被应用，功能可用。
- 旧库升级：在「`init` 已 applied、缺本次新增列」的库上执行 `prisma migrate deploy` 后新增列存在，不报错。

## 6. 派单约束（并行与迁移顺序）

同一阶段内的节点可以并行，但**并行前必须先比对两个节点的改动路径**：路径相交就不并行，
把后者移到下一阶段。派单时把「本节点拥有的路径」写进 issue，作为边界。

### 迁移的串行规则

按 ADR 0015，重建只有一条 `init` 迁移，之后的每次 schema 变更各自新增一条迁移文件，不改已发布的迁移。

| 情况 | 能否并行 | 原因 |
| --- | --- | --- |
| 两个节点都要**改结构**（建表、加列、改类型）且动同一张表或同一份 `prisma/schema/*.prisma` | 不可以 | 两边基于同一段旧结构各写一条迁移，执行顺序与合并后的最终结构都不确定 |
| 两个节点都要改结构，但表与 schema 文件都不相交 | 可以 | 各加各的迁移文件与 schema 改动，不互相覆盖；合并顺序不影响最终结构 |
| 一个节点改结构，另一个节点**只读结构、不新增迁移** | 可以 | 后者只写 `repo.ts` 与 service，不碰 `prisma/` |

任何节点都不得修改已发布的迁移（含 `init`）：已部署库不会重放它们（MKACG-1110）。

### 其他共享文件

| 文件 | 规则 |
| --- | --- |
| `prisma/schema/schema.prisma`、`prisma/migrations/migration_lock.toml` | 公共定义，任何节点都不应改；必须改时串行 |
| `package.json`、`pnpm-lock.yaml` | 两个节点都要加依赖时串行，或指定其中一个节点统一加 |
| `src/app/(app)/layout.tsx` | 导航与外壳由外壳节点一次性交付；后续节点新增页面时走数据驱动注册，不改此文件 |
| `docs/acceptance/records.md` | PL 每次合并前追加一行，天然串行；功能节点本身不得改动 |

判断标准不是「文件不一样就能并行」，而是「两个节点对同一文件、同一张表的最终状态是否一致」：
两边各自追加独立内容，能合并；两边基于同一段旧内容各写一版，就会互相覆盖。

## 7. 验收记录

写在 [acceptance/records.md](acceptance/records.md)，一行一个功能；全量通过后再追加「v1.0 全量验收」。
