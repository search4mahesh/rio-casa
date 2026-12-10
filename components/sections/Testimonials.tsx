import { useTranslations } from "next-intl";
import { Star } from "lucide-react";

/**
 * A testimonial as the home page hands it over.
 *
 * The three shown here used to be a literal in this file while 24 rows sat in
 * `testimonials` unread, and `isApproved` implied an approval workflow with no
 * panel to approve through and no page that would read an approved one (B-53).
 * Both ends exist now; this component only renders what it is given.
 */
export type TestimonialCard = {
  id: string;
  guestName: string;
  location: string | null;
  review: string;
  rating: number;
  stayDate: string | null;
};

/** How many reviews the section shows side by side. */
export const TESTIMONIALS_SHOWN = 3;

/**
 * Guest reviews, side by side.
 *
 * This was a carousel: one quote at a time in a tall band, with dots and arrows
 * as the only way to the rest. Nobody presses through a review carousel, so the
 * second and third quotes were effectively unpublished, and the band read as
 * mostly empty space. Three at once is what a visitor weighing the property
 * actually scans — and with no state left, it is a server component again.
 */
export default function Testimonials({ testimonials }: { testimonials: TestimonialCard[] }) {
  const t = useTranslations("home");

  // Nothing approved yet is a real state — `isApproved` defaults to false, so a
  // fresh property has none. An empty section reads as broken, so it stands
  // down entirely.
  if (testimonials.length === 0) return null;

  const shown = testimonials.slice(0, TESTIMONIALS_SHOWN);

  return (
    <section className="py-20 bg-primary-50/30" aria-labelledby="testimonials-heading">
      <div className="container-resort">
        <div className="text-center mb-12">
          <h2 id="testimonials-heading" className="section-heading">{t("testimonialsTitle")}</h2>
        </div>

        <ul className="grid grid-cols-1 md:grid-cols-3 gap-6" aria-label={t("testimonialsLabel")}>
          {shown.map((quote) => (
            <li key={quote.id} className="bg-earth-white rounded-sm shadow-sm p-6 md:p-8 flex flex-col">
              {/* Five drawn stars announce as nothing at all, so the rating is
                  stated once in text and the stars are decoration. */}
              <div className="flex gap-0.5 mb-4" role="img" aria-label={t("testimonialRating", { rating: quote.rating })}>
                {Array.from({ length: quote.rating }).map((_, i) => (
                  <Star key={i} size={15} className="text-accent" fill="currentColor" aria-hidden="true" />
                ))}
              </div>
              <blockquote className="font-serif text-lg text-earth-text leading-relaxed italic mb-6 flex-1">
                &ldquo;{quote.review}&rdquo;
              </blockquote>
              <div>
                <p className="font-sans font-semibold text-earth-text">{quote.guestName}</p>
                <p className="font-sans text-sm text-earth-text/70">
                  {[quote.location, quote.stayDate].filter(Boolean).join(" · ")}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
