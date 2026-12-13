import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/stores/authStore";
import { useShopStore } from "@/stores/shopStore";
import { getCachedData, setCachedData, clearCachedData, captureDataContext, isDataContextCurrent } from "@/lib/localCache";
import { enqueueOperation } from "@/lib/offlineQueue";
import { isStorablePlace, type PickedPlace } from "@/lib/geo";
import { resolveImageUrl } from "@/lib/storage";
import type { Customer } from "@/types";

const CACHE_KEY = "customers";

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  address: string | null;
  image_url: string | null;
  credit_limit: number;
  outstanding_balance: number;
  total_purchases: number;
  total_paid: number;
  due_date: string | null;
  created_at: string;
  created_by: string | null;
  is_archived: boolean;
  archived_at: string | null;
  archived_by: string | null;
}

/**
 * The customer's money for the branch being worked in.
 *
 * The customer row keeps shop-wide running columns for history. They are not the
 * answer to "what does this person owe this branch": a customer who bought in two
 * branches showed the combined debt in each. Migration 0242 derives these from the
 * branch's own sales, returns and payments, and the app renders that answer instead.
 */
interface BranchCustomerBalanceRow {
  customer_id: string;
  total_purchases: number | string;
  total_paid: number | string;
  outstanding_balance: number | string;
}

function customerFromRow(r: CustomerRow): Customer {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    address: r.address ?? undefined,
    imageUrl: resolveImageUrl(r.image_url),
    creditLimit: Number(r.credit_limit),
    outstandingBalance: Number(r.outstanding_balance),
    totalPurchases: Number(r.total_purchases),
    totalPaid: Number(r.total_paid),
    dueDate: r.due_date ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by ?? "",
    isArchived: r.is_archived ?? false,
    archivedAt: r.archived_at,
    archivedBy: r.archived_by,
  };
}

export type CreateCustomerResult = Customer & {
  /** The number already belonged to a customer, so the form opened that record instead. */
  wasExisting?: boolean;
  /** An archived customer was revived rather than a second one written. */
  wasRestored?: boolean;
};

