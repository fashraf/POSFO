import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CloudOff, Receipt, RotateCcw, TrendingUp } from 'lucide-react';
import {
  Badge,
  Button,
  CurrencyDisplay,
  EmptyState,
  ErrorState,
  KpiCard,
  PageHeader,
  Pagination,
  SearchInput,
  SkeletonTable,
  Table,
  TableBody,
  TableCell,
  TableEmptyRow,
  TableHead,
  TableHeaderCell,
  TableRow,
  Select,
} from '@/components/ui';
import { SaleDetail } from '@/features/sales/SaleDetail';
import { OfflineIssuesPanel } from '@/features/sales/OfflineIssuesPanel';
import { offlineIssueService } from '@/services/offlineIssueService';
import type { OfflineIssue } from '@/types/offlineIssues';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useSearchParamSeed } from '@/hooks/useSearchParamSeed';
import { useDisclosure } from '@/hooks/useDisclosure';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { useI18n, useTranslation } from '@/i18n';
import { formatDate, formatNumber } from '@/lib/format';
import { ROUTES } from '@/routes/paths';
import { customerService, returnsService, safeCall, salesService } from '@/services';
import { useDataVersion } from '@/services/dataVersion';
import type { BadgeTone } from '@/components/ui';
import type {
  CreditNote,
  Customer,
  PaymentMethod,
  ReturnReason,
  Sale,
  SalePaymentKind,
  SaleStatus,
} from '@/types/sales';
import type { SalesListSummary } from '@/services/salesService';

const PAGE_SIZE = 10;

const STATUS_TONES: Record<SaleStatus, BadgeTone> = {
  completed: 'success',
  returned: 'warning',
  partially_returned: 'warning',
  voided: 'danger',
};

