# 性能基准

`scripts/perf/run.mjs` 一条命令完成：在本机起一套临时 **mock 环境** → 造种子数据 → 采样接口与页面性能 →
打印结果表与机器可读块 → 关停并清理。不连线上站点、不读生产凭据、不调用真实网关。
`scripts/perf/metrics.mjs` 放指标清单、阈值判定、p95、中位数与结果渲染等纯计算，单测在
`scripts/perf/metrics.test.mjs`。

## 1. 指标与阈值

### 接口性能 A（带登录 Cookie）

预热 1 次后串行采样 `PERF_SAMPLES`（默认 20）次，取 p95（毫秒）。

| 编号 | 指标 | 单位 | 阈值 | 判定 |
| --- | --- | --- | --- | --- |
| A1 | `GET /api/health` p95 | ms | ≤ 100 | le |
| A2 | `GET /api/workbench` p95 | ms | ≤ 200 | le |
| A3 | `GET /api/tasks` p95 | ms | ≤ 200 | le |
| A4 | `GET /api/assets` p95 | ms | ≤ 200 | le |
| A5 | `GET /api/tasks/:id` p95（带成品图的种子任务） | ms | ≤ 200 | le |
| A6 | `GET /api/tasks/:id/validation` p95（同一任务） | ms | ≤ 200 | le |
| A7 | `GET /api/tasks/:id/runs` p95（同一任务） | ms | ≤ 200 | le |

### 页面性能 B（Playwright 无头 Chromium）

预热 1 次并等网络空闲（背景缩略图加载完）后采样 `PERF_PAGE_SAMPLES`（默认 20）次，取 p95（毫秒）；
计 `performance.getEntriesByType("navigation")[0].loadEventEnd`。
默认 20 次是为了让 p95 落在排序末尾的次大值而不是单个最大值，避免一个抖动样本把整项抬成误报。

| 编号 | 指标 | 单位 | 阈值 | 判定 |
| --- | --- | --- | --- | --- |
| B1 | 页面 `/login` 加载 p95（未登录） | ms | ≤ 1500 | le |
| B2 | 页面 `/workbench` 加载 p95 | ms | ≤ 1500 | le |
| B3 | 页面 `/tasks` 加载 p95 | ms | ≤ 1500 | le |
| B4 | 页面 `/library` 加载 p95 | ms | ≤ 1500 | le |
| B5 | 页面 `/copy` 加载 p95 | ms | ≤ 1500 | le |
| B6 | 页面 `/settings` 加载 p95 | ms | ≤ 1500 | le |
| B7 | 页面 `/tasks/:id` 加载 p95（带成品图的种子任务） | ms | ≤ 1500 | le |

### 资源 D

| 编号 | 指标 | 单位 | 阈值 | 判定 |
| --- | --- | --- | --- | --- |
| D1 | 应用进程常驻内存 RSS（`/proc/<pid>/status` 的 VmRSS） | MiB | ≤ 1536 | le |

原后处理耗时（C1–C3）、成品图下载吞吐（原 D1）、k8s pod 内存（原 D2）依赖线上真实成品图与集群，
已从本基准移除。

`le` 越小越好（实测 ≤ 阈值过关），`ge` 越大越好（实测 ≥ 阈值过关）。

## 2. 被测环境（每次运行新建、用完销毁）

- **数据库**：临时 PostgreSQL 容器 `mkacg-perf-pg-<pid>`（镜像 `postgres:17-alpine`，端口绑
  `127.0.0.1:<随机端口>`），循环在容器内通过 TCP 跑 `psql -tAc 'select 1'`，查询成功才算就绪；
  不碰生产库、不碰本地已有库。
