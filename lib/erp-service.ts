'use client';

import {
  ErpBusiness,
  ErpAccount,
  ErpJournalEntry,
  ErpInventoryItem,
  ErpStockMovement,
  ErpStakeholder,
  ErpPoultryBatch,
  ErpLivestockRecord,
  ErpFishCycle,
  ErpTransportOp,
  ErpNotification,
  ErpUser,
  UserRole,
} from './erp-types';
import { triggerGlobalToast } from '@/components/GlobalToastAndConfirmModal';

type ErpListener = () => void;
const erpListeners = new Set<ErpListener>();

export type ErpOptimisticCollection =
  | 'businesses'
  | 'accounts'
  | 'journalEntries'
  | 'inventoryItems'
  | 'stockMovements'
  | 'stakeholders'
  | 'poultryBatches'
  | 'livestockRecords'
  | 'fishCycles'
  | 'transportOps'
  | 'erpUsers'
  | 'notifications';

export type ErpOptimisticPatch =
  | { collection: ErpOptimisticCollection; op: 'upsert'; item: Record<string, any> }
  | { collection: ErpOptimisticCollection; op: 'replaceId'; tempId: string; item: Record<string, any> }
  | { collection: ErpOptimisticCollection; op: 'delete'; id: string }
  | { collection: 'accounts'; op: 'balanceDelta'; accountId: string; delta: number };

type OptimisticListener = (patch: ErpOptimisticPatch) => void;
const optimisticListeners = new Set<OptimisticListener>();

// Track temporary optimistic IDs -> real MongoDB IDs so rapid sequential updates/deletes resolve cleanly
const tempToRealIdMap = new Map<string, string>();
const inFlightTempIdPromises = new Map<string, Promise<string | null>>();

