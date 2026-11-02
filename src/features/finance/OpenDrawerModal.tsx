import { useEffect, useState } from 'react';
import { Button, FormField, Modal, PriceInput, moneyFieldProblem } from '@/components/ui';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { useI18n, useTranslation } from '@/i18n';
import { toMinorUnits } from '@/lib/format';
import { drawerService, safeCall } from '@/services';
import type { DrawerSession } from '@/types/finance';

export interface OpenDrawerModalProps {
  open: boolean;
  onClose: () => void;
  /** Called with the session once the drawer is open. */
  onOpened: (session: DrawerSession) => void;
}

/**
 * Open the active branch's cash drawer with a starting float.
 *
 * Shared by the Cash page and the till: a cash sale is refused while the
 * drawer is closed, and a cashier allowed to open it should be able to from
 * the till rather than leave the sale for another screen.
 */
export function OpenDrawerModal({ open, onClose, onOpened }: OpenDrawerModalProps) {
  const { t } = useTranslation();
  const { language } = useI18n();
  const { user, activeBranch } = useSession();
  const toast = useToast();

  const [float, setFloat] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setFloat('');
  }, [open]);

  const actor = user ? (language === 'ar' ? user.nameAr : user.nameEn) : 'System';
  /* An opening float is cash in hand: it cannot be negative, and is capped
     like any other amount. */
  const invalid = moneyFieldProblem(float) !== null;

  async function submit() {
    if (invalid) return;
    setBusy(true);
    const result = await safeCall(() =>
      drawerService.open({
        branchId: activeBranch?.id ?? null,
        openingCashH: toMinorUnits(float || '0'),
        openedBy: actor,
      }),
    );
    setBusy(false);

    if (result.ok) {
      toast.success(t('cash.toast.opened'));
      onOpened(result.data);
      onClose();
    } else {
      toast.error(t('cash.toast.failed'), result.error.message);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={t('cash.openDrawer')}
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={invalid}>
            {t('cash.openDrawer')}
          </Button>
        </>
      }
    >
      <FormField label={t('cash.openingFloat')} hint={t('cash.openingFloatHint')} required>
        {/* Named explicitly as well as by the label: a screen reader read the
            field as its "0.00" placeholder. */}
        <PriceInput
          inputSize="lg"
          autoFocus
          aria-label={t('cash.openingFloat')}
          value={float}
          onChange={(event) => setFloat(event.target.value)}
          placeholder="0.00"
        />
      </FormField>
    </Modal>
  );
}
