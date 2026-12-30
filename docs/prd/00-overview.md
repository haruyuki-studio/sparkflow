# 拾光 · 图片任务工作台 — 产品总览

> 版本 2.0 ｜ 基线：`docs/design/workbench.md` 与单文件原型 `prototype.html`（2026-12-28）
>
> 术语以仓库根目录 `GLOSSARY.md` 为准；设计变量、组件与对比度见 `docs/design/workbench.md`；
> 决策背景见 `docs/adr/`，本版基线由 [ADR 0015](../adr/0015-按原型重建-不保留兼容层.md) 确立。
>
> 本目录按**界面页面或一段流程**拆分，一份文件对应一个可独立验收的单元；`docs/prd/` 之外的
> 旧口径已随本基线删除，不保留兼容路径。

## 1. 产品定位

拾光是一个**个人自用**的图片素材加工工具。用户把自己收集的图片放进素材库，选一个用途，
交给图片创作 Agent 按固定流程加工成成品图与配套文案，再自己拿去用。

产品负责「从一张原图到一张可交付的成品图」。它不发现热门内容，也不替你发布。

一句话：**素材进来，任务出去，成品图与配套文案落在任务详情里。**

## 2. 四类用途

用途是任务的唯一入口。每类用途固定一组输入素材、一条四阶段执行链路与一组五项自检。

| 用途 | 标识 | 输入素材 | 产出 |
| --- | --- | --- | --- |
| 贴图合成 | `compose` | 图案源图 + 场景底图 | 把图案按透视与光影贴到场景上的成品图 |
| 白底处理 | `white` | 白底底图 | 去掉印花与杂物、保留织物肌理的纯白底成品图 |
| 四方连续 | `seamless` | 图案源图 | 可平铺的四方连续成品图，带接缝落差判定 |
| 生成场景 | `scene` | 图案源图 | 图案落在新生成场景里的成品图 |

贴图合成是最高频的一类，界面在用途卡上标「最高频」。

## 3. 五步流程

每个任务走同一条五步流程，步骤名固定写在步骤条上：

| 步 | 名称 | 页面上做什么 |
| --- | --- | --- |
| 1 | 素材与用途 | 选用途、给本次用途要的素材槽位配图 |
| 2 | 确认参数 | 比例、材质质感、输出尺寸（8K / 4K / 2K，成品长边 8192 / 4096 / 2048）、场景风格、多图统一光影 |
| 3 | 执行 | 看四阶段进度与执行日志 |
| 4 | 校验与评审 | 看五项自检结果与评审意见，决定「按建议重做」或「仍然通过」 |
| 5 | 输出与交付 | 看成品图、配套文案，下载成品图并保存 |

任务创建后流程回到任务列表与任务详情：列表看状态，详情看成品与配套文案，重做保留原记录。

## 4. 本版做什么

- 素材库：上传、搜索、按类型筛选、预览；按素材类型给主操作直接进任务向导。
- 任务：四类用途的创建、五步向导、四阶段执行、状态流转、删除。
- 成品图：读图 → 处理 → 落盘 → 自检与接缝判定（五项自检对成品图判定，不占执行阶段）；
  四方连续提供单张与 3×3 平铺两种查看。成品按档位目标像素落盘，上游单边上限 4096，
  超出上限的部分在落盘前上采样补齐：**放大只补像素、不增加细节**，不当作高清重建。
- 校验与评审：每类用途五项自检，加可开关的评审意见与「按建议重做」。
- 配套文案：商品名（两个备选）、材质名、营销文案（日常版 / 活动版）、风险提示。
- 设置：外观（三套主题）、模型网关（三类角色各一条）、Agent 绑定、通用规则、功能开关、默认参数。

## 5. 本版明确不做

- 不做 iOS / Android App，不做桌面客户端。
- 不做自动爬取、热门内容发现、批量采集。
- 不做对外发布、账号授权、平台接口对接；成品图与文案由用户自己取走。
- 不做通用可视化工作流编辑器，不做图层编辑器。
- 不做多用户、团队协作、角色权限、多租户。
- 不做素材与成品的版本历史回退；任务重做保留原记录，但不提供「回到上一版」。

## 6. 核心概念

| 概念 | 含义 |
| --- | --- |
| 素材 | 素材库里的一张原图，带类型：图案源图、场景底图、白底底图 |
| 素材类型 | 决定这张图能进哪一类用途的素材槽位，三型不混用 |
| 任务 | 一次加工：一个用途、一组素材槽位、一份参数快照、一条状态 |
| 执行 | 任务下的一次完整加工尝试；重做产生新的一次执行，旧执行保留 |
| 执行阶段 | 执行内四个顺序步骤之一，各有状态与日志 |
| 成品图 | 一次执行产出的图片，任务详情展示它 |
| 自检 | 每类用途五项自动判定，结果带「什么样算通过」的说明与未通过原因 |
| 接缝落差 | 四方连续的首末列色差与图内相邻列色差的比值，阈值 1.3 |
| 评审 | 以专业建模 / 电商视觉设计师视角给的意见，带严重度与建议方向 |
| 配套文案 | 完成任务产出的四块文案：商品名、材质名、营销文案、风险提示 |

