import { redirect } from "next/navigation";

/**
 * 根路径只做跳转：工作台是新的首页（docs/design/workbench.md §2.1）。
 * 旧的总资源库首页随资源夹链路一起删除（MKACG-1068）。
 */
export default function RootPage() {
  redirect("/workbench");
}