- **迁移**：`pnpm db:deploy`，`DATABASE_URL` 指向临时库。
- **构建与应用**：`pnpm build` 后 `pnpm start --port <临时端口> -H 127.0.0.1`，应用只监听
  127.0.0.1 的临时端口。
  脚本显式传入以下环境变量（不继承外部同名值）：
  - `GENERATION_ADAPTER=mock`
  - `AUTH_SECRET=<随机值>`
  - `DATABASE_URL=<临时库>`
  - `UPLOAD_DIR=~/.cache/mkacg-perf/run-<时间戳>/`（本轮临时目录，不用 `/tmp`）
- **种子数据**（全部走 HTTP API，mock 适配器，不打印口令）：
  - 注册首个账号（脚本自己生成邮箱与口令）；
  - 上传 3 张素材（图案源图 / 场景底图 / 白底底图，来自 `scripts/perf/fixtures/`）；
  - 建 2 个任务并跑到 `review` / `done`（四方连续 4K、白底 4K），再留 1 个草稿任务，
    供列表页、详情页与接口采样用。
- **收尾**：成功或失败都关闭浏览器、结束应用进程、删除临时容器并清掉本轮临时目录；
  退出后不留 `mkacg-perf-pg-*` 容器与监听端口。

## 3. 口径

- **p95（A、B）**：样本升序排序后取第 `ceil(0.95 × n)` 个（1 起算）。A 类用注册账号的会话
  Cookie 串行请求；B1 用未登录上下文，B2–B7 用登录上下文。
- **A 类响应校验**：非 2xx 或被重定向到 `/login` 记 `fail`，实测值记 `null`。
- **B 类响应校验**：响应非 2xx、登录后被重定向到 `/login`、读不到 `loadEventEnd` 记 `fail`，
  实测值记 `null`。
- **D1**：采样结束后读应用进程树的 `/proc/<pid>/status` 的 `VmRSS`（kB）之和并换算成 MiB，
  四舍五入到整数；读不到记 `skipped`。
- **pass / fail / skipped**：实测值不超过（或低于，按方向）阈值判 `pass`，否则 `fail`。
  没有采集条件时记 `skipped`，实测值记 `null`，原因写在结果列括号里。
- 结果表每行五列：编号、指标、实测、阈值、结果；`skipped` 的原因写在结果列括号里。
- 任意一项 `fail` 不影响脚本退出码（仍为 0）；运行自身出错（环境起不来、种子数据失败、
  参数非法）打印原因并以退出码 1 结束，不输出结果表。

## 4. 下降判定

同一指标需要连续看多轮趋势时，以最近 `HISTORY_WINDOW = 7` 次实测的中位数为基线：

- 本轮已是 `fail` → 直接判下降；
- 本轮 `skipped` → 不参与判定；
- 低优指标（`le`）：实测 > 中位数 × `DECLINE_RATIO`（1.5）判下降；
- 高优指标（`ge`）：实测 < 中位数 ÷ 1.5 判下降；
- 没有历史或中位数为 0 → 不判下降。

判定逻辑在 `metrics.mjs` 的 `isDecline`，单测覆盖以上各分支。

## 5. 运行方式

依赖：Node 22、pnpm、可用的 Docker、已安装的 Playwright Chromium（`~/.cache/ms-playwright`）、
已安装的依赖（`pnpm install`）。

在仓库根目录执行：

```bash
node scripts/perf/run.mjs
```

标准输出先打印 Markdown 结果表，空一行后是机器可读块：

```
<!-- PERF-JSON
{"date":"2026-12-31","baseUrl":"http://127.0.0.1:43111","metrics":[{"id":"A1","value":9,"unit":"ms","threshold":100,"op":"le","result":"pass"}, ...]}
-->
```

去掉 `<!-- PERF-JSON` 与 `-->` 标记行，剩下的那一行可直接 `JSON.parse`；`date` 取 Asia/Shanghai
当天日期，`result` 取 `pass` | `fail` | `skipped`（`skipped` 时 `value` 为 `null`）。

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PERF_SAMPLES` | `20` | A 类指标的采样次数（正整数） |
| `PERF_PAGE_SAMPLES` | `20` | B 类指标的采样次数（正整数） |
