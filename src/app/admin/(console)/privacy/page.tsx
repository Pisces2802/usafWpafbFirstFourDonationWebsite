import { getTranslations } from "next-intl/server";

import { AdminPage, RequirePermission } from "@/components/admin/admin-page";
import { PrivacyRequests } from "@/components/admin/privacy-requests";
import { adminMetadata } from "@/lib/admin/metadata";

export const generateMetadata = adminMetadata("privacy");

const PrivacyPage = async () => {
  const t = await getTranslations("Admin");

  return (
    <AdminPage title={t("nav.privacy")} lead={t("privacy.lead")}>
      <RequirePermission permission="privacy:requests">
        <PrivacyRequests />
      </RequirePermission>
    </AdminPage>
  );
};

export default PrivacyPage;
