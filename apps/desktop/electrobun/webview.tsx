import { Electroview } from "electrobun/view";
import { createRoot } from "react-dom/client";
import "../src/styles/globals.css";
import { Preview } from "./Preview";
import type { PreviewApi, PreviewRpc } from "./contracts";

declare global {
  interface Window { openAdminOSPreview?: PreviewApi }
}

function connectPreview(): PreviewApi {
  if (window.openAdminOSPreview) return window.openAdminOSPreview;
  const view = new Electroview({ rpc: Electroview.defineRPC<PreviewRpc>({ handlers: {} }) });
  if (!view.rpc) throw new Error("The desktop bridge could not be opened. Restart the preview and try again.");
  // The RPC proxy inherits Function methods, including apply.
  const { request } = view.rpc;
  return {
    load: () => request("load"),
    review: userId => request("review", userId),
    apply: approval => request("apply", approval),
    ready: () => request("ready"),
  };
}

const root = createRoot(document.getElementById("root")!);
try {
  root.render(<Preview api={connectPreview()} />);
} catch (error) {
  root.render(<p role="alert">{error instanceof Error ? error.message : String(error)}</p>);
}