export interface CreditLimitRequest {
  id: string;
  customerId: string;
  customerName: string;
  requestedBy: string;
  currentLimit: number;
  requestedLimit: number;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface CustomersState {
  customers: Customer[];
  loading: boolean;
  ready: boolean;
  error: string | null;
  load: () => Promise<void>;
  /**
   * One customer by id, even when the record lives in another branch.
   *
   * The list is branch-scoped on purpose, but a farmer profile that is CONNECTED to a customer
   * in another branch still has to open that person's record. This reads the single row, does
   * NOT put it in the branch list or its cache, and returns null when the row is not readable.
   */
  loadOne: (customerId: string) => Promise<Customer | null>;
  subscribe: () => () => void;
  createCustomer: (input: {
    name: string;
    phone: string;
    address?: string;
    creditLimit?: number;
    createdBy?: string | null;
    /**
     * The place picked on the map, when one was.
     *
     * Carried with the customer so the ordinary path is ONE write, and only ever a point the map
     * service produced — the address above is what that service returned, not something typed
     * (see lib/geo.ts). The database refuses a point outside Pakistan either way (0172).
     */
    place?: PickedPlace | null;
  }) => Promise<CreateCustomerResult>;
  updateCustomerImage: (id: string, imageUrl: string | null) => Promise<void>;
  /**
   * Set a customer's credit limit directly, for an actor who holds `customers.edit`.
   * The permission and the shop scope are enforced in the database (0154): this only asks.
   */
  setCreditLimit: (id: string, creditLimit: number) => Promise<number>;
  archiveCustomer: (id: string) => Promise<void>;
  updateDueDate: (id: string, dueDate: string | null) => Promise<void>;
  restoreCustomer: (id: string) => Promise<void>;
  /** Get customer snapshot for historical sale display */
  getSnapshot: (customerId: string) => { name: string; phone: string; address?: string } | null;
  requestCreditLimitIncrease: (input: {
    customerId: string;
    customerName: string;
    currentLimit: number;
    requestedLimit: number;
    requestedBy: string;
    /** Optional note the owner reads when deciding (0251). */
    reason?: string;
  }) => Promise<void>;
  loadCreditLimitRequests: () => Promise<CreditLimitRequest[]>;
  /** `approvedLimit` is the owner's own figure; omitted means "grant what was asked" (0251). */
  approveCreditLimitRequest: (requestId: string, reviewedBy: string, approvedLimit?: number | null) => Promise<void>;
  rejectCreditLimitRequest: (requestId: string, reviewedBy: string, reason?: string) => Promise<void>;
  /** Drop every row: the app is about to read a different shop. */
  reset: () => void;
}

let channel: ReturnType<typeof supabase.channel> | null = null;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuidOrNull = (id?: string | null) =>
  id && UUID_RE.test(id) ? id : null;

export const useCustomersStore = create<CustomersState>((set, get) => ({
  // The cached list paints on the first frame, before any network round trip. `ready` still means
  // "the server answered", so screens can revalidate without going blank.
  customers: getCachedData<Customer[]>(CACHE_KEY) ?? [],
  loading: false,
  ready: false,
  error: null,

  // The active shop changed: an empty list now, so no customer of the previous shop can
  // survive into the new one.
  reset: () => set({ customers: [], loading: false, ready: false, error: null }),

  load: async () => {
    const context = captureDataContext();
    if (!isDataContextCurrent(context)) return;
    set({ loading: true, error: null });

    // Stale-while-revalidate: render the cache immediately, then ALWAYS revalidate.
    // Skipping the fetch while the cache was still "fresh" meant a newly uploaded
    // customer photo (saved after the row was cached) reverted to initials on the next
    // load, and a customer created/editied anywhere stayed invisible for up to 5
    // minutes. The cache is a render hint, never the authority.
    const cached = getCachedData<Customer[]>(CACHE_KEY);
    if (cached) {
      set({ customers: cached, loading: false, ready: true });
    }

    const branchId = useShopStore.getState().activeBranchId;
    if (!branchId) return;

    try {
      // The list and its branch balances are independent reads, so they go out together.
      // They used to run one after the other, which made this screen wait two round trips
      // before it could show a balance. The rows, the mapping and the error handling below
      // are unchanged.
      const [
        { data, error },
        { data: branchBalances, error: balanceError },
      ] = await Promise.all([
        supabase
          .from("customers")
          .select("*")
          .eq("is_archived", false)
          .eq("branch_id", branchId)
          .order("name"),
        // The branch's money, not the shop's. On a failed read this falls back to zero
        // for every row rather than to the shop-wide column: showing another branch's
        // debt is worse than showing an unknown one, and the next revalidation corrects it.
        supabase.rpc("get_branch_customer_balances"),
      ]);
      if (!isDataContextCurrent(context)) return;
      if (error) {
        if (!cached) {
          set({ loading: false, ready: true, error: error.message });
        }
        return;
      }
      const mapped = (data as CustomerRow[]).map(customerFromRow);
      const balanceById = new Map<string, BranchCustomerBalanceRow>(
        balanceError
          ? []
          : ((branchBalances as BranchCustomerBalanceRow[] | null) ?? []).map((row) => [
              row.customer_id,
              row,
            ])
      );
      const customers = mapped.map((customer) => {
        const balance = balanceById.get(customer.id);
        if (!balance) {
          return { ...customer, totalPurchases: 0, totalPaid: 0, outstandingBalance: 0 };
        }
        return {
          ...customer,
          totalPurchases: Number(balance.total_purchases),
          totalPaid: Number(balance.total_paid),
          outstandingBalance: Number(balance.outstanding_balance),
        };
      });

      setCachedData(CACHE_KEY, customers);
      set({ customers, loading: false, ready: true });
    } catch {
      if (!isDataContextCurrent(context)) return;
      if (!cached) {
        set({ loading: false, ready: true, error: "Offline — showing cached data" });
      }
    }
  },

  loadOne: async (customerId) => {
    if (!customerId) return null;
    const loaded = get().customers.find((row) => row.id === customerId);
    if (loaded) return loaded;
    try {
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .eq("id", customerId)
        .maybeSingle();
      if (error || !data) return null;
      // The row's running columns are shop-wide. This branch has no activity for a customer
      // from another branch, so its branch figures start at zero — the same answer the
      // branch balance RPC would give. Deliberately NOT cached and NOT merged into the list:
      // the list must keep showing only the branch being worked in.
      return {
        ...customerFromRow(data as CustomerRow),
        totalPurchases: 0,
        totalPaid: 0,
        outstandingBalance: 0,
      };
    } catch {
      return null;
    }
  },

  subscribe: () => {
    if (channel) return () => {};
    channel = supabase
      .channel("customers-feed")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "customers" },
        async () => { await get().load(); }
      )
      .subscribe();
    return () => {
      if (channel) { supabase.removeChannel(channel); channel = null; }
    };
  },

  createCustomer: async (input) => {
    // A place is stored as numbers, and only when it is a complete one: half a coordinate is
    // refused by the table, so sending one would turn a saved customer into a failed save.
    const place = isStorablePlace(input.place) ? input.place : null;
    const rowPayload: Record<string, unknown> = {
      branchId: useShopStore.getState().activeBranchId ?? null,
      name: input.name,
      phone: input.phone,
      address: input.address ?? null,
      credit_limit: input.creditLimit ?? 0,
      created_by: asUuidOrNull(input.createdBy),
      userId: useAuthStore.getState().user?.id ?? null,
    };
    if (place) {
      rowPayload.latitude = place.lat;
      rowPayload.longitude = place.lng;
      rowPayload.locationLabel = place.label;
      rowPayload.locationSource = place.source;
      // The service's own address wins over anything the caller passed: a location's address is
      // what the map said, and mixing the two is how a wrong town gets stored next to a right pin.
      rowPayload.address = place.address ?? input.address ?? null;
    }

    // Try online first - use RPC for secure creation
    try {
      const { data, error } = await supabase.rpc("create_customer", {
        payload: rowPayload,
      });
      if (error) throw error;

      const result = data as {
        id: string;
        name?: string;
        phone?: string;
        address?: string | null;
        credit_limit?: number | string | null;
        existing?: boolean;
        restored?: boolean;
      };

      // The same phone in this shop is the same person. The server answers with that row rather
      // than writing a duplicate, so the form can open it instead of showing a constraint error.
      if (result.existing) {
        const alreadyLoaded = get().customers.find((row) => row.id === result.id);
        if (alreadyLoaded) {
          return { ...alreadyLoaded, wasExisting: true, wasRestored: Boolean(result.restored) };
        }
        const revived: CreateCustomerResult = {
          id: result.id,
          name: result.name ?? input.name,
          phone: result.phone ?? input.phone,
          address: result.address ?? input.address,
          creditLimit: Number(result.credit_limit ?? input.creditLimit ?? 0),
          outstandingBalance: 0,
          totalPurchases: 0,
          totalPaid: 0,
          dueDate: null,
          createdAt: new Date().toISOString(),
          createdBy: input.createdBy ?? "",
          isArchived: false,
          wasExisting: true,
          wasRestored: Boolean(result.restored),
        };
        const updated = [revived, ...get().customers.filter((row) => row.id !== revived.id)];
        set({ customers: updated });
        setCachedData(CACHE_KEY, updated);
        return revived;
      }

      // Build customer from RPC response + input data (avoids fragile re-fetch)
      const customer: CreateCustomerResult = {
        id: result.id,
        name: input.name,
        phone: input.phone,
        address: input.address,
        creditLimit: input.creditLimit ?? 0,
        outstandingBalance: 0,
        totalPurchases: 0,
        totalPaid: 0,
        dueDate: null,
        createdAt: new Date().toISOString(),
        createdBy: input.createdBy ?? "",
        wasExisting: false,
      };
      const updated = [customer, ...get().customers.filter((row) => row.id !== customer.id)];
      set({ customers: updated });
      setCachedData(CACHE_KEY, updated);
      return customer;
    } catch (err) {
      // If network error, queue for later
      if (!navigator.onLine || (err instanceof Error && err.message.includes("fetch"))) {
        const tempId = `offline-cust-${Date.now()}`;
        const tempCustomer: Customer = {
          id: tempId,
          name: input.name,
          phone: input.phone,
          address: input.address,
          creditLimit: input.creditLimit ?? 0,
          outstandingBalance: 0,
          totalPurchases: 0,
          totalPaid: 0,
          dueDate: null,
          createdAt: new Date().toISOString(),
          createdBy: input.createdBy ?? "",
        };
        const updatedOffline = [tempCustomer, ...get().customers];
        set({ customers: updatedOffline });
        setCachedData(CACHE_KEY, updatedOffline);
        enqueueOperation({ type: "create_customer", payload: rowPayload });
        return tempCustomer;
      }
      throw err;
    }
  },

  updateCustomerImage: async (id, imageUrl) => {
    const { error } = await supabase.rpc("update_customer_image", {
      p_customer_id: id,
      p_image_url: imageUrl,
    });
    if (error) throw new Error(error.message);
    const updated = get().customers.map((c) =>
      c.id === id ? { ...c, imageUrl: imageUrl ?? undefined } : c
    );
    set({ customers: updated });
    // Keep the cache in step with the write. Without this the photo just saved was
    // not in the cached list, so the next render served the imageless row and the
    // avatar fell back to an initial.
    setCachedData(CACHE_KEY, updated);
  },

  archiveCustomer: async (id) => {
    const { error } = await supabase.rpc("archive_customer", {
      p_customer_id: id,
    });
    if (error) throw new Error(error.message);
    // Remove from local list + invalidate cache so stale data doesn't reappear
    const remaining = get().customers.filter((c) => c.id !== id);
    set({ customers: remaining });
    setCachedData(CACHE_KEY, remaining);
  },

  restoreCustomer: async (id) => {
    const { error } = await supabase.rpc("restore_customer", {
      p_customer_id: id,
    });
    if (error) throw new Error(error.message);
    // Invalidate cache so next load() fetches fresh data from DB
    clearCachedData(CACHE_KEY);
    await get().load();
  },

  updateDueDate: async (id, dueDate) => {
    // Reject past dates — due date must be today or future
    if (dueDate) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (new Date(dueDate) < today) {
        throw new Error("Due date cannot be in the past");
      }
    }
    // Invalidate cache so next load() fetches fresh data
    localStorage.removeItem("agrishop_cache_customers");
    const { error } = await supabase.rpc("update_customer_due_date", {
      p_customer_id: id,
      p_due_date: dueDate || '',
    });
    if (error) throw new Error(error.message);
    set({
      customers: get().customers.map((c) =>
        c.id === id ? { ...c, dueDate } : c
      ),
    });
  },

