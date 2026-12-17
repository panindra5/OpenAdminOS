import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { PageBody } from "../components/AppShell";
import { Select } from "../components/Select";
import { IconTrend } from "../components/icons";
import { Button, DataTable, EmptyState, PageHeader, Section, type DataTableColumn } from "../components/ui";
import { ipcErrorMessage } from "../shared/ipc-error";
import type {
  AzureBillingAccount,
  AzureBillingAlert,
  AzureBillingInvoice,
  AzureBillingList,
  AzureBillingMoney,
  AzureBillingOverview,
  AzureBillingSection,
  TenantRecord,
} from "../shared/openAdminOS";
import { useAppState } from "../state";

const invoiceColumns: DataTableColumn<AzureBillingInvoice>[] = [
  { id: "number", header: "Invoice", accessor: "number", sortable: true },
  { id: "issuedAt", header: "Issued", accessor: "issuedAt", render: row => date(row.issuedAt), sortable: true },
  { id: "dueAt", header: "Due", accessor: "dueAt", render: row => date(row.dueAt), sortable: true },
  { id: "status", header: "Status", accessor: "status", sortable: true },
  { id: "amountDue", header: "Amount due", align: "right", render: row => row.amountDue ? money(row.amountDue) : "—" },
];

const alertColumns: DataTableColumn<AzureBillingAlert>[] = [
  { id: "label", header: "Alert", accessor: "label", sortable: true },
  { id: "status", header: "Status", accessor: "status", sortable: true },
  { id: "createdAt", header: "Triggered", accessor: "createdAt", render: row => date(row.createdAt), sortable: true },
];

export default function AzureBilling() {
  const { state, loading } = useAppState();
  const tenant = state.tenants.find(item => item.id === state.activeTenantId);
  return (
    <>
      <PageHeader title="Azure Billing" subtitle={tenant?.displayName} />
      <PageBody>
        {loading ? <p role="status" className="p-6">Loading organization…</p> : tenant ? (
          <BillingAccountView key={`${tenant.id}/${tenant.connectionId ?? ""}/${tenant.homeAccountId}`} tenant={tenant} />
        ) : (
          <EmptyState
            icon={<IconTrend />}
            title="Connect an organization"
            description="Azure Billing uses the Microsoft account connected to your active organization."
            action={<Link className="text-sm underline underline-offset-4" to="/connections">Open Connections</Link>}
          />
        )}
      </PageBody>
    </>
  );
}

function BillingAccountView({ tenant }: { tenant: TenantRecord }) {
  const [accounts, setAccounts] = useState<AzureBillingList<AzureBillingAccount>>();
  const [selected, setSelected] = useState("");
  const [overview, setOverview] = useState<AzureBillingOverview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const api = window.openAdminOS;

  async function loadOverview(accountName: string) {
    setSelected(accountName);
    setOverview(undefined);
    if (accountName && api) setOverview(await api.getAzureBillingOverview(tenant.id, accountName));
  }

  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(ipcErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function refreshAccounts() {
    if (!api) return;
    setAccounts(undefined);
    setOverview(undefined);
    const next = await api.listAzureBillingAccounts(tenant.id);
    const preferred = next.items.find(account => account.name === selected)
      ?? (next.items.length === 1 && !next.truncated ? next.items[0] : undefined);
    setAccounts(next);
    await loadOverview(preferred?.name ?? "");
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-6">
      {!api?.listAzureBillingAccounts || !api.getAzureBillingOverview ? (
        <p role="alert">Restart OpenAdminOS to load the Azure Billing connection.</p>
      ) : !accounts ? (
        <EmptyState
          icon={<IconTrend />}
          title="Connect Azure Billing"
          description="View invoices, month-to-date spend and cost alerts using your organization’s Microsoft sign-in and Azure billing role."
          action={<Button disabled={busy} onClick={() => void run(refreshAccounts)}>Connect Azure Billing</Button>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            {accounts.items.length > 0 ? (
              <label className="grid min-w-44 flex-1 gap-1.5 text-sm sm:max-w-96">
                Billing account
                <Select value={selected} disabled={busy} onChange={event => {
                  const value = event.currentTarget.value;
                  void run(() => loadOverview(value));
                }}>
                  <option value="">Select a billing account</option>
                  {accounts.items.map(account => <option key={account.name} value={account.name}>{account.displayName}</option>)}
                </Select>
              </label>
            ) : null}
            {selected ? (
              <Button variant="secondary" disabled={busy} onClick={() => void run(() => loadOverview(selected))}>Refresh data</Button>
            ) : null}
            <Button variant="secondary" disabled={busy} onClick={() => void run(refreshAccounts)}>Refresh accounts</Button>
          </div>
          {accounts.truncated ? <p className="text-sm text-[var(--color-text-muted)]">Only part of the account list is shown. Open Cost Management + Billing in Azure for the full list.</p> : null}
          {accounts.items.length === 0 ? (
            <EmptyState
              icon={<IconTrend />}
              title="No billing accounts found for this organization"
              description="Check your billing account role and primary billing tenant in the Azure portal, then refresh accounts."
            />
          ) : null}
        </>
      )}
      {busy ? <p role="status">Loading Azure Billing…</p> : null}
      {error ? <p role="alert" className="text-sm text-[var(--color-text-soft)]">{error}</p> : null}
      {overview ? <BillingOverview overview={overview} /> : null}
    </div>
  );
}

function BillingOverview({ overview }: { overview: AzureBillingOverview }) {
  return (
    <>
      <Section title="Month-to-date Azure spend">
        <BillingResult result={overview.spend}>
          {totals => totals.length ? (
            <ul className="flex flex-wrap gap-4">
              {totals.map(total => (
                <li key={total.currency} className="min-w-32 rounded-lg border border-[var(--color-border)] p-4">
                  <div className="text-xs text-[var(--color-text-muted)]">{total.currency}</div>
                  <div className="font-mono text-xl">{money(total)}</div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-[var(--color-text-muted)]">Azure reported no spend for this month.</p>}
        </BillingResult>
      </Section>
      <Section title="Invoices · Last 90 days">
        <BillingResult result={overview.invoices}>
          {({ items, truncated }) => (
            <>
              <DataTable columns={invoiceColumns} rows={items} rowKey={row => row.number} caption="Azure invoices" emptyTitle="No invoices in the last 90 days" initialSort={{ columnId: "issuedAt", direction: "descending" }} />
              {truncated ? <p className="mt-2 text-sm">More invoices are available in the Azure portal.</p> : null}
            </>
          )}
        </BillingResult>
      </Section>
      <Section title="Cost alerts">
        <BillingResult result={overview.alerts}>
          {({ items, truncated }) => (
            <>
              <DataTable columns={alertColumns} rows={items} rowKey={row => row.id} caption="Azure cost alerts" emptyTitle="No cost alerts reported" initialSort={{ columnId: "createdAt", direction: "descending" }} />
              {truncated ? <p className="mt-2 text-sm">More alerts are available in the Azure portal.</p> : null}
            </>
          )}
        </BillingResult>
      </Section>
    </>
  );
}

function BillingResult<T>({ result, children }: { result: AzureBillingSection<T>; children: (data: T) => ReactNode }) {
  return result.status === "ready"
    ? children(result.data)
    : <p role="status" className="text-sm text-[var(--color-text-muted)]">{result.reason}</p>;
}

function date(value: string | null) {
  const parsed = value ? new Date(value) : undefined;
  return parsed && Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(parsed)
    : "—";
}

function money(value: AzureBillingMoney) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: value.currency }).format(value.amount);
}
