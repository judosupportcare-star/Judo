export interface CustomerPlan {
  id: string;
  name: string;
  priceMinorUnits: number;
  currency: "INR";
  durationMonths: number;
  maxPlayers: number;
  penaltyCardsEnabled: boolean;
  penaltyCardsRestriction: "upgrade" | "temporary";
  billingPeriod: string;
  description: string;
  badge: string;
  features?: string[];
}

export const customerPlans: CustomerPlan[] = [
  {
    id: "monthly",
    name: "MONTHLY",
    priceMinorUnits: 8_900,
    currency: "INR",
    durationMonths: 1,
    maxPlayers: 8,
    penaltyCardsEnabled: true,
    penaltyCardsRestriction: "upgrade",
    billingPeriod: "Per month",
    description: "Flexible access for people who want to try JUDO.",
    badge: "",
  },
  {
    id: "quarterly",
    name: "QUARTERLY",
    priceMinorUnits: 19_900,
    currency: "INR",
    durationMonths: 3,
    maxPlayers: 8,
    penaltyCardsEnabled: true,
    penaltyCardsRestriction: "upgrade",
    billingPeriod: "Every 3 months",
    description: "Better value for regular players.",
    badge: "POPULAR CHOICE",
  },
  {
    id: "yearly",
    name: "YEARLY",
    priceMinorUnits: 49_900,
    currency: "INR",
    durationMonths: 12,
    maxPlayers: 8,
    penaltyCardsEnabled: true,
    penaltyCardsRestriction: "upgrade",
    billingPeriod: "Every 12 months",
    description: "Long-term access at the lowest monthly equivalent.",
    badge: "BEST VALUE",
  },
];
