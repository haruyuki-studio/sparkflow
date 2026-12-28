# 设计变量（tokens）

> 依据：`docs/design/workbench.md` §3–§6 ｜ 实现：`src/app/globals.css`
>
> - 颜色、字号、圆角、阴影、动效的字面值**只**写在 `globals.css` 里；页面与组件只用 `@theme inline`
>   映射出来的 class（`bg-panel`、`text-ink`、`border-line`、`bg-soft`、`text-accent-strong`…）。
> - 不使用 Tailwind 默认色阶（`zinc-*` / `gray-*` / `slate-*` / `red-*` / `amber-*` / `emerald-*` 等）。
> - 本文件的变量名与 `globals.css` 一一对应，`src/components/ui/design-tokens.test.ts` 会逐条比对，
>   并把第 7 节的比值重新算一遍；它还会扫 `src` 的字符串字面量，任何指向已删除档位的令牌 class
>   （例如删掉字号档后仍写 text-body-lg）都会让它失败，删除或改名令牌必须同步改掉调用方。
> - 变量名沿用本仓库既有约定；`workbench.md` 里的原型简写按同一套规则换名：
>   色板简写写作全名（`--ink-secondary`），`--r-*` 写作 `--radius-*`，静态面板阴影那档写作 --shadow-card，
>   间距的 s1–s8 写作 Tailwind 间距刻度 1–8。

## 1. 颜色

class 名由 `@theme inline` 的 `--color-<变量名>` 生成：`--color-panel` → `bg-panel` / `text-panel` /
`border-panel`。所以下表「变量」一栏既是 CSS 变量，也是 class 名的来源。

### 1.1 中性

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#f3f3f1` | `bg-bg` | 页面底色，只有 `body` 与登录页外层用它 |
| `--panel` | `#ffffff` | `bg-panel` | 面板、卡片、弹窗、输入框底 |
| `--soft` | `#ecece9` | `bg-soft` | 次级填充：悬停底、标签底、缩略图占位、进度条底 |
| `--line` | `#e5e5e1` | `border-line` | 装饰性分隔线（卡片头、列表项）、卡片边框 |
| `--line-strong` | `#cacac4` | `border-line-strong` | 空态虚线框、悬停边框、开关关闭轨道 |
| `--control-border` | `#8b8b84` | `border-control-border` | 控件边框：次按钮、输入框、搜索框、未选中 chip。承担「这是一个控件」的识别，按 ≥3:1 取值 |
| `--overlay` | `rgb(15 16 18 / 50%)` | `bg-overlay` | 弹窗遮罩 |

### 1.2 文字

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--ink` | `#17181a` | `text-ink` | 主文字与标题 |
| `--ink-secondary` | `#3f4145` | `text-ink-secondary` | 次文字：说明段、摘要、未选中导航项 |
| `--ink-tertiary` | `#63666c` | `text-ink-tertiary` | 辅助信息、meta、占位文字 |
| `--on-inverse` | `#ffffff` | `text-on-inverse` | 反白文字：主按钮、当前项、徽标 |

### 1.3 强调、焦点与语义色

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--accent` | `#d63a2c` | `text-accent` / `bg-accent` / `border-accent` | 图形与色块：进度条填充、选中边框与外环。**不做正文文字**（对 `--bg` 只有 4.20:1） |
| `--accent-strong` | `#b3261e` | `text-accent-strong` / `bg-accent-strong` | 承载文字的一档：主按钮底、链接、当前导航指示条、强调文字 |
| `--accent-deep` | `#8e1c16` | `bg-accent-deep` | 主按钮 hover / active、链接按下 |
| `--accent-soft` | `#fbeeec` | `bg-accent-soft` | 强调浅底：链接 hover 底、快捷卡图标 hover 底 |
| `--focus` | `#1a5fff` | `outline-focus` / `ring-focus` | 键盘焦点环，2px + 2px 偏移 |
| `--positive` | `#1a6b3c` | `text-positive` / `bg-positive` | 通过、已完成文字 |
| `--positive-soft` | `#e8f4ec` | `bg-positive-soft` | 通过、已完成的浅底 |
| `--warning` | `#8a5300` | `text-warning` / `bg-warning` | 待校验、未通过文字 |
| `--warning-soft` | `#fbf0dc` | `bg-warning-soft` | 提示条、未通过项的浅底 |
| `--danger` | `#b3261e` | `text-danger` / `bg-danger` | 删除、失败、破坏性操作的文字与描边 |
| `--danger-soft` | `#fbeeec` | `bg-danger-soft` | 危险操作的浅底、失败提示条 |

