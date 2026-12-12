"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams, usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { UnifiedPublishView } from "@/components/public/unified-publish-view";
import { SendProposalButton } from "@/components/proposals/send-proposal-button";
import { SendContractButton } from "@/components/contracts/send-contract-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  buildContractStarterBlocks,
  buildDocumentMediaBlock,
  buildProposalStarterBlocks,
  buildMarketingProposalBlocks,
  buildBrandDesignProposalBlocks,
  buildNdaContractBlocks,
  buildRetainerContractBlocks,
  isSafeImageBlock,
  allowedDocumentBlockTypes,
  type DocumentBlock,
  type DocumentTableRow,
} from "@/lib/document-blocks";
import { uploadOneFile, MAX_UPLOAD_BYTES } from "@/lib/files-upload";
import { listContractTemplates } from "@/lib/actions/contract-templates";
import { listProposalTemplates } from "@/lib/actions/proposal-templates";
import { getCurrentUserPlanForPortal } from "@/lib/actions/clients";
import { translateDocumentContent } from "@/lib/actions/document-translation";
import { useT } from "@/lib/i18n-client";
import { useHistoryState } from "@/lib/use-history-state";
import { resolveBuilderShortcut } from "@/lib/builder-shortcuts";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { renderDocumentBlockHtml } from "@/lib/document-block-renderer";
import type { DocumentPlaceholderValues } from "@/lib/document-placeholders";
import { getFontFamily } from "@/lib/builder-fonts";
import { FloatingContextToolbar } from "@/components/site/canvas/floating-context-toolbar";
import { PublicDocumentHeader } from "@/components/public/public-document-header";
import { cn } from "@/lib/utils";
import {
  AlignCenter,
  AlignLeft,
  AlertTriangle,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle,
  Coins,
  Copy,
  Eye,
  FileText,
  GripVertical,
  Heading,
  Image as ImageIcon,
  Languages,
  LayoutTemplate,
  List,
  Loader2,
  Minus,
  Monitor,
  MoreHorizontal,
  Paperclip,
  Plus,
  Redo2,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Tablet,
  Table as TableIcon,
  Trash2,
  Type,
  Undo2,
  Users,
  X,
} from "lucide-react";

type LineItem = { description: string; quantity: number; unitPrice: number };

export type ClientOption = {
  id: string;
  name: string;
  email?: string | null;
  companyName?: string | null;
};

type Props = {
  kind: "proposal" | "contract";
  workspaceId: string;
  workspaceName?: string | null;
  workspaceLogoUrl?: string | null;
  initialBlocks: DocumentBlock[];
  initialRevision?: number;
  backHref?: string;
  placeholderValues?: DocumentPlaceholderValues;
  saveBlocks: (blocks: DocumentBlock[], revision: number) => Promise<unknown>;
  onUpdateMeta?: (meta: Record<string, unknown>) => Promise<unknown>;
  clientsList?: ClientOption[];
  documentMeta?: {
    id?: string;
    clientId?: string | null;
    slug?: string | null;
    title: string;
    clientName: string | null;
    clientEmail: string | null;
    companyName?: string | null;
    validUntil: Date | string | null;
    contractNumber: string | null;
    status?: string;
  };
  proposalMeta?: {
    id?: string;
    clientId?: string | null;
    slug?: string | null;
    title: string;
    clientName: string | null;
    clientEmail: string | null;
    companyName?: string | null;
    validUntil: Date | string | null;
    status: string;
    downPaymentPercent?: number;
    taxRate?: number;
    currency?: string;
    lineItems?: LineItem[];
  };
};

type AddableBlock = "heading" | "text" | "placeholder" | "list" | "divider" | "table" | "image" | "attachment" | "signature" | "logo";

type TFunc = (id: string, en: string) => string;

const proposalTokens = [
  "{{client_name}}",
  "{{client_email}}",
  "{{company_name}}",
  "{{workspace_name}}",
  "{{proposal_number}}",
  "{{valid_until}}",
  "{{today}}",
  "{{total_amount}}",
  "{{down_payment}}",
  "{{subtotal}}",
  "{{tax}}",
];

const contractTokens = [
  "{{client_name}}",
  "{{client_email}}",
  "{{company_name}}",
  "{{workspace_name}}",
  "{{workspace_address}}",
  "{{contract_number}}",
  "{{contract_date}}",
  "{{valid_until}}",
  "{{today}}",
];

