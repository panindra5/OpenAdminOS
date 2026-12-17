import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { IpcMainInvokeEvent } from "electron";
import { getAzureBillingOverview, listAzureBillingAccounts, requireAzureBillingView } from "./azure-billing.js";

const origin = "https://management.azure.com";
const accountsPath = "/providers/Microsoft.Billing/billingAccounts";
const tenantId = "11111111-1111-1111-1111-111111111111";
const otherTenant = "22222222-2222-2222-2222-222222222222";

test("billing requires the main window's top frame on the billing page", () => {
  const url = "file:///application/dist/index.html#/connections/billing";
  const mainFrame = { url } as Electron.WebFrameMain;
  const sender = { mainFrame } as Electron.WebContents;
  const event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame"> = { sender, senderFrame: mainFrame };
  assert.doesNotThrow(() => requireAzureBillingView(event, sender));
  assert.throws(() => requireAzureBillingView({ ...event, senderFrame: { url } as Electron.WebFrameMain }, sender), /main window/);
  assert.throws(() => requireAzureBillingView(event, { mainFrame }), /main window/);
  assert.throws(() => requireAzureBillingView({ ...event, senderFrame: null }, sender), /main window/);
  const chatFrame = { url: "file:///application/dist/index.html#/chat" } as Electron.WebFrameMain;
  const chatSender = { mainFrame: chatFrame } as Electron.WebContents;
  assert.throws(() => requireAzureBillingView({ sender: chatSender, senderFrame: chatFrame }, chatSender), /Open Azure Billing/);
});

function account(name: string, primaryBillingTenantId = tenantId) {
  return { name, properties: { primaryBillingTenantId, displayName: `Account ${name}`, hasReadAccess: true } };
}

function fixture(respond: (url: URL, init?: RequestInit) => Response) {
  const paths: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input.toString());
    assert.equal(url.origin, origin);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-arm-token");
    paths.push(url.pathname);
    return respond(url, init);
  };
  return { paths, tenantId, accessToken: "synthetic-arm-token", signal: new AbortController().signal, fetch };
}

test("lists only accounts with a verified primary tenant and follows an ARM collection link", async () => {
  const context = fixture(url => Response.json(url.searchParams.has("next")
    ? { value: [account("second"), account("unrelated", otherTenant)] }
    : {
      value: [account("first"), { name: "missing-tenant", properties: { hasReadAccess: true } }],
      nextLink: `${origin}${accountsPath}?next=1`,
    }));
  const result = await listAzureBillingAccounts(context);
  assert.deepEqual(result, {
    items: [{ name: "first", displayName: "Account first" }, { name: "second", displayName: "Account second" }],
    truncated: false,
  });
  assert.deepEqual(context.paths, [accountsPath, accountsPath]);
});

test("refuses page links outside the requested collection before sending a token", async () => {
  for (const nextLink of [`https://example.invalid${accountsPath}`, `${origin}${accountsPath}/other/invoices`]) {
    const context = fixture(() => Response.json({ value: [account("first")], nextLink }));
    await assert.rejects(listAzureBillingAccounts(context), /invalid page link/);
    assert.deepEqual(context.paths, [accountsPath]);
  }
});

test("refuses invoice and spend reads for another tenant's account", async () => {
  const context = fixture(() => Response.json(account("elsewhere", otherTenant)));
  await assert.rejects(getAzureBillingOverview(context, "elsewhere"), /active organization/);
  assert.deepEqual(context.paths, [`${accountsPath}/elsewhere`]);
});