语义色只表达结果与风险，不做装饰；通过 / 未通过同时给出文字与图标。
危险操作只用描边按钮或文字链接（白底 + 危险色描边 / 文字），实心强调底只属于主操作。

### 1.4 状态色（四档）

状态到色板的映射只有一处：`src/components/ui/Pill.tsx`。失败（`bad`）直接用 `--danger` / `--danger-soft`，
不另设变量。

| 变量 | 值 | class | 状态 |
| --- | --- | --- | --- |
| `--status-draft` | `#4b5563` | `text-status-draft` | 草稿：尚未开始，中性灰，不抢状态色 |
| `--status-draft-soft` | `#eef0f2` | `bg-status-draft-soft` | 同上，标签底色 |
| `--status-running` | `#b3261e` | `text-status-running` | 进行中（随主题，见 1.5） |
| `--status-running-soft` | `#fbeeec` | `bg-status-running-soft` | 同上，标签底色 |
| `--status-review` | `#8a5300` | `text-status-review` | 待校验：需要人看 |
| `--status-review-soft` | `#fbf0dc` | `bg-status-review-soft` | 同上，标签底色 |
| `--status-done` | `#1a6b3c` | `text-status-done` | 已完成：可交付 |
| `--status-done-soft` | `#e8f4ec` | `bg-status-done-soft` | 同上，标签底色 |

### 1.5 主题

三套主题写在 `globals.css` 的三段选择器里。每套只替换 6 个变量：4 个强调变量与「进行中」状态色一对；
中性、文字、语义色与其余状态色不随主题变化。

| 主题 | `data-theme` | 名称 | `--accent` | `--accent-strong` | `--accent-deep` | `--accent-soft` | `--status-running` / `--status-running-soft` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 朱砂（默认） | 不写，写在 `:root` | 纸白 + 朱砂红 | `#d63a2c` | `#b3261e` | `#8e1c16` | `#fbeeec` | `#b3261e` / `#fbeeec` |
| 松墨 | `pine` | 纸白 + 松墨绿 | `#2f6b55` | `#1e5544` | `#164034` | `#e8f1ed` | `#1e5544` / `#e8f1ed` |
| 靛青 | `indigo` | 纸白 + 靛青蓝 | `#3a5fa8` | `#2a4a8a` | `#1e3566` | `#e9eef9` | `#2a4a8a` / `#e9eef9` |

- 默认主题是朱砂：`html` 上**不写** `data-theme`，切回朱砂是移除该属性，不是写 `data-theme="cinnabar"`。
- 另两套分别写在 `:root[data-theme="pine"]` 与 `:root[data-theme="indigo"]`。
- `@theme inline` 是主题能生效的前提：工具类里写的是 `var(--accent)`，属性切换后按元素重新取值。
- 切换入口在「设置 → 外观」，控件本身由设置页节点实现；本文件只提供变量。

## 2. 字号阶梯

正文 14 / 1.65；行高随字号一起定，页面**不再**写 `text-xs` / `text-sm` / `text-2xl` 这类默认值。
数字一律加 `tabular-nums`；标题由 `globals.css` 的 base 层统一 `text-wrap: balance`。

