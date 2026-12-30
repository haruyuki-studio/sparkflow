# 性能基准

`scripts/perf/run.mjs` 对已部署的站点跑一轮只读测量，逐项给出实测值与是否通过；
`scripts/perf/metrics.mjs` 放阈值判定、p95、中位数与结果渲染等纯计算，单测在
`scripts/perf/metrics.test.mjs`。脚本只用 Node 22 内置能力，不新增依赖，也不需要先构建。

## 1. 指标与阈值

| 编号 | 指标 | 单位 | 阈值 | 判定 |
| --- | --- | --- | --- | --- |
| A1 | `GET /api/health` p95 | ms | ≤ 100 | le |
| A2 | `GET /api/workbench` p95 | ms | ≤ 200 | le |
| A3 | `GET /api/tasks` p95 | ms | ≤ 200 | le |
| A4 | `GET /api/assets` p95 | ms | ≤ 200 | le |
| A5 | `GET /api/tasks/:id` p95 | ms | ≤ 200 | le |
| A6 | `GET /api/tasks/:id/validation` p95 | ms | ≤ 200 | le |
| B1 | 页面 `/workbench` 加载 p95 | ms | ≤ 500 | le |
| B2 | 页面 `/tasks` 加载 p95 | ms | ≤ 500 | le |
| B3 | 页面 `/library` 加载 p95 | ms | ≤ 500 | le |
| B4 | 页面 `/settings` 加载 p95 | ms | ≤ 500 | le |
| B5 | 页面 `/copy` 加载 p95 | ms | ≤ 500 | le |
| C1 | 放大到 8K 长边（`op=upscale&edge=8192`） | s | ≤ 15 | le |
| C2 | 统一尺寸 2048×2048（`op=fit&w=2048&h=2048`） | s | ≤ 3 | le |
| C3 | 商品长图（`/api/tasks/:id/long-image`） | s | ≤ 5 | le |
| D1 | 成品图下载吞吐 | MB/s | ≥ 20 | ge |
| D2 | app pod 常驻内存 | MiB | ≤ 1536 | le |

`le` 越小越好（实测 ≤ 阈值过关），`ge` 越大越好（实测 ≥ 阈值过关）。

## 2. 口径

- **p95（A、B）**：预热 1 次后串行采样 `PERF_SAMPLES`（默认 20）次，样本升序排序后取第
  `ceil(0.95 × n)` 个（1 起算）。A1–A6、B1–B5 都带登录会话。
- **C1–C3**：各测 2 次取较小值，四舍五入到小数点后 2 位。A5/A6、C1、C2、D1 取第一个带成品图
  的任务；C3 取第一个带至少 2 张成品图的任务（`getLongImage` 要求至少 2 张）。
- **D1**：下载该成品图的原始字节数 ÷ 耗时（秒）÷ 1024²，四舍五入到 1 位小数。
- **D2**：`kubectl top pod -n <namespace> --no-headers`，取名称不以 `db-` 开头的那个 pod 的内存
  列（换算成 MiB）。`kubectl` 需读 `KUBECONFIG`（默认 `~/.kube/config`）。
- **pass / fail / skipped**：实测值不超过（或低于，按方向）阈值判 `pass`，否则 `fail`。
  HTTP 请求失败（非 2xx、被弹回登录页）记 `fail`，实测值记 `null`，原因写在结果列括号里。
  没有采集条件时（找不到带成品图的任务、长图任务不足 2 张成品图、`kubectl` 取不到数）记
  `skipped`，实测值记 `null`，不判失败，原因写在结果列括号里。
- 结果表每行五列：编号、指标、实测、阈值、结果；`skipped` 的原因写在结果列括号里。

## 3. 下降判定

同一指标需要连续看多轮趋势时，以最近 `HISTORY_WINDOW = 7` 次实测的中位数为基线：

- 本轮已是 `fail` → 直接判下降；
- 本轮 `skipped` → 不参与判定；
- 低优指标（`le`）：实测 > 中位数 × `DECLINE_RATIO`（1.5）判下降；
- 高优指标（`ge`）：实测 < 中位数 ÷ 1.5 判下降；
- 没有历史或中位数为 0 → 不判下降。

判定逻辑在 `metrics.mjs` 的 `isDecline`，单测覆盖以上各分支。

## 4. 运行方式

在仓库根目录执行：

```bash
node scripts/perf/run.mjs
```

标准输出先打印 Markdown 结果表，空一行后是机器可读块：

```
<!-- PERF-JSON
{"date":"2026-12-31","baseUrl":"https://...","metrics":[{"id":"A1","value":9,"unit":"ms","threshold":100,"op":"le","result":"pass"}, ...]}
-->
```

去掉 `<!-- PERF-JSON` 与 `-->` 标记行，剩下的那一行可直接 `JSON.parse`。

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PERF_BASE_URL` | `https://sparkflow.mkacg.com` | 被测站点地址 |
| `PERF_NAMESPACE` | `sparkflow` | D2 查 pod 的 k8s namespace |
| `PERF_SAMPLES` | `20` | A/B 类指标的采样次数（正整数） |
| `PERF_CREDENTIALS` | `~/.config/mkacg-perf/credentials.json` | 登录凭据文件路径 |
| `KUBECONFIG` | `~/.kube/config` | D2 用的 kubeconfig |

## 5. 凭据

凭据文件默认在 `~/.config/mkacg-perf/credentials.json`，是 JSON 对象，键为 `email` 与
`password`（站点的登录账号与密码）。登录走 `POST /api/auth/login`，脚本取
响应的 `Set-Cookie` 拼会话 Cookie，供后续需要登录的请求复用。

凭据文件不进仓库，权限建议 `chmod 600`。登录失败或读不到凭据文件时脚本打印原因并以退出码 1
结束，不输出结果表。
