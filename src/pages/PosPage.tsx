import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import { ConfirmModal, Input } from '@/components/ui';
import { CartPanel } from '@/features/pos/CartPanel';
import { ApprovalModal } from '@/features/pos/ApprovalModal';
import { CheckoutModal, type CheckoutResult } from '@/features/pos/CheckoutModal';
import { OrderComplete } from '@/features/pos/OrderComplete';
import { printSaleDocument } from '@/features/printing/printSale';
import { CategoryScroller } from '@/features/pos/CategoryScroller';
import { ProductGrid } from '@/features/pos/ProductGrid';
import { cartStorageKey, usePosCart } from '@/features/pos/usePosCart';
import { HeldOrdersModal, heldStorageKey, useHeldOrders } from '@/features/pos/HeldOrders';
import { useDisclosure } from '@/hooks/useDisclosure';
import { useToast } from '@/contexts/ToastContext';
import { useI18n, useTranslation } from '@/i18n';
import { ROUTES } from '@/routes/paths';
import {
  branchStaffService,
  catalogService,
  categoryService,
  customerService,
  discountService,
  drawerService,
  printGroupService,
  settingsService,
  safeCall,
  salesService,
  newSaleKey,
  HttpError,
  type BranchStaff,
} from '@/services';
import { isProduct } from '@/types/catalog';
import type { CatalogItem, Category } from '@/types/catalog';
import type { Customer, Sale, SalePayment } from '@/types/sales';
import { buildPrintDocuments, groupsInOrder } from '@/types/printing';
import type { PrintDocument, PrintGroup } from '@/types/printing';
import type { BranchSettings } from '@/types/settings';
import { NO_APPROVAL, resolveAutomatic } from '@/types/discounts';
import type { Discount, DiscountApproval, DiscountableLine } from '@/types/discounts';
import type { ResolvedDiscount } from '@/services';
import { useSession } from '@/contexts/SessionContext';
import { OpenDrawerModal } from '@/features/finance/OpenDrawerModal';

/** Match against name, SKU, and barcode — whatever the cashier types or scans. */
function itemMatches(item: CatalogItem, term: string): boolean {
  const needle = term.trim().toLocaleLowerCase();
  if (!needle) return true;

  const fields = [item.nameAr, item.nameEn];
  if (isProduct(item)) fields.push(item.sku, item.barcode);

  return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}

