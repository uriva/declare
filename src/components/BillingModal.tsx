import { useEffect, useState } from "react";
import { ArrowUpRight, Check, CreditCard, RefreshCw, X } from "lucide-react";
import type { BillingStatus } from "../types";
import { DECLARE_PLANS } from "../lib/pricing";

interface BillingModalProps {
  billing: BillingStatus | null;
  loading: boolean;
  reason?: string | null;
  onClose: () => void;
  onRefresh?: () => void;
  onCheckout: (plan: "pro") => Promise<void>;
  onOpenPortal: () => Promise<void>;
}

export const BillingModal = ({
  billing,
  loading,
  reason,
  onClose,
  onRefresh,
  onCheckout,
  onOpenPortal,
}: BillingModalProps) => {
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyPlan) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, busyPlan]);

  const handleUpgrade = async () => {
    if (busyPlan) return;
    setBusyPlan("pro");
    setError(null);
    try {
      await onCheckout("pro");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start checkout.",
      );
      setBusyPlan(null);
    }
  };

  const handlePortal = async () => {
    if (busyPlan) return;
    setBusyPlan("portal");
    setError(null);
    try {
      await onOpenPortal();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not open billing portal.",
      );
      setBusyPlan(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busyPlan) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Plan and billing"
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium tracking-tight">Plan</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Bring your own agent &amp; subscription — managed hosting only covers storage, SSE, and webhooks.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyPlan)}
            aria-label="Close"
            className="p-1.5 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {reason && (
            <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed">
              {reason}
            </p>
          )}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2 bg-neutral-50/60 dark:bg-[#0d0d0d]">
            {loading && !billing ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Loading plan…
              </p>
            ) : billing ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-neutral-950 dark:text-white">
                    {billing.planName} plan
                  </span>
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                    <span>
                      {billing.activeProjectsCount}
                      {billing.maxActiveProjects !== null
                        ? ` / ${billing.maxActiveProjects}`
                        : ""}{" "}
                      active{" "}
                      {billing.activeProjectsCount === 1 ? "project" : "projects"}
                    </span>
                    {onRefresh && (
                      <button
                        type="button"
                        onClick={onRefresh}
                        disabled={loading}
                        aria-label="Refresh plan"
                        className="p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                        />
                      </button>
                    )}
                  </div>
                </div>
                {billing.hasStripeCustomer && billing.stripeConfigured && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => void handlePortal()}
                      disabled={Boolean(busyPlan)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer disabled:opacity-40"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      {busyPlan === "portal"
                        ? "Opening billing portal…"
                        : "Manage subscription & invoices"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Could not load plan details right now.
              </p>
            )}
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DECLARE_PLANS.map((plan) => {
              const isCurrent =
                Boolean(billing) &&
                !billing?.isUnlimited &&
                billing?.plan === plan.id;
              const isPaid = plan.id === "pro";
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 ${
                    isCurrent
                      ? "border-neutral-900 dark:border-white bg-neutral-50/70 dark:bg-[#141414]"
                      : "border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-neutral-950 dark:text-white">
                        {plan.name}
                      </span>
                      <span className="text-lg font-semibold tracking-tight tabular-nums">
                        ${plan.priceMonthlyUsd}
                        <span className="text-xs font-normal text-neutral-400">
                          /mo
                        </span>
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      {plan.tagline}
                    </p>
                    <ul className="space-y-1.5 text-xs text-neutral-700 dark:text-neutral-300">
                      {plan.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-400" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    {billing?.isUnlimited ? (
                      <div className="text-center text-xs font-mono text-neutral-400 py-1.5">
                        {billing.stripeConfigured ? "Included" : "Self-hosted"}
                      </div>
                    ) : isCurrent ? (
                      <div className="text-center text-xs font-mono text-neutral-500 dark:text-neutral-400 py-1.5 border border-neutral-200 dark:border-neutral-800 rounded-full">
                        Current plan
                      </div>
                    ) : isPaid ? (
                      <button
                        type="button"
                        disabled={Boolean(busyPlan) || !billing?.stripeConfigured}
                        onClick={() => void handleUpgrade()}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer disabled:cursor-default"
                      >
                        {busyPlan === "pro"
                          ? "Redirecting…"
                          : !billing?.stripeConfigured
                            ? "Self-hosted"
                            : "Upgrade to Pro"}
                        {billing?.stripeConfigured && busyPlan !== "pro" && (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    ) : (
                      <div className="text-center text-xs font-mono text-neutral-400 py-1.5">
                        Free default
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
