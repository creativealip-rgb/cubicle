"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useT } from "@/lib/i18n-client";
import type { CheckoutStatus } from "@/lib/billing-checkout-status";

export type QrisCheckoutData = {
  orderId: string;
  amount: number;
  amountUniq?: number;
  totalAmount?: number;
  qrisImage?: string | null;
  qrisUrl?: string | null;
  expiredAt?: string | null;
  description?: string | null;
  paymentUrl?: string | null;
};

function formatRupiah(value: number): string {
  return `Rp ${Math.round(value).toLocaleString("id-ID")}`;
}

function parseExpiryMs(expiredAt: string | null | undefined): number | null {
  if (!expiredAt) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expiredAt.trim())
    ? `${expiredAt.trim().replace(" ", "T")}+07:00`
    : expiredAt.trim();
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function QrisPaymentModal({
  data,
  onClose,
}: {
  data: QrisCheckoutData | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [status, setStatus] = useState<CheckoutStatus>("pending");
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const refreshedOnCompleteRef = useRef(false);

  const open = Boolean(data);
  const orderId = data?.orderId ?? null;
  const expiryMs = parseExpiryMs(data?.expiredAt);

  // Reset modal state when a new checkout order opens.
  useEffect(() => {
    if (!orderId) return;
    setStatus("pending");
    setCheckError(null);
    setCopiedAmount(false);
    refreshedOnCompleteRef.current = false;
    if (expiryMs !== null) {
      setRemainingMs(Math.max(0, expiryMs - Date.now()));
    } else {
      setRemainingMs(null);
    }
  }, [orderId, expiryMs]);

  // Countdown timer.
  useEffect(() => {
    if (!open || expiryMs === null || status !== "pending") return;

    const tick = () => {
      const next = Math.max(0, expiryMs - Date.now());
      setRemainingMs(next);
      if (next === 0) {
        setStatus((prev) => (prev === "pending" ? "expired" : prev));
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, expiryMs, status]);

  const checkStatus = useCallback(
    async (manual = false) => {
      if (!orderId) return;
      if (manual) setChecking(true);
      setCheckError(null);
      try {
        const res = await fetch(`/api/billing/checkout-status?orderId=${encodeURIComponent(orderId)}`, {
          method: "GET",
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (manual) {
            setCheckError(
              typeof json.error === "string"
                ? json.error
                : t("Gagal memeriksa status pembayaran.", "Failed to check payment status."),
            );
          }
          return;
        }
        const nextStatus = (json?.data?.status ?? "pending") as CheckoutStatus;
        setStatus(nextStatus);
        if (nextStatus === "completed" && !refreshedOnCompleteRef.current) {
          refreshedOnCompleteRef.current = true;
          router.refresh();
        }
      } catch {
        if (manual) {
          setCheckError(t("Koneksi gagal saat memeriksa status.", "Connection failed while checking status."));
        }
      } finally {
        if (manual) setChecking(false);
      }
    },
    [orderId, router, t],
  );

  // Auto-poll every 5 seconds while pending and open.
  useEffect(() => {
    if (!open || !orderId || status !== "pending") return;
    const id = window.setInterval(() => {
      void checkStatus(false);
    }, 5000);
    return () => window.clearInterval(id);
  }, [open, orderId, status, checkStatus]);

  if (!data) return null;

  const baseAmount = Math.round(Number(data.amount) || 0);
  const uniqueCode = Math.round(Number(data.amountUniq) || 0);
  const totalAmount = Math.round(Number(data.totalAmount) || baseAmount);
  const qrSrc = data.qrisImage || data.qrisUrl || null;

  async function handleCopyAmount() {
    try {
      await navigator.clipboard.writeText(String(totalAmount));
      setCopiedAmount(true);
      window.setTimeout(() => setCopiedAmount(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  }

  function handleDownloadQr() {
    if (!qrSrc || !data) return;
    if (qrSrc.startsWith("data:image/")) {
      const link = document.createElement("a");
      link.href = qrSrc;
      link.download = `qris-${data.orderId}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }
    window.open(qrSrc, "_blank", "noopener,noreferrer");
  }

  function handleClose() {
    if (status === "completed") {
      router.refresh();
    }
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && handleClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600">
              <QrCode className="h-4 w-4" />
            </div>
            <div className="text-left">
              <DialogTitle className="text-base">
                {t("Pembayaran QRIS", "QRIS Payment")}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {data.description || t("Scan QRIS dengan aplikasi e-wallet atau m-banking Anda.", "Scan the QRIS with your e-wallet or mobile banking app.")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {status === "completed" ? (
          <div className="space-y-4 py-2">
            <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-600" />
              <h3 className="mt-3 text-base font-semibold text-foreground">
                {t("Pembayaran Berhasil!", "Payment Completed!")}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Plan atau add-on Anda sudah aktif otomatis.",
                  "Your plan or add-on has been activated automatically.",
                )}
              </p>
              <p className="mt-2 font-mono text-xs text-muted-foreground">{data.orderId}</p>
            </div>
            <Button onClick={handleClose} className="w-full bg-emerald-600 text-white hover:bg-emerald-700">
              {t("Selesai", "Done")}
            </Button>
          </div>
        ) : status === "expired" || status === "failed" ? (
          <div className="space-y-4 py-2">
            <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-muted/40 p-6 text-center">
              {status === "failed" ? (
                <XCircle className="h-11 w-11 text-destructive" />
              ) : (
                <AlertCircle className="h-11 w-11 text-amber-600" />
              )}
              <h3 className="mt-3 text-base font-semibold text-foreground">
                {status === "failed"
                  ? t("Pembayaran Gagal", "Payment Failed")
                  : t("QRIS Kedaluwarsa", "QRIS Expired")}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Batas waktu kode QRIS ini telah habis. Silakan tutup dan buat checkout baru.",
                  "This QRIS code is no longer valid. Please close this dialog and create a new checkout.",
                )}
              </p>
              <p className="mt-2 font-mono text-xs text-muted-foreground">{data.orderId}</p>
            </div>
            <Button variant="outline" onClick={handleClose} className="w-full">
              {t("Tutup", "Close")}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="text-muted-foreground">Order ID: </span>
                <span className="font-mono font-medium text-foreground break-all">{data.orderId}</span>
              </div>
              {remainingMs !== null && (
                <Badge variant="secondary" className="shrink-0 gap-1 font-mono text-[11px]">
                  <Clock className="h-3 w-3" />
                  {formatCountdown(remainingMs)}
                </Badge>
              )}
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border bg-white p-4 shadow-2xs">
              {qrSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrSrc}
                  alt={`QRIS ${data.orderId}`}
                  className="h-60 w-60 rounded-lg object-contain"
                />
              ) : (
                <div className="flex h-48 w-full flex-col items-center justify-center gap-2 text-center text-xs text-slate-600">
                  <QrCode className="h-8 w-8 text-slate-400" />
                  <p>{t("Gambar QRIS tidak tersedia langsung.", "QRIS image is not available inline.")}</p>
                  {data.paymentUrl && (
                    <a
                      href={data.paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-blue-600 underline"
                    >
                      {t("Buka halaman pembayaran", "Open payment page")}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {t("Total Bayar (sesuai nominal tepat)", "Total to Pay (exact amount)")}
                  </p>
                  <p className="font-mono text-xl font-bold text-foreground">
                    {formatRupiah(totalAmount)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyAmount}
                  className="h-8 gap-1.5 text-xs"
                >
                  {copiedAmount ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      {t("Tersalin", "Copied")}
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      {t("Salin", "Copy")}
                    </>
                  )}
                </Button>
              </div>
              {uniqueCode > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("Rincian:", "Breakdown:")} {formatRupiah(baseAmount)} + {t("Kode unik", "Unique code")} {formatRupiah(uniqueCode)}.{" "}
                  {t(
                    "Pastikan nominal yang dibayar persis agar terverifikasi otomatis.",
                    "Ensure the exact total amount is paid for automatic verification.",
                  )}
                </p>
              )}
            </div>

            {checkError && (
              <p role="alert" className="text-xs text-destructive">
                {checkError}
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                type="button"
                onClick={() => void checkStatus(true)}
                disabled={checking}
                className="flex-1 gap-1.5 bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
              >
                {checking ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                {checking ? t("Memeriksa...", "Checking...") : t("Cek Status", "Check Status")}
              </Button>
              {qrSrc && (
                <Button type="button" variant="outline" onClick={handleDownloadQr} className="gap-1.5">
                  <Download className="h-4 w-4" />
                  {t("Unduh QRIS", "Download QRIS")}
                </Button>
              )}
            </div>

            <p className="text-center text-[11px] text-muted-foreground">
              {t(
                "Status diperiksa otomatis setiap 5 detik setelah pembayaran berhasil.",
                "Status checks automatically every 5 seconds once paid.",
              )}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
