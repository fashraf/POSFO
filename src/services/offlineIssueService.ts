import { api } from './apiClient';
import { invalidate } from './dataVersion';
import { utc } from './mappers/time';
import { num, str } from './mappers/saleMappers';
import type {
  OfflineIssue,
  OfflineIssueLine,
  OfflineIssuePayment,
  OfflineIssueStatus,
} from '@/types/offlineIssues';

/**
 * Offline sales the server refused, and what a manager does about them.
 *
 * Needs `sales.resolve_offline`. Posting accepts the sale as the device
 * recorded it (stock may go below zero, the offline price stands); recording a
 * refund closes it as money given back to the customer.
 */

type Row = Record<string, unknown>;

const STATUSES: OfflineIssueStatus[] = ['open', 'posted', 'refunded'];

function optional(value: unknown): string | null {
  const text = str(value);
  return text === '' ? null : text;
}

function toIssue(row: Row): OfflineIssue {
  const status = str(row.status) as OfflineIssueStatus;
  return {
    issueId: str(row.issueId),
    localId: str(row.localId),
    branchId: str(row.branchId),
    branchNameAr: str(row.branchNameAr),
    branchNameEn: str(row.branchNameEn),
    cashierName: str(row.cashierName),
    totalH: num(row.totalH),
    errorCode: str(row.errorCode),
    errorMessageEn: str(row.errorMessageEn),
    errorMessageAr: str(row.errorMessageAr),
    occurredAt: utc(str(row.occurredAt)),
    createdAt: utc(str(row.createdAt)),
    status: STATUSES.includes(status) ? status : 'open',
    saleId: optional(row.saleId),
    invoiceNumber: optional(row.invoiceNumber),
    resolvedBy: optional(row.resolvedBy),
    resolvedAt: row.resolvedAt ? utc(str(row.resolvedAt)) : null,
    note: optional(row.note),
    lines: ((row.lines as Row[] | undefined) ?? []).map(
      (line): OfflineIssueLine => ({
        itemId: str(line.itemId),
        nameAr: str(line.nameAr),
        nameEn: str(line.nameEn),
        quantity: num(line.quantity),
        unitPriceH: num(line.unitPriceH),
      }),
    ),
    payments: ((row.payments as Row[] | undefined) ?? []).map(
      (payment): OfflineIssuePayment => ({
        method: str(payment.method),
        amountH: num(payment.amountH),
      }),
    ),
  };
}

export const offlineIssueService = {
  /** Issues for a branch (or every branch the user works at), oldest first. */
  async list(
    query: { status?: 'open' | 'all'; branchId?: string | null } = {},
  ): Promise<OfflineIssue[]> {
    const rows = await api.get<Row[]>('/api/sales/offline-issues', {
      query: { status: query.status ?? 'open', branchId: query.branchId ?? undefined },
    });
    return (rows ?? []).map(toIssue);
  },

  /** Post the sale anyway, with the manager's reason. */
  async post(issueId: string, reason: string): Promise<{ saleId: string; invoiceNumber: string }> {
    const result = await api.post<{ saleId: string; invoiceNumber: string }>(
      `/api/sales/offline-issues/${encodeURIComponent(issueId)}/post`,
      { reason },
    );
    invalidate('sales');
    return result;
  },

  /** Record that the customer was given their money back. */
  async refund(issueId: string, note: string): Promise<void> {
    await api.post<void>(`/api/sales/offline-issues/${encodeURIComponent(issueId)}/refund`, {
      note,
    });
    invalidate('sales');
  },
};
