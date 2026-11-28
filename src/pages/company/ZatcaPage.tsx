import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  ConfirmModal,
  FormField,
  Input,
  Modal,
  PageHeader,
  SkeletonTable,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '@/components/ui';
import { useToast } from '@/contexts/ToastContext';
import { useI18n, useTranslation } from '@/i18n';
import { ROUTES } from '@/routes/paths';
import { safeCall, zatcaService } from '@/services';
import type { ZatcaOnboardingResult, ZatcaProblem, ZatcaReadiness, ZatcaUnit } from '@/services';

type Dialog = { kind: 'onboard' | 'renew'; unit: ZatcaUnit } | null;

/**
 * ZATCA e-invoicing (Phase 2): each branch's EGS unit, onboarding with the
 * OTP from the Fatoora portal, and certificate renewal.
 *
 * Onboarding runs every step with ZATCA in one request (compliance
 * certificate, compliance samples, production certificate), so the dialog
 * waits for it and then shows how each step went.
 */
export default function ZatcaPage() {
  const { t } = useTranslation();
  const { language } = useI18n();
  const toast = useToast();

  const [units, setUnits] = useState<ZatcaUnit[]>([]);
  const [readiness, setReadiness] = useState<ZatcaReadiness | null>(null);
  const [signingAvailable, setSigningAvailable] = useState(true);
  const [loading, setLoading] = useState(true);

  const [dialog, setDialog] = useState<Dialog>(null);
  const [otp, setOtp] = useState('');
  const [types, setTypes] = useState<'0100' | '1100'>('0100');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ZatcaOnboardingResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /* The branch the owner is about to off-board, while they confirm. */
  const [leaving, setLeaving] = useState<ZatcaUnit | null>(null);
  const [leavingBusy, setLeavingBusy] = useState(false);

  const offboard = async () => {
    if (!leaving) return;
    setLeavingBusy(true);
    const outcome = await safeCall(() => zatcaService.offboard(leaving.branchId));
    setLeavingBusy(false);
    if (!outcome.ok) {
      toast.error(t('zatcaPage.offboard.failed'), outcome.error.message);
      return;
    }
    toast.success(t('zatcaPage.offboard.done', { branch: branchName(leaving) }));
    setLeaving(null);
    void load();
  };

  /* This branch's own blockers, checked as its dialog opens. */
  const [blockers, setBlockers] = useState<ZatcaProblem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const [unitResult, readyResult] = await Promise.all([
      safeCall(() => zatcaService.units()),
      safeCall(() => zatcaService.readiness()),
    ]);
    if (unitResult.ok) {
      setUnits(unitResult.data.units);
      setSigningAvailable(unitResult.data.signingAvailable);
    } else {
      toast.error(t('zatcaPage.loadFailed'), unitResult.error.message);
    }
    if (readyResult.ok) setReadiness(readyResult.data);
    setLoading(false);
  }, [t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (kind: 'onboard' | 'renew', unit: ZatcaUnit) => {
    setDialog({ kind, unit });
    setOtp('');
    setTypes(unit.invoiceTypes ?? '0100');
    setResult(null);
    setProblem(null);
    setBlockers([]);
    if (kind === 'onboard') {
      void safeCall(() => zatcaService.readiness(unit.branchId)).then((r) => {
        if (r.ok) setBlockers(r.data.problems);
      });
    }
  };

  const say = (p: ZatcaProblem) => (language === 'ar' ? p.messageAr : p.messageEn);

  /* ZATCA's outcome in the screen's language; the server's English text is the fallback. */
  const outcome = (r: ZatcaOnboardingResult) => {
    switch (r.errorCode) {
      case 'otp_rejected':
        return t('zatcaPage.errors.otp');
      case 'samples_failed':
        return t('zatcaPage.errors.samples');
      case 'fate_unknown':
        return t('zatcaPage.errors.fateUnknown');
      case 'zatca_unreachable':
        return t('zatcaPage.errors.unreachable');
      case 'activation_failed':
        return t('zatcaPage.errors.activation');
      case 'request_rejected':
        return t('zatcaPage.errors.request');
      default:
        return r.errorCode?.startsWith('zatca_')
          ? t('zatcaPage.errors.refused', { status: r.errorCode.slice(6) })
          : (r.message ?? r.state);
    }
  };

  const close = () => {
    if (busy) return;
    setDialog(null);
    if (result?.state === 'active') void load();
  };

  const submit = async () => {
    if (!dialog) return;
    setBusy(true);
    setProblem(null);
    const outcome = await safeCall(() =>
      dialog.kind === 'onboard'
        ? zatcaService.onboard(dialog.unit.branchId, otp.trim(), types)
        : zatcaService.renew(dialog.unit.branchId, otp.trim()),
    );
    setBusy(false);
    if (!outcome.ok) {
      setProblem(outcome.error.message);
      return;
    }
    setResult(outcome.data);
    if (outcome.data.state === 'active') toast.success(t('zatcaPage.done'));
  };

  const branchName = (unit: ZatcaUnit) => (language === 'ar' ? unit.nameAr : unit.nameEn);
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(language === 'ar' ? 'ar-SA' : 'en-GB') : '—');
  const environment = readiness?.environment ?? null;
  const onboarded = (unit: ZatcaUnit) => unit.status === 'active' && unit.environment && unit.environment !== 'test';

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('zatcaPage.title')}
        description={t('zatcaPage.description')}
        actions={
          <Badge tone={environment === 'core' ? 'success' : environment ? 'warning' : 'neutral'} dot>
            {environment ? t(`zatcaPage.env.${environment}`) : t('zatcaPage.env.none')}
          </Badge>
        }
      />

      {!signingAvailable && <Alert tone="danger">{t('zatcaPage.noVault')}</Alert>}

      {readiness && readiness.problems.length > 0 && (
        <Alert
          tone="warning"
          title={t('zatcaPage.notReady')}
          action={
            <Link className="text-sm font-medium underline" to={ROUTES.company}>
              {t('zatcaPage.openProfile')}
            </Link>
          }
        >
          <ul className="list-disc space-y-0.5 ps-5">
            {readiness.problems.map((p) => (
              <li key={p.code}>{say(p)}</li>
            ))}
          </ul>
        </Alert>
      )}

      {loading ? (
        <SkeletonTable rows={3} columns={6} />
      ) : (
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('zatcaPage.col.branch')}</TableHeaderCell>
              <TableHeaderCell>{t('zatcaPage.col.status')}</TableHeaderCell>
              <TableHeaderCell>{t('zatcaPage.col.types')}</TableHeaderCell>
              <TableHeaderCell className="text-end">{t('zatcaPage.col.signed')}</TableHeaderCell>
              <TableHeaderCell>{t('zatcaPage.col.expires')}</TableHeaderCell>
              <TableHeaderCell className="text-end">{t('zatcaPage.col.queue')}</TableHeaderCell>
              <TableHeaderCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {units.map((unit) => (
              <TableRow key={unit.branchId}>
                <TableCell className="font-medium">{branchName(unit)}</TableCell>
                <TableCell>
                  {onboarded(unit) ? (
                    <Badge tone="success" dot>
                      {t('zatcaPage.status.active')} · {t(`zatcaPage.env.${unit.environment as 'core'}`)}
                    </Badge>
                  ) : unit.status === 'retired' ? (
                    <Badge tone="warning">{t('zatcaPage.status.retired')}</Badge>
                  ) : unit.environment === 'test' ? (
                    <Badge tone="info">{t('zatcaPage.status.test')}</Badge>
                  ) : (
                    <Badge tone="neutral">{t('zatcaPage.status.none')}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {unit.invoiceTypes === '1100'
                    ? t('zatcaPage.types.both')
                    : unit.invoiceTypes === '0100'
                      ? t('zatcaPage.types.simplified')
                      : '—'}
                </TableCell>
                <TableCell className="numeric text-end">{unit.lastIcv ?? '—'}</TableCell>
                <TableCell className="numeric">{date(unit.certificateNotAfter)}</TableCell>
                <TableCell className="numeric text-end">
                  {unit.rejected > 0 ? (
                    <Badge tone="danger">{t('zatcaPage.rejected', { count: unit.rejected })}</Badge>
                  ) : (
                    unit.pending
                  )}
                </TableCell>
                <TableCell className="text-end">
                  {unit.status === 'active' ? (
                    <div className="flex justify-end gap-2">
                      {onboarded(unit) && (
                        <Button size="sm" variant="outline" onClick={() => open('renew', unit)}>
                          {t('zatcaPage.renew')}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setLeaving(unit)}>
                        {t('zatcaPage.offboard.action')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      leadingIcon={<ShieldCheck className="h-4 w-4" />}
                      disabled={!environment || !signingAvailable}
                      onClick={() => open('onboard', unit)}
                    >
                      {t('zatcaPage.onboard')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ConfirmModal
        open={leaving !== null}
        variant="danger"
        loading={leavingBusy}
        title={leaving ? t('zatcaPage.offboard.title', { branch: branchName(leaving) }) : ''}
        description={t('zatcaPage.offboard.description')}
        confirmLabel={t('zatcaPage.offboard.action')}
        onConfirm={() => void offboard()}
        onCancel={() => !leavingBusy && setLeaving(null)}
      >
        <ul className="list-disc space-y-1 ps-5 text-sm text-ink-600">
          <li>{t('zatcaPage.offboard.kept')}</li>
          {leaving && leaving.pending > 0 && (
            <li className="font-medium text-warning-700">{t('zatcaPage.offboard.pending', { count: leaving.pending })}</li>
          )}
          <li>{t('zatcaPage.offboard.revoke')}</li>
          <li>{t('zatcaPage.offboard.again')}</li>
        </ul>
      </ConfirmModal>

      <Modal
        open={dialog !== null}
        onClose={close}
        dismissible={!busy}
        size="lg"
        title={
          dialog
            ? t(dialog.kind === 'onboard' ? 'zatcaPage.dialog.onboardTitle' : 'zatcaPage.dialog.renewTitle', {
                branch: branchName(dialog.unit),
              })
            : ''
        }
        footer={
          result ? (
            <Button onClick={close}>{t('zatcaPage.dialog.close')}</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close} disabled={busy}>
                {t('zatcaPage.dialog.cancel')}
              </Button>
              <Button
                onClick={() => void submit()}
                loading={busy}
                disabled={blockers.length > 0 || !/^[0-9]{6}$/.test(otp.trim())}
              >
                {t(dialog?.kind === 'renew' ? 'zatcaPage.renew' : 'zatcaPage.onboard')}
              </Button>
            </>
          )
        }
      >
        {result ? (
          <div className="space-y-3">
            <Alert tone={result.state === 'active' ? 'success' : 'danger'}>
              {result.state === 'active' ? t('zatcaPage.dialog.success') : outcome(result)}
            </Alert>
            <ul className="space-y-1 text-sm">
              {result.steps.map((step, index) => {
                const ok =
                  step.outcome === 'response' &&
                  (step.status === 200 || step.status === 202) &&
                  step.validationResults?.status !== 'ERROR';
                return (
                  <li key={`${step.step}-${index}`} className="flex items-start gap-2">
                    {ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-600" />
                    )}
                    <span>
                      <span className="font-medium">{step.step}</span>{' '}
                      <span className="numeric text-ink-500">{step.status ?? step.outcome}</span>
                      {[...(step.errors ?? []), ...(step.message ? [{ code: step.code, message: step.message }] : [])].map(
                        (e, i) => (
                          <span key={`error-${i}`} className="block text-danger-700" dir="ltr">
                            {typeof e === 'string' ? e : [e.code, e.message].filter(Boolean).join(': ')}
                          </span>
                        ),
                      )}
                      {step.validationResults?.errorMessages?.map((m) => (
                        <span key={`${m.code}-${m.message}`} className="block text-danger-700">
                          {m.code}: {m.message}
                        </span>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="space-y-4">
            {blockers.length > 0 && (
              <Alert tone="warning" title={t('zatcaPage.notReady')}>
                <ul className="list-disc space-y-0.5 ps-5">
                  {blockers.map((p) => (
                    <li key={p.code}>{say(p)}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <ol className="list-decimal space-y-1 ps-5 text-sm text-ink-600">
              <li>{t('zatcaPage.dialog.step1')}</li>
              <li>{t('zatcaPage.dialog.step2')}</li>
              <li>{t('zatcaPage.dialog.step3')}</li>
            </ol>

            <FormField label={t('zatcaPage.dialog.otp')} error={problem ?? undefined}>
              <Input
                dir="ltr"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                disabled={busy}
              />
            </FormField>

            {dialog?.kind === 'onboard' && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink-700">{t('zatcaPage.dialog.types')}</legend>
                {(['0100', '1100'] as const).map((value) => (
                  <label key={value} className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="zatca-types"
                      className="mt-1"
                      checked={types === value}
                      onChange={() => setTypes(value)}
                      disabled={busy}
                    />
                    <span>
                      <span className="font-medium">
                        {t(value === '1100' ? 'zatcaPage.types.both' : 'zatcaPage.types.simplified')}
                      </span>
                      <span className="block text-ink-500">
                        {t(value === '1100' ? 'zatcaPage.types.bothHint' : 'zatcaPage.types.simplifiedHint')}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}

            {busy && <Alert tone="info">{t('zatcaPage.dialog.working')}</Alert>}
          </div>
        )}
      </Modal>
    </div>
  );
}
