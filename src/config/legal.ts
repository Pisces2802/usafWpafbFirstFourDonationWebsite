import type { MDXContent } from "mdx/types";

import type { Locale } from "@/i18n/routing";

type LegalBody = () => Promise<{ default: MDXContent }>;

export type LegalDoc = {
  titleKey: "privacy" | "donorPrivacy" | "terms";
  href: "/privacy" | "/donor-privacy" | "/terms";
  body: Record<Locale, LegalBody>;
};

/**
 * Plain-language drafts written from what the site actually does. `isDraft` shows a notice on
 * every legal page until the group has reviewed them, ideally with legal advice.
 */
export const legalConfig = {
  lastUpdated: "2026-12-19",
  isDraft: true,
} as const;

export const legalDocs = {
  privacy: {
    titleKey: "privacy",
    href: "/privacy",
    body: {
      en: () => import("../../content/legal/en/privacy.mdx"),
      es: () => import("../../content/legal/es/privacy.mdx"),
      fr: () => import("../../content/legal/fr/privacy.mdx"),
    },
  },
  donorPrivacy: {
    titleKey: "donorPrivacy",
    href: "/donor-privacy",
    body: {
      en: () => import("../../content/legal/en/donor-privacy.mdx"),
      es: () => import("../../content/legal/es/donor-privacy.mdx"),
      fr: () => import("../../content/legal/fr/donor-privacy.mdx"),
    },
  },
  terms: {
    titleKey: "terms",
    href: "/terms",
    body: {
      en: () => import("../../content/legal/en/terms.mdx"),
      es: () => import("../../content/legal/es/terms.mdx"),
      fr: () => import("../../content/legal/fr/terms.mdx"),
    },
  },
} as const satisfies Record<string, LegalDoc>;

export type StateDisclosure = {
  /** The state's name, like "Florida". */
  state: string;
  /** The notice exactly as that state's law words it, registration number included. */
  text: string;
};

/**
 * Notices some states require on every request for gifts once a charity registers there (Florida,
 * Maryland, New Jersey, New York, North Carolina, Pennsylvania, Virginia, Washington and others).
 * Each state sets the wording, in English, so it isn't translated. They show on the donate and
 * Transparency pages, and nothing shows while this is empty. Add them as the group registers,
 * copying each state's current wording from its charity regulator or from legal advice.
 */
export const stateDisclosures: readonly StateDisclosure[] = [];
