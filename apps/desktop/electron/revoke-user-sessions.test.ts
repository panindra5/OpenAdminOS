import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { AgentSummary, GraphRequestInput, RunGraphApi, RunLlmApi, RunRecord, TenantRecord } from "@openadminos/agent-sdk";
import { createQueuedRun, executePlan, findRegistryAgentById, toInstalledAgent } from "@openadminos/runtime";
import { graphConnectionBinding, RunService, type RunGraphExecution, type RunPersistedState, type RunServiceHost } from "./runs.js";
import { AppStateStore } from "./state.js";

const id = "12345678-1234-4234-8234-123456789abc";
const original = { id, displayName: "A User", userPrincipalName: "a@example.test", userType: "Member" };
const tenant: TenantRecord = {
  id: "tenant-1", displayName: "Contoso", username: "admin@example.test",
  homeAccountId: "admin-1", addedAt: "2026-12-01T00:00:00.000Z", connectionId: "connection-1",
};

async function prepare(change: "none" | "guest" | "renamed" | "reconnect" | "legacy-reconnect") {
  const registry = findRegistryAgentById("revoke-user-sessions");
  assert.ok(registry);
  const agent: AgentSummary = { ...toInstalledAgent(registry, new Date()), settings: { userId: id } };
  let current = { ...original };
  const reads: GraphRequestInput[] = [], writes: GraphRequestInput[] = [];
  const graph: RunGraphApi = {
    async request(request) {
      if (request.method === "GET") { reads.push(request); return current; }
      writes.push(request); return { value: true };
    },
    async listManagedDevices() { return []; },
    async retireManagedDevice() { throw new Error("Unexpected device write"); },
  };
  const llm: RunLlmApi = {
    available: true,
    async complete() { throw new Error("Runtime streams"); },
    async *stream() { yield { delta: "The user must sign in again.", accumulated: "The user must sign in again.", done: true, model: "test" }; },
  };
  const queued = { ...createQueuedRun({ agent, providerId: "ollama" }), tenantId: tenant.id };
  if (change !== "legacy-reconnect") queued.graphConnectionBinding = graphConnectionBinding(tenant);
  const planned = await executePlan({ agent, run: queued,
    providerId: "ollama", createGraph: () => graph, llm, onProgress() {} });
  assert.equal(planned.status, "awaiting-confirmation", planned.error);
  assert.equal(writes.length, 0);
  let state: RunPersistedState = { activeProviderId: "ollama", activeTenantId: tenant.id, installedAgents: [agent], tenants: [tenant], runs: [planned] };
  let settle!: () => void;
  const done = new Promise<void>(resolve => { settle = resolve; });
  const host = {
    read: async () => state,
    write: async (next: RunPersistedState) => { state = next; },
    serialize: async <T>(task: () => Promise<T>) => task(),
    listProviders: async () => [], buildLlm: async () => llm,
    buildGraph: async () => ({ tenantId: "tenant-1", tenantSession: {} as never, createGraph: () => graph }),
    selfTrainingPromptOverlay: () => undefined, readConnectorConfigs: async () => ({}),
    connectorSecretsFor: () => ({ get: async () => undefined, set: async () => {}, remove: async () => {} }),
    recordLearningEventSafely() {}, emitStateChanged() {}, notifyRunFinished: (_run: RunRecord) => settle(),
    enqueueRunDeliveries: async () => {}, processPendingRunDeliveries: async () => {},
  } satisfies Partial<RunServiceHost>;
  const service = new RunService(host as unknown as RunServiceHost);
  await assert.rejects(service.confirmRun(planned.id, "WRONG", { activeOrganizationOnly: true }), /Confirmation phrase does not match/);
  assert.equal(writes.length, 0);
  state = { ...state, activeTenantId: "tenant-2" };
  await assert.rejects(service.confirmRun(planned.id, planned.plan!.confirmationPhrase, { activeOrganizationOnly: true }), /organization/i);
  assert.equal(writes.length, 0);
  state = { ...state, activeTenantId: "tenant-1" };
  if (change === "reconnect" || change === "legacy-reconnect") {
    state = { ...state, tenants: [{ ...tenant, connectionId: "connection-2", homeAccountId: "admin-2", addedAt: planned.queuedAt }] };
    await assert.rejects(
      service.confirmRun(planned.id, planned.plan!.confirmationPhrase, { activeOrganizationOnly: true }),
      /Microsoft sign-in for this organization changed/,
    );
    return { run: state.runs[0]!, reads, writes };
  }
  if (change === "guest") current = { ...current, userType: "Guest" };
  if (change === "renamed") current = { ...current, userPrincipalName: "new@example.test" };
  await service.confirmRun(planned.id, planned.plan!.confirmationPhrase, { activeOrganizationOnly: true });
  await done;
  return { run: state.runs[0]!, reads, writes };
}

