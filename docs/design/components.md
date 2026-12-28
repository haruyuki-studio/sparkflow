# 通用组件与交互态

> 依据：`docs/design/workbench.md` §6.1 / §6.2 ｜ 色板与字号：`docs/design/tokens.md`
>
> 交互元素的外观只来自 `src/components/ui/styles.ts`（按钮、输入框、卡片链接、提示条、弹窗）
> 与 `src/components/ui/*`（面板、标签、空/加载/错误态、轻提示、二次确认）。
> 页面里**不另写**一套 hover / focus / disabled：四态在组件层一次定好。

## 0. 交互态的统一要求

| 状态 | 规格 |
| --- | --- |
| 默认 | 白底 `bg-panel`；控件边框 `border-control-border`（≥3:1）；圆角按 `--radius-*`；主文字 `text-ink` |
| hover | 底色变一档（`bg-soft`）或边框加深（`border-line-strong`）；卡片上移 1–2px 并加 `shadow-lift`；150–180ms |
| focus-visible | 2px 焦点环 + 2px 偏移，颜色 `--focus`。由 `globals.css` 的一条 `:where(button, a, input, select, textarea, summary, [tabindex]):focus-visible` 全局给出；鼠标点击不出现，键盘操作一定出现 |
| active | 按钮 `active:translate-y-px`；主按钮底色降到 `bg-accent-deep` |
| disabled | `disabled` 或 `aria-disabled="true"`；`cursor-not-allowed` + `opacity-45`；不响应点击；旁边写明为什么不可用（「先在下方素材里选一张」） |
| loading | 按钮文字换成进行中的说法并保持自身宽度（「重做中…」）；区块级用进度条或步骤列表 |
| 空 | 虚线框（`border-line-strong`）+ 白底 + `text-ink-tertiary`；不放演示数字与占位图 |
| 错误 | 写清原因与下一步，文字用 `text-danger`；不弹浏览器原生弹窗 |
| 触控目标 | 按钮与输入框 md / sm 两档在 `<720` 都撑满 44px，`≥720` 才回落到 38 / 34px；chip 与搜索框同 44px；开关的可点区域 44×44（视觉轨道仍 42×24）；底部标签项 ≥60px；列表整行可点区域 ≥44px |

## 1. Button

`buttonClass({ variant, size })`

| 变体 | 外观 | 用在哪 | 禁用态 |
| --- | --- | --- | --- |
| `primary` | 实心 `bg-accent-strong` + `text-on-inverse` + `shadow-primary`，悬停 `bg-accent-deep` | 一个视图里的唯一主动作：新建资源夹、开始创作、标记已发布、保存 | `disabled`，文案旁说明缺什么 |
| `secondary` | 白底 + `border-control-border`，悬停 `bg-soft`（边框保持 `control-border`，悬停只换底色） | 次操作：取消、编辑、测试连接、查看全部 | 同上 |
| `ghost` | 透明底 + `text-ink-secondary`，悬停 `bg-soft` + `text-ink` | 卡片角上的轻量入口（「查看全部」） | 同 `secondary` |
| `danger` | 白底 + `border-danger/35` 描边 + `text-danger`，悬停 `bg-danger-soft` | 删除确认按钮、删除资源夹 | 同上 |

只有一个 `primary`：一片区域里若出现第二个主动作，把次要的那个降为 `secondary`。
实心强调底只属于主操作，破坏性操作不做实心红按钮。

尺寸：`md` 最小高 44px（≥720 38px）配 `rounded-md`；`sm` 最小高 40px（≥720 34px）配 `rounded-sm`。
`workbench.md` §6.2 要求「r-md（sm 用 r-sm）」，两档圆角不同是有意的，不要在共用层统一成 `rounded-md`。
重量统一 `font-semibold`。

**长得像按钮的链接**（`<Link>`）用同一个 `buttonClass`，保证键盘焦点与悬停行为和按钮一致。

**禁止**：用 `outline-none` 抹掉焦点环（它会把 `--tw-outline-style` 置成 `none`，同元素上的
`focus-visible:outline-*` 会失效）；用 `cursor-pointer` 假装可点但元素不可聚焦。

## 2. 表单控件

| 控件 | class | 说明 |
| --- | --- | --- |
| 输入框 | `INPUT_CLASS` | 白底、`border-control-border`、`text-control`、`min-h-11`（≥720 `38px`）；悬停边框加深；聚焦不换边框色，只由全局焦点环标出 |
| 文本域 | `TEXTAREA_CLASS` | 同输入框，`py-2`，高度由 `rows` 决定 |
| 下拉框 | `SELECT_CLASS` | 原生 `<select>`，同输入框的高度，右侧留出浏览器箭头空间（`pr-8`） |
| 勾选框 | `CHECKBOX_CLASS` | 16px、`rounded-xs`、选中色与主按钮一致，焦点环可见 |
| 字段容器 | `FIELD_CLASS` | 标签在上、控件居中、提示在下，间距 6px |
| 字段标签 | `LABEL_CLASS` | `text-footnote`、`text-ink-secondary` |
| 字段提示 | `HINT_CLASS` | `text-caption`、`text-ink-tertiary` |

