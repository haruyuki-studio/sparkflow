# 架构

> 现行架构：图片任务工作台。按 [ADR 0015](adr/0015-按原型重建-不保留兼容层.md) 重建，
> 不保留旧链路的兼容层。数据模型以 `docs/prd/00-overview.md` 第 7 节为准，
> 界面以 `docs/design/workbench.md` 为准。

## 1. 全景

```mermaid
flowchart LR
  B[浏览器] --> N[Next.js App Router<br/>同仓同进程]
  N --> P[(PostgreSQL)]
  N --> D[本地磁盘 UPLOAD_DIR]
  N --> I[magpie REST<br/>gateway: image]
  N --> V[magpie MCP<br/>gateway: vision]
  N --> C[magpie chat<br/>gateway: copy]
  N --> W[进程内 worker<br/>执行四阶段]
  W --> P
  W --> D
  W --> I
  W --> V
```

一个 Node 进程同时承载页面、接口与执行 worker。没有独立的消息队列、没有独立的后台服务、
没有对象存储：图片落本地磁盘，数据库只存路径。

## 2. 模块表

| 模块 | 目录 | 职责 | 主要对象 |
| --- | --- | --- | --- |
| `asset` | `src/modules/asset/` | 素材总库：上传、类型、检索、鉴权读取 | `asset` |
| `task` | `src/modules/task/` | 任务：创建、参数快照、状态派生、详情聚合、删除 | `task`、`task_asset` |
| `pipeline` | `src/modules/pipeline/` | 执行链路：四阶段编排、阶段成败、成品落盘、执行历史 | `run`、`run_stage`、`artifact` |
| `validation` | `src/modules/validation/` | 校验与评审：五项自检、接缝落差、评审意见、重做入口 | `check_result`、`seam_result`、`review` |
| `copy` | `src/modules/copy/` | 配套文案：四块文案的生成、编辑、复制 | `copy_doc` |
| `gateway` | `src/modules/gateway/` | 模型网关：按角色取用、测试连接、失败分类 | `gateway`、`agent_binding`、`setting` |

依赖方向：`app → modules → lib`。模块之间只通过模块的 service 调用，不跨模块直接读对方表。

`app/` 只做三件事：读参数、调 service、把结果交给视图。业务规则不写在页面与 route handler 里。

## 3. 数据层

- Prisma，schema 放在 `prisma/schema/` 下按领域拆分多个 `.prisma` 文件（ADR 0001）。
- **重建只有一条 `init`，之后每次 schema 变更新增一条迁移**（ADR 0015）。新环境一次
  `prisma migrate deploy` 得到完整结构；已部署库靠同一条命令应用新增迁移补齐，不再改 `init`
  （改已应用的迁移不会重放，MKACG-1110），也没有「拆两个版本发布」的破坏性变更流程。
- 结构版本由 `/api/health` 返回，用于确认部署与迁移一致。
- 时间字段一律 `timestamptz`；主键用 `cuid`；外键显式声明删除行为。

对象关系（简化）：

```text
asset ──< task_asset >── task ──< run ──< run_stage
                          │              ├──< artifact
                          │              ├──< check_result
                          │              ├──< seam_result
                          │              └──< review
                          └── copy_doc (1:1)

gateway (role: image / vision / copy) ── agent_binding (role: image_creator / vision_reviewer / copy)
setting (key/value)
```

## 4. 关键横切点

### 响应信封

成功 `{ ok: true, data }`，失败 `{ ok: false, error: { code, message, details? } }`。
`code` 是稳定的机器可读标识，`message` 是可读中文原因，`details` 只在需要指名字段时出现。

| code | 场景 |
| --- | --- |
| `VALIDATION_FAILED` | 入参不合法（含素材类型与用途不匹配） |
| `NOT_FOUND` | 对象不存在 |
| `CONFLICT` | 状态不允许该动作（如对 `done` 任务再点通过） |
| `GATEWAY_NOT_CONFIGURED` | 该角色没有可用网关 |
| `UPSTREAM_FAILED` | 上游失败（鉴权、拒绝、超时、格式） |
| `FILE_TOO_LARGE` | 上传超过 20MB |
| `UNSUPPORTED_TYPE` | 上传类型不是 JPG / PNG |

### 网关按角色取用

`gateway.role` 三值互不兜底：执行读 `image`，评审读 `vision`，文案读 `copy`。
缺哪个角色就报 `GATEWAY_NOT_CONFIGURED` 并点名角色。密钥只落库不回显。

### 设置

设置只有一份（`setting` 表 key/value），无多用户、无按任务覆盖。
通用规则 7 个开关与功能开关 3 个的键与默认值以 `docs/prd/07-settings.md` 为准。

### 文件