export default function PosPage() {
  const { t } = useTranslation();
  const { language } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();

  const { user, role, activeBranch, can, loading: sessionLoading } = useSession();
  const branchId = activeBranch?.id ?? null;
  /* Who is at the till, for the receipt and any approval they give. */
  const signedInName =
    (language === 'ar' ? user?.nameAr : user?.nameEn) || user?.nameEn || user?.username || '';
  /* The cart and the held orders are kept on this device per user and
     branch, so leaving the page (or a reload) does not lose a sale. */
  const cart = usePosCart(cartStorageKey(user?.id, activeBranch?.id));
  const held = useHeldOrders(heldStorageKey(user?.id, activeBranch?.id));
  const heldList = useDisclosure();
  const payment = useDisclosure();

  /*
   * One idempotency key per sale, kept until that sale is confirmed.
   *
   * When a commit's response is lost, the cashier sees a failure and tries
   * again. With the same key the server recognises the sale it already
   * recorded and returns it; a new key per click made a second invoice.
   * Dropped once the sale goes through or the cart is emptied.
   */
  const saleKey = useRef<string | null>(null);
  useEffect(() => {
    if (cart.lines.length === 0) saleKey.current = null;
  }, [cart.lines.length]);
  const scanRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<CatalogItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [completedChangeH, setCompletedChangeH] = useState(0);
  const [sentToKitchen, setSentToKitchen] = useState(false);
  const [printGroups, setPrintGroups] = useState<PrintGroup[]>([]);
  const [settings, setSettings] = useState<BranchSettings | null>(null);
  const [staff, setStaff] = useState<BranchStaff[]>([]);
  const [completedLines, setCompletedLines] = useState<typeof cart.lines>([]);
  const [completedDiscount, setCompletedDiscount] = useState<Discount | null>(null);
  const [discounts, setDiscounts] = useState<ResolvedDiscount[]>([]);
  const [approval, setApproval] = useState<DiscountApproval>(NO_APPROVAL);
  const [discountCapped, setDiscountCapped] = useState(false);
  /* Who approved the applied discount, sent with the sale. The password is
     present only when a manager approved on the cashier's screen. */
  const [approvalBy, setApprovalBy] = useState<{ userId: string; password: string | null } | null>(
    null,
  );
  const [approving, setApproving] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  /*
   * Is the branch's cash drawer open?
   *
   * The server refuses a sale that takes cash while it is closed. Only a user
   * holding pos.open_drawer may read the drawer, so for them the till checks
   * when checkout opens and warns as soon as cash is picked; for anyone else
   * it is unknown until the server says so (drawer_closed), and from then on
   * the till remembers it for this branch.
   */
  const canOpenDrawer = can('pos.open_drawer');
  const [drawerClosed, setDrawerClosed] = useState(false);
  const [openingDrawer, setOpeningDrawer] = useState(false);

  const checkDrawer = useCallback(async () => {
    if (!branchId || !canOpenDrawer) return;
    const result = await safeCall(() => drawerService.current(branchId));
    if (result.ok) setDrawerClosed(result.data === null);
  }, [branchId, canOpenDrawer]);

  useEffect(() => {
    setDrawerClosed(false);
    void checkDrawer();
  }, [checkDrawer]);

  useEffect(() => {
    if (payment.isOpen) void checkDrawer();
  }, [payment.isOpen, checkDrawer]);

  const load = useCallback(async () => {
    /*
     * Stock belongs to a branch, so the till waits for its branch.
     *
     * Opened directly or after F5, the session resolves the branch a moment
     * after this page mounts. Loading before that asked for the catalog with
     * no branch: every item came back with zero stock and nothing could be
     * sold. Until the branch is known the grid stays in its loading state.
     */
    if (!branchId) {
      setItems([]);
      setLoading(sessionLoading);
      return;
    }

    setLoading(true);

    const [itemResult, categoryResult, customerResult, printGroupResult, staffResult] =
      await Promise.all([
      safeCall(() => catalogService.posItems(branchId)),
      safeCall(() => categoryService.list()),
      safeCall(() => customerService.list()),
      safeCall(() => printGroupService.list()),
      safeCall(() => branchStaffService.list(branchId)),
    ]);

    if (itemResult.ok) setItems(itemResult.data);
    if (categoryResult.ok) setCategories(categoryResult.data);
    /* A deactivated customer is not offered at the till. */
    if (customerResult.ok) setCustomers(customerResult.data.filter((customer) => customer.status !== 'inactive'));
    if (printGroupResult.ok) setPrintGroups(printGroupResult.data);
    if (staffResult.ok) setStaff(staffResult.data);

    const settingsResult = await safeCall(() => settingsService.get(branchId));
    if (settingsResult.ok) setSettings(settingsResult.data);

    setLoading(false);
  }, [branchId, sessionLoading]);

  useEffect(() => {
    void load();
  }, [load]);

  /* Say so when a cart comes back from storage, so a cashier does not
     charge a basket they did not ring up. */
  const restoredNotice = useRef(false);
  useEffect(() => {
    if (restoredNotice.current) return;
    restoredNotice.current = true;
    if (cart.lines.length > 0) toast.info(t('pos.toast.restored'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* The catalog is the price list: a restored or resumed cart is brought to
     today's prices as soon as they are known (the server would refuse the
     old ones with price_mismatch). */
  const repriceFromCatalog = useCallback(
    (catalog: CatalogItem[]) => {
      const prices = Object.fromEntries(catalog.map((item) => [item.id, item.priceH]));
      const stale = cart.lines.some(
        (line) => prices[line.itemId] !== undefined && prices[line.itemId] !== line.unitPriceH,
      );
      if (!stale) return false;
      cart.reprice(prices);
      return true;
    },
    [cart],
  );

  useEffect(() => {
    if (items.length === 0) return;
    if (repriceFromCatalog(items)) toast.warning(t('pos.toast.pricesUpdated'));
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Leaving with an uncharged cart asks first. Nothing is lost if they go —
     the cart is restored on return — but a sale left half-rung is usually a
     mistake. A reload or closed tab gets the browser's own prompt. */
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !cart.isEmpty && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (cart.isEmpty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [cart.isEmpty]);

  /* Keep focus in the scan field: a hardware scanner is a keyboard, and it types
     wherever the caret happens to be. Only with a mouse and keyboard, though —
     on a touch till, focusing the field opens the on-screen keyboard, which
     covers half the screen and hides the cart and Charge button. There the
     scanner is caught below instead, and search opens only when tapped. */
  useEffect(() => {
    if (payment.isOpen || isTouchDevice()) return;
    scanRef.current?.focus();
  }, [payment.isOpen, items.length]);

  /*
   * A hardware scanner on a touch till, with no field focused.
   *
   * A scanner types a whole code in a few milliseconds and ends with Enter; a
   * person does not. Keys that arrive that fast while nothing editable has
   * focus are collected and treated as a scan, so scanning works without the
   * on-screen keyboard ever opening.
   */
  const addByCodeRef = useRef<(code: string) => boolean>(() => false);
  useEffect(() => {
    if (payment.isOpen) return;
    let buffer = '';
    let last = 0;

    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editable =
        target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (editable || event.ctrlKey || event.metaKey || event.altKey) return;

      const now = Date.now();
      if (now - last > 80) buffer = '';
      last = now;

      if (event.key === 'Enter') {
        if (buffer.length >= 3) {
          event.preventDefault();
          if (!addByCodeRef.current(buffer)) setSearch(buffer);
        }
        buffer = '';
        return;
      }
      if (event.key.length === 1) buffer += event.key;
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [payment.isOpen]);

  /* The basket, reduced to what a discount rule needs to reason about. */
  const discountableLines: DiscountableLine[] = useMemo(
    () =>
      cart.lines.map((line) => {
        const item = items.find((candidate) => candidate.id === line.itemId);
        return {
          itemId: line.itemId,
          categoryId: item?.categoryId ?? null,
          kind: line.kind,
          grossH: line.unitPriceH * line.quantity - line.discountH,
        };
      }),
    [cart.lines, items],
  );

  const basketGrossH = cart.totals.grossH;

  /* Re-resolve on every basket change: eligibility depends on what is in it, so
     a discount can become available part-way through a sale. */
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const result = await safeCall<ResolvedDiscount[]>(() =>
        discountService.resolveForCart({
          lines: discountableLines,
          basketTotalH: basketGrossH,
          roleId: role?.id ?? null,
          branchId: activeBranch?.id ?? null,
        }),
      );
      if (cancelled || !result.ok) return;
      setDiscounts(result.data);

      /* Automatic discounts apply themselves. The cashier is told which one
         and why, but is never asked to remember it exists. */
      const auto = resolveAutomatic(result.data);
      if (auto && cart.discountId !== auto.discount.id) {
        const manualChosen =
          cart.discountId !== null &&
          result.data.find((entry) => entry.discount.id === cart.discountId)?.discount
            .isAutomatic === false;

        /* A manual choice outranks an automatic one — the cashier made a
           deliberate decision and should not have it overwritten. */
        if (!manualChosen) {
          cart.setDiscount(auto.eligibility.amountH, auto.discount.id);
          setDiscountCapped(auto.eligibility.capped);
          setApproval(
            auto.eligibility.requiresApproval ? { ...NO_APPROVAL, state: 'pending' } : NO_APPROVAL,
          );
          setApprovalBy(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [discountableLines, basketGrossH, role?.id, activeBranch?.id]);

  /**
   * Keep the applied amount honest as the basket changes.
   *
   * If the selected discount stops qualifying — an item was removed and the
   * basket dropped below the minimum — it is cleared rather than silently
   * left applied at a stale amount. Any approval is voided at the same time,
   * because it was granted for a different number.
   */
  useEffect(() => {
    if (!cart.discountId) return;

    const entry = discounts.find((candidate) => candidate.discount.id === cart.discountId);

    if (!entry || !entry.eligibility.eligible) {
      cart.setDiscount(0, null);
      setApproval(NO_APPROVAL);
      setApprovalBy(null);
      setDiscountCapped(false);
      return;
    }

    if (entry.eligibility.amountH !== cart.discountH) {
      cart.setDiscount(entry.eligibility.amountH, cart.discountId);
      setDiscountCapped(entry.eligibility.capped);
      /* The approved figure no longer matches, so approval must be sought again. */
      if (approval.state === 'approved') {
        setApproval({ ...NO_APPROVAL, state: 'pending' });
        setApprovalBy(null);
      }
    }
  }, [discounts, cart.discountId, cart.discountH, cart, approval.state]);

  /* Only categories that actually hold sellable items get a pill — an empty
     filter is a dead end the cashier has to back out of. */
  const categoryOptions = useMemo(() => {
    const used = new Set(items.map((item) => item.categoryId).filter(Boolean));

    return [
      { value: '', label: t('pos.allItems') },
      { value: 'products', label: t('pos.productsOnly') },
      { value: 'services', label: t('pos.servicesOnly') },
      ...categories
        .filter((category) => used.has(category.id))
        .map((category) => ({
          value: category.id,
          label: language === 'ar' ? category.nameAr : category.nameEn,
        })),
    ];
  }, [items, categories, language, t]);

  const visibleItems = useMemo(() => {
    return items.filter((item) => {
      if (!itemMatches(item, search)) return false;
      if (filter === '') return true;
      if (filter === 'products') return item.kind === 'product';
      if (filter === 'services') return item.kind === 'service';
      return item.categoryId === filter;
    });
  }, [items, search, filter]);

  function addItem(item: CatalogItem) {
    /* Nothing is sold before the branch's catalog is in: stock read without
       a branch is not this till's stock. */
    if (!branchId || loading) return;

    /* Refuse to oversell a tracked product rather than letting the cart go
       negative and failing at commit time. */
    if (isProduct(item) && item.trackInventory) {
      if (cart.quantityOf(item.id) >= item.stockQuantity) {
        toast.warning(t('pos.toast.maxStock'));
        return;
      }
    }
    cart.add(item);
  }

  /**
   * A scanner ends its transmission with Enter. An exact barcode match adds the
   * item straight away and clears the field, so scanning ten items is ten scans
   * and nothing else.
   */
  function handleScanSubmit(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();

    const term = search.trim();
    if (!term) return;

    const exact = items.find(
      (item) => isProduct(item) && (item.barcode === term || item.sku === term),
    );
    const target = exact ?? (visibleItems.length === 1 ? visibleItems[0] : null);

    if (target) {
      addItem(target);
      setSearch('');
    }
  }

  /** Add the item with this exact barcode or SKU; false when there is none. */
  addByCodeRef.current = (code: string) => {
    const term = code.trim();
    const exact = items.find(
      (item) => isProduct(item) && (item.barcode === term || item.sku === term),
    );
    if (!exact) return false;
    addItem(exact);
    return true;
  };

  /**
   * Commit the sale.
   *
   * The sale, its stock movement, the kitchen ticket and the discount usage
   * happen together inside the one commit call on the server. A balance
   * settlement follows as its own collection.
   */
  async function handleCheckout(result: CheckoutResult): Promise<boolean> {
    const payments: SalePayment[] = [];
    if (result.cardH > 0) payments.push({ method: 'card', amountH: result.cardH });
    if (result.cashH > 0) payments.push({ method: 'cash', amountH: result.cashH });
    if (result.creditH > 0) payments.push({ method: 'credit', amountH: result.creditH });

    saleKey.current ??= newSaleKey();
    const idempotencyKey = saleKey.current;

    const saleResult = await safeCall(() =>
      salesService.commit({
        idempotencyKey,
        lines: cart.lines,
        payments: payments.length > 0 ? payments : [{ method: 'cash', amountH: cart.totals.totalH }],
        customerId: cart.customerId,
        servedByUserId: result.servedByUserId,
        discountH: cart.discountH,
        discountId: cart.discountId,
        tenderedH: result.tenderedH,
        approvedByUserId: approval.state === 'approved' ? (approvalBy?.userId ?? null) : null,
        approverPassword: approval.state === 'approved' ? (approvalBy?.password ?? null) : null,
        orderType: result.orderType,
        cashierName: signedInName,
        branchId: activeBranch?.id ?? null,
      }),
    );

    if (!saleResult.ok) {
      /* The server is the judge of an approval. When it refuses one, the
         discount goes back to waiting and the cashier is told why. */
      const code = saleResult.error instanceof HttpError ? saleResult.error.code : '';

      /* The server prices the sale. A price that differs from the catalog
         means this till's list is stale: reload it, bring the cart to the
         new prices and let the cashier see the new total before charging. */
      if (code === 'price_mismatch') {
        payment.close();
        const fresh = await safeCall(() => catalogService.posItems(branchId));
        if (fresh.ok) {
          setItems(fresh.data);
          repriceFromCatalog(fresh.data);
        }
        toast.warning(t('pos.toast.pricesUpdated'), saleResult.error.message);
        return false;
      }

      /* The discount no longer matches its rule (expired, out of scope, or
         the basket changed): take it off rather than leave a number the
         server will keep refusing. */
      if (
        code === 'discount_not_applicable' ||
        code === 'discount_mismatch' ||
        code === 'discount_needs_rule'
      ) {
        payment.close();
        cart.setDiscount(0, null);
        setApproval(NO_APPROVAL);
        setApprovalBy(null);
        setDiscountCapped(false);
        toast.warning(t('pos.toast.discountRemoved'), saleResult.error.message);
        return false;
      }

      /* Cash into a closed drawer. The checkout stays open on the warning,
         with the way to open the drawer when this user may. */
      if (code === 'drawer_closed') {
        setDrawerClosed(true);
        toast.error(
          t('checkout.drawer.closedTitle'),
          canOpenDrawer
            ? saleResult.error.message
            : `${saleResult.error.message} ${t('checkout.drawer.askManager')}`,
        );
        return false;
      }

      if (
        code === 'discount_approval_required' ||
        code === 'approver_not_allowed' ||
        code === 'approval_invalid'
      ) {
        setApproval({ ...NO_APPROVAL, state: 'pending' });
        setApprovalBy(null);
        setApprovalError(saleResult.error.message);
        payment.close();
      }
      toast.error(t('pos.toast.failed'), saleResult.error.message);
      return false;
    }

    const sale = saleResult.data;
    saleKey.current = null;

    /* What the receipt needs is kept aside, and the cart emptied now: the
       sale is recorded, and a cart left full would be restored (and could be
       charged again) after leaving the page from the receipt. */
    const soldLines = cart.lines;
    const soldCustomerId = cart.customerId;
    setCompletedDiscount(
      discounts.find((entry) => entry.discount.id === cart.discountId)?.discount ?? null,
    );
    cart.clear();

    /* Discount usage is counted by the commit itself, from the discountId
       sent above — counting it here as well would double it. */

    /* Settling an existing balance is a separate collection, not part of the
       sale — it must land on the customer statement as its own line. */
    if (result.settleH > 0 && soldCustomerId) {
      await safeCall(() =>
        customerService.recordPayment({
          customerId: soldCustomerId,
          amountH: result.settleH,
          method: result.cardH > 0 ? 'card' : 'cash',
          note: `Settled with ${sale.invoiceNumber}`,
          receivedBy: signedInName,
        }),
      );
    }

    /* Only lines flagged as needing preparation reach the kitchen board. The
       server raises the ticket inside the commit, so this only decides
       whether to tell the cashier it went. */
    const sentLines = soldLines.filter((line) => {
      const item = items.find((candidate) => candidate.id === line.itemId);
      return item?.requiresPreparation === true;
    });

    setCompletedLines(soldLines);
    setCompletedSale(sale);
    setCompletedChangeH(result.changeH);
    setSentToKitchen(sentLines.length > 0);
    payment.close();
    toast.success(t('pos.toast.completed', { invoice: sale.invoiceNumber }));

    await load();
    return true;
  }

  function selectDiscount(discountId: string | null) {
    setApprovalBy(null);
    setApprovalError(null);
    if (!discountId) {
      cart.setDiscount(0, null);
      setApproval(NO_APPROVAL);
      setDiscountCapped(false);
      return;
    }

    const entry = discounts.find((candidate) => candidate.discount.id === discountId);
    if (!entry || !entry.eligibility.eligible) return;

    cart.setDiscount(entry.eligibility.amountH, discountId);
    setDiscountCapped(entry.eligibility.capped);
    setApproval(
      entry.eligibility.requiresApproval
        ? { ...NO_APPROVAL, state: 'pending' }
        : NO_APPROVAL,
    );
  }

  /**
   * Approve a discount above its threshold.
   *
   * A cashier holding discounts.approve approves it themself. Anyone else
   * hands the screen to a manager, who names themself and types their
   * password; the server checks both when the sale is committed.
   */
  const [pendingReason, setPendingReason] = useState('');

  function markApproved(approverName: string, reason: string) {
    const now = new Date().toISOString();
    setApproval({
      state: 'approved',
      approverName,
      reason,
      requestedAt: now,
      decidedAt: now,
    });
    toast.success(t('posDiscount.approval.approvedBy', { name: approverName }));
  }

  function requestApproval(reason: string) {
    if (can('discounts.approve') && user) {
      setApprovalBy({ userId: user.id, password: null });
      setApprovalError(null);
      markApproved(signedInName, reason);
      return;
    }

    setPendingReason(reason);
    setApproving(true);
  }

  function approveByManager(approver: { userId: string; name: string; password: string }) {
    setApprovalBy({ userId: approver.userId, password: approver.password });
    setApprovalError(null);
    setApproving(false);
    markApproved(approver.name, pendingReason);
  }

  /** Item id -> print group, so the split can be computed without the catalog. */
  const itemGroupIds = useMemo(
    () =>
      Object.fromEntries(items.map((item) => [item.id, item.printGroupId ?? null])) as Record<
        string,
        string | null
      >,
    [items],
  );

  const orderGroups = useMemo(
    () => groupsInOrder(completedLines, printGroups, itemGroupIds),
    [completedLines, printGroups, itemGroupIds],
  );

  /**
   * Print one document of the completed sale: the bill, or one group's ticket.
   *
   * Drawn with the template that document resolves to (the group's own ticket
   * if it has one, else the default bill) and handed to printService, which
   * prints that receipt alone — not the screen behind it.
   */
  /* Drawn and sent by the shared helper, which the handheld uses too. */
  function printOne(document: PrintDocument, sale: Sale) {
    return printSaleDocument(document, sale, completedChangeH);
  }

  async function printDocument(documentId: string) {
    const documents = buildPrintDocuments(completedLines, printGroups, itemGroupIds);
    const target = documents.find((document) => document.id === documentId);
    if (!target || !completedSale) return;
    try {
      await printOne(target, completedSale);
    } catch (error) {
      toast.error(t('pos.toast.printFailed'), error instanceof Error ? error.message : undefined);
    }
  }

  async function printEverything() {
    if (!completedSale) return;
    const documents = buildPrintDocuments(completedLines, printGroups, itemGroupIds);
    /* Sequential: each document is a separate physical print job, and firing
       them together would interleave on a single-roll printer. */
    try {
      for (const document of documents) {
        await printOne(document, completedSale);
      }
    } catch (error) {
      toast.error(t('pos.toast.printFailed'), error instanceof Error ? error.message : undefined);
    }
  }

  function resetDiscountState() {
    setApproval(NO_APPROVAL);
    setApprovalBy(null);
    setApprovalError(null);
    setDiscountCapped(false);
  }

  function startNewSale() {
    cart.clear();
    resetDiscountState();
    setCompletedSale(null);
    setCompletedChangeH(0);
    setCompletedLines([]);
    setCompletedDiscount(null);
    setSentToKitchen(false);
    payment.close();
    setSearch('');
  }

  /**
   * Park the current cart and start a fresh one. Any discount approval is
   * dropped: it was given for this moment, and is asked for again on resume.
   */
  function holdCurrent() {
    if (cart.isEmpty) return;
    const order = held.hold(cart.snapshot);
    cart.clear();
    resetDiscountState();
    saleKey.current = null;
    toast.success(t('pos.hold.held', { name: t('pos.hold.label', { number: order.number }) }));
  }

  /** Pick a parked cart up again; a cart in progress is parked first. */
  function resumeHeld(id: string) {
    if (!cart.isEmpty) holdCurrent();
    const order = held.take(id);
    heldList.close();
    if (!order) return;
    cart.replace(order.cart);
    resetDiscountState();
    saleKey.current = null;
    if (items.length > 0 && repriceFromCatalog(items)) toast.warning(t('pos.toast.pricesUpdated'));
    toast.success(t('pos.hold.resumed', { name: t('pos.hold.label', { number: order.number }) }));
  }

  /* Fills the shell exactly: header (3rem) plus page padding (1.5rem). No page
     scrolling — only the product grid and the cart scroll, internally. */
  return (
    <div className="h-workspace flex min-h-[30rem] flex-col gap-2">
      {/* Scan bar and today's running totals */}
      {/* Search and categories share one row: search takes 5 of 12 columns,
          the rail takes the rest and scrolls. Stacking them cost a whole row
          of product grid for no benefit. */}
      <header className="grid shrink-0 grid-cols-12 items-center gap-2">
        <div className="col-span-12 sm:col-span-5">
          <Input
            ref={scanRef}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={handleScanSubmit}
            placeholder={t('pos.scanPlaceholder')}
            aria-label={t('pos.scanPlaceholder')}
            leadingAddon={<ScanLine aria-hidden />}
            autoComplete="off"
          />
        </div>

        <div className="col-span-12 min-w-0 sm:col-span-7">
          <CategoryScroller options={categoryOptions} value={filter} onChange={setFilter} />
        </div>
      </header>

      {/* Grid + cart. The cart is a fixed rail on desktop and stacks below on
          narrow screens, where the whole page scrolls instead. */}
      {/* Below lg the grid and the cart stack: the products take what is left
          and scroll, the cart keeps its lines and Charge in view. */}
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-2 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <ProductGrid
          items={visibleItems}
          loading={loading}
          searching={search.trim() !== ''}
          quantityOf={cart.quantityOf}
          onSelect={addItem}
          onOpenCatalog={() => navigate(ROUTES.catalog)}
        />

        <div className="min-h-0 lg:h-full">
          <CartPanel
            cart={cart}
            onCheckout={payment.open}
            discounts={discounts}
            selectedDiscountId={cart.discountId}
            onSelectDiscount={selectDiscount}
            discountApproval={approval}
            onRequestApproval={requestApproval}
            discountCapped={discountCapped}
            checkoutBlocked={approval.state === 'pending'}
            onHold={holdCurrent}
            heldCount={held.orders.length}
            onShowHeld={heldList.open}
          />
        </div>
      </div>

      <CheckoutModal
        open={payment.isOpen}
        onClose={payment.close}
        lines={cart.lines}
        totals={cart.totals}
        customers={customers}
        customerId={cart.customerId}
        onCustomerChange={cart.setCustomer}
        settings={settings}
        staff={staff}
        drawerClosed={drawerClosed}
        onOpenDrawer={canOpenDrawer ? () => setOpeningDrawer(true) : undefined}
        askOrderType={cart.lines.some(
          (line) => items.find((item) => item.id === line.itemId)?.requiresPreparation === true,
        )}
        appliedDiscount={
          discounts.find((entry) => entry.discount.id === cart.discountId)?.discount ?? null
        }
        onConfirm={handleCheckout}
      />

      <OpenDrawerModal
        open={openingDrawer}
        onClose={() => setOpeningDrawer(false)}
        onOpened={() => setDrawerClosed(false)}
      />

      <HeldOrdersModal
        open={heldList.isOpen}
        onClose={heldList.close}
        orders={held.orders}
        onResume={resumeHeld}
        onDiscard={held.discard}
      />

      <ConfirmModal
        open={blocker.state === 'blocked'}
        title={t('pos.leave.title')}
        description={t('pos.leave.description')}
        confirmLabel={t('pos.leave.leave')}
        cancelLabel={t('pos.leave.stay')}
        variant="warning"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />

      <ApprovalModal
        open={approving}
        onClose={() => setApproving(false)}
        staff={staff.filter((member) => member.id !== user?.id)}
        error={approvalError}
        onApprove={approveByManager}
      />

      <OrderComplete
        open={Boolean(completedSale)}
        sale={completedSale}
        discount={completedDiscount}
        changeH={completedChangeH}
        sentToKitchen={sentToKitchen}
        printGroups={orderGroups}
        onPrint={(id) => void printDocument(id)}
        onPrintAll={() => void printEverything()}
        onView={() => navigate(ROUTES.sales)}
        onNewSale={startNewSale}
      />
    </div>
  );
}

/** A touch screen with no fine pointer: a phone, a tablet, a SUNMI till. */
function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
    && !window.matchMedia('(pointer: fine)').matches;
}