表单错误统一用 `ErrorState`（`role="alert"`）显示在后端返回的位置，**不给输入框单独造红框**：
后端错误是「提交失败」而不是「这个字段格式不对」，红框会把用户引到错误的地方。
字段格式的错误由浏览器原生的 `required` / `type` 校验负责。

## 3. Panel（面板与卡片）

`<Panel title description actions padded bodyClassName>`

- 外观固定：`rounded-lg`（14px）+ `border-line` + `bg-panel` + `shadow-card`。
- 有 `title` / `description` / `actions` 时自动带一条 `border-b border-line` 的标题栏：
  标题栏内边距 14/16（≥720 16/20），标题 `text-panel-title`，描述 `text-footnote`。
- 内容区内边距 16（≥720 20）。
- `padded={false}` 用于图片卡片（图片贴边）；`bodyClassName` 只补内容层布局。
- 列表项也用它，不再各自写 `rounded-lg border`。
- 悬停浮起的卡片（快捷卡、任务行、成品卡、素材卡）在 `shadow-card` 基础上换 `shadow-lift` 并上移 1–2px。

## 4. Pill（状态标签）

`<Pill tone="neutral | draft | running | review | done | bad">`

- 胶囊（`rounded-full`）、`text-meta`、`font-semibold`、浅底 + 深字。
- 颜色只取 `docs/design/tokens.md` 第 1.4 节的四档：`draft` 草稿、`running` 进行中、
  `review` 待校验、`done` 已完成；`bad`（失败）直接用 `--danger` / `--danger-soft`，不另设变量；
  `neutral` 用 `--soft` 底 + `text-ink-secondary`。
- 状态到色板的映射只有 `src/components/ui/Pill.tsx` 一处；页面与组件不自己挑色。
- 标签**不接受**颜色字面值或 `className` 覆盖颜色（只允许补布局类）。
- 状态不只靠颜色：同一行里必须能读到一个状态词。

### 4.1 筛选 chip（可点）

`chipClass(pressed)`——素材库头部的类型筛选按钮，`aria-pressed` 表示是否选中。

- 形状 `rounded-full`、`text-footnote`、`font-semibold`、`min-h-10`：比 `Pill` 高，因为它是可点控件（触控目标）。
- 选中：`bg-accent-strong` + `text-on-inverse` + `border-accent-strong`；未选中：`bg-panel` + `text-ink-secondary`，
  悬停换 `border-ink-tertiary` + `text-ink`。
- 与 `Pill` 的分工：`Pill` 只读展示状态，`chipClass` 是可点筛选；两者都不接受颜色字面值。
- 选中态必须同时体现在 `aria-pressed` 上，不能只靠颜色区分。

## 5. Dialog（弹窗）与二次确认

统一用共用组件 `Dialog`（`src/components/ui/Dialog.tsx`）：传 `title`、`width`、`onClose` 与内容，
遮罩、面板、标题、`aria-labelledby`、焦点与 Escape 都由它一层管；调用方不再各写一份外壳。

| 用途 | 用法 | 说明 |
| --- | --- | --- |
| 二次确认（删除任务、按建议重做、重置演示数据） | `<Dialog title width="md" onClose>` + 说明 + 取消/确认 | 危险操作的确认按钮用 `danger` |
| 业务弹窗（素材详情、上传素材、网关配置、继续配置） | `<Dialog title width onClose>` | 宽度从 `md` / `lg` / `xl` / `2xl` 里按内容选一档：素材详情 `lg`、上传与二次确认 `md`、网关 `xl`；标题用 `DIALOG_TITLE_CLASS`（`text-heading`） |

`Dialog` 固定做到这几件事（`workbench.md` §9.3 键盘）：

- `role="dialog"` + `aria-modal="true"` + `aria-labelledby` 指向标题 `h2` 的 id，不再另写 `aria-label`；
- 打开时焦点落**第一个主按钮**：调用方在主按钮上加 `data-dialog-primary`，没有主按钮就落第一个可聚焦控件；
- `Tab` / `Shift+Tab` 在面板里循环，`Escape` 关闭，点遮罩也关闭；
- 关闭后焦点回到打开它的那个元素（触发按钮），不回到页面顶部。

- 遮罩 `bg-overlay`；面板 `rounded-xl`（20px）+ `bg-panel` + `shadow-pop`，不出现第二种阴影。
- **基类不得声明调用方要覆盖的属性**：Tailwind 的同组工具类（例如都是 `max-width`）谁生效取决于
  生成样式表里的先后，不看类名书写先后。所以 `dialogClass` 把宽度做成必选档位，调用方不能再追加
  第二个 `max-w-*`；同一原则适用于 `noticeClass`（内边距固定为基类那一档，调用方只补排版类）。
- 取消按钮一律 `secondary`；确认按钮按语义取 `primary` 或 `danger`，不使用实心红底。
- 危险操作必须在标题或说明里写清「不可恢复」或「会产生新任务」。
- 弹窗打开时会话不变：提交中把按钮 `disabled` 并把文案换成进行中的说法；失败在弹窗内用
  `ErrorState` 展示，不关窗。

