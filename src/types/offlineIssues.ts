import type { ID } from './common';

/**
 * A sale rung up offline on a handheld that the server refused when it
 * synced (stock gone, price changed, item withdrawn…). The customer has paid
 * and left; a manager decides what happens to it.
 */
export type OfflineIssueStatus = 'open' | 'posted' | 'refunded';

export interface OfflineIssueLine {
  itemId: ID;
  nameAr: string;
  nameEn: string;
  quantity: number;
  unitPriceH: number;
}

export interface OfflineIssuePayment {
  method: string;
  amountH: number;
}

export interface OfflineIssue {
  issueId: ID;
  localId: string;
  branchId: ID;
  branchNameAr: string;
  branchNameEn: string;
  cashierName: string;
  totalH: number;
  /** The server's refusal, as it gave it. */
  errorCode: string;
  errorMessageEn: string;
  errorMessageAr: string;
  /** When the sale happened on the device. */
  occurredAt: string;
  /** When the server received and refused it. */
  createdAt: string;
  status: OfflineIssueStatus;
  saleId: ID | null;
  invoiceNumber: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  note: string | null;
  lines: OfflineIssueLine[];
  payments: OfflineIssuePayment[];
}
