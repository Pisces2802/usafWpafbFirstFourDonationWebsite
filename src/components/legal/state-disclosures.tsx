import { getTranslations } from "next-intl/server";

import { stateDisclosures } from "@/config/legal";
import { cn } from "@/lib/utils";

/**
 * The charitable-solicitation notices states require, from `stateDisclosures`. Renders nothing
 * until the group adds one. The notices stay in English, as the states word them.
 */
export const StateDisclosures = async ({ className }: { className?: string }) => {
  if (stateDisclosures.length === 0) return null;
  const t = await getTranslations("Transparency");

  return (
    <section aria-labelledby="state-disclosures-heading" className={cn("text-sm", className)}>
      <h2 id="state-disclosures-heading" className="text-base font-semibold">
        {t("stateHeading")}
      </h2>
      <p className="text-muted-foreground mt-1">{t("stateLead")}</p>
      <dl className="mt-3 flex flex-col gap-3">
        {stateDisclosures.map(({ state, text }) => (
          <div key={state}>
            <dt className="font-medium">{state}</dt>
            <dd lang="en" className="text-muted-foreground">
              {text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};
