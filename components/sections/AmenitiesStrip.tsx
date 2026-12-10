import { useTranslations } from "next-intl";
import { Waves, UtensilsCrossed, Mountain, Car, Wifi } from "lucide-react";

// What the property has first, and the one thing it does not have yet last.
// The pool used to lead the strip, so the first amenity a visitor read was one
// they could not use.
const amenities = [
  { icon: UtensilsCrossed, key: "amenityRestaurant",  comingSoon: false },
  { icon: Mountain,        key: "amenityNatureWalks", comingSoon: false },
  { icon: Car,             key: "amenityParking",     comingSoon: false },
  { icon: Wifi,            key: "amenityWifi",        comingSoon: false },
  { icon: Waves,           key: "amenityPool",        comingSoon: true  },
] as const;

export default function AmenitiesStrip() {
  const t = useTranslations("home");

  return (
    <section className="bg-primary py-8">
      <div className="container-resort">
        <div className="grid grid-cols-3 md:grid-cols-5 gap-4">
          {amenities.map(({ icon: Icon, key, comingSoon }) => (
            <div key={key} className="flex flex-col items-center gap-2">
              {comingSoon ? (
                // Only the icon is dimmed. `opacity-60` used to sit on the whole
                // tile, taking the label to 3.3:1 and the badge to 3.1:1 against
                // the green — under the 4.5:1 text needs (B-91). The badge says
                // "not yet"; the text does not have to be hard to read as well.
                <div className="relative flex flex-col items-center gap-2">
                  <Icon size={24} strokeWidth={1.5} className="text-earth-white opacity-60" />
                  <span className="font-sans text-xs tracking-wide text-center text-earth-white/90">
                    {t(key)}
                  </span>
                  <span className="absolute -top-2 -right-4 bg-accent text-white text-[9px] font-sans font-semibold px-1.5 py-0.5 rounded-full leading-tight whitespace-nowrap">
                    {t("comingSoon")}
                  </span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 text-earth-white">
                  <Icon size={24} strokeWidth={1.5} />
                  <span className="font-sans text-xs tracking-wide text-center">{t(key)}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
