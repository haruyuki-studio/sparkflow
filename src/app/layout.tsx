import type { Metadata } from "next";
import "./globals.css";

import { THEME_BOOTSTRAP_SCRIPT } from "@/components/settings/theme";

export const metadata: Metadata = {
  title: "拾光 · AI 内容工坊",
  description: "个人自用的 AI 图文内容创作工具",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // 主题属性由下面的引导脚本在浏览器里写，服务端不写：两边不一致是预期的，不要报成水合错误。
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        {/*
         * 外观主题的引导脚本：在任何内容之前同步跑一次，按浏览器里存的选择还原主题，
         * 避免先按朱砂画一帧再跳成松墨。`<html>` 上的属性由它写，服务端不写。
         */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
        {children}
      </body>
    </html>
  );
}
