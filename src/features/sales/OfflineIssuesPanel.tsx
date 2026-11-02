import { useState } from 'react';
import { CloudOff, RotateCcw, Send } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  CurrencyDisplay,
  Drawer,
  EmptyState,
  FormField,
  Textarea,
} from '@/components/ui';
import { useToast } from '@/contexts/ToastContext';
import { useCountLabel, useI18n, useTranslation } from '@/i18n';
import { formatDate } from '@/lib/format';
import { offlineIssueService } from '@/services/offlineIssueService';
import { safeCall } from '@/services';
import type { OfflineIssue } from '@/types/offlineIssues';
import type { TranslationKey } from '@/i18n';

export interface OfflineIssuesPanelProps {
  open: boolean;
  onClose: () => void;
  issues: OfflineIssue[];
  loading: boolean;
  /** Called after an issue is resolved, so the list and the banner refresh. */
  onResolved: () => void;
}

type Action = { issueId: string; kind: 'post' | 'refund' };

/** A payment method in words, falling back to the code the server sent. */
const METHOD_KEYS: Record<string, TranslationKey> = {
  cash: 'pos.payment.cash',
  card: 'pos.payment.card',
  credit: 'pos.payment.credit',
  bank: 'pos.payment.bank',
  mixed: 'pos.payment.mixed',
};

/**
 * Offline sales the server refused, for a manager to settle.
 *
 * The customer paid on a handheld while it was offline, and when the sale
 * synced the server would not take it (the stock was gone, the price had
 * changed…). The money is in the drawer either way; the manager either posts
 * the sale as it happened, or records that the customer was refunded. Both
 * need a written reason, because both are exceptions someone will ask about.
 */