function TableBlockEditor({
  block,
  t,
  onChange,
  taxRate = 0,
  downPaymentPercent = 0,
}: {
  block: DocumentBlock;
  t: TFunc;
  onChange: (rows: DocumentTableRow[]) => void;
  taxRate?: number;
  downPaymentPercent?: number;
}) {
  const raw = block.rows ?? [];
  const rows: DocumentTableRow[] = raw.length ? raw : [["Item Description", "Qty", "Price"], ["Core Deliverables", "1", "0"]];
  const colCount = Math.max(1, ...rows.map((r) => r.length));

  // Determine if this is a pricing/fee breakdown table (header contains Qty/Price/Harga)
  const isPricingTable =
    rows[0]?.some((cell) => /qty|price|harga|biaya|rate|amount|nominal/i.test(cell)) ||
    (rows[0]?.length === 3 && /qty/i.test(rows[0][1] || ""));

  // Calculate live financial summary from rows if it's a pricing table
  let subtotal = 0;
  if (isPricingTable && rows.length > 1) {
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (row.length >= 3) {
        const qty = parseFloat(row[1]?.replace(/[^0-9.-]+/g, "")) || 0;
        const price = parseFloat(row[2]?.replace(/[^0-9.-]+/g, "")) || 0;
        subtotal += qty * price;
      }
    }
  }
  const tax = subtotal * ((Number(taxRate) || 0) / 100);
  const total = subtotal + tax;
  const dpAmount = total * ((Number(downPaymentPercent) || 0) / 100);

  function setCell(ri: number, ci: number, value: string) {
    onChange(rows.map((row, i) => row.map((cell, j) => (i === ri && j === ci ? value : cell))));
  }
  function addRow() {
    onChange([...rows, Array(colCount).fill("")]);
  }
  function addColumn() {
    onChange(rows.map((row) => [...row, ""]));
  }
  function removeRow(ri: number) {
    if (rows.length <= 1) return;
    onChange(rows.filter((_, i) => i !== ri));
  }
  function removeColumn(ci: number) {
    if (colCount <= 1) return;
    onChange(rows.map((row) => row.filter((_, j) => j !== ci)));
  }

  return (
    <div className="space-y-2.5">
      <div className="overflow-x-auto rounded-xl border border-border/80 bg-background/60 p-1 shadow-2xs">
        <table className="w-full border-collapse text-xs sm:text-sm">
          <thead>
            {rows.length > 0 && (
              <tr className="bg-muted/40 font-semibold text-foreground border-b border-border/60">
                <th className="w-7 p-1 text-center font-normal text-muted-foreground">#</th>
                {rows[0].map((cell, ci) => (
                  <th key={ci} className="p-1 text-left font-semibold">
                    <div className="flex items-center gap-1">
                      <input
                        value={cell}
                        onChange={(e) => setCell(0, ci, e.target.value)}
                        className="w-full font-bold bg-transparent px-2 py-1 outline-none focus:bg-background focus:ring-1 focus:ring-primary/40 rounded"
                        placeholder={t(`Kolom ${ci + 1}`, `Column ${ci + 1}`)}
                      />
                      {colCount > 1 && (
                        <button
                          type="button"
                          onClick={() => removeColumn(ci)}
                          className="text-muted-foreground hover:text-destructive text-xs px-1"
                          title={t("Hapus kolom", "Delete column")}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {rows.slice(1).map((row, index) => {
              const ri = index + 1;
              return (
                <tr key={ri} className="border-b border-border/40 hover:bg-muted/10 transition-colors">
                  <td className="w-7 p-1 text-center align-middle">
                    <button
                      type="button"
                      onClick={() => removeRow(ri)}
                      disabled={rows.length <= 2}
                      className="text-muted-foreground/60 hover:text-destructive disabled:opacity-20 font-bold"
                      title={t("Hapus baris", "Remove row")}
                    >
                      ×
                    </button>
                  </td>
                  {row.map((cell, ci) => (
                    <td key={ci} className="p-1">
                      <input
                        value={cell}
                        onChange={(e) => setCell(ri, ci, e.target.value)}
                        className="w-full bg-transparent px-2 py-1 outline-none focus:bg-background focus:ring-1 focus:ring-primary/40 rounded font-normal"
                        placeholder={ci === 0 ? t("Deskripsi item...", "Item description...") : ci === 1 ? "1" : "0"}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Action Bar Below Table */}
        <div className="flex items-center justify-between p-1.5 bg-muted/20 border-t border-border/50 text-xs mt-0.5">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={addRow}
              className="h-6 px-2 text-[11px] font-semibold text-primary hover:text-primary hover:bg-primary/10 gap-1"
            >
              <Plus className="h-3 w-3" />
              <span>{t("Tambah Baris", "Add Row")}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={addColumn}
              className="h-6 px-2 text-[11px] font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/40 gap-1"
            >
              <Plus className="h-3 w-3" />
              <span>{t("Tambah Kolom", "Add Column")}</span>
            </Button>
          </div>

          {isPricingTable && subtotal > 0 && (
            <span className="text-[11px] font-medium text-muted-foreground pr-2">
              Subtotal: <strong className="text-foreground font-mono">{subtotal.toLocaleString("id-ID")}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Embedded Live Financial Summary Box if it's a pricing table */}
      {isPricingTable && (
        <div className="p-3.5 rounded-xl border border-primary/20 bg-primary/[0.02] space-y-1.5 text-xs">
          <div className="flex justify-between text-muted-foreground">
            <span>{t("Subtotal", "Subtotal")}</span>
            <span className="font-mono font-medium">{subtotal.toLocaleString("id-ID")}</span>
          </div>
          {taxRate > 0 && (
            <div className="flex justify-between text-muted-foreground">
              <span>{t(`Pajak (${taxRate}%)`, `Tax (${taxRate}%)`)}</span>
              <span className="font-mono font-medium">{tax.toLocaleString("id-ID")}</span>
            </div>
          )}
          <div className="flex justify-between text-sm font-bold text-foreground border-t border-border/60 pt-1.5">
            <span>{t("Total Investasi", "Total Investment")}</span>
            <span className="font-mono text-primary font-bold">{total.toLocaleString("id-ID")}</span>
          </div>
          {downPaymentPercent > 0 && (
            <div className="flex justify-between text-xs text-muted-foreground pt-0.5">
              <span>{t(`Down Payment (${downPaymentPercent}%)`, `Down Payment (${downPaymentPercent}%)`)}</span>
              <span className="font-mono font-bold text-foreground">{dpAmount.toLocaleString("id-ID")}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function DocumentBlockEditor({
  kind,
  workspaceId,
  workspaceName,
  workspaceLogoUrl,
  initialBlocks,
  initialRevision = 1,
  backHref,
  placeholderValues = {},
  saveBlocks,
  onUpdateMeta,
  clientsList = [],
  documentMeta,
  proposalMeta,
}: Props) {
  const {
    state: blocks,
    set: setBlocks,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useHistoryState<DocumentBlock[]>(initialBlocks, 50);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();
  useUnsavedChanges(dirty || saving);

  // Workflow Tabs: BUILD (Canvas) | SETTINGS (Document Metadata & Pricing) | PUBLISH (Share / Send)
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const urlTab = searchParams.get("tab");
  const urlPreview = searchParams.get("preview");
  const urlDevice = searchParams.get("device") as "desktop" | "tablet" | "mobile" | null;
  const initialActiveTab = urlTab === "settings" || urlTab === "publish" ? urlTab : "build";
  const [activeTab, setActiveTabState] = useState<"build" | "settings" | "publish">(initialActiveTab);

  const blocksRef = useRef<DocumentBlock[]>(blocks);
  const dirtyRef = useRef<boolean>(dirty);
  useEffect(() => {
    blocksRef.current = blocks;
    dirtyRef.current = dirty;
  }, [blocks, dirty]);

  const setActiveTab = useCallback(
    (tab: "build" | "settings" | "publish") => {
      setActiveTabState(tab);
      const params = new URLSearchParams(window.location.search);
      if (tab === "build") {
        params.delete("tab");
      } else {
        params.set("tab", tab);
      }
      const newUrl = `${pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState(null, "", newUrl);
    },
    [pathname]
  );
  const [livePreviewMode, setLivePreviewModeState] = useState(urlPreview === "1" || urlPreview === "true");

  const setLivePreviewMode = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      setLivePreviewModeState((prev) => {
        const next = typeof val === "function" ? val(prev) : val;
        const params = new URLSearchParams(window.location.search);
        if (next) {
          params.set("preview", "1");
        } else {
          params.delete("preview");
        }
        const newUrl = `${pathname}${params.toString() ? `?${params.toString()}` : ""}`;
        window.history.replaceState(null, "", newUrl);
        return next;
      });
    },
    [pathname]
  );

  // Form Settings State (Live editable metadata & financial rules)
  const [metaState, setMetaState] = useState({
    title: proposalMeta?.title || documentMeta?.title || "",
    clientId: proposalMeta?.clientId || documentMeta?.clientId || "",
    clientName: proposalMeta?.clientName || documentMeta?.clientName || "",
    clientEmail: proposalMeta?.clientEmail || documentMeta?.clientEmail || "",
    companyName: proposalMeta?.companyName || documentMeta?.companyName || "",
    contractNumber: documentMeta?.contractNumber || "",
    validUntil: proposalMeta?.validUntil
      ? new Date(proposalMeta.validUntil).toISOString().split("T")[0]
      : documentMeta?.validUntil
      ? new Date(documentMeta.validUntil).toISOString().split("T")[0]
      : "",
    taxRate: Number.isFinite(Number(proposalMeta?.taxRate)) ? Number(proposalMeta?.taxRate) : 0,
    downPaymentPercent: Number.isFinite(Number(proposalMeta?.downPaymentPercent)) ? Number(proposalMeta?.downPaymentPercent) : 0,
    lineItems: proposalMeta?.lineItems?.length
      ? proposalMeta.lineItems
      : [{ description: "Services Deliverable", quantity: 1, unitPrice: 0 }],
  });
  const [savingMeta, setSavingMeta] = useState(false);
  const [isPaidPlan, setIsPaidPlan] = useState<boolean>(true);
  const [customSlug, setCustomSlug] = useState(
    proposalMeta?.slug || documentMeta?.slug || ""
  );
  // Document status only moves through the send flow; optimistic local state keeps
  // the PUBLISH tab truthful without a refresh.
  const [docStatus, setDocStatus] = useState<string>(
    proposalMeta?.status || documentMeta?.status || "draft"
  );
  const documentLocked = ["signed", "declined"].includes(docStatus);
  // The custom-slug box is disabled (and hidden behind an upgrade CTA) on a free
  // plan, yet the settings form used to submit `slug: null` on every save. That
  // silently destroyed the server-generated share slug, so the public link the
  // PUBLISH tab advertises started 404-ing. Only send the field when the user
  // actually changed it.
  const loadedSlug = proposalMeta?.slug || documentMeta?.slug || "";

  useEffect(() => {
    getCurrentUserPlanForPortal().then((res) => {
      setIsPaidPlan(res.isPaid);
    }).catch(() => {});
  }, []);

  // Left & Right Panels (Accordion-exclusive behavior)
  const [elementsOpen, setElementsOpen] = useState(true);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [elementSearch, setElementSearch] = useState("");
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(initialBlocks[0]?.id ?? null);
  const [device, setDeviceState] = useState<"desktop" | "tablet" | "mobile">(urlDevice || "desktop");
  const [activeLeftTab, setActiveLeftTab] = useState<"elements" | "structure">("elements");

  const setDevice = useCallback(
    (d: "desktop" | "tablet" | "mobile") => {
      setDeviceState(d);
      const params = new URLSearchParams(window.location.search);
      if (d === "desktop") {
        params.delete("device");
      } else {
        params.set("device", d);
      }
      const newUrl = `${pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState(null, "", newUrl);
    },
    [pathname]
  );

  // History Stack
  const [_history, _setHistory] = useState<DocumentBlock[][]>([initialBlocks]);
  const [_historyIndex, _setHistoryIndex] = useState(0);
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);

  // Upload & UI Modals
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [showTemplateConfirm, setShowTemplateConfirm] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [selectedTemplateBlocks, setSelectedTemplateBlocks] = useState<DocumentBlock[] | null>(null);
  const [savedTemplates, setSavedTemplates] = useState<{ id: string; name: string; contentBlocks?: unknown; body?: string | null }[]>([]);
  const [_loadingTemplates, setLoadingTemplates] = useState(false);
  const [_qrModalOpen, _setQrModalOpen] = useState(false);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revision = useRef(initialRevision);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const canvasScrollRef = useRef<HTMLElement>(null);
  const blockRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const { lang, t } = useT();

  const [customOrigin, setCustomOrigin] = useState("");
  useEffect(() => {
    if (typeof window !== "undefined") {
      setCustomOrigin(window.location.origin);
    }
  }, []);

  const docTitle = metaState.title || (kind === "proposal" ? "Proposal" : "Contract");
  const isDraftDoc = docStatus === "draft";
  const effectiveDocId =
    customSlug.trim() ||
    proposalMeta?.slug ||
    documentMeta?.slug ||
    proposalMeta?.id ||
    documentMeta?.id ||
    "";
  const baseUrl = customOrigin || "https://app.koobikel.com";
  const sharePath = kind === "proposal" ? `/proposal/${effectiveDocId}` : `/contract/${effectiveDocId}`;
  const fullShareUrl = effectiveDocId ? `${baseUrl}${sharePath}` : "";

  // Dynamic Price Calculations for Settings
  const lineItemsSubtotal = metaState.lineItems.reduce((acc, item) => acc + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0);
  const lineItemsTax = lineItemsSubtotal * ((Number(metaState.taxRate) || 0) / 100);
  const lineItemsTotal = lineItemsSubtotal + lineItemsTax;
  const _lineItemsDpAmount = lineItemsTotal * ((Number(metaState.downPaymentPercent) || 0) / 100);

  const blockLabel = (type: string) => {
    const labels: Record<string, [string, string]> = {
      heading: ["Heading", "Heading"],
      text: ["Teks & Paragraf", "Text & Paragraph"],
      placeholder: ["Smart Variable", "Smart Variable"],
      list: ["Bullet / Numbered List", "Bullet / Numbered List"],
      divider: ["Divider Line", "Divider Line"],
      table: ["Pricing / Data Table", "Pricing / Data Table"],
      image: ["Gambar / Logo", "Image / Logo"],
      logo: ["Logo Brand", "Brand Logo"],
      attachment: ["Lampiran Dokumen", "File Attachment"],
      signature: ["Tanda Tangan Digital", "Digital Signature"],
    };
    const pair = labels[type];
    return pair ? t(pair[0], pair[1]) : `${t("Blok", "Block")} ${type}`;
  };

  const save = useCallback(async () => {
    if (!dirtyRef.current || saving || stale) return;
    const snapshot = blocksRef.current;
    setSaving(true);
    try {
      const result = (await saveBlocks(snapshot, revision.current)) as { contentRevision?: number } | null | undefined;
      if (result && typeof result.contentRevision === "number") {
        revision.current = result.contentRevision;
        setStale(false);
      }
      if (blocksRef.current === snapshot) {
        dirtyRef.current = false;
        setDirty(false);
      }
    } catch (error) {
      setStale(true);
      const msg = error instanceof Error ? error.message : "";
      if (msg && !msg.includes("441") && !msg.includes("Server Components render")) {
        toast.error(msg);
      }
    } finally {
      setSaving(false);
    }
  }, [saveBlocks, saving, stale]);

  useEffect(() => {
    if (!dirty) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void save();
    }, 1000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [blocks, dirty, save]);

  useEffect(() => {
    if (activeTab !== "build" && dirtyRef.current && !saving && !stale) {
      if (timer.current) clearTimeout(timer.current);
      void save();
    }
  }, [activeTab, save, saving, stale]);

  async function handleSaveSettings(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!onUpdateMeta) return;
    if (documentLocked) {
      toast.error(t("Dokumen final tidak dapat diubah", "Final documents cannot be edited"));
      return;
    }
    setSavingMeta(true);
    try {
      if (dirtyRef.current && !saving && !stale) {
        if (timer.current) clearTimeout(timer.current);
        await save();
      }
      const payload: Record<string, unknown> = {
        title: metaState.title,
        clientId: metaState.clientId || null,
        clientName: metaState.clientName,
        clientEmail: metaState.clientEmail || null,
        companyName: metaState.companyName || null,
        validUntil: metaState.validUntil || null,
      };
      if (customSlug.trim() !== loadedSlug) {
        payload.slug = customSlug.trim().toLowerCase() || null;
      }
      if (kind === "proposal") {
        payload.taxRate = Number(metaState.taxRate) || 0;
        payload.downPaymentPercent = Number(metaState.downPaymentPercent) || 0;
        payload.lineItems = metaState.lineItems.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity) || 1,
          unitPrice: Number(item.unitPrice) || 0,
          amount: (Number(item.quantity) || 1) * (Number(item.unitPrice) || 0),
        }));
      }
      if (kind === "contract" && metaState.contractNumber) {
        payload.contractNumber = metaState.contractNumber;
      }
      await onUpdateMeta(payload);
      toast.success(kind === "proposal" ? t("Pengaturan proposal berhasil disimpan", "Proposal settings saved") : t("Pengaturan kontrak berhasil disimpan", "Contract settings saved"));
    } catch (err: any) {
      console.error("[Save Settings Error]", err);
      const rawMsg = err?.message || "";
      const isReactDigest = rawMsg.includes("441") || rawMsg.includes("Server Components render");
      const errMsg = isReactDigest
        ? t("Gagal menyimpan pengaturan. Silakan coba sesaat lagi.", "Failed to save settings. Please try again.")
        : (rawMsg || t("Gagal menyimpan pengaturan", "Failed to save settings"));
      toast.error(errMsg);
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleAiTranslate() {
    if (translating) return;
    setTranslating(true);
    const toastId = toast.loading(t("Menerjemahkan dokumen dengan AI...", "Translating document with AI..."));
    try {
      const result = await translateDocumentContent({
        targetLang: lang === "en" ? "id" : "en",
        title: metaState.title,
        blocks,
      });

      if (result.title) {
        setMetaState((prev) => ({ ...prev, title: result.title }));
      }
      if (Array.isArray(result.blocks) && result.blocks.length > 0) {
        setBlocks(result.blocks);

      }
      setDirty(true);
      toast.success(t("Dokumen berhasil diterjemahkan!", "Document translated successfully!"), { id: toastId });
    } catch (err: any) {
      console.error("[Document Translation Error]", err);
      const rawMsg = err?.message || "";
      const isReactDigest = rawMsg.includes("441") || rawMsg.includes("Server Components render");
      const errMsg = isReactDigest
        ? t("Gagal memproses terjemahan dokumen. Silakan coba sesaat lagi.", "Failed to process document translation. Please try again.")
        : (rawMsg || t("Gagal menerjemahkan", "Translation failed"));
      toast.error(errMsg, { id: toastId });
    } finally {
      setTranslating(false);
    }
  }

  function update(id: string, content: string) {
    const next = blocks.map((block) => (block.id === id ? { ...block, content } : block));
    setBlocks(next);
    setDirty(true);
  }

  function updateBlock(id: string, patch: Partial<DocumentBlock>) {
    const next = blocks.map((block) => (block.id === id ? { ...block, ...patch } : block));
    setBlocks(next);
    setDirty(true);
  }

  function add(type: AddableBlock) {
    const block: DocumentBlock =
      type === "placeholder"
        ? { id: crypto.randomUUID(), type, content: "{{client_name}}" }
        : type === "heading"
        ? { id: crypto.randomUUID(), type, content: "", level: 2 }
        : type === "list"
        ? { id: crypto.randomUUID(), type, items: ["Deliverable / Item 1", "Deliverable / Item 2"], ordered: false }
        : type === "table"
        ? { id: crypto.randomUUID(), type, rows: [["Item Description", "Qty", "Price"], ["Core Deliverables", "1", "{{total_amount}}"]] }
        : type === "signature"
        ? { id: crypto.randomUUID(), type }
        : type === "logo"
        ? {
            id: crypto.randomUUID(),
            type: "logo",
            src: `/api/public/workspace-logo/${workspaceId}`,
            align: "left",
            logoSize: "md",
          }
        : { id: crypto.randomUUID(), type, content: "" };

    const next = [...blocks, block];
    setBlocks(next);

    setDirty(true);
    setSelectedBlockId(block.id);
    setPropertiesOpen(true);
    toast.success(t(`Menambahkan ${blockLabel(type)}`, `Added ${blockLabel(type)}`));
  }

  function duplicateBlock(id: string) {
    const target = blocks.find((b) => b.id === id);
    if (!target) return;
    const clone: DocumentBlock = {
      ...target,
      id: crypto.randomUUID(),
    };
    const index = blocks.findIndex((b) => b.id === id);
    const next = [...blocks];
    next.splice(index + 1, 0, clone);
    setBlocks(next);

    setDirty(true);
    setSelectedBlockId(clone.id);
    toast.success(t("Blok berhasil diduplikasi", "Block duplicated"));
  }

  useEffect(() => {
    if (templateDialogOpen) {
      setLoadingTemplates(true);
      const fetchTpls = kind === "contract" ? listContractTemplates : listProposalTemplates;
      fetchTpls()
        .then((res) => {
          if (Array.isArray(res)) setSavedTemplates(res as typeof savedTemplates);
        })
        .catch(() => {})
        .finally(() => setLoadingTemplates(false));
    }
  }, [templateDialogOpen, kind]);

  function applyStarterTemplate(customBlocks?: DocumentBlock[]) {
    const starter = customBlocks || (kind === "contract" ? buildContractStarterBlocks() : buildProposalStarterBlocks());
    setBlocks(starter);
    setDirty(true);
    setSelectedBlockId(starter[0]?.id ?? null);
    setShowTemplateConfirm(false);
    setSelectedTemplateBlocks(null);
    setTemplateDialogOpen(false);
    toast.success(t("Template profesional berhasil dimuat", "Professional template applied"));
  }

  function insertPlaceholder(token: string) {
    const target = blocks.find(
      (block) => block.id === selectedBlockId && (block.type === "text" || block.type === "placeholder" || block.type === "heading")
    );
    if (target) {
      updateBlock(target.id, { content: `${target.content ?? ""}${token}` });
      toast.success(t(`Menyisipkan ${token}`, `Inserted ${token}`));
    } else {
      const block: DocumentBlock = { id: crypto.randomUUID(), type: "text", content: token };
      const next = [...blocks, block];
      setBlocks(next);
  
      setDirty(true);
      setSelectedBlockId(block.id);
      toast.success(t(`Menambahkan blok baru dengan ${token}`, `Added new block with ${token}`));
    }
  }

  function move(id: string, direction: -1 | 1) {
    setBlocks((current) => {
      const index = current.findIndex((block) => block.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setDirty(true);
  }

  function remove(id: string) {
    setBlocks((current) => current.filter((item) => item.id !== id));
    setDirty(true);
    if (selectedBlockId === id) setSelectedBlockId(null);
  }

  async function handleMediaUpload(kind: "image" | "attachment", file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(t("Berkas harus di bawah 25MB", "File must be under 25MB"));
      return;
    }
    const blockId = crypto.randomUUID();
    setBlocks((current) => [...current, { id: blockId, type: kind }]);
    setDirty(false);
    setUploadingId(blockId);
    try {
      const record = await uploadOneFile(
        file,
        { workspaceId, visibility: "internal", fileType: "working_file" },
        (pct) => setUploadProgress((p) => ({ ...p, [blockId]: pct })),
        lang
      );
      const mediaBlock = buildDocumentMediaBlock(kind, record);
      setBlocks((current) => current.map((block) => (block.id === blockId ? { ...mediaBlock, id: blockId } : block)));
      setDirty(true);
      toast.success(kind === "image" ? t("Gambar diunggah", "Image uploaded") : t("Lampiran diunggah", "Attachment uploaded"));
    } catch (err: unknown) {
      setBlocks((current) => current.filter((block) => block.id !== blockId));
      setDirty(true);
      if (err instanceof Error && err.message === "MAX_SIZE") {
        toast.error(t("Berkas harus di bawah 25MB", "File must be under 25MB"));
      } else {
        toast.error(err instanceof Error ? err.message : t("Gagal mengunggah", "Upload failed"));
      }
    } finally {
      setUploadingId(null);
      setUploadProgress((p) => {
        const next = { ...p };
        delete next[blockId];
        return next;
      });
      if (kind === "image" && imageInputRef.current) imageInputRef.current.value = "";
      if (kind === "attachment" && attachmentInputRef.current) attachmentInputRef.current.value = "";
    }
  }

  // Keyboard shortcut Ctrl+Z / Ctrl+Y.
  // Document-level only: `resolveBuilderShortcut` returns null while a field has
  // focus, so a text input keeps its own native undo instead of having the
  // document revert underneath the caret. It also matches keys case-insensitively,
  // so CapsLock or a shifted layout no longer swallows the shortcut.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const action = resolveBuilderShortcut(e, { target: e.target });
      if (action !== "undo" && action !== "redo") return;
      e.preventDefault();
      if (action === "undo") undo();
      else redo();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo]);

  function reorder(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const from = blocks.findIndex((block) => block.id === draggedId);
    const to = blocks.findIndex((block) => block.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...blocks];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setBlocks(next);
    setDirty(true);
    setDraggedBlockId(null);
    setSelectedBlockId(draggedId);
  }

  function selectBlock(id: string) {
    setSelectedBlockId(id);
    const node = blockRefs.current[id];
    const scroller = canvasScrollRef.current;
    if (node && scroller) {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  const availableTokens = kind === "contract" ? contractTokens : proposalTokens;

  // `AddableBlock` is the editor's superset; each kind only accepts a subset
  // (proposals have no signature pad, contracts have no file attachment). Filter
  // through the same allow-list the read path enforces, otherwise a catalogue
  // entry saves and then disappears on reload.
  const allowedTypes = new Set<string>(allowedDocumentBlockTypes(kind));
  const catalogItems: { type: AddableBlock; label: string; desc: string; icon: typeof Type; category: "basic" | "media" | "special" }[] = [
    { type: "heading", label: "Heading", desc: "Section title (H1, H2, H3)", icon: Heading, category: "basic" },
    { type: "text", label: "Paragraph / Text", desc: "Standard text content with placeholders", icon: Type, category: "basic" },
    { type: "list", label: "Bullet / Numbered List", desc: "Itemized scope or deliverables", icon: List, category: "basic" },
    { type: "table", label: "Pricing & Data Table", desc: "Structured fee breakdown table", icon: TableIcon, category: "basic" },
    { type: "divider", label: "Divider Line", desc: "Horizontal separation line", icon: Minus, category: "basic" },
    { type: "image", label: "Image / Asset", desc: "Mockups, logos, diagrams", icon: ImageIcon, category: "media" },
    { type: "attachment", label: "File Attachment", desc: "Downloadable PDF / brief files", icon: Paperclip, category: "media" },
    { type: "placeholder", label: "Smart Variable Block", desc: "Dynamic client / project token", icon: ShieldCheck, category: "special" },
    { type: "signature", label: "Signature Pad", desc: "Client digital sign-off area", icon: ShieldCheck, category: "special" },
  ];

  const filteredCatalog = catalogItems.filter(
    (item) =>
      allowedTypes.has(item.type) &&
      (item.label.toLowerCase().includes(elementSearch.toLowerCase()) ||
      item.desc.toLowerCase().includes(elementSearch.toLowerCase())
      )
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-muted/20">
      {/* ── TOPBAR HEADER (Forms-style 3-Tabs + Device Switcher + Actions) ── */}
      <header className="h-14 border-b border-border/70 bg-background/95 backdrop-blur px-3 sm:px-5 flex items-center justify-between shrink-0 z-30 shadow-2xs">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {backHref && (
            <Button asChild type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t("Kembali", "Back")}>
              <Link
                href={backHref}
                onClick={(event) => {
                  if ((dirty || saving) && !window.confirm(t("Perubahan masih disimpan. Tinggalkan editor?", "Changes are still saving. Leave editor?"))) {
                    event.preventDefault();
                  }
                }}
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
          )}
          <div className="min-w-0">
            <h1 className="font-bold text-xs sm:text-sm text-foreground truncate max-w-[150px] sm:max-w-xs">{docTitle}</h1>
            <p className="text-[10px] text-muted-foreground truncate">
              {stale
                ? t("Dokumen berubah di tempat lain", "Document changed elsewhere")
                : saving || pending
                ? t("Menyimpan perubahan...", "Saving changes...")
                : dirty
                ? t("Perubahan belum tersimpan", "Unsaved changes")
                : t("Semua perubahan tersimpan", "All changes saved")}
            </p>
          </div>
        </div>

        {/* 3 Main Workflow Tabs (BUILD / SETTINGS / PUBLISH) */}
        <div className="flex items-center gap-1 bg-muted/70 p-0.5 sm:p-1 rounded-xl border border-border/70">
          <button
            type="button"
            onClick={() => setActiveTab("build")}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-1 text-xs font-bold rounded-lg transition-all ${
              activeTab === "build" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sliders className="h-3.5 w-3.5 text-primary" />
            <span>BUILD</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-1 text-xs font-bold rounded-lg transition-all ${
              activeTab === "settings" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
            }`}
            title={t("Pengaturan", "Settings")}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>SETTINGS</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("publish")}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-1 text-xs font-bold rounded-lg transition-all ${
              activeTab === "publish" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>PUBLISH</span>
          </button>
        </div>

        {/* Actions Right: Clean, Ergonomic Layout */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Interactive Live Preview Switcher */}
          <button
            type="button"
            onClick={() => setLivePreviewMode(!livePreviewMode)}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all ${
              livePreviewMode
                ? "bg-primary text-primary-foreground border-primary shadow-xs"
                : "bg-muted/40 text-muted-foreground hover:text-foreground border-border/70"
            }`}
            title={t("Pratinjau", "Preview")}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{t("Preview", "Preview")}</span>
          </button>

          {/* Desktop, Tablet & Mobile Viewport Switcher — ONLY in Live Preview Mode */}
          {livePreviewMode && (
            <div className="flex items-center bg-muted/60 p-0.5 rounded-lg border border-border/70 animate-in fade-in-0 duration-150">
              <button
                type="button"
                onClick={() => setDevice("desktop")}
                className={`p-1 rounded-md transition-all ${
                  device === "desktop" ? "bg-background text-foreground shadow-2xs font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
                title={t("Tampilan Desktop", "Desktop View")}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDevice("tablet")}
                className={`p-1 rounded-md transition-all ${
                  device === "tablet" ? "bg-background text-foreground shadow-2xs font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
                title={t("Tampilan Tablet", "Tablet View")}
              >
                <Tablet className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDevice("mobile")}
                className={`p-1 rounded-md transition-all ${
                  device === "mobile" ? "bg-background text-foreground shadow-2xs font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
                title={t("Tampilan Mobile", "Mobile View")}
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Tools Dropdown (Translate ID ↔ EN + Templates) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-border/70 bg-muted/40 text-muted-foreground hover:text-foreground transition-all"
                title={t("Alat Dokumen", "Document Tools")}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t("Tools", "Tools")}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                onClick={() => void handleAiTranslate()}
                disabled={translating}
                className="gap-2 text-xs font-medium cursor-pointer"
              >
                {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5 text-primary" />}
                <span>{t("Translate (ID ↔ EN)", "Translate (ID ↔ EN)")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setTemplateDialogOpen(true)}
                className="gap-2 text-xs font-medium cursor-pointer"
              >
                <LayoutTemplate className="h-3.5 w-3.5 text-primary" />
                <span>{t("Templates Dokumen", "Document Templates")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {activeTab === "build" && !livePreviewMode && (
            <div className="flex items-center bg-muted/60 p-0.5 rounded-lg border border-border/70">
              <button
                type="button"
                onClick={() => setElementsOpen(!elementsOpen)}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-all ${
                  elementsOpen ? "bg-background text-foreground shadow-2xs font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
                title={t("Toggle Katalog Elemen", "Toggle Element Catalog")}
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t("Elemen", "Elements")}</span>
              </button>
              <button
                type="button"
                onClick={() => setPropertiesOpen(!propertiesOpen)}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-all ${
                  propertiesOpen ? "bg-background text-foreground shadow-2xs font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
                title={t("Toggle Properti Blok", "Toggle Block Properties")}
              >
                <Sliders className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t("Properti", "Properties")}</span>
              </button>
            </div>
          )}

          <Button
            size="sm"
            onClick={() => {
              if (activeTab === "settings") {
                void handleSaveSettings();
              } else {
                startTransition(() => { void save(); });
              }
            }}
            disabled={
              activeTab === "settings"
                ? savingMeta || documentLocked
                : !dirty || saving || pending || stale
            }
            className="h-8 px-3 text-xs font-semibold bg-primary text-primary-foreground shadow-xs gap-1.5"
          >
            {saving || pending || (activeTab === "settings" && savingMeta) ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            <span>{t("Simpan", "Save")}</span>
          </Button>
        </div>
      </header>

      {/* ── TAB 1: BUILD (3-Panel WYSIWYG Builder) ── */}
      {activeTab === "build" && (
        <div className="flex flex-1 min-h-0 relative overflow-hidden">
          {/* PANEL KIRI: Element Catalog & Structure */}
          {!livePreviewMode && elementsOpen && (
            <aside className="w-64 sm:w-72 border-r border-border/70 bg-background flex flex-col shrink-0 h-full overflow-hidden shadow-xs z-10 animate-in slide-in-from-left duration-200">
              <div className="p-2.5 border-b border-border/60 flex flex-col gap-2 shrink-0 bg-muted/10">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1 bg-muted/60 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setActiveLeftTab("elements")}
                      className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                        activeLeftTab === "elements" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                      }`}
                    >
                      Elements
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveLeftTab("structure")}
                      className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                        activeLeftTab === "structure" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                      }`}
                    >
                      Structure ({blocks.length})
                    </button>
                  </div>
                  <Button variant="ghost" size="icon" className="h-6 w-6 lg:hidden" onClick={() => setElementsOpen(false)}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>

                {activeLeftTab === "elements" && (
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      type="text"
                      placeholder={t("Cari elemen...", "Search elements...")}
                      value={elementSearch}
                      onChange={(e) => setElementSearch(e.target.value)}
                      className="h-8 pl-8 pr-2.5 text-xs bg-muted/40 border-border/60 focus:bg-background"
                    />
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {activeLeftTab === "elements" ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-1.5">
                      {filteredCatalog.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.type}
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData("application/json", JSON.stringify(item));
                            }}
                            onClick={() => {
                              if (item.type === "image") imageInputRef.current?.click();
                              else if (item.type === "attachment") attachmentInputRef.current?.click();
                              else add(item.type);
                            }}
                            className="flex items-center gap-3 p-2.5 rounded-xl border border-border/70 hover:border-primary/50 hover:bg-primary/5 text-left transition-all group bg-background shadow-2xs cursor-grab active:cursor-grabbing"
                          >
                            <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-foreground group-hover:text-primary leading-tight">{item.label}</p>
                              <p className="text-[10px] text-muted-foreground truncate">{item.desc}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
                      {t("Urutan Blok Dokumen", "Document Block Order")}
                    </p>
                    {blocks.map((block, index) => (
                      <button
                        key={block.id}
                        type="button"
                        draggable
                        onDragStart={() => setDraggedBlockId(block.id)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={() => draggedBlockId && reorder(draggedBlockId, block.id)}
                        onDragEnd={() => setDraggedBlockId(null)}
                        onClick={() => selectBlock(block.id)}
                        title={t("Seret untuk mengurutkan", "Drag to reorder")}
                        className={`flex w-full cursor-grab items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-all ${
                          selectedBlockId === block.id
                            ? "bg-primary/10 font-bold text-primary border border-primary/30"
                            : "text-muted-foreground hover:bg-muted/50 border border-transparent"
                        }`}
                      >
                        <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground/50" />
                        <span className="w-4 text-[10px] text-muted-foreground/70">{index + 1}</span>
                        <span className="truncate flex-1">{blockLabel(block.type)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}

          {/* KANVAS TENGAH: WYSIWYG Document Paper */}
          <main ref={canvasScrollRef} className="flex-1 flex flex-col h-full overflow-y-auto overflow-x-visible bg-muted/30 p-4 sm:p-8">
            {/* Document Paper Canvas */}
            <div
              className={`mx-auto w-full transition-all duration-300 ${
                device === "mobile" ? "max-w-[400px]" : device === "tablet" ? "max-w-[768px]" : "max-w-3xl"
              }`}
            >
              {livePreviewMode ? (
                (() => {
                  const previewCurrency = proposalMeta?.currency || "IDR";
                  const formatPreviewMoney = (val: number) =>
                    new Intl.NumberFormat(lang === "en" ? "en-US" : "id-ID", {
                      style: "currency",
                      currency: previewCurrency,
                      maximumFractionDigits: previewCurrency === "IDR" ? 0 : 2,
                    }).format(val);
                  let tableSubtotal = 0;
                  for (const blk of blocks) {
                    if (blk.type !== "table" || !blk.rows || blk.rows.length <= 1) continue;
                    const hdr = blk.rows[0] ?? [];
                    const isPriceTbl =
                      hdr.some((cell) => /qty|price|harga|biaya|rate|amount|nominal/i.test(cell)) ||
                      (hdr.length === 3 && /qty/i.test(hdr[1] || ""));
                    if (!isPriceTbl) continue;
                    for (let r = 1; r < blk.rows.length; r++) {
                      const row = blk.rows[r];
                      if (row.length >= 3) {
                        const qty = parseFloat(String(row[1] ?? "").replace(/[^0-9.-]+/g, "")) || 0;
                        const price = parseFloat(String(row[2] ?? "").replace(/[^0-9.-]+/g, "")) || 0;
                        tableSubtotal += qty * price;
                      }
                    }
                  }
                  const activeSubtotal = tableSubtotal > 0 ? tableSubtotal : lineItemsSubtotal;
                  const activeTaxRate = Number(metaState.taxRate) || 0;
                  const activeTax = activeSubtotal * (activeTaxRate / 100);
                  const activeTotal = activeSubtotal + activeTax;
                  const activeDpPercent = Number(metaState.downPaymentPercent) || 0;
                  const activeDpAmount = activeTotal * (activeDpPercent / 100);
                  const liveValues: DocumentPlaceholderValues = {
                    ...placeholderValues,
                    client_name: metaState.clientName || placeholderValues.client_name,
                    client_email: metaState.clientEmail || placeholderValues.client_email,
                    company_name: metaState.companyName || placeholderValues.company_name,
                    contract_number: metaState.contractNumber || placeholderValues.contract_number,
                    subtotal: activeSubtotal > 0 ? formatPreviewMoney(activeSubtotal) : placeholderValues.subtotal,
                    tax: activeTax > 0 ? formatPreviewMoney(activeTax) : placeholderValues.tax,
                    total_amount: activeTotal > 0 ? formatPreviewMoney(activeTotal) : placeholderValues.total_amount,
                    contract_value: activeTotal > 0 ? formatPreviewMoney(activeTotal) : placeholderValues.contract_value,
                    down_payment: activeDpAmount > 0 ? formatPreviewMoney(activeDpAmount) : placeholderValues.down_payment,
                  };
                  return (
                <div className="space-y-6">
                  <PublicDocumentHeader
                    badgeLabel={kind === "proposal" ? "Official Proposal" : "Official Contract"}
                    documentType={kind}
                    documentTitle={docTitle}
                    workspaceName={workspaceName || (typeof placeholderValues.workspaceName === "string" ? placeholderValues.workspaceName : "Koobikel Workspace")}
                    workspaceLogoUrl={workspaceLogoUrl || null}
                  />

                  <div className="rounded-2xl border border-border/80 bg-background p-6 sm:p-10 shadow-sm min-h-[700px] flex flex-col justify-between gap-6">
                    <div>
                      <div className="mb-4 pb-3 border-b border-border/60 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="text-[10px] font-bold tracking-wider uppercase text-primary border-primary/30">
                            {kind === "proposal" ? "Live Proposal Preview" : "Live Contract Preview"}
                          </Badge>
                          {kind === "contract" && metaState.contractNumber && (
                            <Badge variant="secondary" className="font-mono text-[10px] font-semibold">
                              {metaState.contractNumber}
                            </Badge>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">{blocks.length} blocks rendered</span>
                      </div>
                      <div className="space-y-4 break-words [overflow-wrap:anywhere]">
                        {((placeholderValues: DocumentPlaceholderValues) =>
                          blocks.map((block) => (
                            <div key={block.id} className="text-sm text-foreground">
                              {renderDocumentBlockHtml(block, placeholderValues)}
                            </div>
                          ))
                        )(liveValues)}
                      </div>
                    </div>

                    {kind === "proposal" && activeTotal > 0 && (
                      <div className="border-t border-border/60 pt-5">
                        <div className="rounded-xl border border-border/80 bg-muted/20 p-4 space-y-1.5 text-xs max-w-xs ml-auto">
                          <div className="flex justify-between text-muted-foreground">
                            <span>Subtotal</span>
                            <span className="font-mono font-medium">{formatPreviewMoney(activeSubtotal)}</span>
                          </div>
                          {activeTax > 0 && (
                            <div className="flex justify-between text-muted-foreground">
                              <span>{t(`Pajak (${activeTaxRate}%)`, `Tax (${activeTaxRate}%)`)}</span>
                              <span className="font-mono font-medium">{formatPreviewMoney(activeTax)}</span>
                            </div>
                          )}
                          <div className="flex justify-between font-bold text-sm text-foreground border-t border-border/60 pt-1.5">
                            <span>{t("Total Estimasi", "Total Estimate")}</span>
                            <span className="font-mono text-primary">{formatPreviewMoney(activeTotal)}</span>
                          </div>
                          {activeDpPercent > 0 && (
                            <div className="flex justify-between text-amber-600 font-medium pt-0.5">
                              <span>{t(`Uang Muka / DP (${activeDpPercent}%)`, `Down Payment (${activeDpPercent}%)`)}</span>
                              <span className="font-mono">{formatPreviewMoney(activeDpAmount)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                  );
                })()
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    try {
                      const data = e.dataTransfer.getData("application/json");
                      if (data) {
                        const item = JSON.parse(data);
                        if (item && item.type) {
                          if (item.type === "image") imageInputRef.current?.click();
                          else if (item.type === "attachment") attachmentInputRef.current?.click();
                          else add(item.type);
                        }
                      }
                    } catch {
                      // ignore
                    }
                  }}
                  className="rounded-2xl border border-border/80 bg-background p-6 sm:p-10 shadow-sm min-h-[750px] space-y-3"
                >
                  {blocks.length === 0 ? (
                    <div className="py-20 text-center space-y-3">
                      <FileText className="h-10 w-10 text-muted-foreground/40 mx-auto" />
                      <p className="text-sm font-semibold text-muted-foreground">{t("Dokumen masih kosong", "Document is empty")}</p>
                      <Button size="sm" variant="outline" onClick={() => applyStarterTemplate()} className="gap-1.5 text-xs font-semibold">
                        <LayoutTemplate className="h-3.5 w-3.5" />
                        <span>{t("Gunakan Starter Template", "Use Starter Template")}</span>
                      </Button>
                    </div>
                  ) : (
                    blocks.map((block, index) => {
                      const isSelected = selectedBlockId === block.id;
                      return (
                        <div
                          key={block.id}
                          ref={(node) => {
                            blockRefs.current[block.id] = node;
                          }}
                          onClick={() => setSelectedBlockId(block.id)}
                          className={`group relative rounded-xl border p-2.5 sm:p-3 transition-all ${
                            isSelected
                              ? "border-primary ring-2 ring-primary/20 bg-primary/[0.02]"
                              : "border-transparent hover:border-border/80 hover:bg-muted/10"
                          }`}
                        >
                          {/* Block Quick Floating Toolbar */}
                          <div
                            className={`absolute right-2 -top-3 z-20 flex items-center gap-0.5 rounded-lg border border-border/80 bg-background px-1 py-0.5 shadow-sm transition-opacity ${
                              isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                move(block.id, -1);
                              }}
                              disabled={index === 0}
                              className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-20"
                              title={t("Naik", "Move up")}
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                move(block.id, 1);
                              }}
                              disabled={index === blocks.length - 1}
                              className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-20"
                              title={t("Turun", "Move down")}
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                duplicateBlock(block.id);
                              }}
                              className="p-1 rounded text-muted-foreground hover:text-primary"
                              title={t("Duplikasi", "Duplicate")}
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                remove(block.id);
                              }}
                              className="p-1 rounded text-destructive hover:bg-destructive/10"
                              title={t("Hapus", "Delete")}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>

                          {/* Floating Contextual Toolbar on Canvas Block Selection */}
                          {isSelected && (block.type === "heading" || block.type === "text" || block.type === "placeholder" || block.type === "list") && (
                            <FloatingContextToolbar
                              active={isSelected}
                              value={{
                                fontFamily: block.fontFamily,
                                fontSize: block.fontSize,
                                align: block.align,
                                bold: block.bold,
                                italic: block.italic,
                                underline: block.underline,
                                strikethrough: block.strikethrough,
                                color: block.color,
                                listType: block.listType,
                                linkUrl: block.linkUrl,
                              }}
                              onChange={(patch) => updateBlock(block.id, patch)}
                              onDuplicate={() => duplicateBlock(block.id)}
                              onDelete={() => remove(block.id)}
                              onInsertEmoji={(emoji) => {
                                updateBlock(block.id, {
                                  content: (block.content || "") + emoji,
                                });
                              }}
                              tagType={block.type === "heading" ? "heading" : block.type === "list" ? "card" : "body"}
                            />
                          )}

                          {/* Block In-Canvas Editors */}
                          {block.type === "heading" ? (
                            <Input
                              value={block.content ?? ""}
                              onChange={(e) => update(block.id, e.target.value)}
                              style={{
                                fontFamily: block.fontFamily ? getFontFamily(block.fontFamily) : undefined,
                                color: block.color || undefined,
                              }}
                              className={`border-none bg-transparent tracking-tight focus:bg-background focus:ring-1 focus:ring-primary/40 ${
                                block.bold !== false ? "font-bold" : "font-normal"
                              } ${block.italic ? "italic" : ""} ${block.underline || block.linkUrl ? "underline" : ""} ${block.strikethrough ? "line-through" : ""} ${
                                block.fontSize === "sm"
                                  ? "text-sm sm:text-base"
                                  : block.fontSize === "base"
                                  ? "text-base sm:text-lg"
                                  : block.fontSize === "lg"
                                  ? "text-xl sm:text-2xl"
                                  : block.fontSize === "xl"
                                  ? "text-2xl sm:text-3xl"
                                  : block.level === 1
                                  ? "text-2xl sm:text-3xl"
                                  : block.level === 3
                                  ? "text-base sm:text-lg"
                                  : "text-lg sm:text-xl"
                              } ${block.align === "center" ? "text-center" : block.align === "right" ? "text-right" : "text-left"}`}
                              placeholder={t("Judul bagian...", "Section heading...")}
                            />
                          ) : block.type === "text" || block.type === "placeholder" ? (
                            <div className={cn("flex items-start gap-2", block.align === "center" ? "justify-center" : block.align === "right" ? "justify-end" : "justify-start")}>
                              {block.listType === "bullet" && <span className="select-none text-primary font-bold mt-1">•</span>}
                              {block.listType === "number" && <span className="select-none text-muted-foreground font-semibold text-xs mt-1.5">1.</span>}
                              <Textarea
                                style={{
                                  fontFamily: block.fontFamily ? getFontFamily(block.fontFamily) : undefined,
                                  color: block.color || undefined,
                                }}
                                className={`w-full resize-y border-none bg-transparent leading-relaxed focus:bg-background focus:ring-1 focus:ring-primary/40 ${
                                  block.bold ? "font-bold" : "font-normal"
                                } ${block.italic ? "italic" : ""} ${block.underline || block.linkUrl ? "underline" : ""} ${block.strikethrough ? "line-through" : ""} ${
                                  block.fontSize === "sm"
                                    ? "text-xs"
                                    : block.fontSize === "lg"
                                    ? "text-base sm:text-lg font-medium"
                                    : block.fontSize === "xl"
                                    ? "text-lg sm:text-xl font-semibold"
                                    : "text-xs sm:text-sm"
                                } ${
                                  block.align === "center" ? "text-center" : block.align === "right" ? "text-right" : "text-left"
                                }`}
                                value={block.content ?? ""}
                                onChange={(e) => update(block.id, e.target.value)}
                                rows={Math.max(2, (block.content || "").split("\n").length)}
                                placeholder={block.type === "placeholder" ? "{{client_name}}" : t("Tulis isi dokumen...", "Write document content...")}
                              />
                            </div>
                          ) : block.type === "list" ? (
                            <div className="space-y-1.5 py-1" style={{ fontFamily: block.fontFamily ? getFontFamily(block.fontFamily) : undefined, color: block.color || undefined }}>
                              {(block.items || []).map((item, idx) => (
                                <div key={idx} className={`flex items-center gap-2.5 ${block.align === "center" ? "justify-center" : block.align === "right" ? "justify-end" : "justify-start"}`}>
                                  <span className="text-xs font-semibold text-muted-foreground w-4 text-right select-none shrink-0">
                                    {block.listType === "number" || block.ordered ? `${idx + 1}.` : "•"}
                                  </span>
                                  <Input
                                    value={item}
                                    onChange={(e) => {
                                      const nextItems = [...(block.items || [])];
                                      nextItems[idx] = e.target.value;
                                      setBlocks((current) => current.map((b) => (b.id === block.id ? { ...b, items: nextItems } : b)));
                                      setDirty(true);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        const nextItems = [...(block.items || [])];
                                        nextItems.splice(idx + 1, 0, "");
                                        setBlocks((current) => current.map((b) => (b.id === block.id ? { ...b, items: nextItems } : b)));
                                        setDirty(true);
                                      } else if (e.key === "Backspace" && item === "" && (block.items || []).length > 1) {
                                        e.preventDefault();
                                        const nextItems = [...(block.items || [])];
                                        nextItems.splice(idx, 1);
                                        setBlocks((current) => current.map((b) => (b.id === block.id ? { ...b, items: nextItems } : b)));
                                        setDirty(true);
                                      }
                                    }}
                                    style={{ color: block.color || undefined }}
                                    className={`h-8 border-none bg-transparent leading-relaxed px-1 focus-visible:ring-1 focus-visible:ring-primary/40 focus-visible:bg-background rounded-md ${
                                      block.bold ? "font-bold" : "font-normal"
                                    } ${block.italic ? "italic" : ""} ${block.underline || block.linkUrl ? "underline" : ""} ${block.strikethrough ? "line-through" : ""} ${
                                      block.fontSize === "sm"
                                        ? "text-xs"
                                        : block.fontSize === "lg"
                                        ? "text-base font-medium"
                                        : block.fontSize === "xl"
                                        ? "text-lg font-semibold"
                                        : "text-xs sm:text-sm"
                                    } ${block.align === "center" ? "text-center" : block.align === "right" ? "text-right" : "text-left"}`}
                                    placeholder={t("Tulis item...", "Type item...")}
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      const nextItems = [...(block.items || [])];
                                      if (nextItems.length > 1) {
                                        nextItems.splice(idx, 1);
                                      } else {
                                        nextItems[0] = "";
                                      }
                                      setBlocks((current) => current.map((b) => (b.id === block.id ? { ...b, items: nextItems } : b)));
                                      setDirty(true);
                                    }}
                                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
                                  >
                                    ✕
                                  </Button>
                                </div>
                              ))}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  const nextItems = [...(block.items || []), ""];
                                  setBlocks((current) => current.map((b) => (b.id === block.id ? { ...b, items: nextItems } : b)));
                                  setDirty(true);
                                }}
                                className="text-[11px] font-semibold text-primary hover:text-primary hover:bg-primary/5 h-7 px-2 mt-1 gap-1"
                              >
                                <span>+ {t("Tambah Baris Item", "Add List Item")}</span>
                              </Button>
                            </div>
                          ) : block.type === "table" ? (
                            <TableBlockEditor
                              block={block}
                              t={t}
                              onChange={(rows) => updateBlock(block.id, { rows })}
                              taxRate={metaState.taxRate}
                              downPaymentPercent={metaState.downPaymentPercent}
                            />
                          ) : block.type === "divider" ? (
                            <div className="py-2">
                              <hr className="border-border/80" />
                            </div>
                          ) : block.type === "logo" ? (
                            <div className={`py-2 flex items-center ${block.align === "center" ? "justify-center" : block.align === "right" ? "justify-end" : "justify-start"}`}>
                              <div className="relative group p-1 border border-dashed border-border/80 rounded-xl hover:border-primary/50 transition-all bg-background/50">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={block.src || `/api/public/workspace-logo/${workspaceId}`}
                                  alt="Logo"
                                  className={`${block.logoSize === "sm" ? "h-8" : block.logoSize === "lg" ? "h-16" : "h-12"} object-contain rounded`}
                                  onError={(e) => {
                                    (e.target as HTMLElement).style.display = "none";
                                  }}
                                />
                                <span className="absolute -top-2 left-2 bg-primary text-primary-foreground text-[9px] font-bold px-1.5 py-0.2 rounded-full uppercase tracking-wider">
                                  Brand Logo
                                </span>
                              </div>
                            </div>
                          ) : block.type === "image" ? (
                            <div className="space-y-2">
                              {uploadingId === block.id ? (
                                <div className="flex items-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 p-6 text-sm text-primary justify-center font-medium">
                                  <Loader2 className="h-4 w-4 animate-spin" /> {t("Mengunggah gambar...", "Uploading image...")}{" "}
                                  {uploadProgress[block.id] ?? 0}%
                                </div>
                              ) : isSafeImageBlock(block) ? (
                                <figure className="my-1">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={block.src}
                                    alt={block.fileName ?? t("Gambar", "Image")}
                                    className="max-h-80 rounded-xl border border-border/80 shadow-2xs mx-auto"
                                  />
                                  <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">{block.fileName}</figcaption>
                                </figure>
                              ) : (
                                <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                                  {t("Gambar tidak valid.", "Invalid image.")}
                                </div>
                              )}
                            </div>
                          ) : block.type === "attachment" ? (
                            <div className="space-y-2">
                              {uploadingId === block.id ? (
                                <div className="flex items-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 p-4 text-xs text-primary justify-center font-medium">
                                  <Loader2 className="h-4 w-4 animate-spin" /> {t("Mengunggah lampiran...", "Uploading attachment...")}{" "}
                                  {uploadProgress[block.id] ?? 0}%
                                </div>
                              ) : block.fileId ? (
                                <div className="flex items-center gap-2.5 rounded-xl border border-border/80 bg-muted/30 px-3.5 py-2.5 text-xs sm:text-sm">
                                  <Paperclip className="h-4 w-4 text-primary" />
                                  <span className="flex-1 truncate font-medium">{block.fileName ?? t("Lampiran", "Attachment")}</span>
                                  {block.sizeBytes ? (
                                    <span className="text-xs text-muted-foreground">{(block.sizeBytes / 1024).toFixed(0)} KB</span>
                                  ) : null}
                                  <a
                                    href={`/api/files/${block.fileId}/download`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-xs font-semibold text-primary hover:underline"
                                  >
                                    {t("Unduh", "Download")}
                                  </a>
                                </div>
                              ) : (
                                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                                  {t("Lampiran tidak valid.", "Invalid attachment.")}
                                </div>
                              )}
                            </div>
                          ) : block.type === "signature" ? (
                            <div className="rounded-xl border border-dashed border-border/80 bg-muted/20 p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                              <ShieldCheck className="h-6 w-6 text-primary/60" />
                              <span className="font-semibold text-foreground">{t("Area Tanda Tangan Digital Klien", "Client Digital Signature Area")}</span>
                              <span className="text-[11px] text-muted-foreground">
                                {t("Klien akan menandatangani secara digital saat membuka link publik dokumen ini.", "Client will sign digitally upon opening public link.")}
                              </span>
                            </div>
                          ) : (
                            <div className="text-xs text-muted-foreground">{blockLabel(block.type)}</div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Floating Undo/Redo Widget in Canvas Area (Right Side) — ONLY in Edit/Build Mode */}
            {!livePreviewMode && (
              <div
                className={`fixed bottom-6 z-30 flex items-center gap-1 rounded-xl border border-border/80 bg-background/95 backdrop-blur-md p-1 shadow-lg transition-all duration-200 ${
                  propertiesOpen ? "right-[270px] sm:right-[300px]" : "right-6"
                }`}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-lg hover:bg-muted"
                  onClick={undo}
                  disabled={!canUndo}
                  title={t("Urungkan (Undo)", "Undo")}
                >
                  <Undo2 className="h-4 w-4 text-foreground" />
                </Button>
                <div className="h-4 w-px bg-border/80" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-lg hover:bg-muted"
                  onClick={redo}
                  disabled={!canRedo}
                  title={t("Ulangi (Redo)", "Redo")}
                >
                  <Redo2 className="h-4 w-4 text-foreground" />
                </Button>
              </div>
            )}
          </main>

          {/* PANEL KANAN: Block Properties & Smart Variables */}
          {!livePreviewMode && propertiesOpen && (
            <aside className="w-64 sm:w-72 border-l border-border/70 bg-background flex flex-col shrink-0 h-full overflow-hidden shadow-xs z-10 animate-in slide-in-from-right duration-200">
              <div className="p-3 border-b border-border/60 flex items-center justify-between shrink-0 bg-muted/10">
                <div className="flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-primary" />
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t("Properti Blok", "Block Properties")}</span>
                </div>
                <Button variant="ghost" size="icon" className="h-6 w-6 xl:hidden" onClick={() => setPropertiesOpen(false)}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {selectedBlockId ? (
                  (() => {
                    const sel = blocks.find((b) => b.id === selectedBlockId);
                    if (!sel) return null;
                    const isTextLike = sel.type === "heading" || sel.type === "text" || sel.type === "placeholder";
                    return (
                      <div className="space-y-4">
                        <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
                          <p className="text-xs font-bold text-foreground">{blockLabel(sel.type)}</p>
                          <p className="text-[10px] text-muted-foreground mt-0.5">ID: {sel.id.slice(0, 8)}...</p>

                          {sel.type === "heading" && (
                            <div className="mt-3 space-y-1">
                              <label className="text-[11px] font-semibold text-muted-foreground">{t("Tingkat Heading", "Heading Level")}</label>
                              <div className="grid grid-cols-3 gap-1">
                                {([1, 2, 3] as const).map((lvl) => (
                                  <button
                                    key={lvl}
                                    type="button"
                                    onClick={() => updateBlock(sel.id, { level: lvl })}
                                    className={`py-1 text-xs font-bold rounded-md border transition-all ${
                                      sel.level === lvl
                                        ? "bg-primary text-primary-foreground border-primary"
                                        : "bg-background text-muted-foreground hover:bg-muted/50 border-border/70"
                                    }`}
                                  >
                                    H{lvl}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {sel.type === "list" && (
                            <div className="mt-3">
                              <label className="flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(sel.ordered)}
                                  onChange={(e) => updateBlock(sel.id, { ordered: e.target.checked })}
                                  className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
                                />
                                <span>{t("List Bernomor (1, 2, 3)", "Numbered List (1, 2, 3)")}</span>
                              </label>
                            </div>
                          )}

                          {sel.type === "logo" && (
                            <div className="mt-3 space-y-3">
                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold text-muted-foreground">{t("Ukuran Logo", "Logo Size")}</label>
                                <div className="grid grid-cols-3 gap-1">
                                  {(["sm", "md", "lg"] as const).map((sz) => (
                                    <button
                                      key={sz}
                                      type="button"
                                      onClick={() => updateBlock(sel.id, { logoSize: sz })}
                                      className={`py-1 text-xs font-bold rounded-md border transition-all ${
                                        (sel.logoSize || "md") === sz
                                          ? "bg-primary text-primary-foreground border-primary"
                                          : "bg-background text-muted-foreground hover:bg-muted/50 border-border/70"
                                      }`}
                                    >
                                      {sz === "sm" ? "Small" : sz === "lg" ? "Large" : "Medium"}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold text-muted-foreground">{t("Posisi Logo", "Logo Alignment")}</label>
                                <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/70 bg-background p-0.5">
                                  {(
                                    [
                                      ["left", AlignLeft],
                                      ["center", AlignCenter],
                                      ["right", AlignRight],
                                    ] as const
                                  ).map(([align, Icon]) => (
                                    <button
                                      key={align}
                                      type="button"
                                      onClick={() => updateBlock(sel.id, { align })}
                                      className={`flex items-center justify-center py-1 rounded text-xs transition-colors ${
                                        (sel.align || "left") === align ? "bg-primary text-primary-foreground font-bold" : "text-muted-foreground hover:bg-muted/50"
                                      }`}
                                      title={align}
                                    >
                                      <Icon className="h-3.5 w-3.5" />
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}

                          {isTextLike && (
                            <div className="mt-3 p-2.5 rounded-lg bg-muted/30 border border-border/60 text-center">
                              <p className="text-[11px] text-muted-foreground leading-relaxed">
                                {t("Format teks, ukuran, font, warna, & link kini langsung diatur melalui toolbar melayang di atas teks pada kanvas.", "Text formatting, size, font, color, & link are now edited directly via floating toolbar on the canvas.")}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="py-6 text-center text-xs text-muted-foreground border border-dashed rounded-xl p-4">
                    {t("Pilih blok pada kanvas untuk melihat propertinya.", "Select a block on canvas to view its properties.")}
                  </div>
                )}

                {/* Smart Variables & Dynamic Placeholders */}
                <div className="rounded-xl border border-border/80 bg-muted/20 p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    <p className="text-xs font-bold uppercase tracking-wider text-foreground">{t("Smart Variables", "Smart Variables")}</p>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {t(
                      "Klik token di bawah untuk langsung menyisipkan nilai dinamis ke dalam blok teks yang dipilih:",
                      "Click a token below to insert dynamic values into the selected text block:"
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {availableTokens.map((token) => (
                      <button
                        key={token}
                        type="button"
                        onClick={() => insertPlaceholder(token)}
                        className="rounded-lg border border-border/80 bg-background px-2 py-1 text-[11px] font-mono font-medium text-foreground hover:border-primary hover:text-primary hover:bg-primary/5 transition-all shadow-2xs"
                        title={t("Sisipkan ke blok terpilih", "Insert into selected block")}
                      >
                        {token}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </aside>
          )}

          {/* Hidden File Inputs for Local Image & Attachment Upload */}
          <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleMediaUpload("image", e.target.files?.[0])} />
          <input
            ref={attachmentInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.zip"
            className="hidden"
            onChange={(e) => handleMediaUpload("attachment", e.target.files?.[0])}
          />
        </div>
      )}

      {/* ── TAB 2: SETTINGS (Document Metadata & Pricing Rules) ── */}
      {activeTab === "settings" && (
        <div className="flex-1 overflow-y-auto bg-muted/30 p-4 sm:p-8">
          <form onSubmit={handleSaveSettings} className="mx-auto max-w-3xl space-y-6">
            {/* Metadata Card */}
            <div className="rounded-2xl border border-border/80 bg-background p-6 sm:p-8 shadow-xs space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    {kind === "proposal" ? t("Pengaturan & Metadata Proposal", "Proposal Settings & Metadata") : t("Pengaturan & Metadata Kontrak", "Contract Settings & Metadata")}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("Kelola informasi klien, judul, dan masa berlaku dokumen ini.", "Manage client info, title, and validity for this document.")}
                  </p>
                </div>
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 font-bold uppercase text-[11px]">
                  {docStatus}
                </Badge>
              </div>

              <div className="space-y-4 pt-2">
                <div className="space-y-1.5">
                  <Label htmlFor="document-title" className="text-xs font-semibold text-foreground">{t("Judul Dokumen", "Document Title")}</Label>
                  <Input id="document-title"
                    value={metaState.title}
                    onChange={(e) => setMetaState((v) => ({ ...v, title: e.target.value }))}
                    placeholder="e.g. Website Revamp & Maintenance"
                    required
                    className="text-xs sm:text-sm font-medium"
                  />
                </div>

                {/* Existing Client Selector */}
                {clientsList.length > 0 && (
                  <div className="space-y-1.5 p-3 rounded-xl border border-primary/20 bg-primary/[0.03]">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-primary" />
                        <span>{t("Pilih Klien Tersimpan (Otomatis Isi)", "Select Existing Client (Auto-fill)")}</span>
                      </Label>
                      {metaState.clientId && (
                        <button
                          type="button"
                          onClick={() => setMetaState((v) => ({ ...v, clientId: "" }))}
                          className="text-[11px] text-muted-foreground hover:text-destructive transition-colors"
                        >
                          {t("Hapus Pilihan", "Clear Selection")}
                        </button>
                      )}
                    </div>
                    <Select
                      value={metaState.clientId || "custom"}
                      onValueChange={(val) => {
                        if (val === "custom") {
                          setMetaState((v) => ({ ...v, clientId: "" }));
                          return;
                        }
                        const found = clientsList.find((c) => c.id === val);
                        if (found) {
                          setMetaState((v) => ({
                            ...v,
                            clientId: found.id,
                            clientName: found.name,
                            clientEmail: found.email || v.clientEmail,
                            companyName: found.companyName || v.companyName,
                          }));
                          toast.success(t(`Data klien "${found.name}" berhasil diisi otomatis`, `Client "${found.name}" data auto-filled`));
                        }
                      }}
                    >
                      <SelectTrigger aria-label={t("Pilih klien tersimpan", "Select existing client")} className="h-9 text-xs bg-background">
                        <SelectValue placeholder={t("Pilih klien dari daftar...", "Select client from list...")} />
                      </SelectTrigger>
                      <SelectContent className="max-h-56">
                        <SelectItem value="custom" className="text-xs text-muted-foreground">
                          {t("-- Input Klien Manual --", "-- Manual Client Input --")}
                        </SelectItem>
                        {clientsList.map((c) => (
                          <SelectItem key={c.id} value={c.id} className="text-xs font-medium">
                            {c.name} {c.companyName ? `(${c.companyName})` : c.email ? `(${c.email})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="document-client-name" className="text-xs font-semibold text-foreground">{t("Nama Klien", "Client Name")}</Label>
                    <Input id="document-client-name"
                      value={metaState.clientName}
                      onChange={(e) => setMetaState((v) => ({ ...v, clientName: e.target.value }))}
                      placeholder="e.g. John Doe"
                      required
                      className="text-xs sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="document-client-email" className="text-xs font-semibold text-foreground">{t("Email Klien", "Client Email")}</Label>
                    <Input id="document-client-email"
                      type="email"
                      value={metaState.clientEmail}
                      onChange={(e) => setMetaState((v) => ({ ...v, clientEmail: e.target.value }))}
                      placeholder="e.g. client@example.com"
                      className="text-xs sm:text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="document-company-name" className="text-xs font-semibold text-foreground">{t("Nama Perusahaan", "Company Name")}</Label>
                    <Input id="document-company-name"
                      value={metaState.companyName}
                      onChange={(e) => setMetaState((v) => ({ ...v, companyName: e.target.value }))}
                      placeholder="e.g. Acme Corp"
                      className="text-xs sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="document-valid-until" className="text-xs font-semibold text-foreground">{t("Masa Berlaku (Valid Until)", "Valid Until")}</Label>
                    <Input id="document-valid-until"
                      type="date"
                      value={metaState.validUntil}
                      onChange={(e) => setMetaState((v) => ({ ...v, validUntil: e.target.value }))}
                      className="text-xs sm:text-sm"
                    />
                  </div>
                </div>

                {kind === "contract" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="document-contract-number" className="text-xs font-semibold text-foreground">{t("Nomor Kontrak", "Contract Number")}</Label>
                    <Input id="document-contract-number"
                      value={metaState.contractNumber}
                      onChange={(e) => setMetaState((v) => ({ ...v, contractNumber: e.target.value }))}
                      placeholder="CONT-2026-0001"
                      className="text-xs sm:text-sm"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Proposal Financial / Payment Terms Card */}
            {kind === "proposal" && (
              <div className="rounded-2xl border border-border/80 bg-background p-6 sm:p-8 shadow-xs space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-foreground">{t("Ketentuan Pembayaran & Pajak", "Payment Terms & Tax Rules")}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t("Atur persentase pajak dan uang muka (DP). Rincian harga diatur langsung pada Pricing Table di tab BUILD.", "Set tax and down payment percentages. Item details are configured directly in the Pricing Table under BUILD.")}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <Label htmlFor="proposal-tax-rate" className="text-xs font-semibold text-foreground">{t("Pajak / Tax (%)", "Tax Rate (%)")}</Label>
                    <Input id="proposal-tax-rate"
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={metaState.taxRate}
                      onChange={(e) => setMetaState((v) => ({ ...v, taxRate: Number(e.target.value) || 0 }))}
                      className="text-xs sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="proposal-down-payment" className="text-xs font-semibold text-foreground">{t("Down Payment / DP (%)", "Down Payment (%)")}</Label>
                    <Input id="proposal-down-payment"
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      value={metaState.downPaymentPercent}
                      onChange={(e) => setMetaState((v) => ({ ...v, downPaymentPercent: Number(e.target.value) || 0 }))}
                      className="text-xs sm:text-sm"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-primary/20 bg-primary/[0.02] text-xs text-muted-foreground flex items-center gap-2">
                  <Coins className="h-4 w-4 text-primary shrink-0" />
                  <span>
                    {t(
                      "Kalkulasi total proposal dan nominal DP terhubung otomatis dengan Pricing Table di badan dokumen.",
                      "Proposal total and down payment amounts sync automatically with the Pricing Table in your document body."
                    )}
                  </span>
                </div>
              </div>
            )}

            {/* SECTION: URL & SLUG SETTINGS */}
            <div className="rounded-2xl border border-border/80 bg-background p-6 sm:p-8 shadow-xs space-y-4">
              <div>
                <h3 className="text-base font-bold text-foreground">{t("Pengaturan URL & Slug", "URL & Slug Settings")}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t("Tentukan alamat slug unik untuk tautan dokumen publik Anda.", "Define the unique URL slug for your public document link.")}
                </p>
              </div>

              <div className="space-y-3 pt-1">
                <div className="space-y-1.5">
                  <Label htmlFor="document-custom-slug" className="text-xs font-semibold text-foreground">
                    {t("Slug URL", "URL Slug")}
                  </Label>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-muted-foreground bg-muted px-2.5 py-2 rounded-lg border border-border/60 whitespace-nowrap">
                      {baseUrl}/{kind === "proposal" ? "proposal" : "contract"}/
                    </span>
                    <Input
                      id="document-custom-slug"
                      value={customSlug || (documentMeta?.id ? `${kind}-${documentMeta.id.slice(0, 8)}` : "")}
                      onChange={(e) => setCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))}
                      disabled={!isPaidPlan}
                      readOnly={!isPaidPlan}
                      placeholder="your-url"
                      className="font-mono text-xs sm:text-sm"
                    />
                  </div>
                  {!isPaidPlan && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {t("Upgrade untuk memakai slug / URL kustom.", "Upgrade to use a custom slug / URL.")}{" "}
                      <a href="/app/billing" className="font-medium text-primary underline">{t("Upgrade Plan", "Upgrade Plan")}</a>
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Save Button Removed - Unified 1 Save Button on Top Header */}
          </form>
        </div>
      )}

      {/* ── TAB 3: PUBLISH (Sharing, WhatsApp, QR, & Embed Widget) ── */}
      {activeTab === "publish" && (
        <div className="flex-1 overflow-y-auto bg-muted/30 p-4 sm:p-8 custom-scrollbar">
          <div className="mx-auto max-w-2xl space-y-4">
            {/* A draft URL is reachable but has no approval/signature controls;
                sendProposal/sendContract writes the token that activates it. */}
            {isDraftDoc && (
              <div className="w-full rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-amber-700">{t("Link belum aktif", "Link not active yet")}</p>
                  <p className="text-[11px] text-amber-700/80 leading-relaxed">
                    {kind === "proposal"
                      ? t(
                          "Kirim proposal ke klien untuk mengaktifkan link. Selama masih draft, halaman publik belum bisa menerima persetujuan.",
                          "Send the proposal to activate the link. While still a draft, the public page cannot accept an approval."
                        )
                      : t(
                          "Kirim kontrak untuk mengaktifkan link penandatanganan. Selama masih draft, halaman publik belum bisa ditandatangani.",
                          "Send the contract to activate the signing link. While still a draft, the public page cannot be signed."
                        )}
                  </p>
                </div>
              </div>
            )}
            <UnifiedPublishView
          type={kind === "proposal" ? "proposal" : "contract"}
          title={docTitle}
          shareUrl={fullShareUrl}
          previewUrl={fullShareUrl}
          embedCode={`<iframe src="${fullShareUrl}" width="100%" height="700" frameborder="0" style="border-radius: 16px; border: 1px solid #e2e8f0; width: 100%;"></iframe>`}
          hasSaved={true}
          sendSlot={
            kind === "proposal" ? (
              <SendProposalButton
                proposalId={proposalMeta?.id || ""}
                status={docStatus}
                title={metaState.title || undefined}
                clientName={metaState.clientName || undefined}
                clientEmail={metaState.clientEmail || null}
                labelSend={t("Kirim proposal", "Send proposal")}
                labelResend={t("Kirim ulang", "Resend")}
                successMessage={t(
                  "Proposal siap dibagikan. Salin tautan ke klien.",
                  "Proposal is ready to share. Copy the link for your client."
                )}
                onSent={() => setDocStatus("sent")}
              />
            ) : (
              <SendContractButton
                contractId={documentMeta?.id || ""}
                status={docStatus}
                title={metaState.title || undefined}
                clientName={metaState.clientName || undefined}
                clientEmail={metaState.clientEmail || null}
                labelSend={t("Kirim untuk tanda tangan", "Send for signature")}
                labelResend={t("Kirim ulang", "Resend")}
                successMessage={t(
                  "Kontrak siap ditandatangani klien. Salin tautannya.",
                  "Contract is ready for the client's signature. Copy the link."
                )}
                onSent={() => setDocStatus("sent")}
              />
            )
          }
            />
          </div>
        </div>
      )}

      {/* ── MODAL: STARTER TEMPLATES SELECTOR ── */}
      {templateDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in-0 duration-200">
          <div className="w-full max-w-lg rounded-2xl border border-border/80 bg-background p-6 shadow-xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <LayoutTemplate className="h-5 w-5 text-primary" />
                <h3 className="font-bold text-base text-foreground">{t("Pilih Starter Template", "Select Starter Template")}</h3>
              </div>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setTemplateDialogOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed shrink-0">
              {t(
                "Gunakan struktur dokumen profesional standar atau template custom workspace yang sudah dilengkapi pasal & smart variable siap pakai.",
                "Apply standard professional document templates or custom workspace templates equipped with clauses & smart variables."
              )}
            </p>

            <div className="space-y-2 pt-1 overflow-y-auto pr-1 flex-1 custom-scrollbar">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                {t("Standard Industry Presets", "Standard Industry Presets")}
              </p>

              {kind === "proposal" ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildProposalStarterBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Standard Web & Tech Development Proposal
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Brand header logo, executive summary, tech scope, investment table, milestones, & terms.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildBrandDesignProposalBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Brand Identity & UI/UX Design Proposal
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Creative direction, Figma prototypes, design system deliverables, revision tiers & pricing.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildMarketingProposalBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Digital Marketing & Growth Retainer
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Strategic growth objectives, social/ads execution, monthly retainer table & SLA metrics.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildContractStarterBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Master Service Agreement (MSA)
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Comprehensive parties, services, payment, confidentiality, IP transfer, liability & signatures.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildNdaContractBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Mutual Non-Disclosure Agreement (NDA)
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Confidential information protection, disclosure limitations, duration clauses & signature.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const tpl = buildRetainerContractBlocks();
                      setSelectedTemplateBlocks(tpl);
                      if (blocks.length > 0) setShowTemplateConfirm(true);
                      else applyStarterTemplate(tpl);
                    }}
                    className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground group-hover:text-primary">
                        Monthly Retainer & Support Agreement
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        Monthly recurring support hours, SLA response times, recurring billing terms & sign-off.
                      </p>
                    </div>
                    <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                  </button>
                </>
              )}

              {/* Workspace Saved Custom Templates */}
              {savedTemplates.length > 0 && (
                <div className="pt-3 space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {t("Template Kustom Workspace", "Workspace Saved Templates")}
                  </p>
                  {savedTemplates.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        let tpl: DocumentBlock[] = [];
                        if (Array.isArray(st.contentBlocks) && st.contentBlocks.length > 0) {
                          tpl = st.contentBlocks as DocumentBlock[];
                        } else if (st.body) {
                          tpl = [
                            { id: crypto.randomUUID(), type: "logo", align: "center", logoSize: "md" },
                            { id: crypto.randomUUID(), type: "heading", level: 1, content: st.name, align: "center" },
                            { id: crypto.randomUUID(), type: "divider" },
                            { id: crypto.randomUUID(), type: "text", content: st.body },
                            { id: crypto.randomUUID(), type: "signature" },
                          ];
                        } else {
                          tpl = kind === "contract" ? buildContractStarterBlocks() : buildProposalStarterBlocks();
                        }
                        setSelectedTemplateBlocks(tpl);
                        if (blocks.length > 0) setShowTemplateConfirm(true);
                        else applyStarterTemplate(tpl);
                      }}
                      className="w-full p-3.5 rounded-xl border border-border/80 hover:border-primary/50 hover:bg-primary/5 bg-card text-left transition-all flex items-center justify-between group"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="text-xs font-bold text-foreground group-hover:text-primary truncate">{st.name}</p>
                        <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                          {t("Template kustom tersimpan di Template Center", "Saved custom template from Template Center")}
                        </p>
                      </div>
                      <CheckCircle className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: CONFIRM TEMPLATE OVERWRITE ── */}
      {showTemplateConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="max-w-sm rounded-2xl border border-border/80 bg-background p-6 shadow-xl space-y-3">
            <h3 className="font-bold text-sm text-foreground">{t("Ganti dengan template?", "Replace with template?")}</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t(
                "Dokumen ini sudah berisi konten. Semua blok saat ini akan digantikan dengan template yang dipilih. Lanjutkan?",
                "This document already has content. All current blocks will be replaced with the chosen template. Continue?"
              )}
            </p>
            <div className="flex gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1 text-xs"
                onClick={() => {
                  setShowTemplateConfirm(false);
                  setSelectedTemplateBlocks(null);
                }}
              >
                {t("Batal", "Cancel")}
              </Button>
              <Button
                type="button"
                className="flex-1 text-xs font-semibold bg-primary text-primary-foreground"
                onClick={() => applyStarterTemplate(selectedTemplateBlocks || undefined)}
              >
                {t("Ganti Saja", "Replace Anyway")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
