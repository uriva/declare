export type PlanId = "free" | "pro";

export interface PlanSpec {
  id: PlanId;
  name: string;
  priceMonthlyUsd: number;
  maxActiveProjects: number | null;
  allowCollaborators: boolean;
  tagline: string;
  highlights: readonly string[];
}

export const DECLARE_PLANS: readonly PlanSpec[] = [
  {
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    maxActiveProjects: 1,
    allowCollaborators: false,
    tagline: "Run one declarative project with your own agent.",
    highlights: [
      "1 active project",
      "Bring any agent & subscription (CLI + SSE stream)",
      "Live Safescript widgets, Vault & hosted webhooks",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthlyUsd: 5,
    maxActiveProjects: null,
    allowCollaborators: true,
    tagline: "Cheap managed storage, SSE & webhooks for all your projects.",
    highlights: [
      "Unlimited active projects",
      "Team collaborators & shared workspaces",
      "Live Safescript widgets, Vault, webhooks & schedules",
    ],
  },
] as const;

export const normalizePlanId = (raw: string | null | undefined): PlanId => {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "pro" || clean === "starter") return "pro";
  return "free";
};

export const getPlanSpec = (planId: string | null | undefined): PlanSpec => {
  const normalized = normalizePlanId(planId);
  return DECLARE_PLANS.find((p) => p.id === normalized) ?? DECLARE_PLANS[0];
};

export const isPaidPlanId = (planId: string | null | undefined): planId is "pro" =>
  normalizePlanId(planId) === "pro";

export const isSubscriptionActiveStatus = (
  status: string | null | undefined,
): boolean => {
  const clean = (status ?? "").trim().toLowerCase();
  return clean === "active" || clean === "trialing" || clean === "past_due";
};

export const resolveEffectivePlanId = (record: {
  plan?: string | null;
  subscriptionStatus?: string | null;
}): PlanId => {
  const plan = normalizePlanId(record.plan);
  if (plan === "free") return "free";
  if (
    record.subscriptionStatus &&
    !isSubscriptionActiveStatus(record.subscriptionStatus)
  ) {
    return "free";
  }
  return plan;
};

export const isUnlimitedUserEmail = (
  email: string,
  adminEmail: string,
  unlimitedEmailsEnv?: string | null,
): boolean => {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  if (adminEmail.trim() && clean === adminEmail.trim().toLowerCase()) return true;
  if (!unlimitedEmailsEnv) return false;
  return unlimitedEmailsEnv
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(clean);
};
