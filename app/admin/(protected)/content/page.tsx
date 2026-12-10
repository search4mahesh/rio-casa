import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/admin-page-auth";
import { NAV, resolveTab, visibleTabs } from "@/lib/admin-nav";
import { adminHubMetadata } from "@/lib/admin-metadata";
import HubTabs from "@/components/admin/HubTabs";
import TestimonialsPanel from "@/components/admin/panels/Testimonials";
import ReviewsPanel from "@/components/admin/panels/Reviews";
import CommunicationsPanel from "@/components/admin/panels/Communications";

const HUB = NAV.find((n) => n.href === "/admin/content")!;

const PANELS: Record<string, React.ComponentType> = {
  testimonials: TestimonialsPanel,
  reviews:      ReviewsPanel,
  messages:     CommunicationsPanel,
};

export const generateMetadata = ({ searchParams }: { searchParams: { tab?: string } }) =>
  adminHubMetadata("/admin/content", searchParams.tab);

/** What guests say about the property, and what the property says to guests. */
export default async function ContentPage({ searchParams }: { searchParams: { tab?: string } }) {
  const staff = await requireStaffPage();

  const tab = resolveTab(HUB, searchParams.tab, staff.role);
  if (!tab) redirect("/admin/dashboard");
  const Panel = PANELS[tab.slug];

  return (
    <div>
      <HubTabs
        title={HUB.label}
        subtitle="Published testimonials, OTA reviews and guest messages"
        basePath={HUB.href}
        tabs={visibleTabs(HUB, staff.role)}
        active={tab.slug}
      />
      {Panel && <Panel />}
    </div>
  );
}