test("keeps currencies separate, reads invoice dates and reports an unavailable alert section", async () => {
  const context = fixture((url, init) => {
    if (url.pathname.endsWith("/alerts")) return new Response("sensitive raw service error", { status: 403 });
    if (url.pathname.endsWith("/invoices")) {
      assert.equal(url.searchParams.get("periodStartDate"), "2026-09-17");
      assert.equal(url.searchParams.get("periodEndDate"), "2026-12-16");
      return Response.json({ value: [{ name: "I1", properties: {
        invoiceDate: "2026-12-01",
        status: "Due",
        amountDue: { value: 5, currency: "INR" },
      } }] });
    }
    if (url.pathname.endsWith("/query")) {
      assert.equal(init?.method, "POST");
      assert.equal(JSON.parse(String(init?.body)).timeframe, "MonthToDate");
      return Response.json({ properties: {
        columns: [{ name: "Currency" }, { name: "Cost" }],
        rows: [["INR", 80], ["USD", 4], ["INR", 10]],
      } });
    }
    return Response.json(account("current"));
  });
  const overview = await getAzureBillingOverview(context, "current", new Date("2026-12-16T12:00:00Z"));
  assert.deepEqual(overview.spend, { status: "ready", data: [{ amount: 90, currency: "INR" }, { amount: 4, currency: "USD" }] });
  assert.deepEqual(overview.invoices, { status: "ready", data: { items: [{
    number: "I1", issuedAt: "2026-12-01", dueAt: null, status: "Due", amountDue: { amount: 5, currency: "INR" },
  }], truncated: false } });
  assert.equal(overview.alerts.status, "unavailable");
  if (overview.alerts.status === "unavailable") {
    assert.match(overview.alerts.reason, /check your Billing or Cost Management role/);
    assert.doesNotMatch(overview.alerts.reason, /sensitive raw service error/);
  }
});

test("the desktop host acquires a delegated ARM token only for the active connection", async t => {
  const { AppStateStore } = await import("./state.js");
  const dir = await mkdtemp(join(tmpdir(), "openadminos-azure-billing-"));
  const filePath = join(dir, "state.json");
  const identity = { username: "admin@example.test", homeAccountId: "admin", tenantId };
  const tenant = { ...identity, id: tenantId, displayName: "Active tenant", addedAt: "2026-12-16T12:00:00Z" };
  await writeFile(filePath, JSON.stringify({
    tenants: [tenant, { ...tenant, id: otherTenant }],
    activeTenantId: tenantId,
    installedAgents: [],
    runs: [],
  }));
  const store = new AppStateStore({ filePath, statsApiUrl: "", tokenStore: {
    read: async () => "",
    write: async () => undefined,
  } });
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const requests: unknown[] = [];
  const acquired = { tenantId, account: identity, accessToken: "synthetic-arm-token" };
  let delayToken: (() => Promise<typeof acquired>) | undefined;
  Object.defineProperty(store, "msalClientForTenant", { value: () => ({
    getTokenCache: () => ({ getAllAccounts: async () => [identity] }),
    acquireTokenSilent: async (request: unknown) => {
      requests.push(request);
      return delayToken ? delayToken() : acquired;
    },
  }) });
  const network = t.mock.method(globalThis, "fetch", fixture(() => Response.json({ value: [account("current")] })).fetch);
  await assert.rejects(store.listAzureBillingAccounts(otherTenant), /active Microsoft organization/);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(requests, []);

  assert.equal((await store.listAzureBillingAccounts(tenantId)).items[0]?.name, "current");
  assert.deepEqual(requests, [{
    account: identity,
    authority: `https://login.microsoftonline.com/${tenantId}`,
    scopes: ["https://management.azure.com/user_impersonation"],
    forceRefresh: true,
  }]);
  assert.equal(network.mock.callCount(), 1);

  // Keep acquisition pending across the organization changes. Skip the
  // app snapshot refresh so the test exercises only the state transition.
  Object.defineProperty(store, "getAppState", { value: async () => ({}) });
  let tokenStarted!: () => void;
  let finishToken!: (value: typeof acquired) => void;
  const started = new Promise<void>(resolve => { tokenStarted = resolve; });
  const token = new Promise<typeof acquired>(resolve => { finishToken = resolve; });
  delayToken = () => {
    tokenStarted();
    return token;
  };
  const stopped = assert.rejects(store.listAzureBillingAccounts(tenantId), /active Microsoft connection changed/);
  await started;
  await assert.rejects(store.listAzureBillingAccounts(tenantId), /request is still running/);
  await store.setActiveTenant(otherTenant);
  await store.setActiveTenant(tenantId);
  finishToken(acquired);
  await stopped;
  assert.equal(network.mock.callCount(), 1);

  delayToken = undefined;
  assert.equal((await store.listAzureBillingAccounts(tenantId)).items[0]?.name, "current");
  assert.equal(network.mock.callCount(), 2);
});
