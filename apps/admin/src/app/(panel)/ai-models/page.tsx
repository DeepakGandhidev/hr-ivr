import { requireAdminPage } from "@/lib/auth/session";
import { can, refusalReason } from "@/lib/auth/roles";
import { aiModelsView } from "@/lib/ai-models";
import { AiModelsEditor } from "./AiModelsEditor";

export const dynamic = "force-dynamic";

/**
 * Which AI model Pratibha runs on, per job, and the keys for each provider.
 * Also: the workspaces that brought their own model.
 */
export default async function AiModelsPage() {
  const { admin } = await requireAdminPage();
  const view = await aiModelsView();
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">AI models</h1>
          <p className="page-sub">
            Choose the model for live calls, reports and the portal. A switch is tested live before it takes effect, and the next call uses it. Workspaces can also bring their own model; if their key fails, Pratibha falls back to the model chosen here.
          </p>
        </div>
      </div>
      <AiModelsEditor
        view={JSON.parse(JSON.stringify(view))}
        canEdit={can(admin.role, "settings.edit")}
        canKeys={can(admin.role, "settings.owner")}
        refusal={refusalReason(admin.role, "settings.edit")}
        keysRefusal={refusalReason(admin.role, "settings.owner")}
      />
    </>
  );
}
