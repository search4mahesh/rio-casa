import { useTranslations } from "next-intl";
import { MapPin, Clock, ExternalLink } from "lucide-react";
import { PROPERTY, mapsHref } from "@/lib/property";

const distances = [
  { from: "Pune", km: "120 km", time: "3 hrs" },
  { from: "Mumbai", km: "285 km", time: "6 hrs" },
  { from: "Nashik", km: "230 km", time: "5 hrs" },
  { from: "Kolhapur", km: "165 km", time: "4 hrs" },
];

export default function LocationSection() {
  const t = useTranslations("home");

  return (
    <section className="py-20 bg-earth-bg">
      <div className="container-resort">
        <div className="text-center mb-12">
          <p className="section-subheading mb-2">{t("locationSubtitle", { city: PROPERTY.city })}</p>
          <h2 className="section-heading">{t("locationTitle")}</h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
          {/* Map embed, over a fallback that says where the property is.
              The iframe loads lazily and can be blocked outright (privacy
              extensions, a strict network), and until then this box was an
              empty green tile. The fallback sits underneath, so it is what
              shows until the map paints over it — and what stays if it never
              does. */}
          <div className="relative rounded-sm overflow-hidden shadow-sm h-80 bg-primary-100">
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <MapPin size={28} className="text-primary" aria-hidden="true" />
              <p className="font-sans text-sm text-earth-text/80 max-w-xs">{PROPERTY.address}</p>
              <a
                href={mapsHref()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-outline text-sm py-2 px-4 inline-flex items-center gap-1.5"
              >
                {t("openInMaps")}
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </div>
            <iframe
              src={PROPERTY.mapEmbedUrl}
              allowFullScreen
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              title={t("mapTitle", { property: PROPERTY.name })}
              className="relative w-full h-full border-0"
            />
          </div>

          {/* Distance info */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <MapPin size={18} className="text-primary" />
              <p className="font-sans text-sm text-earth-text/70">
                {PROPERTY.address}
              </p>
            </div>

            {/* Directions belong in the Maps app on a phone, not in a 320px
                embed — so the link is here as well as on the fallback. */}
            <a
              href={mapsHref()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-sans text-sm text-primary underline underline-offset-4 mb-6"
            >
              {t("getDirections")}
              <ExternalLink size={14} aria-hidden="true" />
            </a>

            <div className="grid grid-cols-2 gap-4">
              {distances.map((d) => (
                <div key={d.from} className="bg-earth-white rounded-sm p-4 shadow-sm">
                  <p className="font-serif text-lg text-primary mb-1">{d.from}</p>
                  <div className="flex items-center gap-3 text-sm text-earth-text/70">
                    <span>{d.km}</span>
                    <span>·</span>
                    <div className="flex items-center gap-1">
                      <Clock size={12} />
                      <span>{d.time}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
