"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n-client";
import { QrisPaymentModal, type QrisCheckoutData } from "@/components/billing/qris-payment-modal";
import {
  getPlanPeriodLabel,
  loadStoredPeriod,
  persistPeriod,
  type BillingPeriod,
} from "@/lib/billing-pricing";

type Plan = "solo" | "team";

export function CheckoutButton({
  plan,
  children,
  showPeriodToggle = true,
  disabled = false,
}: {
  plan: Plan;
  children: React.ReactNode;
  showPeriodToggle?: boolean;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [period, setPeriod] = useState<BillingPeriod>("yearly");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrisData, setQrisData] = useState<QrisCheckoutData | null>(null);

  // Restore persisted period after hydration (defaults to yearly).
  useEffect(() => {
    setPeriod(showPeriodToggle ? loadStoredPeriod() : "yearly");
  }, [showPeriodToggle]);

  function selectPeriod(next: BillingPeriod) {
    setPeriod(next);
    persistPeriod(next);
  }

  async function checkout() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan, period }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("Gagal membuat checkout", "Failed to create checkout"));
      if (json.data?.qrisImage || json.data?.qrisUrl) {
        setQrisData(json.data as QrisCheckoutData);
      } else if (json.data?.paymentUrl) {
        window.location.href = json.data.paymentUrl;
      } else {
        throw new Error(t("Data QRIS tidak ditemukan dari server.", "QRIS data not returned from server."));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Gagal membuat checkout", "Failed to create checkout"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      {!disabled && showPeriodToggle !== false && (
        <div className="space-y-2">
          <div
            role="tablist"
            aria-label={t("Periode billing", "Billing period")}
            className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-slate-100 p-1 text-slate-600"
          >
            {(["monthly", "yearly"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={period === option}
                onClick={() => selectPeriod(option)}
                className={cn(
                  "inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-all",
                  period === option
                    ? "bg-white text-slate-950 shadow"
                    : "text-slate-500 hover:text-slate-800",
                )}
              >
                {option === "monthly" ? t("Bulanan", "Monthly") : t("Tahunan", "Yearly")}
              </button>
            ))}
          </div>
          <p className="text-center text-xs text-slate-600">
            {period === "monthly" ? (
              <>
                {getPlanPeriodLabel(plan, "monthly")}
                <span className="text-slate-400"> {t("/bulan", "/month")}</span>
              </>
            ) : (
              <>
                {getPlanPeriodLabel(plan, "yearly")}
                <span className="text-slate-400"> {t("/tahun", "/year")}</span>
              </>
            )}
          </p>
        </div>
      )}
      <Button onClick={checkout} disabled={disabled || loading} className="w-full bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:bg-slate-200 disabled:text-slate-500">
        {disabled ? t("Plan aktif", "Current plan") : loading ? t("Membuat QRIS...", "Creating QRIS...") : children}
      </Button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <QrisPaymentModal data={qrisData} onClose={() => setQrisData(null)} />
    </div>
  );
}
