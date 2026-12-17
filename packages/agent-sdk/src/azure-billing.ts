export interface AzureBillingAccount {
  name: string;
  displayName: string;
}

export interface AzureBillingMoney {
  amount: number;
  currency: string;
}

export interface AzureBillingInvoice {
  number: string;
  issuedAt: string | null;
  dueAt: string | null;
  status: string;
  amountDue: AzureBillingMoney | null;
}

export interface AzureBillingAlert {
  id: string;
  label: string;
  status: string;
  createdAt: string | null;
}

export interface AzureBillingList<T> {
  items: T[];
  truncated: boolean;
}

export type AzureBillingSection<T> = { status: "ready"; data: T }
  | { status: "unavailable"; reason: string };

export interface AzureBillingOverview {
  account: AzureBillingAccount;
  spend: AzureBillingSection<AzureBillingMoney[]>;
  invoices: AzureBillingSection<AzureBillingList<AzureBillingInvoice>>;
  alerts: AzureBillingSection<AzureBillingList<AzureBillingAlert>>;
}