function makeTempId(prefix: string): string {
  return `tmp-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function resolveRecordId(id?: string): Promise<string> {
  if (!id) return '';
  const mapped = tempToRealIdMap.get(id);
  if (mapped) return mapped;
  const pending = inFlightTempIdPromises.get(id);
  if (pending) {
    const resolved = await pending;
    if (resolved) return resolved;
  }
  return tempToRealIdMap.get(id) || id;
}

export function subscribeErpOptimisticPatch(listener: OptimisticListener): () => void {
  optimisticListeners.add(listener);
  return () => {
    optimisticListeners.delete(listener);
  };
}

export function emitErpOptimisticPatch(patch: ErpOptimisticPatch): void {
  optimisticListeners.forEach((fn) => {
    try {
      fn(patch);
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeErpDataChanged(listener: ErpListener): () => void {
  erpListeners.add(listener);
  return () => {
    erpListeners.delete(listener);
  };
}

let notifyTimer: ReturnType<typeof setTimeout> | null = null;
export function notifyErpDataChanged(delayMs = 2000): void {
  if (notifyTimer) clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    erpListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    });
  }, delayMs);
}

async function callErpAction<T = void>(
  action: string,
  payload: Record<string, unknown>
): Promise<T> {
  const bodyStr = JSON.stringify({ action, payload });
  const res = await fetch('/api/erp/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyStr,
    // Keepalive guarantees background writes survive quick navigation (<64KB browser limit)
    keepalive: bodyStr.length < 60000,
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    result?: T;
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  notifyErpDataChanged();
  return data.result as T;
}

function registerTempPromise(tempId: string, promise: Promise<string | null>) {
  inFlightTempIdPromises.set(tempId, promise);
  promise.finally(() => {
    inFlightTempIdPromises.delete(tempId);
  });
}

export async function logAuditEvent(params: {
  action: string;
  module: string;
  businessId: string;
  details: string;
  severity?: 'info' | 'warning' | 'critical';
  actorEmail: string;
  ownerId: string;
}): Promise<void> {
  void callErpAction('logAuditEvent', params).catch(() => {});
}

export async function createDynamicBusiness(
  input: Omit<ErpBusiness, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<string> {
  const saved = await callErpAction<ErpBusiness | string>('createDynamicBusiness', {
    input,
    ownerId,
    actorEmail,
  });
  if (saved && typeof saved === 'object') {
    emitErpOptimisticPatch({ collection: 'businesses', op: 'upsert', item: saved });
    return saved.id;
  }
  return String(saved || '');
}

export async function updateDynamicBusinessStatus(
  business: ErpBusiness,
  newStatus: 'active' | 'inactive' | 'archived',
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'businesses',
    op: 'upsert',
    item: { ...business, status: newStatus },
  });
  void callErpAction('updateDynamicBusinessStatus', { business, newStatus, actorEmail }).catch(
    (err: unknown) => {
      emitErpOptimisticPatch({ collection: 'businesses', op: 'upsert', item: business });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update business status', 'error');
    }
  );
}

export async function assignBusinessManager(
  businessId: string,
  managerName: string,
  managerPhone?: string
): Promise<void> {
  await callErpAction('assignBusinessManager', { businessId, managerName, managerPhone });
}

export async function postDoubleEntryTransaction(
  input: Omit<ErpJournalEntry, 'id' | 'status' | 'reversedByEntryId' | 'ownerId'>,
  accounts: ErpAccount[],
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('je');
  const amount = Math.max(0, Number(input.amount) || 0);
  const debitAcc = accounts.find((a) => a.id === input.debitAccountId);
  const creditAcc = accounts.find((a) => a.id === input.creditAccountId);

  const debitDelta = debitAcc
    ? debitAcc.accountType === 'asset' || debitAcc.accountType === 'expense'
      ? amount
      : -amount
    : 0;
  const creditDelta = creditAcc
    ? creditAcc.accountType === 'asset' || creditAcc.accountType === 'expense'
      ? -amount
      : amount
    : 0;

  emitErpOptimisticPatch({
    collection: 'journalEntries',
    op: 'upsert',
    item: {
      ...input,
      id: tempId,
      status: 'posted',
      reversedByEntryId: '',
      ownerId,
      createdAt: new Date().toISOString(),
    },
  });
  if (debitAcc && debitDelta !== 0) {
    emitErpOptimisticPatch({
      collection: 'accounts',
      op: 'balanceDelta',
      accountId: debitAcc.id,
      delta: debitDelta,
    });
  }
  if (creditAcc && creditDelta !== 0) {
    emitErpOptimisticPatch({
      collection: 'accounts',
      op: 'balanceDelta',
      accountId: creditAcc.id,
      delta: creditDelta,
    });
  }

  const p = callErpAction<{
    entry?: ErpJournalEntry;
    debitAccountId?: string;
    creditAccountId?: string;
    debitDelta?: number;
    creditDelta?: number;
  } | null>('postDoubleEntryTransaction', { input, accounts, ownerId, actorEmail })
    .then((res) => {
      if (res?.entry) {
        tempToRealIdMap.set(tempId, res.entry.id);
        emitErpOptimisticPatch({
          collection: 'journalEntries',
          op: 'replaceId',
          tempId,
          item: res.entry,
        });
        return res.entry.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'journalEntries', op: 'delete', id: tempId });
      if (debitAcc && debitDelta !== 0) {
        emitErpOptimisticPatch({
          collection: 'accounts',
          op: 'balanceDelta',
          accountId: debitAcc.id,
          delta: -debitDelta,
        });
      }
      if (creditAcc && creditDelta !== 0) {
        emitErpOptimisticPatch({
          collection: 'accounts',
          op: 'balanceDelta',
          accountId: creditAcc.id,
          delta: -creditDelta,
        });
      }
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to post voucher', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function reversePostedJournalEntry(
  entry: ErpJournalEntry,
  accounts: ErpAccount[],
  actorEmail: string
): Promise<void> {
  const realId = await resolveRecordId(entry.id);
  await callErpAction('reversePostedJournalEntry', {
    entry: { ...entry, id: realId },
    accounts,
    actorEmail,
  });
}

export async function createInventoryItemWithMovement(
  input: Omit<ErpInventoryItem, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('inv');
  const tempMovId = makeTempId('mov');
  const today = new Date().toISOString().split('T')[0];

  emitErpOptimisticPatch({
    collection: 'inventoryItems',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  emitErpOptimisticPatch({
    collection: 'stockMovements',
    op: 'upsert',
    item: {
      id: tempMovId,
      itemId: tempId,
      itemName: input.name,
      businessId: input.businessId,
      movementType: 'purchase',
      quantity: input.quantity,
      unitCost: input.unitCost,
      sourceLocation: input.supplierName || 'Supplier Opening',
      destinationLocation: input.warehouse,
      notes: 'Initial stock registration',
      date: today,
      ownerId,
    } satisfies ErpStockMovement,
  });

  const p = callErpAction<{ item?: ErpInventoryItem; movement?: ErpStockMovement } | null>(
    'createInventoryItemWithMovement',
    { input, ownerId, actorEmail }
  )
    .then((res) => {
      if (res?.item) {
        tempToRealIdMap.set(tempId, res.item.id);
        emitErpOptimisticPatch({
          collection: 'inventoryItems',
          op: 'replaceId',
          tempId,
          item: res.item,
        });
      }
      if (res?.movement) {
        emitErpOptimisticPatch({
          collection: 'stockMovements',
          op: 'replaceId',
          tempId: tempMovId,
          item: res.movement,
        });
      }
      return res?.item?.id || null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'inventoryItems', op: 'delete', id: tempId });
      emitErpOptimisticPatch({ collection: 'stockMovements', op: 'delete', id: tempMovId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to save stock item', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function recordStockMovement(
  item: ErpInventoryItem,
  movementType: 'purchase' | 'consumption' | 'sale' | 'transfer' | 'adjustment',
  quantity: number,
  sourceLocation: string,
  destinationLocation: string,
  notes: string,
  actorEmail: string
): Promise<void> {
  const delta =
    movementType === 'purchase'
      ? Math.abs(quantity)
      : movementType === 'consumption' || movementType === 'sale'
      ? -Math.abs(quantity)
      : quantity;
  const nextQty = Math.max(0, Number(item.quantity || 0) + delta);
  const nextWarehouse = movementType === 'transfer' ? destinationLocation : item.warehouse;
  const tempMovId = makeTempId('mov');

  emitErpOptimisticPatch({
    collection: 'inventoryItems',
    op: 'upsert',
    item: { ...item, quantity: nextQty, warehouse: nextWarehouse },
  });
  emitErpOptimisticPatch({
    collection: 'stockMovements',
    op: 'upsert',
    item: {
      id: tempMovId,
      itemId: item.id,
      itemName: item.name,
      businessId: item.businessId,
      movementType,
      quantity: Math.abs(quantity),
      unitCost: item.unitCost,
      sourceLocation: sourceLocation || item.warehouse,
      destinationLocation: destinationLocation || item.warehouse,
      notes,
      date: new Date().toISOString().split('T')[0],
      ownerId: item.ownerId,
    } satisfies ErpStockMovement,
  });

  void resolveRecordId(item.id)
    .then((realId) =>
      callErpAction<{ item?: ErpInventoryItem; movement?: ErpStockMovement } | null>(
        'recordStockMovement',
        {
          item: { ...item, id: realId },
          movementType,
          quantity,
          sourceLocation,
          destinationLocation,
          notes,
          actorEmail,
        }
      )
    )
    .then((res) => {
      if (res?.item) {
        emitErpOptimisticPatch({ collection: 'inventoryItems', op: 'upsert', item: res.item });
      }
      if (res?.movement) {
        emitErpOptimisticPatch({
          collection: 'stockMovements',
          op: 'replaceId',
          tempId: tempMovId,
          item: res.movement,
        });
      }
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'inventoryItems', op: 'upsert', item });
      emitErpOptimisticPatch({ collection: 'stockMovements', op: 'delete', id: tempMovId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update stock', 'error');
    });
}

export async function createPoultryBatchRecord(
  input: Omit<ErpPoultryBatch, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('poultry');
  emitErpOptimisticPatch({
    collection: 'poultryBatches',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  const p = callErpAction<ErpPoultryBatch | null>('createPoultryBatchRecord', {
    input,
    ownerId,
    actorEmail,
  })
    .then((saved) => {
      if (saved) {
        tempToRealIdMap.set(tempId, saved.id);
        emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'replaceId', tempId, item: saved });
        return saved.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'delete', id: tempId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to create poultry batch', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function updatePoultryBatchDailyRecord(
  batch: ErpPoultryBatch,
  updates: Partial<ErpPoultryBatch>,
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'poultryBatches',
    op: 'upsert',
    item: { ...batch, ...updates },
  });
  void resolveRecordId(batch.id)
    .then((realId) =>
      callErpAction<ErpPoultryBatch | null>('updatePoultryBatchDailyRecord', {
        batch: { ...batch, id: realId },
        updates,
        actorEmail,
      })
    )
    .then((saved) => {
      if (saved) {
        emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'upsert', item: saved });
      }
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'upsert', item: batch });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update poultry batch', 'error');
    });
}

export async function createLivestockAnimalRecord(
  input: Omit<ErpLivestockRecord, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('live');
  emitErpOptimisticPatch({
    collection: 'livestockRecords',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  const p = callErpAction<ErpLivestockRecord | null>('createLivestockAnimalRecord', {
    input,
    ownerId,
    actorEmail,
  })
    .then((saved) => {
      if (saved) {
        tempToRealIdMap.set(tempId, saved.id);
        emitErpOptimisticPatch({
          collection: 'livestockRecords',
          op: 'replaceId',
          tempId,
          item: saved,
        });
        return saved.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'delete', id: tempId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to save livestock profile', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function updateLivestockAnimalRecord(
  animal: ErpLivestockRecord,
  updates: Partial<ErpLivestockRecord>,
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'livestockRecords',
    op: 'upsert',
    item: { ...animal, ...updates },
  });
  void resolveRecordId(animal.id)
    .then((realId) =>
      callErpAction<ErpLivestockRecord | null>('updateLivestockAnimalRecord', {
        animal: { ...animal, id: realId },
        updates,
        actorEmail,
      })
    )
    .then((saved) => {
      if (saved) {
        emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'upsert', item: saved });
      }
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'upsert', item: animal });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update livestock record', 'error');
    });
}

export async function createFishCycleRecord(
  input: Omit<ErpFishCycle, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('fish');
  emitErpOptimisticPatch({
    collection: 'fishCycles',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  const p = callErpAction<ErpFishCycle | null>('createFishCycleRecord', {
    input,
    ownerId,
    actorEmail,
  })
    .then((saved) => {
      if (saved) {
        tempToRealIdMap.set(tempId, saved.id);
        emitErpOptimisticPatch({ collection: 'fishCycles', op: 'replaceId', tempId, item: saved });
        return saved.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'fishCycles', op: 'delete', id: tempId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to create fish cycle', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function updateFishCycleRecord(
  cycle: ErpFishCycle,
  updates: Partial<ErpFishCycle>,
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'fishCycles',
    op: 'upsert',
    item: { ...cycle, ...updates },
  });
  void resolveRecordId(cycle.id)
    .then((realId) =>
      callErpAction<ErpFishCycle | null>('updateFishCycleRecord', {
        cycle: { ...cycle, id: realId },
        updates,
        actorEmail,
      })
    )
    .then((saved) => {
      if (saved) {
        emitErpOptimisticPatch({ collection: 'fishCycles', op: 'upsert', item: saved });
      }
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'fishCycles', op: 'upsert', item: cycle });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update fish cycle', 'error');
    });
}

export async function createTransportOpRecord(
  input: Omit<ErpTransportOp, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  // Vehicle registration enforces subscription maxTrucks limit synchronously on the server
  if (input.recordType === 'vehicle') {
    const saved = await callErpAction<ErpTransportOp | null>('createTransportOpRecord', {
      input,
      ownerId,
      actorEmail,
    });
    if (saved) emitErpOptimisticPatch({ collection: 'transportOps', op: 'upsert', item: saved });
    return;
  }

  // All daily trips, fuel logs, maintenance, contracts, payments update UI instantaneously
  const tempId = makeTempId('trp');
  emitErpOptimisticPatch({
    collection: 'transportOps',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  const p = callErpAction<ErpTransportOp | null>('createTransportOpRecord', {
    input,
    ownerId,
    actorEmail,
  })
    .then((saved) => {
      if (saved) {
        tempToRealIdMap.set(tempId, saved.id);
        emitErpOptimisticPatch({ collection: 'transportOps', op: 'replaceId', tempId, item: saved });
        return saved.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'transportOps', op: 'delete', id: tempId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to save transport record', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function updateTransportOpRecord(
  op: ErpTransportOp,
  updates: Partial<ErpTransportOp>,
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'transportOps',
    op: 'upsert',
    item: { ...op, ...updates },
  });
  void resolveRecordId(op.id)
    .then((realId) =>
      callErpAction<ErpTransportOp | null>('updateTransportOpRecord', {
        op: { ...op, id: realId },
        updates,
        actorEmail,
      })
    )
    .then((saved) => {
      if (saved) {
        emitErpOptimisticPatch({ collection: 'transportOps', op: 'upsert', item: saved });
      }
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'transportOps', op: 'upsert', item: op });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update transport record', 'error');
    });
}

export async function createStakeholderRecord(
  input: Omit<ErpStakeholder, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const tempId = makeTempId('stk');
  emitErpOptimisticPatch({
    collection: 'stakeholders',
    op: 'upsert',
    item: { ...input, id: tempId, ownerId },
  });
  const p = callErpAction<ErpStakeholder | string | null>('createStakeholderRecord', {
    input,
    ownerId,
    actorEmail,
  })
    .then((saved) => {
      if (saved && typeof saved === 'object') {
        tempToRealIdMap.set(tempId, saved.id);
        emitErpOptimisticPatch({ collection: 'stakeholders', op: 'replaceId', tempId, item: saved });
        return saved.id;
      }
      return null;
    })
    .catch((err: unknown) => {
      emitErpOptimisticPatch({ collection: 'stakeholders', op: 'delete', id: tempId });
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to save record', 'error');
      return null;
    });
  registerTempPromise(tempId, p);
}

export async function updateStakeholderRecord(
  stakeholderId: string,
  updates: Partial<ErpStakeholder>
): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'stakeholders',
    op: 'upsert',
    item: { id: stakeholderId, ...updates },
  });
  void resolveRecordId(stakeholderId)
    .then((realId) => callErpAction('updateStakeholderRecord', { stakeholderId: realId, updates }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to update record', 'error');
    });
}

export async function deleteStakeholderRecord(
  stakeholderId: string
): Promise<void> {
  emitErpOptimisticPatch({ collection: 'stakeholders', op: 'delete', id: stakeholderId });
  void resolveRecordId(stakeholderId)
    .then((realId) => callErpAction('deleteStakeholderRecord', { stakeholderId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to remove record', 'error');
    });
}

export async function markNotificationAsRead(notification: ErpNotification): Promise<void> {
  emitErpOptimisticPatch({
    collection: 'notifications',
    op: 'upsert',
    item: { ...notification, isRead: true },
  });
  void callErpAction('markNotificationAsRead', { notification }).catch(() => {});
}

export async function createNotificationRecord(input: {
  title: string;
  message: string;
  category: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  businessId: string;
}): Promise<string> {
  return callErpAction<string>('createNotificationRecord', { input });
}

export async function createErpUserAccount(
  input: {
    email: string;
    displayName: string;
    password?: string;
    role: UserRole;
    assignedBusinesses: string;
    permissionsJson: string;
    status?: 'active' | 'suspended' | 'invited';
    mfaEnabled?: boolean;
    phone?: string;
    photoUrl?: string;
    nidNumber?: string;
    designation?: string;
    address?: string;
    emergencyContact?: string;
    monthlySalary?: number;
  },
  ownerId: string,
  actorEmail: string
): Promise<string> {
  const res = await callErpAction<{ id: string; user: ErpUser } | string>('createErpUserAccount', {
    input,
    ownerId,
    actorEmail,
  });
  if (res && typeof res === 'object' && res.user) {
    emitErpOptimisticPatch({ collection: 'erpUsers', op: 'upsert', item: res.user });
    return res.id;
  }
  return String(res || '');
}

export async function updateErpUserPermissions(
  targetUser: ErpUser,
  updates: {
    displayName?: string;
    role?: UserRole;
    assignedBusinesses?: string;
    permissionsJson?: string;
    status?: 'active' | 'suspended' | 'invited';
    mfaEnabled?: boolean;
    password?: string;
    phone?: string;
    photoUrl?: string;
    nidNumber?: string;
    designation?: string;
    address?: string;
    emergencyContact?: string;
    monthlySalary?: number;
  },
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpUser | null>('updateErpUserPermissions', {
    targetUser,
    updates,
    actorEmail,
  });
  emitErpOptimisticPatch({
    collection: 'erpUsers',
    op: 'upsert',
    item: saved || { ...targetUser, ...updates },
  });
}

export async function updateUserProfile(
  updates: {
    displayName?: string;
    email?: string;
    phone?: string;
    nidNumber?: string;
    designation?: string;
    address?: string;
    emergencyContact?: string;
    photoUrl?: string;
    password?: string;
  },
  targetUserId?: string
): Promise<void> {
  await callErpAction('updateUserProfile', { updates, targetUserId });
}

export async function deleteErpUserAccount(
  targetUser: ErpUser,
  actorEmail: string
): Promise<void> {
  emitErpOptimisticPatch({ collection: 'erpUsers', op: 'delete', id: targetUser.id });
  void callErpAction('deleteErpUserAccount', { targetUser, actorEmail }).catch((err: unknown) => {
    emitErpOptimisticPatch({ collection: 'erpUsers', op: 'upsert', item: targetUser });
    triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete user', 'error');
  });
}

export async function seedInitialErpDataIfEmpty(
  uid: string,
  email: string,
  displayName: string
): Promise<boolean> {
  return callErpAction<boolean>('seedInitialErpDataIfEmpty', { uid, email, displayName });
}

export async function createChartOfAccount(input: {
  code: string;
  name: string;
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  subType?: string;
  businessId?: string;
  openingBalance?: number;
}): Promise<string> {
  return callErpAction<string>('createChartOfAccount', input);
}

export async function createTreasuryAccount(input: {
  name: string;
  subType: 'cash' | 'bank';
  openingBalance: number;
}): Promise<string> {
  return callErpAction<string>('createTreasuryAccount', input);
}

export async function depositToTreasuryAccount(input: {
  targetAccountId: string;
  amount: number;
  sourceType: 'capital' | 'income';
  businessId?: string;
  businessName?: string;
  note?: string;
}): Promise<string> {
  const res = await callErpAction<
    | {
        refNo: string;
        entry?: ErpJournalEntry;
        debitAccountId?: string;
        creditAccountId?: string;
        debitDelta?: number;
        creditDelta?: number;
      }
    | string
  >('depositToTreasuryAccount', input);
  if (res && typeof res === 'object') {
    if (res.entry) {
      emitErpOptimisticPatch({ collection: 'journalEntries', op: 'upsert', item: res.entry });
    }
    if (res.debitAccountId && res.debitDelta) {
      emitErpOptimisticPatch({
        collection: 'accounts',
        op: 'balanceDelta',
        accountId: res.debitAccountId,
        delta: res.debitDelta,
      });
    }
    if (res.creditAccountId && res.creditDelta) {
      emitErpOptimisticPatch({
        collection: 'accounts',
        op: 'balanceDelta',
        accountId: res.creditAccountId,
        delta: res.creditDelta,
      });
    }
    return res.refNo;
  }
  return String(res || '');
}

export async function resetDemoLedgerToZero(): Promise<void> {
  await callErpAction('resetDemoLedgerToZero', {});
}

export async function settleStakeholderPayment(input: {
  stakeholderId: string;
  walletAccountId: string;
  amount: number;
  date?: string;
  note?: string;
}): Promise<string> {
  return callErpAction<string>('settleStakeholderPayment', input);
}

export async function deletePoultryBatch(batchId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'delete', id: batchId });
  void resolveRecordId(batchId)
    .then((realId) => callErpAction('deletePoultryBatch', { batchId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete batch', 'error');
    });
}

export async function deleteLivestockAnimal(animalId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'delete', id: animalId });
  void resolveRecordId(animalId)
    .then((realId) => callErpAction('deleteLivestockAnimal', { animalId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete livestock', 'error');
    });
}

export async function deleteFishCycle(cycleId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'fishCycles', op: 'delete', id: cycleId });
  void resolveRecordId(cycleId)
    .then((realId) => callErpAction('deleteFishCycle', { cycleId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete fish cycle', 'error');
    });
}

export async function deleteTransportOp(opId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'transportOps', op: 'delete', id: opId });
  void resolveRecordId(opId)
    .then((realId) => callErpAction('deleteTransportOp', { opId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete record', 'error');
    });
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'inventoryItems', op: 'delete', id: itemId });
  void resolveRecordId(itemId)
    .then((realId) => callErpAction('deleteInventoryItem', { itemId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete item', 'error');
    });
}

export async function deleteJournalEntry(entryId: string): Promise<void> {
  emitErpOptimisticPatch({ collection: 'journalEntries', op: 'delete', id: entryId });
  void resolveRecordId(entryId)
    .then((realId) => callErpAction('deleteJournalEntry', { entryId: realId }))
    .catch((err: unknown) => {
      triggerGlobalToast(err instanceof Error ? err.message : 'Failed to delete voucher', 'error');
    });
}
