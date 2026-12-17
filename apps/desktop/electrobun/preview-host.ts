import manifestSource from "../../../agents/revoke-user-sessions/manifest.yaml" with { type: "text" };
import { createPreviewWorkflow, previewDataFolder } from "./workflow.js";
import type { PreviewApi } from "./contracts.js";

export function createPreviewHost(): PreviewApi {
  const workflow = createPreviewWorkflow(previewDataFolder(), manifestSource);
  let ready = false;
  return {
    async load() {
      try {
        return workflow.load();
      } catch (error) {
        throw new Error("The preview database could not be opened. Check local disk space and data folder permissions, then retry.", { cause: error });
      }
    },
    review: workflow.review,
    apply: workflow.apply,
    async ready() {
      if (!ready) console.log("OPENADMINOS_PREVIEW_READY");
      ready = true;
    },
  };
}
