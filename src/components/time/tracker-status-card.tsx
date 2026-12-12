"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Zap } from "lucide-react";
import { useT } from "@/lib/i18n-client";

export interface TrackerStatusSummary {
  id: string;
  projectName: string | null;
  taskTitle: string | null;
  description: string | null;
}

export function TrackerStatusCard({
  initialActiveTimer,
}: {
  initialActiveTimer: TrackerStatusSummary | null;
}) {
  const { t } = useT();
  const [activeTimer, setActiveTimer] = useState<TrackerStatusSummary | null>(initialActiveTimer);

  useEffect(() => {
    setActiveTimer(initialActiveTimer);
  }, [initialActiveTimer]);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const res = await fetch("/api/time/active", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { activeTimer?: TrackerStatusSummary | null };
        if (active) setActiveTimer(data.activeTimer ?? null);
      } catch {
        // Ignore transient polling failures
      }
    };
    window.addEventListener("cubicle:timer-changed", sync);
    return () => {
      active = false;
      window.removeEventListener("cubicle:timer-changed", sync);
    };
  }, []);

  return (
    <Card className="col-span-2 rounded-xl border bg-card shadow-none sm:col-span-1">
      <CardContent className="p-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("Status Tracker", "Tracker Status")}
          </p>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${activeTimer ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"}`} />
            <span className="text-sm font-bold text-foreground">
              {activeTimer ? (activeTimer.projectName || t("Timer Aktif", "Timer Running")) : t("Siap Digunakan", "Ready")}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {activeTimer ? (activeTimer.taskTitle || activeTimer.description || t("Melacak durasi...", "Tracking...")) : t("Mulai timer atau log manual", "Start timer or log manual")}
          </p>
        </div>
        <div className="h-9 w-9 rounded-lg bg-blue-600/10 text-blue-600 flex items-center justify-center shrink-0">
          <Zap className="h-4 w-4" />
        </div>
      </CardContent>
    </Card>
  );
}
