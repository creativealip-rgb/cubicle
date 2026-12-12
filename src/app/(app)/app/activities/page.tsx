import Link from "next/link";
import { sql } from "drizzle-orm";
import {
  Activity,
  ArrowLeft,
  CheckSquare2,
  FileText,
  FolderKanban,
  Layers,
  Receipt,
} from "lucide-react";
import { db } from "@/db";
import { requireAppSession } from "@/lib/app-auth";
import { getWorkspaceForCurrentUser } from "@/lib/workspace";
import { assertWorkspaceMember } from "@/lib/access";
import { createT, getCurrentLang, getLocale } from "@/lib/i18n";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PaginationLinks } from "@/components/ui/pagination-links";

const PAGE_SIZE = 50;

function formatAction(action: string): string {
  return action.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function getActivityIcon(entityType: string) {
  switch (entityType?.toLowerCase()) {
    case "invoice":
    case "payment":
      return Receipt;
    case "task":
      return CheckSquare2;
    case "project":
      return FolderKanban;
    case "proposal":
    case "contract":
      return FileText;
    default:
      return Layers;
  }
}

export default async function ActivitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const session = await requireAppSession("/app/activities");
  const workspaceId = await getWorkspaceForCurrentUser();
  await assertWorkspaceMember(db, session.user.id, workspaceId);

  const lang = await getCurrentLang();
  const t = createT(lang);
  const locale = getLocale(lang);

  const sp = await searchParams;
  const rawPage = Number.parseInt(sp.page || "1", 10);
  const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  const countRes = await db.execute(
    sql`SELECT count(*)::int as total FROM activity_logs WHERE workspace_id = ${workspaceId}`,
  );
  const total = Number((countRes.rows[0] as { total?: number } | undefined)?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;

  const rowsRes = await db.execute(
    sql`SELECT al.id, al.action, al.entity_type as "entityType", al.created_at as "createdAt", u.name as "actorName"
    FROM activity_logs al
    LEFT JOIN users u ON u.id = al.actor_id
    WHERE al.workspace_id = ${workspaceId}
    ORDER BY al.created_at DESC
    LIMIT ${PAGE_SIZE}
    OFFSET ${offset}`,
  );

  const activityRows = rowsRes.rows as Array<{
    id: string;
    action: string;
    entityType: string;
    createdAt: Date | string;
    actorName: string | null;
  }>;

  function formatEntityType(entityType: string): string {
    const normalized = entityType.replace(/_/g, " ");
    const labels: Record<string, string> = {
      time_entry: t("Log Waktu", "Time Entry"),
      prompt_generation: t("Generasi Prompt", "Prompt Generation"),
    };
    return labels[entityType.toLowerCase()] ?? normalized.replace(/\b\w/g, (c) => c.toUpperCase());
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Activity}
        title={t("Log Aktivitas", "Activity Log")}
        description={t(
          "Riwayat seluruh aktivitas workspace secara kronologis.",
          "Chronological history of workspace activity.",
        )}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/app/dashboard" className="gap-1.5">
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("Kembali ke Dashboard", "Back to Dashboard")}
            </Link>
          </Button>
        }
      />

      <Card className="rounded-2xl border border-border/80 bg-card shadow-xs">
        <CardHeader className="border-b border-border/60 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">
              {t("Semua Aktivitas", "All Activity")}
            </CardTitle>
            <span className="text-xs text-muted-foreground">
              {total} {t("entri", "entries")}
            </span>
          </div>
        </CardHeader>
        <CardContent className="p-0 divide-y divide-border/60">
          {activityRows.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {t("Belum ada riwayat aktivitas di workspace ini.", "No activity recorded yet in this workspace.")}
            </p>
          ) : (
            activityRows.map((item) => {
              const ActivityIcon = getActivityIcon(item.entityType);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/30"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <ActivityIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {formatAction(item.action)}
                      </p>
                      <p className="truncate text-xs text-muted-foreground mt-0.5">
                        <span>{formatEntityType(item.entityType)}</span>
                        {item.actorName ? ` · ${t("oleh", "by")} ${item.actorName}` : null}
                      </p>
                    </div>
                  </div>
                  <time
                    dateTime={new Date(item.createdAt).toISOString()}
                    className="shrink-0 font-mono text-xs text-muted-foreground"
                  >
                    {new Date(item.createdAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: "UTC",
                    })}
                  </time>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <PaginationLinks
        page={page}
        totalPages={totalPages}
        href={(targetPage) => `/app/activities?page=${targetPage}`}
        labels={{
          page: t("Halaman", "Page"),
          previous: t("Sebelumnya", "Previous"),
          next: t("Berikutnya", "Next"),
        }}
      />
    </div>
  );
}