export default function SalesPage() {
  const { t } = useTranslation();
  const { language } = useI18n();
  const toast = useToast();
  const { activeBranch, viewingAllBranches, can } = useSession();
  const navigate = useNavigate();

  /*
   * Offline sales the server refused, waiting for a manager.
   *
   * Only holders of sales.resolve_offline see them. The notification for a
   * refused sale links to /sales?offline=open, which opens the panel.
   */
  const canResolveOffline = can('sales.resolve_offline');
  const [searchParams, setSearchParams] = useSearchParams();
  const offlinePanelOpen = canResolveOffline && searchParams.get('offline') === 'open';
  const [offlineIssues, setOfflineIssues] = useState<OfflineIssue[]>([]);
  const [offlineLoading, setOfflineLoading] = useState(false);
  const offlineBranchId = viewingAllBranches ? null : (activeBranch?.id ?? null);

  const loadOffline = useCallback(async () => {
    if (!canResolveOffline) return;
    setOfflineLoading(true);
    const result = await safeCall(() =>
      offlineIssueService.list({ status: 'open', branchId: offlineBranchId }),
    );
    if (result.ok) setOfflineIssues(result.data);
    setOfflineLoading(false);
  }, [canResolveOffline, offlineBranchId]);

  useEffect(() => {
    void loadOffline();
  }, [loadOffline]);

  /* Asked again whenever the panel opens, so it never acts on a stale list. */
  useEffect(() => {
    if (offlinePanelOpen) void loadOffline();
  }, [offlinePanelOpen, loadOffline]);

  function setOfflinePanel(open: boolean) {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (open) next.set('offline', 'open');
        else next.delete('offline');
        return next;
      },
      { replace: true },
    );
  }

  const detail = useDisclosure();

  const [sales, setSales] = useState<Sale[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<SalesListSummary>({
    netH: 0,
    returnsH: 0,
    invoices: 0,
    returned: 0,
  });
  const [loading, setLoading] = useState(true);

  /* Reloads when a save elsewhere changes what this page shows.
     Search, filters and paging are separate state, so the user keeps
     their place. */
  const dataVersion = useDataVersion('sales');
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  /* The header search opens this page with ?q=<invoice number>. */
  useSearchParamSeed(setSearch);
  const [status, setStatus] = useState<SaleStatus | 'all'>('all');
  const [method, setMethod] = useState<SalePaymentKind | 'all'>('all');
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search, 300);

  const [selected, setSelected] = useState<Sale | null>(null);
  const openedSaleId = useRef<string | null>(null);
  const [notes, setNotes] = useState<CreditNote[]>([]);
  const [remaining, setRemaining] = useState<Record<string, number>>({});

  const isFiltered = debouncedSearch.trim() !== '' || status !== 'all' || method !== 'all';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [saleResult, customerResult] = await Promise.all([
      safeCall(() => salesService.list({
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        branchId: activeBranch?.id ?? null,
        status: status === 'all' ? null : status,
        method: method === 'all' ? null : method,
      })),
      safeCall(() => customerService.list()),
    ]);

    if (saleResult.ok) {
      setSales(saleResult.data.items);
      setTotal(saleResult.data.total);
      setSummary(saleResult.data.summary);
    } else {
      setError(saleResult.error.message);
      setSales([]);
      setTotal(0);
      setSummary({ netH: 0, returnsH: 0, invoices: 0, returned: 0 });
    }

    if (customerResult.ok) setCustomers(customerResult.data);
    setLoading(false);
  }, [page, debouncedSearch, activeBranch, status, method]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, status, method]);

  /* Status and method are filtered by the server, so the rows, the page
     count and the figures above all describe the same filtered set. Net
     sales is net of returns (summary.netH already has the refunds off). */
  const visible = sales;

  const emptyState = (
    <EmptyState
      icon={<Receipt />}
      title={isFiltered ? t('sales.empty.filteredTitle') : t('sales.empty.title')}
      description={isFiltered ? t('sales.empty.filteredDescription') : t('sales.empty.description')}
      action={
        isFiltered ? undefined : (
          <Button onClick={() => navigate(ROUTES.pos)}>{t('sales.empty.goToPos')}</Button>
        )
      }
    />
  );

  const averageH = summary.invoices === 0 ? 0 : Math.round(summary.netH / summary.invoices);

  const customerName = (id: string | null) => {
    if (!id) return t('pos.cart.walkIn');
    const customer = customers.find((candidate) => candidate.id === id);
    if (!customer) return '—';
    return language === 'ar' ? customer.nameAr : customer.nameEn;
  };

  async function openSale(sale: Sale) {
    /* The list row is a header only — no lines, no payments — so it opens the
       drawer straight away and the full sale replaces it once fetched. Without
       that fetch the drawer showed no items, and with no items nothing could
       be returned. */
    openedSaleId.current = sale.id;
    setSelected(sale);
    setNotes([]);
    setRemaining({});
    detail.open();

    const [saleResult, noteResult, remainingResult] = await Promise.all([
      safeCall(() => salesService.get(sale.id)),
      safeCall(() => returnsService.notesFor(sale.id)),
      safeCall(() => returnsService.remaining(sale.id)),
    ]);

    /* Another sale was opened while this one loaded. */
    if (openedSaleId.current !== sale.id) return;

    if (saleResult.ok) setSelected(saleResult.data);
    else toast.error(t('sales.toast.failed'), saleResult.error.message);
    setNotes(noteResult.ok ? noteResult.data : []);
    setRemaining(remainingResult.ok ? remainingResult.data : {});
  }

  async function handleReturn(input: {
    lines: { saleLineId: string; quantity: number }[];
    reason: ReturnReason;
    note: string;
    refundMethod: PaymentMethod;
  }): Promise<boolean> {
    if (!selected) return false;

    const result = await safeCall(() =>
      returnsService.issue({ ...input, saleId: selected.id }),
    );

    if (!result.ok) {
      toast.error(t('sales.toast.failed'), result.error.message);
      return false;
    }

    toast.success(t('sales.toast.returned', { note: result.data.noteNumber }));
    await load();

    const refreshed = await safeCall(() => salesService.get(selected.id));
    if (refreshed.ok) setSelected(refreshed.data);

    const [noteResult, remainingResult] = await Promise.all([
      safeCall(() => returnsService.notesFor(selected.id)),
      safeCall(() => returnsService.remaining(selected.id)),
    ]);
    setNotes(noteResult.ok ? noteResult.data : []);
    setRemaining(remainingResult.ok ? remainingResult.data : {});

    return true;
  }

  async function handleVoid(reason: string): Promise<boolean> {
    if (!selected) return false;

    const result = await safeCall(() => salesService.voidSale(selected.id, reason));

    if (!result.ok) {
      toast.error(t('sales.toast.failed'), result.error.message);
      return false;
    }

    toast.success(t('sales.toast.voided'));
    setSelected(result.data);
    await load();
    return true;
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('sales.title')} description={t('sales.description')} />

      {canResolveOffline && offlineIssues.length > 0 && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border border-danger-100 bg-danger-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <CloudOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger-600" />
            <div>
              <p className="text-sm font-semibold text-danger-700">
                {t('offlineIssues.banner', { count: formatNumber(offlineIssues.length, { language }) })}
              </p>
              <p className="text-xs text-danger-700/80">{t('offlineIssues.bannerHint')}</p>
            </div>
          </div>
          <Button size="sm" variant="danger" onClick={() => setOfflinePanel(true)}>
            {t('offlineIssues.review')}
          </Button>
        </div>
      )}

      <OfflineIssuesPanel
        open={offlinePanelOpen}
        onClose={() => setOfflinePanel(false)}
        issues={offlineIssues}
        loading={offlineLoading}
        onResolved={() => {
          void loadOffline();
          void load();
        }}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={t('sales.summary.netSales')}
          value={<CurrencyDisplay amount={summary.netH} />}
          icon={<TrendingUp />}
        />
        <KpiCard
          label={t('sales.summary.invoices')}
          value={<span className="numeric">{formatNumber(summary.invoices, { language })}</span>}
          icon={<Receipt />}
        />
        <KpiCard
          label={t('sales.summary.averageSale')}
          value={<CurrencyDisplay amount={averageH} />}
        />
        <KpiCard
          label={t('sales.summary.returned')}
          value={<span className="numeric">{formatNumber(summary.returned, { language })}</span>}
          icon={<RotateCcw />}
        />
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput
          className="sm:max-w-xs"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onClear={() => setSearch('')}
          placeholder={t('sales.filters.searchPlaceholder')}
          aria-label={t('sales.filters.searchPlaceholder')}
        />

        <div className="flex flex-1 items-center gap-3">
          <Select
            className="sm:max-w-[12rem]"
            aria-label={t('sales.filters.statusLabel')}
            value={status}
            onChange={(value) => setStatus(value as SaleStatus | 'all')}
            options={[
              { value: 'all', label: t('sales.filters.allStatuses') },
              { value: 'completed', label: t('sales.status.completed') },
              { value: 'partially_returned', label: t('sales.status.partially_returned') },
              { value: 'returned', label: t('sales.status.returned') },
              { value: 'voided', label: t('sales.status.voided') },
            ]}
          />

          <Select
            className="sm:max-w-[11rem]"
            aria-label={t('sales.filters.methodLabel')}
            value={method}
            onChange={(value) => setMethod(value as SalePaymentKind | 'all')}
            options={[
              { value: 'all', label: t('sales.filters.allMethods') },
              { value: 'cash', label: t('pos.payment.cash') },
              { value: 'card', label: t('pos.payment.card') },
              { value: 'credit', label: t('pos.payment.credit') },
              { value: 'bank', label: t('pos.payment.bank') },
              { value: 'mixed', label: t('pos.payment.mixed') },
            ]}
          />
        </div>
      </div>

      {loading ? (
        <div className="overflow-hidden rounded-lg border border-ink-200 bg-surface">
          <SkeletonTable rows={6} columns={6} />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-ink-200 bg-surface">
          <ErrorState description={error} onRetry={() => void load()} />
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-ink-200 bg-surface">
          {/* Phones: one card per invoice. Eight columns in 360px wrapped the
              invoice number over two lines and the date over five; a card
              reads top to bottom with nothing squeezed. */}
          <ul className="divide-y divide-ink-200 sm:hidden">
            {visible.length === 0 ? (
              <li className="px-3 py-8">{emptyState}</li>
            ) : (
              visible.map((sale) => (
                <li key={sale.id}>
                  <button
                    type="button"
                    onClick={() => void openSale(sale)}
                    className="flex w-full flex-col gap-1 px-3 py-2.5 text-start transition-colors hover:bg-ink-50 active:bg-ink-100"
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="numeric whitespace-nowrap text-sm font-semibold text-ink-900" dir="ltr">
                        {sale.invoiceNumber}
                      </span>
                      <CurrencyDisplay amount={sale.totalH} className="text-sm font-semibold text-ink-900" />
                    </span>
                    <span className="flex w-full items-center justify-between gap-2 text-xs text-ink-500">
                      <span className="numeric truncate">
                        {formatDate(sale.soldAt, { language, withTime: true })}
                      </span>
                      <Badge tone={STATUS_TONES[sale.status]} dot>
                        {t(`sales.status.${sale.status}`)}
                      </Badge>
                    </span>
                    <span className="w-full truncate text-xs text-ink-500">
                      {customerName(sale.customerId)} · {formatNumber(sale.itemCount, { language })} ·{' '}
                      {t(`pos.payment.${sale.paymentMethod ?? 'unknown'}`)}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>

          <div className="hidden sm:block">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('sales.columns.invoice')}</TableHeaderCell>
                <TableHeaderCell>{t('sales.columns.date')}</TableHeaderCell>
                <TableHeaderCell>{t('sales.columns.customer')}</TableHeaderCell>
                <TableHeaderCell numeric>{t('sales.columns.items')}</TableHeaderCell>
                <TableHeaderCell>{t('sales.columns.method')}</TableHeaderCell>
                <TableHeaderCell numeric>{t('sales.columns.tax')}</TableHeaderCell>
                <TableHeaderCell numeric>{t('sales.columns.total')}</TableHeaderCell>
                <TableHeaderCell>{t('sales.columns.status')}</TableHeaderCell>
              </TableRow>
            </TableHead>

            <TableBody>
              {visible.length === 0 ? (
                <TableEmptyRow colSpan={8}>
                  {emptyState}
                </TableEmptyRow>
              ) : (
                visible.map((sale) => (
                  <TableRow key={sale.id} interactive onClick={() => void openSale(sale)}>
                    <TableCell className="numeric whitespace-nowrap font-medium text-ink-900">
                      {sale.invoiceNumber}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-ink-600">
                      {formatDate(sale.soldAt, { language, withTime: true })}
                    </TableCell>
                    <TableCell className="text-ink-600">{customerName(sale.customerId)}</TableCell>
                    <TableCell numeric className="text-ink-600">
                      {formatNumber(sale.itemCount, { language })}
                    </TableCell>
                    <TableCell className="text-ink-600">
                      {t(`pos.payment.${sale.paymentMethod ?? 'unknown'}`)}
                    </TableCell>
                    <TableCell numeric className="text-ink-500">
                      <CurrencyDisplay amount={sale.taxH} />
                    </TableCell>
                    <TableCell numeric className="font-semibold text-ink-900">
                      <CurrencyDisplay amount={sale.totalH} />
                    </TableCell>
                    <TableCell>
                      <Badge tone={STATUS_TONES[sale.status]} dot>
                        {t(`sales.status.${sale.status}`)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          </div>

          {total > PAGE_SIZE && (
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
          )}
        </div>
      )}

      <SaleDetail
        sale={selected}
        open={detail.isOpen}
        onClose={detail.close}
        notes={notes}
        remaining={remaining}
        canReturn
        canVoid
        onReturn={handleReturn}
        onVoid={handleVoid}
      />
    </div>
  );
}
