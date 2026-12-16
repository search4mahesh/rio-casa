import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { pageMetadata } from "@/lib/page-metadata";
import { PROPERTY, telHref } from "@/lib/property";

export const generateMetadata = () => pageMetadata("cancellationPolicy", "/cancellation-policy");

/** The check-in day used in the worked example. */
const EXAMPLE_DAY = 20;

/**
 * What a cancelled direct booking gets back. The figures come from
 * `PROPERTY.cancellation`, which the payment step reads too.
 */
export default async function CancellationPolicyPage() {
  const t = await getTranslations("cancellationPolicy");
  const { fullRefundDays, partialRefundDays, partialRefundPercent } = PROPERTY.cancellation;

  const tiers = [
    { when: t("fullWhen", { fullDays: fullRefundDays }), refund: t("fullRefund") },
    {
      when: t("partialWhen", { partialDays: partialRefundDays, partialUntil: fullRefundDays - 1 }),
      refund: t("partialRefund", { percent: partialRefundPercent }),
    },
    { when: t("noneWhen", { partialDays: partialRefundDays }), refund: t("noRefund") },
    { when: t("noShowWhen"), refund: t("noRefund") },
  ];

  return (
    <div className="min-h-screen bg-earth-bg py-16">
      <div className="container-resort max-w-2xl">
        <h1 className="section-heading mb-2">{t("title")}</h1>
        <p className="font-sans text-sm text-earth-text/70 mb-10">
          {t("intro", { property: PROPERTY.name })}
        </p>

        <div className="space-y-8 font-sans text-earth-text/75 leading-relaxed">
          <Section title={t("refundTitle")}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("refundCaption")}</caption>
              <thead>
                <tr className="border-b border-primary/20 text-earth-text">
                  <th scope="col" className="py-2 pr-4 font-medium">{t("whenHeading")}</th>
                  <th scope="col" className="py-2 font-medium">{t("refundHeading")}</th>
                </tr>
              </thead>
              <tbody>
                {tiers.map((tier) => (
                  <tr key={tier.when} className="border-b border-primary/10">
                    <td className="py-3 pr-4">{tier.when}</td>
                    <td className="py-3 text-earth-text">{tier.refund}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section title={t("countingTitle")}>
            <p>
              {t("counting", {
                fullBy: EXAMPLE_DAY - fullRefundDays,
                partialBy: EXAMPLE_DAY - partialRefundDays,
                percent: partialRefundPercent,
              })}
            </p>
          </Section>

          <Section title={t("howTitle")}>
            <p>
              {t.rich("howText", {
                phone: () => (
                  <a href={telHref()} className="text-primary hover:underline">
                    {PROPERTY.phone}
                  </a>
                ),
                email: () => (
                  <a href={`mailto:${PROPERTY.email}`} className="text-primary hover:underline">
                    {PROPERTY.email}
                  </a>
                ),
              })}
            </p>
          </Section>

          <Section title={t("changeTitle")}>
            <p>{t("changeText")}</p>
          </Section>

          <Section title={t("paidTitle")}>
            <p>{t("paidText")}</p>
          </Section>

          <Section title={t("usTitle")}>
            <p>{t("usText")}</p>
          </Section>

          <Section title={t("agentsTitle")}>
            <p>{t("agentsText")}</p>
          </Section>
        </div>

        <div className="mt-12 pt-8 border-t border-primary/10">
          <Link href="/" className="btn-outline">
            {t("backHome")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="font-serif text-xl text-earth-text mb-2">{title}</h2>
      {children}
    </section>
  );
}
