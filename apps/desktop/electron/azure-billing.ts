import type {
  AzureBillingAccount,
  AzureBillingAlert,
  AzureBillingInvoice,
  AzureBillingList,
  AzureBillingMoney,
  AzureBillingOverview,
  AzureBillingSection,
} from "@openadminos/agent-sdk";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { AZURE_BILLING_PATH } from "../src/shared/azure-billing-route.js";

export const AZURE_BILLING_SCOPE = "https://management.azure.com/user_impersonation";
const ARM_ORIGIN = "https://management.azure.com";
const ACCOUNTS_PATH = "/providers/Microsoft.Billing/billingAccounts";
const BILLING_VERSION = "2024-04-01";
const COST_VERSION = "2025-03-01";
const MAX_PAGES = 5;
const MAX_ROWS = 200;
const MAX_BYTES = 2 * 1024 * 1024;

export function isAzureBillingView(url: string): boolean {
  const route = URL.parse(url)?.hash.slice(1).split("?", 1)[0];
  return route === AZURE_BILLING_PATH;
}

export function requireAzureBillingView(
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
  mainContents: Pick<WebContents, "mainFrame"> | undefined,
): void {
  if (!mainContents || !event.senderFrame || event.sender !== mainContents || event.senderFrame !== mainContents.mainFrame ||
      !isAzureBillingView(event.senderFrame.url)) {
    throw new Error("Open Azure Billing from Connections in the main window.");
  }
}

interface BillingContext {
  tenantId: string;
  accessToken: string;
  signal: AbortSignal;
  fetch: typeof fetch;
}

export async function listAzureBillingAccounts(context: BillingContext): Promise<AzureBillingList<AzureBillingAccount>> {
  const accounts = await list(context, endpoint(ACCOUNTS_PATH, BILLING_VERSION), item => ownedAccount(item, context.tenantId));
  accounts.items.sort((left, right) => left.displayName.localeCompare(right.displayName));
  return accounts;
}

export async function getAzureBillingOverview(
  context: BillingContext,
  accountName: string,
  now = new Date(),
): Promise<AzureBillingOverview> {
  if (!isAccountName(accountName)) throw new Error("Select a billing account from the Azure Billing list.");
  const accountPath = `${ACCOUNTS_PATH}/${encodeURIComponent(accountName)}`;
  const raw = await request(context, endpoint(accountPath, BILLING_VERSION));
  const account = ownedAccount(raw, context.tenantId);
  if (!account || account.name.toLowerCase() !== accountName.toLowerCase()) {
    throw new Error("This billing account could not be verified for the active organization. Refresh the account list and select another account.");
  }

  const invoicesUrl = endpoint(`${accountPath}/invoices`, BILLING_VERSION);
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - 90);
  invoicesUrl.searchParams.set("periodStartDate", from.toISOString().slice(0, 10));
  invoicesUrl.searchParams.set("periodEndDate", now.toISOString().slice(0, 10));
  const alertsUrl = endpoint(`${accountPath}/providers/Microsoft.CostManagement/alerts`, COST_VERSION);
  const costUrl = endpoint(`${accountPath}/providers/Microsoft.CostManagement/query`, COST_VERSION);
  const [spend, invoices, alerts] = await Promise.all([
    section(async () => costTotals(await request(context, costUrl, {
      type: "ActualCost",
      timeframe: "MonthToDate",
      dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } } },
    }))),
    section(() => list(context, invoicesUrl, invoiceOf)),
    section(() => list(context, alertsUrl, alertOf)),
  ]);
  context.signal.throwIfAborted();
  return { account, spend, invoices, alerts };
}

function endpoint(path: string, version: string): URL {
  const url = new URL(path, ARM_ORIGIN);
  url.searchParams.set("api-version", version);
  return url;
}

async function request(context: BillingContext, url: URL, query?: object): Promise<unknown> {
  context.signal.throwIfAborted();
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]);
  try {
    const response = await context.fetch(url, {
      headers: {
        authorization: `Bearer ${context.accessToken}`,
        accept: "application/json",
        ...(query ? { "content-type": "application/json" } : {}),
      },
      ...(query ? { method: "POST", body: JSON.stringify(query) } : {}),
      redirect: "error",
      signal,
    });
    if (response.status === 204) return undefined;
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new AzureBillingError(response.status);
    }
    return await readJson(response);
  } catch (error) {
    context.signal.throwIfAborted();
    if (error instanceof AzureBillingError) throw error;
    if (signal.aborted) throw new Error("Azure Billing timed out. Refresh to try again.");
    throw new Error("Azure Billing did not return a readable response. Check the connection or open Cost Management + Billing in Azure.");
  }
}

