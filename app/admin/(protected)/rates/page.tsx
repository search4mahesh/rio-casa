import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/admin-page-auth";
import { NAV, resolveTab, visibleTabs } from "@/lib/admin-nav";
import { adminHubMetadata } from "@/lib/admin-metadata";
import HubTabs from "@/components/admin/HubTabs";
import RatePlansPanel from "@/components/admin/panels/RatePlans";
import PromosPanel from "@/components/admin/panels/Promos";
import ChannelManagerPanel from "@/components/admin/panels/ChannelManager";

const HUB = NAV.find((n) => n.href === "/admin/rates")!;

const PANELS: Record<string, React.ComponentType> = {
  rates:   RatePlansPanel,
  promos:  PromosPanel,
  channel: ChannelManagerPanel,
};

export const generateMetadata = ({ searchParams }: { searchParams: { tab?: string } }) =>
  adminHubMetadata("/admin/rates", searchParams.tab);

/** What a room sells for, the codes that discount it, and where else it is sold. */
export default async function RatesPage({ searchParams }: { searchParams: { tab?: string } }) {
  const staff = await requireStaffPage();

  const tab = resolveTab(HUB, searchParams.tab, staff.role);
  if (!tab) redirect("/admin/dashboard");
  const Panel = PANELS[tab.slug];

  return (
    <div>
      <HubTabs
        title={HUB.label}
        subtitle="Room pricing, promo codes and OTA distribution"
        basePath={HUB.href}
        tabs={visibleTabs(HUB, staff.role)}
        active={tab.slug}
      />
      {Panel && <Panel />}
    </div>
  );
}
