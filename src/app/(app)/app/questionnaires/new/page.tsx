import { requireWorkspaceWritableOrRedirect } from "@/lib/require-workspace-owner";
import { QuestionnaireBuilder } from "@/components/questionnaires/questionnaire-builder";
import { createT, getCurrentLang } from "@/lib/i18n";

export default async function NewQuestionnairePage() {
  const { workspaceId } = await requireWorkspaceWritableOrRedirect("/app/questionnaires");
  const lang = await getCurrentLang();
  const t = createT(lang);

  return (
    <QuestionnaireBuilder
      workspaceId={workspaceId}
      initial={{
        name: t("Formulir Baru", "New Form"),
        slug: null,
        description: "",
        schema: [
          {
            id: "field_1",
            type: "text",
            label: t("Nama Lengkap", "Full Name"),
            required: false,
            placeholder: t("Masukkan nama Anda", "Enter your name"),
            colSpan: "full",
          },
          {
            id: "field_2",
            type: "email",
            label: t("Email Bisnis", "Business Email"),
            required: false,
            placeholder: t("email@perusahaan.com", "email@company.com"),
            colSpan: "half",
          },
          {
            id: "field_3",
            type: "phone",
            label: t("Nomor WhatsApp", "WhatsApp Number"),
            required: false,
            placeholder: "+62 812...",
            colSpan: "half",
          },
        ],
      }}
    />
  );
}