- 根目录由 `UPLOAD_DIR` 指定，子目录 `assets/`（素材原图）与 `artifacts/`（成品图）。
- 数据库只存 `storage_key`，读取一律走 `/api/files/assets/[id]` 与 `/api/files/artifacts/[id]`，
  不在 `public/` 下暴露。
- 删除任务时一并删除它的成品图文件；素材文件在素材被删除时删除。

### 执行

- 进程内 worker 消费待执行的 `run`，按用途跑四阶段（`docs/prd/04-pipeline.md`）。
- 阶段是状态源，任务状态由阶段派生：任一阶段失败 → `task.status = 'failed'`；
  四阶段完成且自检未全通过 → `review`；全通过 → `review` 等用户确认，或按设置直接 `done`。
- 重做 = 新建一条 `run`，旧 `run` 与其产物保留。

### 界面源码检查

`src/` 不得出现 Tailwind 默认色阶与默认字号阶梯；颜色与字号只来自 `globals.css` 的设计变量。
由 `src/components/ui/design-tokens.test.ts` 自动检查，`pnpm test` 覆盖。

## 5. 决策索引

| ADR | 决策 | 状态 |
| --- | --- | --- |
| [0001](adr/0001-用-prisma-作为-orm.md) | 用 Prisma 作为数据库访问层 | 有效 |
| [0002](adr/0002-生成任务用单进程-worker.md) | 生成任务用单进程内 worker 执行 | 有效 |
| [0003](adr/0003-功能开关作为架构机制.md) | 功能开关作为架构机制 | 有效（具体开关条目以 `docs/prd/07-settings.md` 为准） |
| [0004](adr/0004-参考图用签名-url.md) | 参考图随请求上传为 base64 | 有效 |
| [0005](adr/0005-重试与重新生成的语义.md) | 重试与重新生成是两个不同语义 | 有效（新模型里对应「重做 = 新建一次执行」） |
| [0006](adr/0006-账号登录与工作区演进.md) | 账号登录现在做，工作区维度晚点加 | 有效 |
| [0007](adr/0007-界面重做保留骨架.md) | 界面按 Apple HIG 重做，保留现有骨架 | 有效（视觉规范以 `docs/design/workbench.md` 为准） |
| [0008](adr/0008-图生图一图对一图.md) | 图生图启用，一图对一图 | 有效 |
| [0009](adr/0009-图片从重绘改为提取.md) | 图片从重绘改为提取 | 已由 0015 取代 |
| [0010](adr/0010-提取与文案拆两段并引入素材库与版本.md) | 提取与文案拆两段 | 已由 0015 取代 |
| ADR 0011 | 三类提取与判定（文件在 `docs/adr/`，文件名含旧术语） | 已由 0015 取代 |
| [0012](adr/0012-总资源库与资源夹的相册模型.md) | 总资源库与资源夹的相册模型 | 已由 0015 取代 |
| [0013](adr/0013-几何矫正与模型提取分开.md) | 几何矫正与模型提取分开 | 已由 0015 取代 |
| ADR 0014 | 融合成平面图再派生（文件在 `docs/adr/`，文件名含旧术语） | 已由 0015 取代 |
| [0015](adr/0015-按原型重建-不保留兼容层.md) | 按原型重建，不保留兼容层 | 有效（现行；第 2.4 节末条与风险表「真实上游不可达」行已由 0016 取代） |
| [0016](adr/0016-开发与自动化验收只用-mock.md) | 开发与自动化验收只用 mock 适配器，真实外部调用由项目负责人手动验收 | 有效（现行） |

ADR 0011 与 ADR 0014 的文件名保留旧术语，文件本身在 `docs/adr/` 下，内容只作历史记录。

## 6. 扩展点

| 扩展点 | 落法 | 不改什么 |
| --- | --- | --- |
| 新增素材类型 | 加 `asset.kind` 取值 + 素材库的 chip + 向导槽位 | 不改任务与执行链路的表结构 |
| 新增用途 | 加 `task.purpose` 取值 + 四阶段子集 + 五项自检定义 | 不改 `run` / `run_stage` 结构 |
| 新增网关协议 | 在 `gateway` 模块加适配器，实现同一接口 | 不改调用方 |
| 新增主题 | 加一组强调变量到 `globals.css` | 不改语义色与状态色 |
| 新增功能开关 | 加 `setting` 键 + 设置页面板项 + 本文件与 PRD 的表格 | 不改开关判定入口 |

## 7. 明确不做

- 不做多用户、团队协作、角色权限、多租户。
- 不做对象存储与 CDN，图片只落本地磁盘。
- 不做独立的消息队列与后台服务；执行在应用进程内。
- 不做对外发布、平台授权、自动上架。
- 不做通用图层编辑器与工作流编辑器。
- 不做旧数据迁移与兼容层（ADR 0015）。
