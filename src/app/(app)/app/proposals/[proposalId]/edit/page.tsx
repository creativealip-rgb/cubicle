import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { proposals, workspaces, clients } from "@/db/schema";
import { getWorkspaceForCurrentUser } from "@/lib/workspace";
import { DocumentBlockEditor } from "@/components/documents/document-block-editor";
import { defaultDocumentBlocks, normalizeDocumentBlocks } from "@/lib/document-blocks";
import { buildProposalPlaceholderValues } from "@/lib/document-placeholder-values";
import { saveProposalBlocks } from "@/lib/actions/proposals";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export default async function ProposalEditPage({ params }: { params: Promise<{ proposalId: string }> }) {
  const { proposalId } = await params;
  if (!isUuid(proposalId)) notFound();
  const workspaceId = await getWorkspaceForCurrentUser();
  const [proposal] = await db.select({
    id: proposals.id,
    clientId: proposals.clientId,
    slug: proposals.slug,
    title: proposals.title,
    clientName: proposals.clientName,
    clientEmail: proposals.clientEmail,
    companyName: proposals.companyName,
    proposalNumber: proposals.proposalNumber,
    validUntil: proposals.validUntil,
    subtotal: proposals.subtotal,
    tax: proposals.tax,
    total: proposals.total,
    currency: proposals.currency,
    lineItems: proposals.lineItems,
    downPaymentPercent: proposals.downPaymentPercent,
    contentBlocks: proposals.contentBlocks,
    contentRevision: proposals.contentRevision,
    status: proposals.status,
  })
    .from(proposals).where(and(eq(proposals.id, proposalId), eq(proposals.workspaceId, workspaceId))).limit(1);
  if (!proposal) notFound();
  const blocks = normalizeDocumentBlocks(proposal.contentBlocks, "proposal");
  const [workspace] = await db.select({ name: workspaces.name, billingName: workspaces.billingName, billingAddress: workspaces.billingAddress, logoUrl: workspaces.logoUrl }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const existingClients = await db.select({ id: clients.id, name: clients.name, email: clients.email, companyName: clients.companyName }).from(clients).where(eq(clients.workspaceId, workspaceId));
  const downPaymentAmount = Number(proposal.total) * Number(proposal.downPaymentPercent) / 100;
  const placeholderValues = buildProposalPlaceholderValues({
    clientName: proposal.clientName,
    clientEmail: proposal.clientEmail,
    companyName: proposal.companyName,
    proposalNumber: proposal.proposalNumber,
    validUntil: proposal.validUntil,
    workspaceName: workspace?.billingName || workspace?.name,
    workspaceAddress: workspace?.billingAddress,
    subtotal: Number(proposal.subtotal),
    tax: Number(proposal.tax),
    total: Number(proposal.total),
    downPaymentAmount: Number.isFinite(downPaymentAmount) ? downPaymentAmount : 0,
  });
  async function saveBlocks(next: Parameters<typeof saveProposalBlocks>[1]["contentBlocks"], revision: number) {
    "use server";
    return saveProposalBlocks(proposalId, { contentBlocks: next, revision });
  }
  return (
    <DocumentBlockEditor
      kind="proposal"
      workspaceId={workspaceId}
      workspaceName={workspace?.billingName || workspace?.name}
      workspaceLogoUrl={workspace?.logoUrl}
      initialBlocks={blocks.length ? blocks : defaultDocumentBlocks("proposal")}
      initialRevision={proposal.contentRevision}
      backHref="/app/proposals"
      placeholderValues={placeholderValues}
      saveBlocks={saveBlocks}
      clientsList={existingClients}
      proposalMeta={{
        id: proposal.id,
        clientId: proposal.clientId,
        slug: proposal.slug,
        title: proposal.title,
        clientName: proposal.clientName,
        clientEmail: proposal.clientEmail,
        companyName: proposal.companyName,
        validUntil: proposal.validUntil,
        status: proposal.status,
        downPaymentPercent: Number.isFinite(Number(proposal.downPaymentPercent)) ? Number(proposal.downPaymentPercent) : 0,
        taxRate: (() => {
          const subtotalNum = Number(proposal.subtotal) || 0;
          const taxNum = Number(proposal.tax) || 0;
          return subtotalNum > 0 ? Math.round((taxNum / subtotalNum) * 10000) / 100 : 0;
        })(),
        currency: proposal.currency,
        lineItems: (proposal.lineItems as Array<{ description: string; quantity?: number; unitPrice?: number; amount?: number }> ?? []).map((li) => ({
          description: li.description,
          quantity: li.quantity ?? 1,
          unitPrice: li.unitPrice ?? 0,
        })),
      }}
      onUpdateMeta={async (meta) => {
        "use server";
        const { updateProposal } = await import("@/lib/actions/proposals");
        return updateProposal(proposalId, meta);
      }}
    />
  );
}