| 变量 | 字号 / 行高 | class | 用途 |
| --- | --- | --- | --- |
| `--text-display` | 25 / 1.28 | `text-display` | 页面标题（≥720） |
| `--text-title` | 22 / 1.28 | `text-title` | 页面标题（<720） |
| `--text-stat` | 19 / 1.2 | `text-stat` | 工作台四项统计数字 |
| `--text-appbar` | 19 / 1.3 | `text-appbar` | 顶栏标题（≥720） |
| `--text-heading` | 17 / 1.3 | `text-heading` | 顶栏标题（<720）、弹窗标题 |
| `--text-section` | 15.5 / 1.4 | `text-section` | 区块标题 |
| `--text-panel-title` | 15 / 1.4 | `text-panel-title` | 面板标题 |
| `--text-body` | 14 / 1.65 | `text-body` | 正文默认值 |
| `--text-label` | 13.5 / 1.4 | `text-label` | 按钮、列表主文 |
| `--text-control` | 13 / 1.4 | `text-control` | 输入框、chip、select |
| `--text-footnote` | 12 / 1.55 | `text-footnote` | 辅助说明、字段名、参数名 |
| `--text-meta` | 11.5 / 1.5 | `text-meta` | 列表 meta、状态 Pill |
| `--text-caption` | 11 / 1.4 | `text-caption` | 分组标签（eyebrow），字距 .12em |
| `--text-tag` | 10.5 / 1.4 | `text-tag` | 小标签：类型角标、严重度、参数名 |
| `--text-badge` | 10 / 1.2 | `text-badge` | 徽标、极小字 |

字族：`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
"Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif`（写在 `body` 上，页面不再重复声明）。

## 3. 间距

4px 刻度，直接用 Tailwind 间距刻度（`1` = 4px、`2` = 8px …），不另设 CSS 变量。

- 页面边距：`<720` 16；`≥720` 26 / 32；`≥1180` 34 / 48。
- 顶栏高度：`<720` 56；`≥720` 64。
- 面板内边距 16（`≥720` 20）；面板标题栏 14 / 16（`≥720` 16 / 20）。
- 区块之间 28；卡片之间 10–14；列表项之间 10；字段之间 16–18。

## 4. 圆角

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--radius-xs` | 6px | `rounded-xs` | 文字链接 hover 底、小控件 |
| `--radius-sm` | 8px | `rounded-sm` | 缩略图、小按钮、图片 |
| `--radius-md` | 10px | `rounded-md` | 按钮、输入框、搜索框、chip、导航项、统计块 |
| `--radius-lg` | 14px | `rounded-lg` | 面板、卡片、素材卡、图片框 |
| `--radius-xl` | 20px | `rounded-xl` | 弹窗 |

胶囊与圆形不设变量，直接用 `rounded-full`：Pill、类型标签、开关轨道、徽标用胶囊（20px），
图标底、勾选圆点、开关滑块用圆形。

## 5. 阴影

静态阴影只有一档（面板与卡片共用）；另有悬停浮起、弹窗、主按钮投影三档，不出现更细的分级。

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--shadow-card` | `0 1px 2px rgb(20 22 25 / 6%), 0 1px 3px rgb(20 22 25 / 4%)` | `shadow-card` | 面板与卡片的静态阴影 |
| `--shadow-lift` | `0 2px 6px rgb(20 22 25 / 7%), 0 16px 36px -18px rgb(20 22 25 / 22%)` | `shadow-lift` | 悬停浮起：快捷卡、任务行、成品卡、素材卡 |
| `--shadow-pop` | `0 28px 70px -22px rgb(15 16 18 / 42%)` | `shadow-pop` | 弹窗 |
| `--shadow-primary` | `0 6px 16px -8px color-mix(in srgb, var(--accent-strong) 62%, transparent)` | `shadow-primary` | 主按钮（跟随主题强调色） |

## 6. 动效

| 变量 | 值 | class | 用途 |
| --- | --- | --- | --- |
| `--duration-fast` | 150ms | `duration-fast` | 颜色、底色、边框 |
| `--duration-lift` | 180ms | `duration-lift` | 阴影、浮起、开关 |
| `--duration-pop` | 220ms | `duration-pop` | 弹窗进出 |
| `--duration-bar` | 300ms | `duration-bar` | 进度条宽度 |
| `--duration-pulse` | 1100ms | `duration-pulse` | 「进行中」步骤指示点的循环脉冲，全站唯一的持续动画 |
| `--default-transition-duration` | `150ms` | — | `transition-colors` 等默认时长 |
| `--default-transition-timing-function` | `cubic-bezier(0.2, 0, 0, 1)` | — | 默认缓动（规范里的缓动变量） |

