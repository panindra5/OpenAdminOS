import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createPreviewWorkflow } from "./workflow.js";

const manifest = readFileSync(new URL("../../../agents/revoke-user-sessions/manifest.yaml", import.meta.url), "utf8");

it("requires a typed review, rejects reuse and persists only the approved simulation", async () => {
  const folder = mkdtempSync(join(tmpdir(), "openadminos-electrobun-test-"));
  const preview = createPreviewWorkflow(folder, manifest);
  try {
    const user = preview.load().users[0]!;
    await assert.rejects(preview.review("arbitrary-account"), /synthetic organization/);
    const review = await preview.review(user.id);
    assert.match(review.label, new RegExp(user.displayName));
    await assert.rejects(preview.apply({ id: review.id, phrase: "wrong" }), /Type the displayed phrase/);
    assert.deepEqual(preview.load().runs, []);

    const approval = preview.apply({ id: review.id, phrase: review.phrase });
    await assert.rejects(preview.apply({ id: review.id, phrase: review.phrase }), /review has expired/);
    const state = await approval;
    assert.deepEqual(state.runs.map(run => run.account), [user.userPrincipalName]);
    if (process.platform !== "win32") assert.equal(statSync(join(folder, "preview.db")).mode & 0o777, 0o600);

    const relaunched = createPreviewWorkflow(folder, manifest);
    try {
      assert.deepEqual(relaunched.load().runs, state.runs);
      await assert.rejects(relaunched.apply({ id: review.id, phrase: review.phrase }), /review has expired/);
    } finally {
      relaunched.close();
    }
  } finally {
    preview.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