export function OfflineIssuesPanel({
  open,
  onClose,
  issues,
  loading,
  onResolved,
}: OfflineIssuesPanelProps) {
  const { t } = useTranslation();
  const { language } = useI18n();
  const countLabel = useCountLabel();
  const toast = useToast();

  const [action, setAction] = useState<Action | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const nameOf = <T extends { nameAr: string; nameEn: string }>(record: T) =>
    (language === 'ar' ? record.nameAr : record.nameEn) || record.nameEn || record.nameAr;

  function start(issueId: string, kind: Action['kind']) {
    setAction({ issueId, kind });
    setText('');
    setError(null);
  }

  async function submit() {
    if (!action) return;
    if (!text.trim()) {
      setError(
        action.kind === 'post' ? t('offlineIssues.reasonRequired') : t('offlineIssues.noteRequired'),
      );
      return;
    }

    setBusy(true);
    if (action.kind === 'post') {
      const result = await safeCall(() => offlineIssueService.post(action.issueId, text.trim()));
      setBusy(false);
      if (!result.ok) {
        toast.error(t('offlineIssues.failed'), result.error.message);
        return;
      }
      toast.success(t('offlineIssues.posted', { invoice: result.data.invoiceNumber }));
    } else {
      const result = await safeCall(() => offlineIssueService.refund(action.issueId, text.trim()));
      setBusy(false);
      if (!result.ok) {
        toast.error(t('offlineIssues.failed'), result.error.message);
        return;
      }
      toast.success(t('offlineIssues.refunded'));
    }

    setAction(null);
    setText('');
    onResolved();
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="lg"
      title={t('offlineIssues.title')}
      description={t('offlineIssues.description')}
    >
      {loading && issues.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-500" role="status">
          {t('common.loading')}…
        </p>
      ) : issues.length === 0 ? (
        <EmptyState
          icon={<CloudOff />}
          title={t('offlineIssues.emptyTitle')}
          description={t('offlineIssues.emptyDescription')}
        />
      ) : (
        <ul className="space-y-3">
          {issues.map((issue) => {
            const acting = action?.issueId === issue.issueId ? action : null;
            const reason =
              (language === 'ar' ? issue.errorMessageAr : issue.errorMessageEn) ||
              issue.errorMessageEn ||
              issue.errorMessageAr ||
              issue.errorCode;
            const units = issue.lines.reduce((sum, line) => sum + line.quantity, 0);

            return (
              <li key={issue.issueId} className="rounded-lg border border-ink-200 bg-surface p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-ink-900">
                      {issue.cashierName || '—'}
                      <span className="mx-1.5 text-ink-300">·</span>
                      <span className="font-medium text-ink-600">{nameOf({
                        nameAr: issue.branchNameAr,
                        nameEn: issue.branchNameEn,
                      })}</span>
                    </p>
                    <p className="text-2xs text-ink-500">
                      {t('offlineIssues.soldAt', {
                        time: formatDate(issue.occurredAt || issue.createdAt, {
                          language,
                          withTime: true,
                        }),
                      })}
                      <span className="mx-1.5 text-ink-300">·</span>
                      {countLabel('item', units)}
                    </p>
                  </div>
                  <CurrencyDisplay
                    amount={issue.totalH}
                    className="text-lg font-semibold text-ink-900"
                  />
                </div>

                <Alert tone="danger" compact className="mt-2">
                  <span className="font-medium">{t('offlineIssues.serverReason')}: </span>
                  {reason}
                </Alert>

                <ul className="mt-2 divide-y divide-ink-100 rounded-md border border-ink-100 text-xs">
                  {issue.lines.map((line, index) => (
                    <li
                      key={`${line.itemId}-${index}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                    >
                      <span className="min-w-0 truncate text-ink-800">
                        {nameOf(line) || line.itemId}
                      </span>
                      <span className="numeric shrink-0 text-ink-500" dir="ltr">
                        {line.quantity} ×{' '}
                        <CurrencyDisplay amount={line.unitPriceH} className="text-ink-700" />
                      </span>
                    </li>
                  ))}
                </ul>

                {issue.payments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {issue.payments.map((payment, index) => (
                      <Badge key={`${payment.method}-${index}`} tone="neutral">
                        {METHOD_KEYS[payment.method] ? t(METHOD_KEYS[payment.method]) : payment.method}
                        {' · '}
                        <CurrencyDisplay amount={payment.amountH} />
                      </Badge>
                    ))}
                  </div>
                )}

                {acting ? (
                  <div className="mt-3 space-y-2 border-t border-dashed border-ink-200 pt-3">
                    <Alert tone={acting.kind === 'post' ? 'warning' : 'info'} compact>
                      {acting.kind === 'post'
                        ? t('offlineIssues.postExplain')
                        : t('offlineIssues.refundExplain')}
                    </Alert>
                    <FormField
                      label={
                        acting.kind === 'post'
                          ? t('offlineIssues.reasonLabel')
                          : t('offlineIssues.noteLabel')
                      }
                      required
                      error={error ?? undefined}
                    >
                      <Textarea
                        rows={2}
                        autoFocus
                        value={text}
                        onChange={(event) => {
                          setText(event.target.value);
                          setError(null);
                        }}
                      />
                    </FormField>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setAction(null)} disabled={busy}>
                        {t('common.back')}
                      </Button>
                      <Button
                        size="sm"
                        variant={acting.kind === 'post' ? 'primary' : 'danger'}
                        loading={busy}
                        onClick={() => void submit()}
                      >
                        {acting.kind === 'post'
                          ? t('offlineIssues.confirmPost')
                          : t('offlineIssues.confirmRefund')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      leadingIcon={<RotateCcw />}
                      onClick={() => start(issue.issueId, 'refund')}
                    >
                      {t('offlineIssues.recordRefund')}
                    </Button>
                    <Button
                      size="sm"
                      leadingIcon={<Send />}
                      onClick={() => start(issue.issueId, 'post')}
                    >
                      {t('offlineIssues.postAnyway')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Drawer>
  );
}