`prefers-reduced-motion: reduce` 下，`globals.css` 把全部 animation / transition 降到 0.01ms。

## 7. 对比度实测

WCAG 2.x 公式计算。正文与承载文字的组合要求 ≥4.5:1，控件边框、焦点环与图形要求 ≥3:1。
下表与 `workbench.md` §5.5 一一对应，并补上三套主题的同一组组合。

| 组合 | 比值 | 判定 |
| --- | --- | --- |
| `--ink` / `--panel` | 17.77 | ✅ 正文 |
| `--ink` / `--bg` | 15.99 | ✅ 正文 |
| `--ink` / `--soft` | 15.01 | ✅ 正文 |
| `--ink-secondary` / `--panel` | 10.23 | ✅ 正文 |
| `--ink-secondary` / `--bg` | 9.20 | ✅ 正文 |
| `--ink-tertiary` / `--panel` | 5.76 | ✅ 正文 |
| `--ink-tertiary` / `--bg` | 5.18 | ✅ 正文 |
| `--ink-tertiary` / `--soft` | 4.86 | ✅ 正文 |
| `--on-inverse` / `--accent-strong` | 6.54 | ✅ 主按钮文字 |
| `--on-inverse` / `--accent-deep` | 9.02 | ✅ 主按钮 hover |
| `--accent-strong` / `--panel` | 6.54 | ✅ 链接、强调文字 |
| `--accent-strong` / `--bg` | 5.88 | ✅ 链接、强调文字 |
| `--accent-strong` / `--accent-soft` | 5.77 | ✅ 链接 hover |
| `--accent` / `--panel` | 4.67 | ✅ 图形、选中边框 |
| `--accent` / `--bg` | 4.20 | ✅ 图形（仅需 ≥3） |
| `--focus` / `--panel` | 5.09 | ✅ 焦点环 |
| `--focus` / `--bg` | 4.58 | ✅ 焦点环 |
| `--control-border` / `--panel` | 3.43 | ✅ 控件边界 |
| `--control-border` / `--bg` | 3.09 | ✅ 控件边界 |
| `--positive` / `--positive-soft` | 5.78 | ✅ 通过标签 |
| `--positive` / `--panel` | 6.54 | ✅ 通过文字 |
| `--warning` / `--warning-soft` | 5.61 | ✅ 未通过提示 |
| `--warning` / `--panel` | 6.33 | ✅ 警告文字 |
| `--danger` / `--danger-soft` | 5.77 | ✅ 危险标签 |
| `--danger` / `--panel` | 6.54 | ✅ 危险文字 |
| `--status-draft` / `--status-draft-soft` | 6.62 | ✅ 草稿 |
| `--status-running` / `--status-running-soft` | 5.77 | ✅ 进行中 |
| `--status-review` / `--status-review-soft` | 5.61 | ✅ 待校验 |
| `--status-done` / `--status-done-soft` | 5.78 | ✅ 已完成 |
| `--on-inverse` / 松墨 `--accent-strong` | 8.61 | ✅ 主按钮文字 |
| `--on-inverse` / 靛青 `--accent-strong` | 8.59 | ✅ 主按钮文字 |
| `--line` / `--panel` | 1.26 | 装饰性分隔线，不承担控件识别，不参与判定 |
| `--line-strong` / `--panel` | 1.65 | 同上（空态虚线框的边界由文案承担识别） |

主题内替换后的同一组组合（松墨 / 靛青）：

| 组合 | 松墨 | 靛青 |
| --- | --- | --- |
| `--on-inverse` / `--accent-strong` | 8.61 | 8.59 |
| `--accent-strong` / `--panel` | 8.61 | 8.59 |
| `--accent-strong` / `--bg` | 7.75 | 7.73 |
| `--accent-strong` / `--accent-soft` | 7.48 | 7.39 |
| `--accent` / `--panel` | 6.26 | 6.21 |
| `--accent` / `--bg` | 5.63 | 5.59 |
| `--on-inverse` / `--accent-deep` | 11.56 | 11.96 |
| `--status-running` / `--status-running-soft` | 7.48 | 7.39 |