class AzureBillingError extends Error {
  constructor(status: number) {
    super(status === 401
      ? "Azure Billing needs a new Microsoft sign-in. Choose Refresh accounts."
      : status === 403
        ? "Microsoft denied access. Ask the billing account owner to check your Billing or Cost Management role."
        : status === 429
          ? "Azure Billing is limiting requests. Wait a minute and refresh."
          : `Azure Billing returned HTTP ${status}. Check whether this billing agreement supports the view in the Azure portal.`);
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing Azure Billing response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new Error("Azure Billing response exceeded the page size limit.");
      json += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function list<T>(
  context: BillingContext,
  initial: URL,
  convert: (value: unknown) => T | undefined,
): Promise<AzureBillingList<T>> {
  const items: T[] = [];
  const seen = new Set<string>();
  let next = initial;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    seen.add(next.href);
    const payload = record(await request(context, next));
    if (!Array.isArray(payload?.value)) throw new Error("Azure Billing returned an incomplete list. Refresh or use the Azure portal.");
    for (const item of payload.value) {
      const value = convert(item);
      if (!value) continue;
      if (items.length === MAX_ROWS) return { items, truncated: true };
      items.push(value);
    }
    if (payload.nextLink == null || payload.nextLink === "") return { items, truncated: false };
    const pageUrl = typeof payload.nextLink === "string" ? URL.parse(payload.nextLink, initial) : null;
    if (!pageUrl || pageUrl.origin !== ARM_ORIGIN || pageUrl.username || pageUrl.password || pageUrl.hash ||
      canonicalPath(pageUrl) !== canonicalPath(initial) || seen.has(pageUrl.href)) {
      throw new Error("Azure Billing returned an invalid page link. Refresh or use the Azure portal.");
    }
    if (items.length === MAX_ROWS) return { items, truncated: true };
    next = pageUrl;
  }
  return { items, truncated: true };
}

function canonicalPath(url: URL): string | undefined {
  if (/%(?:2f|5c)/i.test(url.pathname)) return undefined;
  try {
    return decodeURIComponent(url.pathname).toLowerCase();
  } catch {
    return undefined;
  }
}

async function section<T>(read: () => Promise<T>): Promise<AzureBillingSection<T>> {
  try {
    return { status: "ready", data: await read() };
  } catch (error) {
    return { status: "unavailable", reason: error instanceof Error ? error.message : "Azure Billing could not load this section. Refresh to try again." };
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 256) : undefined;
}

function isAccountName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9:_.-]{0,255}$/i.test(value);
}

function ownedAccount(raw: unknown, tenantId: string): AzureBillingAccount | undefined {
  const item = record(raw);
  const properties = record(item?.properties);
  const name = item?.name;
  if (!isAccountName(name) || properties?.hasReadAccess === false ||
    text(properties?.primaryBillingTenantId)?.toLowerCase() !== tenantId.toLowerCase()) return undefined;
  return { name, displayName: text(properties?.displayName) ?? name };
}

function invoiceOf(raw: unknown): AzureBillingInvoice | undefined {
  const item = record(raw);
  const properties = record(item?.properties);
  const number = text(item?.name);
  if (!number || !properties) return undefined;
  const amount = record(properties.amountDue);
  return {
    number,
    issuedAt: text(properties.invoiceDate) ?? null,
    dueAt: text(properties.dueDate) ?? null,
    status: text(properties.status) ?? "Unknown",
    amountDue: money(amount?.value, amount?.currency),
  };
}

function alertOf(raw: unknown): AzureBillingAlert | undefined {
  const item = record(raw);
  const id = text(item?.name);
  const properties = record(item?.properties);
  if (!id || !properties) return undefined;
  const definition = record(properties.definition);
  return {
    id,
    label: text(properties.costEntityId) ?? text(definition?.type) ?? "Cost alert",
    status: text(properties.status) ?? "Unknown",
    createdAt: text(properties.creationTime) ?? null,
  };
}

function money(amount: unknown, currency: unknown): AzureBillingMoney | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || typeof currency !== "string" || !/^[a-z]{3}$/i.test(currency)) return null;
  return { amount, currency: currency.toUpperCase() };
}

function costTotals(raw: unknown): AzureBillingMoney[] {
  if (raw === undefined) return [];
  const properties = record(record(raw)?.properties);
  if (!Array.isArray(properties?.rows) || !Array.isArray(properties.columns) || properties.nextLink) {
    throw new Error("Azure returned incomplete spend totals. Open Cost Management + Billing to view spend.");
  }
  if (properties.rows.length === 0) return [];
  const amountIndex = properties.columns.findIndex(column => /^(totalcost|cost|pretaxcost)$/i.test(text(record(column)?.name) ?? ""));
  const currencyIndex = properties.columns.findIndex(column => text(record(column)?.name)?.toLowerCase() === "currency");
  const totals = new Map<string, number>();
  for (const row of properties.rows) {
    const value = Array.isArray(row) ? money(row[amountIndex], row[currencyIndex]) : null;
    if (!value) throw new Error("Azure returned spend without a valid amount and currency. Open Cost Management + Billing to view spend.");
    const amount = (totals.get(value.currency) ?? 0) + value.amount;
    if (!Number.isFinite(amount)) throw new Error("Azure returned a spend total outside the supported range. Open Cost Management + Billing to view spend.");
    totals.set(value.currency, amount);
  }
  return Array.from(totals, ([currency, amount]) => ({ amount, currency }));
}
