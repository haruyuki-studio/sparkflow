/**
 * 设置页（docs/prd/07-settings.md「页面结构」）。
 *
 * 服务端一次取齐三块数据：网关三个位置、Agent 三个绑定、一份设置。
 * 外观与演示数据两块归后续节点，本页先只渲染与执行链路直接相关的三块。
 */
import { AgentSection } from "@/components/agents/AgentSection";
import { GatewaySection } from "@/components/gateway/GatewaySection";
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
          跑一张图需要的外部依赖都集中在这一页：网关、Agent 绑定、通用规则与默认参数。
        </p>
      </header>

      <GatewaySection initialSlots={slots} />
      <AgentSection initialAgents={agents} gateways={gateways} />
      <SettingSection initialSettings={settings} />
    </div>
  );
}