  setCreditLimit: async (id, creditLimit) => {
    const { data, error } = await supabase.rpc("set_customer_credit_limit", {
      p_customer_id: id,
      p_credit_limit: creditLimit,
    });
    if (error) throw new Error(error.message);
    const applied = Number(data ?? creditLimit);
    // Keep the list (and the device cache) in step with the database, so the limit is the same
    // one every other screen shows — the customer profile, the credit list, the next sale.
    const updated = get().customers.map((c) =>
      c.id === id ? { ...c, creditLimit: applied } : c
    );
    set({ customers: updated });
    localStorage.removeItem("agrishop_cache_customers");
    return applied;
  },

  getSnapshot: (customerId) => {
    const c = get().customers.find((cu) => cu.id === customerId);
    if (!c) return null;
    return { name: c.name, phone: c.phone, address: c.address };
  },

  requestCreditLimitIncrease: async (input) => {
    const { createCreditRequest } = await import("@/lib/localGroupRegistry");
    await createCreditRequest({
      customerId: input.customerId,
      customerName: input.customerName,
      currentLimit: input.currentLimit,
      requestedLimit: input.requestedLimit,
      requestedBy: input.requestedBy,
      reason: input.reason ?? "",
    });
  },

  loadCreditLimitRequests: async () => {
    try {
      // The database's list, not this device's mirror: a request reviewed on another device
      // must not appear here as still pending.
      const { getCreditRequestsDB } = await import("@/lib/localGroupRegistry");
      return await getCreditRequestsDB();
    } catch {
      return [];
    }
  },

  approveCreditLimitRequest: async (requestId, reviewedBy, approvedLimit) => {
    const { approveCreditRequest } = await import("@/lib/localGroupRegistry");
    await approveCreditRequest(requestId, reviewedBy, approvedLimit ?? null);
    // Reload customers to reflect updated credit limit
    await get().load();
  },

  rejectCreditLimitRequest: async (requestId, reviewedBy, reason) => {
    const { rejectCreditRequest } = await import("@/lib/localGroupRegistry");
    await rejectCreditRequest(requestId, reviewedBy, reason);
  },
}));