describe("user session revocation approval", () => {
  it("rechecks the user after typed approval before sending one write", async () => {
    const { run, reads, writes } = await prepare("none");
    assert.equal(run.status, "completed", run.error);
    assert.equal(reads.length, 2);
    assert.deepEqual(writes.map(({ method, path }) => ({ method, path })), [{ method: "POST", path: `/users/${id}/revokeSignInSessions` }]);
  });

  it("writes nothing if the user becomes a guest after review", async () => {
    const { run, writes } = await prepare("guest");
    assert.equal(run.status, "failed");
    assert.match(run.error ?? "", /Nothing was changed/);
    assert.deepEqual(writes, []);
  });

  it("refuses an earlier plan after the same tenant reconnects with another admin", async () => {
    for (const change of ["reconnect", "legacy-reconnect"] as const) {
      const { run, reads, writes } = await prepare(change);
      assert.equal(run.status, "awaiting-confirmation");
      assert.equal(reads.length, 1);
      assert.deepEqual(writes, []);
    }
  });

  it("asks for a new review if the selected user's sign-in name changes", async () => {
    const { run, reads, writes } = await prepare("renamed");
    assert.equal(run.status, "failed");
    assert.match(run.error ?? "", /Select Run again to review a fresh plan/);
    assert.equal(reads.length, 2);
    assert.deepEqual(writes, []);
  });

  it("blocks an already-built Graph client after the same account reconnects", async () => {
    const directory = await mkdtemp(join(tmpdir(), "session-revocation-"));
    const filePath = join(directory, "state.json");
    const saveTenant = (record: TenantRecord) => writeFile(filePath, JSON.stringify({
      tenants: [record], activeTenantId: record.id,
    }));
    await saveTenant(tenant);
    let requests = 0;
    const store = new AppStateStore({
      filePath, userDataPath: directory, statsApiUrl: "",
      tokenStore: { read: async () => "", write: async () => {} },
      graphFactory: () => ({
        async request() { requests += 1; return { value: true }; },
        async listManagedDevices() { return []; },
        async retireManagedDevice() {},
      }),
    });
    const host = store as unknown as {
      read(): Promise<Pick<RunPersistedState, "tenants">>;
      buildGraph(...args: Parameters<RunServiceHost["buildGraph"]>): ReturnType<RunServiceHost["buildGraph"]>;
    };
    try {
      const [connection] = (await host.read()).tenants;
      assert.ok(connection);
      const execution: RunGraphExecution = {
        signal: new AbortController().signal,
        graphConnectionBinding: graphConnectionBinding(connection),
        allowInteractive: false,
        onAuthRequired: async () => {},
      };
      const { createGraph } = await host.buildGraph(tenant.id, ["User.RevokeSessions.All"], execution);
      const graph = createGraph(() => {});
      await graph.request({ method: "GET", path: `/users/${id}` });
      await saveTenant({ ...connection, connectionId: "connection-2" });
      await host.read();

      await assert.rejects(host.buildGraph(tenant.id, [], execution), /Microsoft sign-in for this organization changed/);
      await assert.rejects(graph.request({ method: "POST", path: `/users/${id}/revokeSignInSessions` }),
        /Microsoft sign-in for this organization changed/);
      assert.equal(requests, 1);
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