## 6. 提示条与轻提示

| 形态 | 调用 | 语义 | 何时用 |
| --- | --- | --- | --- |
| 行内提示条 | `noticeClass("positive" \| "warning" \| "danger")` | 正向 / 警告 / 危险 | 结果页的水印提示、文案阶段失败摘要、快照变更提示、删除确认区 |
| 错误块 | `<ErrorState message action />` | 危险（`role="alert"`） | 接口失败、表单提交失败 |
| 轻提示 | `useToast().show(message, tone)`（`Toast`） | `info` / `success` / `danger` | 操作成功后的全局反馈（已保存、已标记发布） |

`Toast` 位于视口底部居中（`bottom-6`），白底 + `border-line`、`rounded-md`、`text-body`、`shadow-card`，
色调各带自己的边线与文字色：`info` = `bg-panel` + `text-ink`，`success` = `bg-positive-soft` +
`text-positive`，`danger` = `bg-danger-soft` + `text-danger`。默认 4s 自动消失
（`TOAST_DURATION_MS`）；带 `action`（撤销）时停留 5s（`TOAST_ACTION_DURATION_MS`），
这就是撤销窗口，真正的动作在 `onExpire` 里提交。容器 `role="status" aria-live="polite"`，
没有提示时容器不渲染，页面上不常驻空的 `role="status"`。

`workbench.md` §6.2 的原型是深底 `#1b1c1e` 白字、2.4s，与当前实现不同：本节点只落地令牌与三套主题，
Toast 的形态与时长没有改动，差异不在本节点处理。

文案只显示后端 `error.message` 或模块常量里的句子，不拼状态码、不贴上游原始回包。

## 7. 空态 / 加载 / 错误

| 组件 | 要求 |
| --- | --- |
| `EmptyState` | 虚线框（`border-line-strong`）+ 白底 + `text-ink-tertiary`；一句说明「现在没有什么」；可选一句引导与一个动作；不得放演示数字或占位图片 |
| `LoadingState` | `role="status"`；只在「这块还没有可显示数据」时出现，不盖在已有内容上 |
| `ErrorState` | `role="alert"`；只显示后端 `error.message`；需要重试时用 `action` 传入按钮 |

## 8. 导航、页签与列表行

- **桌面侧栏导航**（`AppNav`，≥720px）：图标 + 文字，每项圆角 `rounded-md`；当前项
  `bg-accent-strong` + `text-on-inverse`；非当前项 `text-ink-secondary`，悬停 `bg-soft` + `text-ink`；
  计数徽标用 `Pill` 的 `neutral`。
- **移动端底部标签栏**（`MobileTabBar`，<720px）：顶层导航落在底部，每项图标 + 文字 + 计数徽标，
  `flex-1` 平分宽度、`min-h-14`（56px，触控目标 ≥44px）；当前项 `text-accent-strong` + 顶部 2px
  指示条 + `aria-current="page"`；<720px 不显示侧栏，设置与退出登录在移动端顶栏。
- **页签**（资源夹详情的三个页签）：选中项底部 2px `border-accent` + `text-ink` 加粗；未选中
  `text-ink-secondary`，悬停升到 `text-ink`。
- **整块可点的卡片链接**：`CARD_LINK_CLASS`（带内边距与悬停底色）；图片卡这类外层带
  `overflow-hidden` 的整块链接加 `focus-visible:outline-offset-0`，把焦点环收进内部，避免被裁掉。
- **普通文字链接**：`TEXT_LINK_CLASS`，下划线常驻、`text-ink-secondary`，悬停升到 `text-ink`；
  强调链接用 `text-accent-strong`。

## 9. 标题与数字

| 位置 | 字号 |
| --- | --- |
| 页面主标题（h1） | `text-display`（≥720）/ `text-title`（<720），semibold |
| 页面副标题 | `text-body`，`text-ink-secondary` |
| 区块标题（h2） | `text-section`，semibold |
| 面板标题 / 卡片标题（h2/h3/h4） | `text-panel-title`，semibold |
| 弹窗标题 | `text-heading`，semibold |
| 统计数字 | `text-stat` + `tabular-nums` |

标题由 `globals.css` 的 base 层统一 `text-wrap: balance`，组件里不再重复声明。

## 10. 明确禁止

- 写颜色字面值（`#……`、`rgb(...)`）或 Tailwind 默认色阶（`zinc-*`、`gray-*`、`red-*`、`amber-*`、
  `emerald-*`），颜色一律走 `docs/design/tokens.md` 的变量与对应 class。
- 写默认字号阶梯（`text-xs` / `text-sm` / `text-base` / `text-lg` / `text-2xl`），
  一律用 `docs/design/tokens.md` 第 2 节的 15 档。
- 使用 `shadow-sm` / `shadow-md` / `shadow-lg` / `shadow-xl`；静态阴影只有 `shadow-card` 一档，
  另有 `shadow-lift`、`shadow-pop`、`shadow-primary` 三个明确用途。
- 引入组件库或图标库；图标继续是内联 SVG。
- 为单个页面新造一套按钮 / 输入框 / 卡片外观；缺能力时先补 `styles.ts` 与本文档。
