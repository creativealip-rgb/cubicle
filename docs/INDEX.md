# Koobikel Documentation Index

Panduan singkat untuk membedakan **dokumen hidup (source of truth)** dan **arsip historis** di repo `/root/projects/cubicle`.

## Living Documentation (Source of Truth)

Baca dokumen di bagian ini sebelum mengubah atau men-deploy aplikasi:

| Dokumen | Fungsi |
|---|---|
| [`AGENTS.md`](../AGENTS.md) | Aturan kerja agent, domain produksi, guardrails deploy, dan pointer konteks |
| [`KOOBIKEL_CONTEXT.md`](../KOOBIKEL_CONTEXT.md) | Symlink ke `/root/.hermes/shared-workspace/SHARED_CONTEXT.md` (keputusan lintas-agent VPS) |
| [`README.md`](../README.md) | Gambaran fitur, arsitektur `src/`, setup lokal, dan backup DB |
| [`DEPLOY.md`](../DEPLOY.md) | Topologi produksi, canonical env, migrasi DB, blue-green deploy, rollback |
| [`CHANGELOG.md`](../CHANGELOG.md) | Ringkasan perubahan rilis kronologis |
| [`docs/operations/deployment-log.md`](operations/deployment-log.md) | Log perubahan, state container/gateway aktif, dan handoff antar-agent |
| [`docs/architecture/ADR-001-project-service-activity-time-schema.md`](architecture/ADR-001-project-service-activity-time-schema.md) | Keputusan arsitektur model Project / Service / Task / Time |
| [`docs/database/schema-baseline-2026-07.md`](database/schema-baseline-2026-07.md) | Baseline skema PostgreSQL |
| [`docs/operations/`](operations/) | Runbook operasional aktif (`database-roles.md`, `backup-recovery-observability.md`, `recovery-runbook.md`, `release-checklist.md`, `billing-cron.md`, `recurring-invoice-cron.md`, `storage-quota-reconcile-cron.md`, `dev-environment.md`, `monitoring-slo.md`) |
| [`docs/security/`](security/) | Matriks isolasi tenant & catatan audit keamanan |

## Historical / Archive Records (Bukan Runbook Saat Ini)

Direktori berikut menyimpan catatan rencana, audit, dan bukti rilis lama — **jangan** dipakai sebagai referensi prosedur runtime atau slot container saat ini:

- `docs/plans/` — Rencana implementasi historis
- `docs/audits/` & `docs/clickup-audit/` — Laporan audit titik-waktu
- `docs/operations/evidence/` — Bukti verifikasi rilis lama
- `docs/superpowers/` — Dokumen desain & spec historis
- `docs/qa-screenshots/` — Screenshot QA historis
- Root legacy docs (`HANDOVER.md`, `IMPROVEMENT_PLAN.md`, `plan-ui-improvement.md`, `ACTIVE_BOARD.md`) — Catatan fase awal sebelum koobikelisasi & klikqris

## In-App Documentation (`/app/docs`)

Dokumentasi untuk pengguna akhir ada di `src/app/(app)/app/docs/` (`getting-started`, `workspace-settings`, `invoice`, `landing-page`, dan `[slug]`).
