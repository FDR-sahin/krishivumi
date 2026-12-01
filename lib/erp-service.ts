'use client';

import {
  ErpBusiness,
  ErpAccount,
  ErpJournalEntry,
  ErpInventoryItem,
  ErpStakeholder,
  ErpPoultryBatch,
  ErpLivestockRecord,
  ErpFishCycle,
  ErpTransportOp,
  ErpNotification,
  ErpUser,
  UserRole,
} from './erp-types';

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
  | { collection: ErpOptimisticCollection; op: 'delete'; id: string }
  | { collection: 'accounts'; op: 'balanceDelta'; accountId: string; delta: number };

type OptimisticListener = (patch: ErpOptimisticPatch) => void;
const optimisticListeners = new Set<OptimisticListener>();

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
export function notifyErpDataChanged(): void {
  if (notifyTimer) clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    erpListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    });
  }, 400);
}

async function callErpAction<T = void>(
  action: string,
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch('/api/erp/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, payload }),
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

export async function logAuditEvent(params: {
  action: string;
  module: string;
  businessId: string;
  details: string;
  severity?: 'info' | 'warning' | 'critical';
  actorEmail: string;
  ownerId: string;
}): Promise<void> {
  await callErpAction('logAuditEvent', params);
}

export async function createDynamicBusiness(
  input: Omit<ErpBusiness, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<string> {
  return callErpAction<string>('createDynamicBusiness', { input, ownerId, actorEmail });
}

export async function updateDynamicBusinessStatus(
  business: ErpBusiness,
  newStatus: 'active' | 'inactive' | 'archived',
  actorEmail: string
): Promise<void> {
  await callErpAction('updateDynamicBusinessStatus', { business, newStatus, actorEmail });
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
  const res = await callErpAction<{
    entry?: ErpJournalEntry;
    debitAccountId?: string;
    creditAccountId?: string;
    debitDelta?: number;
    creditDelta?: number;
  } | null>('postDoubleEntryTransaction', { input, accounts, ownerId, actorEmail });
  if (res?.entry) {
    emitErpOptimisticPatch({ collection: 'journalEntries', op: 'upsert', item: res.entry });
  }
  if (res?.debitAccountId && res.debitDelta) {
    emitErpOptimisticPatch({
      collection: 'accounts',
      op: 'balanceDelta',
      accountId: res.debitAccountId,
      delta: res.debitDelta,
    });
  }
  if (res?.creditAccountId && res.creditDelta) {
    emitErpOptimisticPatch({
      collection: 'accounts',
      op: 'balanceDelta',
      accountId: res.creditAccountId,
      delta: res.creditDelta,
    });
  }
}

export async function reversePostedJournalEntry(
  entry: ErpJournalEntry,
  accounts: ErpAccount[],
  actorEmail: string
): Promise<void> {
  await callErpAction('reversePostedJournalEntry', { entry, accounts, actorEmail });
}

export async function createInventoryItemWithMovement(
  input: Omit<ErpInventoryItem, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  await callErpAction('createInventoryItemWithMovement', { input, ownerId, actorEmail });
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
  await callErpAction('recordStockMovement', {
    item,
    movementType,
    quantity,
    sourceLocation,
    destinationLocation,
    notes,
    actorEmail,
  });
}

export async function createPoultryBatchRecord(
  input: Omit<ErpPoultryBatch, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpPoultryBatch | null>('createPoultryBatchRecord', { input, ownerId, actorEmail });
  if (saved) emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'upsert', item: saved });
}

export async function updatePoultryBatchDailyRecord(
  batch: ErpPoultryBatch,
  updates: Partial<ErpPoultryBatch>,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpPoultryBatch | null>('updatePoultryBatchDailyRecord', { batch, updates, actorEmail });
  emitErpOptimisticPatch({
    collection: 'poultryBatches',
    op: 'upsert',
    item: saved || { ...batch, ...updates },
  });
}

export async function createLivestockAnimalRecord(
  input: Omit<ErpLivestockRecord, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpLivestockRecord | null>('createLivestockAnimalRecord', { input, ownerId, actorEmail });
  if (saved) emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'upsert', item: saved });
}

export async function updateLivestockAnimalRecord(
  animal: ErpLivestockRecord,
  updates: Partial<ErpLivestockRecord>,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpLivestockRecord | null>('updateLivestockAnimalRecord', { animal, updates, actorEmail });
  emitErpOptimisticPatch({
    collection: 'livestockRecords',
    op: 'upsert',
    item: saved || { ...animal, ...updates },
  });
}