## 7. 数据对象

命名与字段以本节为准，后续实现按 [ADR 0015](../adr/0015-按原型重建-不保留兼容层.md) 一次性建库。

各页「数据与接口」里的字段表必须与本节逐字一致；发现不一致时改各页，不改本节。

| 对象 | 关键字段 | 关系 |
| --- | --- | --- |
| `asset` | id、name、kind、file_name、storage_key、mime_type、size、created_at | `kind` ∈ `motif`（图案源图）/ `scene`（场景底图）/ `white`（白底底图） |
| `task` | id、title、purpose、status、ratio、material、output_size、scene_style、unify_light、created_at、updated_at | `purpose` ∈ `compose` / `white` / `seamless` / `scene` |
| `task_asset` | task_id、role、asset_id | 任务的素材槽位；`role` ∈ `motif` / `scene` / `white`，与 `asset.kind` 必须一致 |
| `run` | id、task_id、attempt、status、started_at、finished_at、error | 一次执行；`attempt` 从 1 递增，不复用 |
| `run_stage` | id、run_id、key、name、status、log、error、started_at、finished_at | 一次执行四条，顺序固定 |
| `artifact` | id、run_id、storage_key、mime_type、bytes、width、height、created_at | 一次执行一张成品图 |
| `check_result` | id、run_id、key、label、passed、reason | 一次执行五条自检项；在 `emit` 落盘之后对成品图判定 |
| `seam_result` | id、run_id、ratio、threshold、passed、reason | 只有四方连续产出这一条 |
| `review` | id、run_id、mode、severity、direction、body、created_at | 评审意见；`mode` 表示这一行由谁产出：`auto` = 评审模式自动生成，`manual` = 用户点「仍然通过」时记下的人工结论；`severity` ∈ `high`（高）/ `suggest`（建议）/ `pass`（通过）；`direction` ∈ 明暗 / 图案大小 / 肌理轻重 / 底色冷暖 |
| `copy_doc` | task_id、product_names、material_name、marketing_daily、marketing_promo、risk_main、risk_detail、risk_sku | 一个任务一份，`product_names` 存两个备选 |
| `gateway` | id、role、name、protocol、base_url、api_key_cipher、model_id、last_tested_at、last_test_ok、last_test_ms、last_test_reason | `role` ∈ `image` / `vision` / `copy`；密钥只存密文 |
| `agent_binding` | id、role、gateway_id、prompt、updated_at | `role` ∈ `image_creator` / `vision_reviewer` / `copy` |
| `setting` | key、value、updated_at | 通用规则七项、功能开关三项、默认参数三项 |

`task.status` 四档加失败：`draft`（草稿）、`running`（进行中）、`review`（待校验）、
`done`（已完成）、`failed`（失败）。状态只由执行结果派生，不由界面直接写。

## 8. 全局规则

1. **单用户自托管**。所有页面与接口都要登录；不做工作区维度。
2. **真实模型，不造假**。图片生成走 magpie REST，视觉理解走 magpie MCP，文案走 magpie chat；
   自动化用例用 `GENERATION_ADAPTER=mock` 的适配器，产品路径不允许 mock 兜底。
3. **状态可见**。所有异步动作在页面上能看出「在做什么、做到第几步、为什么失败」。
4. **一个强调色**。颜色与字号只来自设计变量，页面与组件不写颜色字面值（设计规范第 4 节）。
5. **删除一律二次确认，文案写清后果**。成品图与配套文案会一并移除，不可恢复。

## 9. 验收标准

| 编号 | 断言 |
| --- | --- |
| AC-00-1 | `docs/prd/` 恰有 8 篇（`00`–`07`），每篇标题与 `docs/design/workbench.md` 的页面名或流程名一致 |
| AC-00-2 | 四类用途的输入素材组合与第 2 节表格一致；给错类型素材时接口拒绝并给出可读原因 |
| AC-00-3 | 五步流程的步骤名与顺序在第 3 节、向导步骤条与任务详情三处一致 |
| AC-00-4 | `task.status` 只出现 `draft` / `running` / `review` / `done` / `failed` 五值，界面用四档状态色加失败色 |
| AC-00-5 | 页面与组件源码里没有颜色字面值，`src/components/ui/design-tokens.test.ts` 通过 |
| AC-00-6 | 各页「数据与接口」里出现的每个对象的字段名与顺序，与本文件第 7 节对应行逐字一致 |

## 10. 验证方式

```bash
git grep -n -E "docs/prd/" -- '*.md' | grep -v node_modules
pnpm check
```
