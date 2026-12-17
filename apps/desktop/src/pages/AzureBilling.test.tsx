import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { AzureBillingOverview } from "../shared/openAdminOS";
import { createMockAppState, makeMockBridge, mockTenant, renderWithAppState } from "../test/test-utils";
import AzureBilling from "./AzureBilling";

it("loads billing accounts on request and shows an independent error beside invoices", async () => {
  const tenant = mockTenant;
  const account = { name: "billing", displayName: "Primary billing account" };
  const listAzureBillingAccounts = vi.fn(async () => ({
    items: [account, { name: "other", displayName: "Other billing account" }],
    truncated: false,
  }));
  const getAzureBillingOverview = vi.fn(async (): Promise<AzureBillingOverview> => ({
    account,
    spend: { status: "ready", data: [{ amount: 120, currency: "USD" }] },
    invoices: {
      status: "ready",
      data: { items: [{ number: "INVOICE-1", issuedAt: "2026-12-01", dueAt: null, status: "Due", amountDue: null }], truncated: false },
    },
    alerts: { status: "unavailable", reason: "Microsoft denied access to cost alerts." },
  }));
  const bridge = makeMockBridge(
    { listAzureBillingAccounts, getAzureBillingOverview },
    createMockAppState({ tenants: [tenant], activeTenantId: tenant.id }),
  );

  renderWithAppState(<AzureBilling />, { route: "/connections/billing", bridge });
  const connect = await screen.findByRole("button", { name: "Connect Azure Billing" });
  expect(listAzureBillingAccounts).not.toHaveBeenCalled();
  await userEvent.click(connect);
  const picker = await screen.findByRole("combobox", { name: "Billing account" });
  expect(listAzureBillingAccounts).toHaveBeenCalledWith(tenant.id);
  expect(getAzureBillingOverview).not.toHaveBeenCalled();
  await userEvent.selectOptions(picker, account.name);
  expect(await screen.findByText("INVOICE-1")).toBeInTheDocument();
  expect(screen.getByText("Microsoft denied access to cost alerts.")).toBeInTheDocument();
  expect(getAzureBillingOverview).toHaveBeenCalledWith(tenant.id, account.name);
});

it("offers Connections without reading billing data when there is no active organization", async () => {
  const bridge = makeMockBridge({}, createMockAppState({ tenants: [], activeTenantId: undefined }));
  renderWithAppState(<AzureBilling />, { route: "/connections/billing", bridge });
  expect(await screen.findByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/connections");
  expect(bridge.listAzureBillingAccounts).not.toHaveBeenCalled();
});
