/**
 * 展示用的格式化（任务列表右端、卡片 meta、摘要）。
 *
 * 只在这一处格式化时间：同一条时间在列表、详情与摘要里写法必须一致，
 * 各页各写一份就会出现「12/28 21:12」与「2026-12-28 21:12」混排。
 * 只到分钟：任务列表看的是「什么时候动过」，秒没有信息量。
 *
 * 时区固定在 `Asia/Shanghai`，与 `docs/k8s.md` 的 `TZ` 约定一致：
 * 容器基础镜像不设 `TZ` 时进程默认走 UTC，跟着进程时区走会让同一份数据在
 * 本地与容器里显示成两个时间（列表右端比北京时间早 8 小时）。
 */
const DISPLAY_TIME_ZONE = "Asia/Shanghai";

const DATE_TIME = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: DISPLAY_TIME_ZONE,
});

/** 无法解析的时间不抛错：卡片上写 `—` 比整页崩掉好。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return DATE_TIME.format(date);
}
