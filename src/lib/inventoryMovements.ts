import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useScopedRows } from "@/lib/scopedRead";
import {
  captureDataContext,
  isDataContextCurrent,
  whenDataContextConfirmed,
} from "@/lib/localCache";

/**
 * The stock ledger, as the database keeps it.
 *
 * `inventory_movements` is the record of everything that moved a quantity: a sale, a goods
 * received against a purchase, a return, or someone counting the shelf. Stock movements used to
 * be reconstructed on the screen from the sales the app happened to hold — which could only ever
 * show half the story (no purchases, no adjustments) and only for the sales still in the loaded
 * window. The ledger says it once, keeps it, and is the same rows the quantities themselves were
 * derived from.
 *
 * A row's `qty_change` is in the product's base unit and is signed: positive is stock in,
 * negative is stock out. `reference_type`/`reference_id` name the document that caused it, which
 * is how a row can say "Purchase #P104" instead of just "stock changed".
 */

export type MovementType = "sale" | "purchase" | "adjustment" | "return" | (string & {});

export interface InventoryMovement {
  id: string;
  variantId: string;
  productId: string;
  type: MovementType;
  qtyBefore: number;
  qtyChange: number;
  qtyAfter: number;
  referenceType: string;
  referenceId: string;
  /** The pack's cost at the time of the movement, when the row recorded one. */
  unitCost: number | null;
  notes: string;
  createdAt: string;
}

interface MovementRow {
  id: string;
  variant_id: string | null;
  product_id: string | null;
  movement_type: string;
  qty_before: number | null;
  qty_change: number | null;
  qty_after: number | null;
  reference_type: string | null;
  reference_id: string | null;
  unit_cost: number | null;
  notes: string | null;
  created_at: string;
}

function mapMovement(r: MovementRow): InventoryMovement {
  return {
    id: r.id,
    variantId: r.variant_id ?? "",
    productId: r.product_id ?? "",
    type: r.movement_type,
    qtyBefore: Number(r.qty_before ?? 0),
    qtyChange: Number(r.qty_change ?? 0),
    qtyAfter: Number(r.qty_after ?? 0),
    referenceType: r.reference_type ?? "",
    referenceId: r.reference_id ?? "",
    unitCost: r.unit_cost == null ? null : Number(r.unit_cost),
    notes: r.notes ?? "",
    createdAt: r.created_at,
  };
}

const MOVEMENT_COLUMNS =
  "id, variant_id, product_id, movement_type, qty_before, qty_change, qty_after, reference_type, reference_id, unit_cost, notes, created_at";

/**
 * Newest first, capped at the most recent 200 movements — the same window the other ledgers use.
 *
 * `refresh` re-reads the ledger for a screen whose refresh control the reader actually pressed
 * (`useScopedRows` keeps the rows on screen until the new answer arrives).
 */
export function useInventoryMovements(productId?: string): {
  movements: InventoryMovement[];
  ready: boolean;
  refresh: () => void;
} {
  const { rows, ready, refresh } = useScopedRows<InventoryMovement>(async () => {
    let query = supabase
      .from("inventory_movements")
      .select(
        "id, variant_id, product_id, movement_type, qty_before, qty_change, qty_after, reference_type, reference_id, unit_cost, notes, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    // The product screen asks the database for that product's rows, not for the shop's latest
    // two hundred and then filters them: an old product could otherwise read "never moved".
    if (productId) query = query.eq("product_id", productId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data as MovementRow[] ?? []).map(mapMovement);
  }, productId ?? null);
  return { movements: rows, ready, refresh };
}

/** How many rows one page of a product's ledger holds. */
export const PRODUCT_MOVEMENTS_PAGE_SIZE = 100;

/**
 * One product's complete ledger, read a page at a time.
 *
 * The shop-wide screen can stop at the newest two hundred rows because it is a recent-activity
 * feed. A product's own history is a ledger: a busy shop can move one product more than two
 * hundred times a month, and the entries that explain today's quantity are then the ones a fixed
 * window drops. This read asks the database for that product's rows (`eq`, not a filter over a
 * global window), carries a stable `(created_at, id)` order across pages, and appends one page at
 * a time as the reader asks for older entries.
 */
export function useProductMovements(productId?: string): {
  movements: InventoryMovement[];
  ready: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  refresh: () => void;
} {
  const pageSize = PRODUCT_MOVEMENTS_PAGE_SIZE;
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [ready, setReady] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const subject = useRef(productId);
  const liveProduct = useRef(productId);
  liveProduct.current = productId;
  const mounted = useRef(true);
  // A second page in flight is one page: the offset is the current row count, so two simultaneous
  // reads would ask for the same window. The ref, not the state, is what stops the second tap in
  // the same task — the state has not re-rendered yet when the second click lands.
  const loadingRef = useRef(false);

  useEffect(() => {
    // StrictMode mounts, cleans up and mounts again in development. The cleanup below marks this
    // ledger unmounted, and without putting the flag back on the second mount every `loadMore`
    // returned at its first guard — the button looked enabled and did nothing. Set it on mount,
    // clear it on the real unmount.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const readPage = useCallback(async (from: number) => {
    if (!productId) return { rows: [] as InventoryMovement[], more: false };
    const { data, error } = await supabase
      .from("inventory_movements")
      .select(MOVEMENT_COLUMNS)
      .eq("product_id", productId)
      // The id tiebreak keeps the boundary between pages stable when two movements share a
      // timestamp (a sale and its return can be written in the same transaction).
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      // One extra row is the cheapest exact answer to "is there another page?".
      .range(from, from + pageSize);
    if (error) throw new Error(error.message);
    const rows = (data as MovementRow[] ?? []).map(mapMovement);
    return { rows: rows.slice(0, pageSize), more: rows.length > pageSize };
  }, [productId, pageSize]);

  useEffect(() => {
    let active = true;
    if (subject.current !== productId) {
      subject.current = productId;
      setMovements([]);
      setHasMore(false);
      setReady(false);
    }
    if (!productId) {
      setMovements([]);
      setHasMore(false);
      setReady(true);
      return () => {
        active = false;
      };
    }
    (async () => {
      if (!isDataContextCurrent(captureDataContext()) && !(await whenDataContextConfirmed())) {
        if (active) setReady(true);
        return;
      }
      const context = captureDataContext();
      try {
        const page = await readPage(0);
        if (!active) return;
        if (!isDataContextCurrent(context)) {
          if (attempt < 3) setAttempt((n) => n + 1);
          else setReady(true);
          return;
        }
        setMovements(page.rows);
        setHasMore(page.more);
        setReady(true);
      } catch {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [attempt, productId, readPage]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  const loadMore = useCallback(async () => {
    if (!productId || loadingRef.current || !hasMore) return;
    loadingRef.current = true;
    const requestedFor = productId;
    setLoadingMore(true);
    try {
      if (!isDataContextCurrent(captureDataContext())) return;
      const context = captureDataContext();
      const page = await readPage(movements.length);
      if (!mounted.current || liveProduct.current !== requestedFor) return;
      if (!isDataContextCurrent(context)) return;
      setMovements((current) => {
        if (liveProduct.current !== requestedFor) return current;
        const seen = new Set(current.map((movement) => movement.id));
        return [...current, ...page.rows.filter((movement) => !seen.has(movement.id))];
      });
      setHasMore(page.more);
    } catch {
      // The page already on screen stays; the reader can ask again.
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }, [productId, hasMore, movements.length, readPage]);

  return { movements, ready, hasMore, loadingMore, loadMore, refresh };
}