export async function createFishCycleRecord(
  input: Omit<ErpFishCycle, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpFishCycle | null>('createFishCycleRecord', { input, ownerId, actorEmail });
  if (saved) emitErpOptimisticPatch({ collection: 'fishCycles', op: 'upsert', item: saved });
}

export async function updateFishCycleRecord(
  cycle: ErpFishCycle,
  updates: Partial<ErpFishCycle>,
  actorEmail: string
): Promise<void> {
  await callErpAction('updateFishCycleRecord', { cycle, updates, actorEmail });
  emitErpOptimisticPatch({
    collection: 'fishCycles',
    op: 'upsert',
    item: { ...cycle, ...updates },
  });
}

export async function createTransportOpRecord(
  input: Omit<ErpTransportOp, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpTransportOp | null>('createTransportOpRecord', { input, ownerId, actorEmail });
  if (saved) emitErpOptimisticPatch({ collection: 'transportOps', op: 'upsert', item: saved });
}

export async function updateTransportOpRecord(
  op: ErpTransportOp,
  updates: Partial<ErpTransportOp>,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpTransportOp | null>('updateTransportOpRecord', { op, updates, actorEmail });
  emitErpOptimisticPatch({
    collection: 'transportOps',
    op: 'upsert',
    item: saved || { ...op, ...updates },
  });
}

export async function createStakeholderRecord(
  input: Omit<ErpStakeholder, 'id' | 'ownerId'>,
  ownerId: string,
  actorEmail: string
): Promise<void> {
  const saved = await callErpAction<ErpStakeholder | string | null>('createStakeholderRecord', { input, ownerId, actorEmail });
  if (saved && typeof saved === 'object') {
    emitErpOptimisticPatch({ collection: 'stakeholders', op: 'upsert', item: saved });
  }
}

export async function updateStakeholderRecord(
  stakeholderId: string,
  updates: Partial<ErpStakeholder>
): Promise<void> {
  await callErpAction('updateStakeholderRecord', { stakeholderId, updates });
  emitErpOptimisticPatch({
    collection: 'stakeholders',
    op: 'upsert',
    item: { id: stakeholderId, ...updates },
  });
}

export async function deleteStakeholderRecord(
  stakeholderId: string
): Promise<void> {
  await callErpAction('deleteStakeholderRecord', { stakeholderId });
  emitErpOptimisticPatch({ collection: 'stakeholders', op: 'delete', id: stakeholderId });
}

export async function markNotificationAsRead(notification: ErpNotification): Promise<void> {
  await callErpAction('markNotificationAsRead', { notification });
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
  return callErpAction<string>('createErpUserAccount', { input, ownerId, actorEmail });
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
  await callErpAction('updateErpUserPermissions', { targetUser, updates, actorEmail });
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
  await callErpAction('deleteErpUserAccount', { targetUser, actorEmail });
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
  return callErpAction<string>('depositToTreasuryAccount', input);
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
  await callErpAction('deletePoultryBatch', { batchId });
  emitErpOptimisticPatch({ collection: 'poultryBatches', op: 'delete', id: batchId });
}

export async function deleteLivestockAnimal(animalId: string): Promise<void> {
  await callErpAction('deleteLivestockAnimal', { animalId });
  emitErpOptimisticPatch({ collection: 'livestockRecords', op: 'delete', id: animalId });
}

export async function deleteFishCycle(cycleId: string): Promise<void> {
  await callErpAction('deleteFishCycle', { cycleId });
  emitErpOptimisticPatch({ collection: 'fishCycles', op: 'delete', id: cycleId });
}

export async function deleteTransportOp(opId: string): Promise<void> {
  await callErpAction('deleteTransportOp', { opId });
  emitErpOptimisticPatch({ collection: 'transportOps', op: 'delete', id: opId });
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  await callErpAction('deleteInventoryItem', { itemId });
  emitErpOptimisticPatch({ collection: 'inventoryItems', op: 'delete', id: itemId });
}

export async function deleteJournalEntry(entryId: string): Promise<void> {
  await callErpAction('deleteJournalEntry', { entryId });
  emitErpOptimisticPatch({ collection: 'journalEntries', op: 'delete', id: entryId });
}
