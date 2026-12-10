import BookingWizard from "@/components/booking/BookingWizard";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/page-metadata";
import { getRoomCategories } from "@/lib/room-catalogue";

export const generateMetadata = () => pageMetadata("booking", "/booking");

export default async function BookingPage({
  params,
  searchParams,
}: {
  params: { locale: string };
  // `/rooms` sends the dates the guest already chose there, so they are not
  // asked for them twice. Both are validated in the wizard before use — a
  // hand-typed `?checkIn=2026-02-30` must not become a broken date input.
  searchParams: { room?: string; checkIn?: string; checkOut?: string };
}) {
  const t = await getTranslations("booking");

  // The cheapest rate, for the wizard's first screen. Cached (see
  // lib/room-catalogue.ts), so this is not a round trip per visit — and a
  // failure costs one line of copy, never the booking form.
  let fromPrice: number | undefined;
  try {
    const categories = await getRoomCategories();
    if (categories.length > 0) fromPrice = Math.min(...categories.map((c) => c.pricePerNight));
  } catch (err) {
    console.error("[booking] Could not read room prices for the summary.", err);
  }

  return (
    <div className="min-h-screen bg-earth-bg py-16">
      {/* Razorpay script */}
      <script src="https://checkout.razorpay.com/v1/checkout.js" async />

      <div className="container-resort">
        <div className="text-center mb-12">
          <h1 className="section-heading">{t("title")}</h1>
        </div>
        <BookingWizard
          locale={params.locale}
          preselectedSlug={searchParams.room}
          initialCheckIn={searchParams.checkIn}
          initialCheckOut={searchParams.checkOut}
          fromPrice={fromPrice}
        />
      </div>
    </div>
  );
}
