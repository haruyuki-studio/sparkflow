/**
 * 设置页（docs/prd/07-settings.md「页面结构」，AC-07-1）。
 *
 * 面板顺序固定为：外观 → 模型网关 → Agent 绑定 → 通用规则 / 功能开关 / 默认参数 → 演示数据。
 * 外观与演示数据不依赖数据库里的设置记录：前者只存浏览器本地，后者的删除动作在
 * `./actions.ts` 里按需触发，所以只有中间三块需要在这里取数。
 */
import { AgentSection } from "@/components/agents/AgentSection";
import { GatewaySection } from "@/components/gateway/GatewaySection";
import { AppearanceSection } from "@/components/settings/AppearanceSection";
import { DemoDataSection } from "@/components/settings/DemoDataSection";
import { SettingSection } from "@/components/settings/SettingSection";
import { PAGE_SUBTITLE_CLASS, PAGE_TITLE_CLASS } from "@/components/ui/styles";
import { listAgentBindingViews } from "@/modules/agent-binding/service";
import { listGatewaySlots } from "@/modules/gateway/service";
import { listSettings } from "@/modules/setting/service";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const slots = await listGatewaySlots();
  const gateways = slots.flatMap((slot) => (slot.gateway ? [slot.gateway] : []));
  const [agents, settings] = await Promise.all([
    listAgentBindingViews(gateways),
    listSettings(),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-10">
      <header className="space-y-1">
        <h1 className={PAGE_TITLE_CLASS}>设置</h1>
        <p className={PAGE_SUBTITLE_CLASS}>
          跑一张图需要的外部依赖都集中在这一页：外观、网关、Agent 绑定、通用规则与默认参数。
        </p>
      </header>

      <AppearanceSection />
      <GatewaySection initialSlots={slots} />
      <AgentSection initialAgents={agents} gateways={gateways} />
      <SettingSection initialSettings={settings} />
      <DemoDataSection />
    </div>
  );
}
