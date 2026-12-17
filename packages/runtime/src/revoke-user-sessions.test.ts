import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { RunContext } from "@openadminos/agent-sdk";
import { agentTemplateToRegistrySummary, parseAgentTemplate, runAgentTemplateApply, runAgentTemplatePlan } from "./agent-template.js";
import { appVersionSatisfies } from "./index.js";

const source = readFileSync(new URL("../../../agents/revoke-user-sessions/manifest.yaml", import.meta.url), "utf8");
const manifest = parseAgentTemplate(source);
const userId = "12345678-1234-4234-8234-123456789abc";
const user = { id: userId, displayName: "A User", userPrincipalName: "a@example.test", userType: "Member" };

function fixture(options: { selection?: string; row?: unknown; writeResponse?: unknown } = {}) {
  const calls: Array<{ method: string; path: string; headers?: Record<string, string> }> = [];
  const ctx = {
    agent: { id: "revoke-user-sessions" },
    settings: { userId: options.selection ?? userId },
    providerId: "ollama", realWrites: true,
    graph: { async request(request: { method: string; path: string; headers?: Record<string, string> }) {
      calls.push(request);
      return request.method === "GET" ? (options.row ?? user) : (options.writeResponse ?? { value: true });
    } },
    llm: { available: true, async complete() { return { text: "The user must sign in again; this may take several minutes.", model: "test" }; } },
    log() {},
    async step(_label: string, _detail: string | undefined, fn: () => Promise<unknown>) { return fn(); },
  } as unknown as RunContext;
  return { ctx, calls };
}

describe("revoke-user-sessions agent", () => {
  it("declares least-privilege scopes and plans only the selected user before apply", async () => {
    const summary = agentTemplateToRegistrySummary(manifest);
    assert.deepEqual(summary.scopes.sort(), ["User.Read.All", "User.RevokeSessions.All"]);
    assert.deepEqual(summary.services, ["entra"]);
    assert.equal(appVersionSatisfies("0.8.1", summary.minAppVersion!), false);
    assert.equal(appVersionSatisfies("0.8.2-nightly.20261217000000", summary.minAppVersion!), true);
    const { ctx, calls } = fixture();
    const plan = await runAgentTemplatePlan(manifest, ctx);
    assert.deepEqual(calls.map(c => c.method), ["GET"]);
    assert.equal(plan.confirmationPhrase, "REVOKE 1 USER SESSION");
    assert.equal(plan.actions.length, 1);
    assert.deepEqual(plan.actions[0]?.request, { method: "POST", path: `/users/${userId}/revokeSignInSessions` });
    assert.match(plan.actions[0]?.label ?? "", /a@example\.test/);
    const result = await runAgentTemplateApply(manifest, ctx, plan);
    assert.equal((result.result as { successCount: number }).successCount, 1);
    assert.deepEqual(calls.map(c => c.method), ["GET", "POST"]);
    assert.deepEqual(calls[1]?.headers, { "Content-Type": "application/json" });
  });

  it("rejects malformed or missing selections before any Graph request", async () => {
    for (const selection of ["", "../me", `${userId}/revokeSignInSessions`, "a@example.test"]) {
      const { ctx, calls } = fixture({ selection });
      await assert.rejects(runAgentTemplatePlan(manifest, ctx), /Select one user/);
      assert.deepEqual(calls, []);
    }
  });

  it("refuses guests, mismatched identities, and incomplete records", async () => {
    for (const row of [{ ...user, userType: "Guest" }, { ...user, id: "22345678-1234-4234-8234-123456789abc" }, { ...user, userPrincipalName: null }]) {
      const { ctx, calls } = fixture({ row });
      await assert.rejects(runAgentTemplatePlan(manifest, ctx), /Nothing was changed/);
      assert.deepEqual(calls.map(c => c.method), ["GET"]);
    }
  });

  it("reports a Graph response that does not confirm revocation as a failure", async () => {
    const { ctx } = fixture({ writeResponse: { value: false } });
    const plan = await runAgentTemplatePlan(manifest, ctx);
    const result = await runAgentTemplateApply(manifest, ctx, plan);
    const detail = result.result as { successCount: number; failureCount: number; failed: Array<{ error: string }> };
    assert.equal(detail.successCount, 0);
    assert.equal(detail.failureCount, 1);
    assert.match(detail.failed[0]?.error ?? "", /not completed/);
  });

  it("accepts a successful Graph response with no body", async () => {
    const { ctx } = fixture();
    const plan = await runAgentTemplatePlan(manifest, ctx);
    ctx.graph.request = async () => undefined;
    const result = await runAgentTemplateApply(manifest, ctx, plan);
    assert.equal((result.result as { successCount: number }).successCount, 1);
  });
});
