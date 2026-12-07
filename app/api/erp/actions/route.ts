import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { Db, ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import {
  getSessionUserWithTenant,
  parseUserPermissions,
  signSessionToken,
  buildSessionCookieOptions,
} from '@/lib/auth';
import { seedInitialErpDataIfEmptyMongo } from '@/lib/erp-seed';
import { UserRole } from '@/lib/erp-types';

function cleanId(prefix: string): string {
  const rand = Math.random().toString(36).substring(2, 8);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
}

function cap(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

async function writeAuditLog(params: {
  action: string;
  module: string;
  businessId: string;
  details: string;
  severity?: 'info' | 'warning' | 'critical';
  actorEmail: string;
  actorName?: string;
  actorRole?: string;
  actorPhoto?: string;
  actorDesignation?: string;
  ownerId: string;
  db?: Db;
}) {
  const db = params.db || (await getDb());
  const id = cleanId('aud');
  await db.collection('audit_logs').insertOne({
    _id: id,
    action: cap(params.action, 100),
    module: cap(params.module, 64),
    businessId: cap(params.businessId || 'ALL', 128),
    details: cap(params.details, 500),
    severity: params.severity || 'info',
    actorEmail: cap(params.actorEmail || 'system@krishivumi.bd', 160),
    actorName: cap(params.actorName || '', 120),
    actorRole: cap(params.actorRole || '', 40),
    actorPhoto: cap(params.actorPhoto || '', 200000),
    actorDesignation: cap(params.actorDesignation || '', 100),
    ownerId: params.ownerId,
    createdAt: new Date(),
  } as unknown as never);
}

export async function POST(req: NextRequest) {
  try {
    const authCtx = await getSessionUserWithTenant({ skipPhoto: true });
    if (!authCtx) {
      return NextResponse.json({ ok: false, error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }
    const { user: sessionUser, tenantDoc } = authCtx;

    const body = await req.json();
    const { action } = body as { action: string };
    const payload = ((body.payload && typeof body.payload === 'object' ? body.payload : body) || {}) as Record<string, unknown>;
    if (!action) {
      return NextResponse.json({ ok: false, error: 'Missing action.' }, { status: 400 });
    }

    const db = await getDb();
    const ownerId = sessionUser.ownerId;
    const actorEmail = sessionUser.email;
    const isSuperAdmin = sessionUser.role === 'super_admin';
    const isSuperManager = sessionUser.role === 'super_manager';
    const isBusinessManager = sessionUser.role === 'business_manager';
    const perms = parseUserPermissions(sessionUser.permissionsJson);
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    const assertTenantWriteAccess = (requiredModule?: string): string | null => {
      if (!tenantDoc) return null;
      if (tenantDoc.status === 'suspended') {
        return 'Subscription suspended by administrator. Please contact support.';
      }
      if (
        tenantDoc.status === 'expired' ||
        (tenantDoc.expiryDate && String(tenantDoc.expiryDate) < todayStr)
      ) {
        return 'Your subscription has expired. Please renew your plan to continue adding or modifying records.';
      }
      if (
        requiredModule &&
        ['transport', 'poultry', 'cattle', 'goat', 'fish'].includes(requiredModule) &&
        Array.isArray(tenantDoc.subscribedModules) &&
        !tenantDoc.subscribedModules.includes(requiredModule)
      ) {
        return `Module "${requiredModule}" is not included in your active subscription plan.`;
      }
      return null;
    };

    const checkBusinessAccess = (businessId?: string) => {
      if (isSuperAdmin || isSuperManager || sessionUser.assignedBusinesses === 'ALL') return true;
      if (!businessId || businessId === 'ALL') return false;
      const allowed = sessionUser.assignedBusinesses.split(',').map((s) => s.trim());
      return allowed.includes(businessId);
    };

    if (
      tenantDoc &&
      action !== 'updateUserProfile' &&
      action !== 'markNotificationAsRead' &&
      action !== 'logAuditEvent'
    ) {
      const writeErr = assertTenantWriteAccess();
      if (writeErr) {
        return NextResponse.json({ ok: false, error: writeErr }, { status: 403 });
      }
    }

    switch (action) {
      case 'seedInitialErpDataIfEmpty': {
        const seeded = await seedInitialErpDataIfEmptyMongo(ownerId, actorEmail);
        return NextResponse.json({ ok: true, result: seeded });
      }

      case 'logAuditEvent': {
        await writeAuditLog({
          action: cap(payload.action, 100),
          module: cap(payload.module, 64),
          businessId: cap(payload.businessId || 'ALL', 128),
          details: cap(payload.details, 500),
          severity: (payload.severity as 'info' | 'warning' | 'critical') || 'info',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true });
      }

      case 'createDynamicBusiness': {
        if (!isSuperAdmin || tenantDoc || sessionUser.accountScope === 'tenant') {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only the Platform Owner can add new business units to a client subscription.' },
            { status: 403 }
          );
        }
        const input = payload.input as Record<string, unknown>;
        const id = cleanId('biz');
        const bizDoc = {
          _id: id,
          code: cap(input.code || `BIZ-${Date.now().toString().slice(-4)}`, 32),
          name: cap(input.name, 120),
          nameBn: cap(input.nameBn || input.name, 120),
          category: cap(input.category, 64),
          templateType: input.templateType || 'custom',
          description: cap(input.description, 500),
          iconName: cap(input.iconName || 'Building2', 40),
          location: cap(input.location || 'Dhaka, Bangladesh', 160),
          contactPhone: cap(input.contactPhone || '+880 1711-000000', 40),
          managerName: cap(input.managerName || 'Unassigned', 100),
          status: input.status || 'active',
          enabledModules: cap(input.enabledModules || 'accounting,inventory,reports', 600),
          customFieldsSpec: cap(input.customFieldsSpec || '', 1500),
          currency: cap(input.currency || 'BDT', 10),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('businesses').insertOne(bizDoc as unknown as never),
          writeAuditLog({
            db,
            action: 'CREATE_BUSINESS',
            module: 'Business Registry',
            businessId: id,
            details: `Created dynamic business "${input.name}" (${input.templateType}) in ${input.location}`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _bOmit, ...bizRest } = bizDoc;
        return NextResponse.json({ ok: true, result: { ...bizRest, id } });
      }

      case 'updateDynamicBusinessStatus': {
        if (!isSuperAdmin) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only Super Admin can update business status.' },
            { status: 403 }
          );
        }
        const business = payload.business as { id: string; name: string };
        const newStatus = payload.newStatus as string;
        await Promise.all([
          db
            .collection('businesses')
            .updateOne(
              { _id: business.id as unknown as never, ownerId },
              { $set: { status: newStatus, updatedAt: now } }
            ),
          writeAuditLog({
            db,
            action: 'UPDATE_BUSINESS_STATUS',
            module: 'Business Registry',
            businessId: business.id,
            details: `Updated status of "${business.name}" to ${newStatus}`,
            severity: newStatus === 'archived' ? 'warning' : 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'assignBusinessManager': {
        if (!isSuperAdmin && !isSuperManager) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only Super Admin and Super Manager can appoint business managers.' },
            { status: 403 }
          );
        }
        const { businessId, managerName, managerPhone } = payload as {
          businessId: string;
          managerName: string;
          managerPhone?: string;
        };
        const biz = await db.collection('businesses').findOne({ _id: businessId as unknown as never, ownerId });
        if (!biz) {
          return NextResponse.json({ ok: false, error: 'Business unit not found.' }, { status: 404 });
        }
        await Promise.all([
          db.collection('businesses').updateOne(
            { _id: businessId as unknown as never, ownerId },
            {
              $set: {
                managerName: cap(managerName, 120),
                contactPhone: cap(managerPhone || biz.contactPhone, 40),
                updatedAt: now,
              },
            }
          ),
          writeAuditLog({
            db,
            action: 'APPOINT_BUSINESS_MANAGER',
            module: 'Business & Team Management',
            businessId,
            details: `Appointed "${managerName}" as manager for "${biz.name}" by ${sessionUser.displayName || sessionUser.email} (${sessionUser.role})`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'postDoubleEntryTransaction': {
        if (sessionUser.role === 'employee' && !perms.canPostAccounting) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have accounting posting permission.' },
            { status: 403 }
          );
        }
        const input = payload.input as Record<string, unknown>;
        const bizId = cap(input.businessId, 128);
        if (bizId !== 'ALL' && !checkBusinessAccess(bizId)) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have access to this business.' },
            { status: 403 }
          );
        }
        const amount = Math.max(0, Number(input.amount) || 0);
        const entryId = cleanId('je');
        const entryDoc = {
          _id: entryId,
          referenceNo: cap(input.referenceNo || `JV-${Date.now().toString().slice(-6)}`, 64),
          date: cap(input.date, 32),
          businessId: bizId,
          businessName: cap(input.businessName, 120),
          transactionType: input.transactionType,
          category: cap(input.category, 80),
          description: cap(input.description, 400),
          debitAccountId: cap(input.debitAccountId, 128),
          debitAccountName: cap(input.debitAccountName, 120),
          creditAccountId: cap(input.creditAccountId, 128),
          creditAccountName: cap(input.creditAccountName, 120),
          amount,
          paymentStatus: input.paymentStatus || 'paid',
          dueAmount: Math.max(0, Number(input.dueAmount) || 0),
          counterpartyName: cap(input.counterpartyName || 'Internal / Direct', 120),
          status: 'posted',
          reversedByEntryId: '',
          actorEmail: sessionUser.email,
          actorName: sessionUser.displayName || sessionUser.email,
          actorRole: sessionUser.role,
          actorDesignation: sessionUser.designation || (sessionUser.role === 'super_admin' ? 'Super Admin' : sessionUser.role === 'super_manager' ? 'General Manager' : 'Officer'),
          actorPhoto: sessionUser.photoUrl || '',
          ownerId,
          createdAt: now,
          updatedAt: now,
        };

        const [debitAcc, creditAcc] = await Promise.all([
          db.collection('accounts').findOne({ _id: cap(input.debitAccountId, 128) as unknown as never, ownerId }),
          db.collection('accounts').findOne({ _id: cap(input.creditAccountId, 128) as unknown as never, ownerId }),
        ]);

        let debitDelta = 0;
        let creditDelta = 0;
        const dbTasks: Promise<unknown>[] = [
          db.collection('journal_entries').insertOne(entryDoc as unknown as never),
          writeAuditLog({
            action: 'POST_JOURNAL_ENTRY',
            module: 'Central Accounting',
            businessId: bizId,
            details: `Posted ${String(input.transactionType).toUpperCase()} (${input.referenceNo}) for BDT ${amount}: DR ${input.debitAccountName} / CR ${input.creditAccountName}`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ];

        if (debitAcc) {
          const isDebitNormal =
            debitAcc.accountType === 'asset' || debitAcc.accountType === 'expense';
          debitDelta = isDebitNormal ? amount : -amount;
          dbTasks.push(
            db
              .collection('accounts')
              .updateOne(
                { _id: debitAcc._id },
                { $inc: { balance: debitDelta }, $set: { updatedAt: now } }
              )
          );
        }

        if (creditAcc) {
          const isDebitNormal =
            creditAcc.accountType === 'asset' || creditAcc.accountType === 'expense';
          creditDelta = isDebitNormal ? -amount : amount;
          dbTasks.push(
            db
              .collection('accounts')
              .updateOne(
                { _id: creditAcc._id },
                { $inc: { balance: creditDelta }, $set: { updatedAt: now } }
              )
          );
        }

        await Promise.all(dbTasks);
        const { _id: _jeOmit, ...entryRest } = entryDoc;
        return NextResponse.json({
          ok: true,
          result: {
            entry: {
              ...entryRest,
              id: entryId,
              createdAt: now.toISOString(),
              updatedAt: now.toISOString(),
            },
            debitAccountId: debitAcc ? String(debitAcc._id) : undefined,
            creditAccountId: creditAcc ? String(creditAcc._id) : undefined,
            debitDelta,
            creditDelta,
          },
        });
      }

      case 'reversePostedJournalEntry': {
        if (!isSuperAdmin && !perms.canReverseTransactions) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only authorized admins can reverse journal entries.' },
            { status: 403 }
          );
        }
        const reqEntry = payload.entry as { id: string };
        const entry = await db
          .collection('journal_entries')
          .findOne({ _id: reqEntry.id as unknown as never, ownerId });
        if (!entry || entry.status === 'reversed') {
          return NextResponse.json({ ok: true });
        }

        const reversalId = cleanId('je-rev');
        await db.collection('journal_entries').updateOne(
          { _id: entry._id },
          { $set: { status: 'reversed', reversedByEntryId: reversalId, updatedAt: now } }
        );

        await db.collection('journal_entries').insertOne({
          _id: reversalId,
          referenceNo: cap(`REV-${entry.referenceNo}`, 64),
          date: new Date().toISOString().split('T')[0],
          businessId: entry.businessId,
          businessName: entry.businessName,
          transactionType: 'reversal',
          category: cap(`Reversal of ${entry.referenceNo}`, 80),
          description: cap(`Counter-entry reversing ${entry.referenceNo}: ${entry.description}`, 400),
          debitAccountId: entry.creditAccountId,
          debitAccountName: entry.creditAccountName,
          creditAccountId: entry.debitAccountId,
          creditAccountName: entry.debitAccountName,
          amount: Number(entry.amount),
          paymentStatus: 'paid',
          dueAmount: 0,
          counterpartyName: entry.counterpartyName,
          status: 'posted',
          reversedByEntryId: String(entry._id),
          ownerId,
          createdAt: now,
          updatedAt: now,
        } as unknown as never);

        const origDebitAcc = await db
          .collection('accounts')
          .findOne({ _id: entry.debitAccountId as unknown as never, ownerId });
        const origCreditAcc = await db
          .collection('accounts')
          .findOne({ _id: entry.creditAccountId as unknown as never, ownerId });

        const amt = Number(entry.amount);
        if (origDebitAcc) {
          const isDebitNormal =
            origDebitAcc.accountType === 'asset' || origDebitAcc.accountType === 'expense';
          const delta = isDebitNormal ? -amt : amt;
          await db
            .collection('accounts')
            .updateOne(
              { _id: origDebitAcc._id },
              { $set: { balance: Number(origDebitAcc.balance) + delta, updatedAt: now } }
            );
        }
        if (origCreditAcc) {
          const isDebitNormal =
            origCreditAcc.accountType === 'asset' || origCreditAcc.accountType === 'expense';
          const delta = isDebitNormal ? amt : -amt;
          await db
            .collection('accounts')
            .updateOne(
              { _id: origCreditAcc._id },
              { $set: { balance: Number(origCreditAcc.balance) + delta, updatedAt: now } }
            );
        }

        await writeAuditLog({
          action: 'REVERSE_JOURNAL_ENTRY',
          module: 'Central Accounting',
          businessId: String(entry.businessId),
          details: `Reversed transaction ${entry.referenceNo} via counter-entry REV-${entry.referenceNo} (BDT ${amt})`,
          severity: 'warning',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true });
      }

      case 'createInventoryItemWithMovement': {
        const input = payload.input as Record<string, unknown>;
        const bizId = cap(input.businessId, 128);
        if (!checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const itemId = cleanId('inv');
        const movId = cleanId('mov');
        const qty = Math.max(0, Number(input.quantity) || 0);
        const unitCost = Math.max(0, Number(input.unitCost) || 0);
        const movDate = new Date().toISOString().split('T')[0];

        const invDoc = {
          _id: itemId,
          sku: cap(input.sku, 64),
          barcode: cap(input.barcode || `894${Date.now().toString().slice(-9)}`, 64),
          name: cap(input.name, 140),
          category: input.category,
          businessId: bizId,
          businessName: cap(input.businessName, 120),
          warehouse: cap(input.warehouse || 'Central Agro Warehouse', 100),
          unit: cap(input.unit || 'KG', 24),
          quantity: qty,
          reorderLevel: Math.max(0, Number(input.reorderLevel) || 0),
          unitCost,
          sellingPrice: Math.max(0, Number(input.sellingPrice) || 0),
          expiryDate: cap(input.expiryDate || '', 32),
          supplierName: cap(input.supplierName || 'Direct Vendor', 120),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };

        const movDoc = {
          _id: movId,
          itemId,
          itemName: cap(input.name, 140),
          businessId: bizId,
          movementType: 'purchase',
          quantity: qty,
          unitCost,
          sourceLocation: cap(input.supplierName || 'Supplier Opening', 100),
          destinationLocation: cap(input.warehouse || 'Central Agro Warehouse', 100),
          notes: 'Initial stock registration',
          date: movDate,
          ownerId,
          createdAt: now,
        };

        await Promise.all([
          db.collection('inventory').insertOne(invDoc as unknown as never),
          db.collection('stock_movements').insertOne(movDoc as unknown as never),
          writeAuditLog({
            db,
            action: 'CREATE_INVENTORY_ITEM',
            module: 'Inventory',
            businessId: bizId,
            details: `Added SKU ${input.sku} (${input.name}) — Qty: ${qty} ${input.unit}`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _invOmit, ...invRest } = invDoc;
        const { _id: _movOmit, ...movRest } = movDoc;
        return NextResponse.json({
          ok: true,
          result: {
            item: { ...invRest, id: itemId },
            movement: { ...movRest, id: movId },
          },
        });
      }

      case 'recordStockMovement': {
        const reqItem = payload.item as { id: string };
        const item = await db
          .collection('inventory')
          .findOne({ _id: reqItem.id as unknown as never, ownerId });
        if (!item) {
          return NextResponse.json({ ok: false, error: 'Inventory item not found' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(item.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const movementType = payload.movementType as
          | 'purchase'
          | 'consumption'
          | 'sale'
          | 'transfer'
          | 'adjustment';
        const quantity = Number(payload.quantity) || 0;
        const sourceLocation = String(payload.sourceLocation || '');
        const destinationLocation = String(payload.destinationLocation || '');
        const notes = String(payload.notes || '');

        const delta =
          movementType === 'purchase'
            ? Math.abs(quantity)
            : movementType === 'consumption' || movementType === 'sale'
            ? -Math.abs(quantity)
            : quantity;
        const newQty = Math.max(0, Number(item.quantity) + delta);
        const nextWarehouse =
          movementType === 'transfer' ? cap(destinationLocation, 100) : item.warehouse;
        const movId = cleanId('mov');
        const movDoc = {
          _id: movId,
          itemId: String(item._id),
          itemName: item.name,
          businessId: item.businessId,
          movementType,
          quantity: Math.abs(quantity),
          unitCost: item.unitCost,
          sourceLocation: cap(sourceLocation || item.warehouse, 100),
          destinationLocation: cap(destinationLocation || item.warehouse, 100),
          notes: cap(notes || `${movementType} recorded`, 300),
          date: new Date().toISOString().split('T')[0],
          ownerId,
          createdAt: now,
        };

        await Promise.all([
          db.collection('inventory').updateOne(
            { _id: item._id },
            {
              $set: {
                quantity: newQty,
                warehouse: nextWarehouse,
                updatedAt: now,
              },
            }
          ),
          db.collection('stock_movements').insertOne(movDoc as unknown as never),
          writeAuditLog({
            db,
            action: 'STOCK_MOVEMENT',
            module: 'Inventory',
            businessId: String(item.businessId),
            details: `${movementType.toUpperCase()} ${Math.abs(quantity)} ${item.unit} of ${item.name} (New Stock: ${newQty})`,
            severity: newQty <= Number(item.reorderLevel) ? 'warning' : 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _itemOmit, ...itemRest } = item as Record<string, unknown>;
        const { _id: _smOmit, ...smRest } = movDoc;
        return NextResponse.json({
          ok: true,
          result: {
            item: { ...itemRest, id: String(item._id), quantity: newQty, warehouse: nextWarehouse },
            movement: { ...smRest, id: movId },
          },
        });
      }

      case 'createPoultryBatchRecord': {
        const modErr = assertTenantWriteAccess('poultry');
        if (modErr) return NextResponse.json({ ok: false, error: modErr }, { status: 403 });
        const input = payload.input as Record<string, unknown>;
        const bizId = cap(input.businessId, 128);
        if (!checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        if (tenantDoc) {
          const batchLimit =
            tenantDoc.maxBatches === undefined ? 2 : Number(tenantDoc.maxBatches);
          if (batchLimit > 0) {
            const currentBatchCount = await db
              .collection('poultry_batches')
              .countDocuments({ ownerId });
            if (currentBatchCount >= batchLimit) {
              return NextResponse.json(
                {
                  ok: false,
                  error: `Subscription Batch Limit Reached (${currentBatchCount}/${batchLimit} batches). Please contact RegardsAgro Admin to expand your poultry batch quota.`,
                },
                { status: 403 }
              );
            }
          }
        }
        const id = cleanId('poultry');
        const poultryDoc = {
          ...input,
          _id: id,
          batchCode: cap(input.batchCode, 40),
          businessId: bizId,
          chickPurchaseDate: cap(input.chickPurchaseDate, 32),
          shedNumber: cap(input.shedNumber, 40),
          supplierName: cap(input.supplierName, 120),
          gradeBreakdown: cap(input.gradeBreakdown, 200),
          vaccineScheduleNotes: cap(input.vaccineScheduleNotes, 300),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('poultry_batches').insertOne(poultryDoc as unknown as never),
          writeAuditLog({
            action: 'CREATE_POULTRY_BATCH',
            module: 'Poultry Management',
            businessId: bizId,
            details: `Created poultry batch ${input.batchCode} (${input.chickenType}, ${input.initialQuantity} birds)`,
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _pOmit, ...pRest } = poultryDoc;
        return NextResponse.json({ ok: true, result: { ...pRest, id } });
      }

      case 'updatePoultryBatchDailyRecord': {
        const reqBatch = payload.batch as { id: string; businessId: string; batchCode: string };
        const updates = payload.updates as Record<string, unknown>;
        const existing = await db
          .collection('poultry_batches')
          .findOne({ _id: reqBatch.id as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Batch not found' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(existing.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const poultrySet = {
          mortalityCount: updates.mortalityCount ?? existing.mortalityCount,
          sickBirdsCount: updates.sickBirdsCount ?? existing.sickBirdsCount,
          soldBirdsCount: updates.soldBirdsCount ?? existing.soldBirdsCount,
          starterFeedKg: updates.starterFeedKg ?? existing.starterFeedKg,
          growerFeedKg: updates.growerFeedKg ?? existing.growerFeedKg,
          finisherFeedKg: updates.finisherFeedKg ?? existing.finisherFeedKg,
          feedCost: updates.feedCost ?? existing.feedCost,
          medicineCost: updates.medicineCost ?? existing.medicineCost,
          labourAndUtilityCost: updates.labourAndUtilityCost ?? existing.labourAndUtilityCost,
          otherExpense: updates.otherExpense ?? existing.otherExpense,
          totalSoldKg: updates.totalSoldKg ?? existing.totalSoldKg,
          gradeBreakdown: cap(updates.gradeBreakdown ?? existing.gradeBreakdown, 200),
          pricePerKg: updates.pricePerKg ?? existing.pricePerKg,
          totalSalesRevenue: updates.totalSalesRevenue ?? existing.totalSalesRevenue,
          outstandingDue: updates.outstandingDue ?? existing.outstandingDue,
          vaccineScheduleNotes: cap(
            updates.vaccineScheduleNotes ?? existing.vaccineScheduleNotes,
            300
          ),
          status: updates.status ?? existing.status,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('poultry_batches').updateOne({ _id: existing._id }, { $set: poultrySet }),
          writeAuditLog({
            action: 'UPDATE_POULTRY_BATCH',
            module: 'Poultry Management',
            businessId: String(existing.businessId),
            details: `Updated batch ${existing.batchCode} operational metrics`,
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true, result: { ...existing, ...poultrySet, id: String(existing._id) } });
      }

      case 'createLivestockAnimalRecord': {
        const input = payload.input as Record<string, unknown>;
        const species = String(input.species || input.animalType || 'cattle');
        const modErr = assertTenantWriteAccess(species === 'goat' ? 'goat' : 'cattle');
        if (modErr) return NextResponse.json({ ok: false, error: modErr }, { status: 403 });
        const bizId = cap(input.businessId, 128);
        if (!checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const id = cleanId('live');
        const liveDoc = {
          ...input,
          _id: id,
          animalTag: cap(input.animalTag, 40),
          businessId: bizId,
          name: cap(input.name, 80),
          breed: cap(input.breed, 80),
          purchaseDate: cap(input.purchaseDate, 32),
          vaccinationHistory: cap(input.vaccinationHistory, 300),
          breedingAndOffspringNotes: cap(input.breedingAndOffspringNotes, 300),
          parentTag: cap(input.parentTag || 'Foundation Stock', 40),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('livestock_records').insertOne(liveDoc as unknown as never),
          writeAuditLog({
            action: `CREATE_${species.toUpperCase()}_RECORD`,
            module: species === 'cattle' ? 'Cattle Management' : 'Goat Management',
            businessId: bizId,
            details: `Registered ${species} tag ${input.animalTag} (${input.breed})`,
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _lOmit, ...lRest } = liveDoc;
        return NextResponse.json({ ok: true, result: { ...lRest, id } });
      }

      case 'updateLivestockAnimalRecord': {
        const reqAnimal = payload.animal as { id: string };
        const updates = payload.updates as Record<string, unknown>;
        const existing = await db
          .collection('livestock_records')
          .findOne({ _id: reqAnimal.id as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Livestock record not found' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(existing.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const liveSet = {
          ageMonths: updates.ageMonths ?? existing.ageMonths,
          currentWeightKg: updates.currentWeightKg ?? existing.currentWeightKg,
          healthStatus: updates.healthStatus ?? existing.healthStatus,
          feedCost: updates.feedCost ?? existing.feedCost,
          medicineAndVetCost: updates.medicineAndVetCost ?? existing.medicineAndVetCost,
          vaccinationHistory: cap(
            updates.vaccinationHistory ?? existing.vaccinationHistory,
            300
          ),
          breedingAndOffspringNotes: cap(
            updates.breedingAndOffspringNotes ?? existing.breedingAndOffspringNotes,
            300
          ),
          totalMilkLiters: updates.totalMilkLiters ?? existing.totalMilkLiters,
          milkSalesRevenue: updates.milkSalesRevenue ?? existing.milkSalesRevenue,
          animalSalePrice: updates.animalSalePrice ?? existing.animalSalePrice,
          status: updates.status ?? existing.status,
          updatedAt: now,
        };
        const species = String(existing.species || 'cattle');
        await Promise.all([
          db.collection('livestock_records').updateOne({ _id: existing._id }, { $set: liveSet }),
          writeAuditLog({
            action: `UPDATE_${species.toUpperCase()}_RECORD`,
            module: species === 'cattle' ? 'Cattle Management' : 'Goat Management',
            businessId: String(existing.businessId),
            details: `Updated ${existing.animalTag} weight/milk/health profile`,
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true, result: { ...existing, ...liveSet, id: String(existing._id) } });
      }

      case 'createFishCycleRecord': {
        const modErr = assertTenantWriteAccess('fish');
        if (modErr) return NextResponse.json({ ok: false, error: modErr }, { status: 403 });
        const input = payload.input as Record<string, unknown>;
        const bizId = cap(input.businessId, 128);
        if (!checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const id = cleanId('fish');
        const fishDoc = {
          ...input,
          _id: id,
          cycleCode: cap(input.cycleCode, 40),
          pondId: cap(input.pondId, 40),
          pondName: cap(input.pondName, 80),
          businessId: bizId,
          location: cap(input.location, 120),
          waterQualityNotes: cap(input.waterQualityNotes, 200),
          fishSpecies: cap(input.fishSpecies, 160),
          stockingDate: cap(input.stockingDate, 32),
          harvestDate: cap(input.harvestDate || 'Scheduled', 32),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('fish_cycles').insertOne(fishDoc as unknown as never),
          writeAuditLog({
            action: 'CREATE_FISH_CYCLE',
            module: 'Fish Management',
            businessId: bizId,
            details: `Started aquaculture cycle ${input.cycleCode} in ${input.pondName} (${input.fishSpecies})`,
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _fOmit, ...fRest } = fishDoc;
        return NextResponse.json({ ok: true, result: { ...fRest, id } });
      }

      case 'updateFishCycleRecord': {
        const reqCycle = payload.cycle as { id: string };
        const updates = payload.updates as Record<string, unknown>;
        const existing = await db
          .collection('fish_cycles')
          .findOne({ _id: reqCycle.id as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Fish cycle not found' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(existing.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        const fishSet = {
          waterQualityNotes: cap(
            updates.waterQualityNotes ?? existing.waterQualityNotes,
            200
          ),
          mortalityCount: updates.mortalityCount ?? existing.mortalityCount,
          feedCost: updates.feedCost ?? existing.feedCost,
          medicineAndLimeCost: updates.medicineAndLimeCost ?? existing.medicineAndLimeCost,
          labourCost: updates.labourCost ?? existing.labourCost,
          harvestDate: cap(updates.harvestDate ?? existing.harvestDate, 32),
          harvestWeightKg: updates.harvestWeightKg ?? existing.harvestWeightKg,
          totalSalesRevenue: updates.totalSalesRevenue ?? existing.totalSalesRevenue,
          status: updates.status ?? existing.status,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('fish_cycles').updateOne({ _id: existing._id }, { $set: fishSet }),
          writeAuditLog({
            db,
            action: 'UPDATE_FISH_CYCLE',
            module: 'Fish Management',
            businessId: String(existing.businessId),
            details: `Updated pond ${existing.pondId} (${existing.cycleCode}) feed/water/harvest records`,
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true, result: { ...existing, ...fishSet, id: String(existing._id) } });
      }

      case 'createTransportOpRecord': {
        const modErr = assertTenantWriteAccess('transport');
        if (modErr) return NextResponse.json({ ok: false, error: modErr }, { status: 403 });
        const input = payload.input as Record<string, unknown>;
        const bizId = cap(input.businessId, 128);
        if (!checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        if (input.recordType === 'vehicle' && tenantDoc && Number(tenantDoc.maxTrucks) > 0) {
          const currentTruckCount = await db
            .collection('transport_ops')
            .countDocuments({ ownerId, recordType: 'vehicle' });
          if (currentTruckCount >= Number(tenantDoc.maxTrucks)) {
            return NextResponse.json(
              {
                ok: false,
                error: `Subscription Truck Limit Reached (${currentTruckCount}/${tenantDoc.maxTrucks} trucks). Please contact RegardsAgro Admin to increase your truck slots.`,
              },
              { status: 403 }
            );
          }
        }
        const id = cleanId('trp');
        const trpDoc = {
          ...input,
          _id: id,
          tripOrVehicleCode: cap(input.tripOrVehicleCode, 40),
          businessId: bizId,
          registrationNumber: cap(input.registrationNumber, 60),
          vehicleType: cap(input.vehicleType, 60),
          driverName: cap(input.driverName, 100),
          origin: cap(input.origin, 100),
          destination: cap(input.destination, 100),
          cargoDetails: cap(input.cargoDetails, 200),
          customerName: cap(input.customerName, 120),
          maintenanceDetails: cap(input.maintenanceDetails, 240),
          insuranceExpiry: cap(input.insuranceExpiry, 32),
          fitnessExpiry: cap(input.fitnessExpiry, 32),
          taxTokenExpiry: cap(input.taxTokenExpiry, 32),
          nextServiceDate: cap(input.nextServiceDate, 32),
          date: cap(input.date, 32),
          ownerId,
          createdAt: now,
          updatedAt: now,
        };

        await Promise.all([
          db.collection('transport_ops').insertOne(trpDoc as unknown as never),
          writeAuditLog({
            action: 'CREATE_TRANSPORT_OP',
            module: 'Transport Management',
            businessId: bizId,
            details: `Logged transport record ${input.tripOrVehicleCode} for vehicle ${input.registrationNumber}`,
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _trpOmit, ...trpRest } = trpDoc;
        return NextResponse.json({
          ok: true,
          result: { ...trpRest, id, createdAt: now.toISOString(), updatedAt: now.toISOString() },
        });
      }

      case 'updateTransportOpRecord': {
        const reqOp = payload.op as { id: string };
        const updates = payload.updates as Record<string, unknown>;
        const existing = await db
          .collection('transport_ops')
          .findOne({ _id: reqOp.id as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Transport record not found' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(existing.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        await Promise.all([
          db.collection('transport_ops').updateOne(
            { _id: existing._id },
            {
              $set: {
                ...updates,
                updatedAt: now,
              },
            }
          ),
          writeAuditLog({
            action: 'UPDATE_TRANSPORT_OP',
            module: 'Transport Management',
            businessId: String(existing.businessId),
            details: `Updated transport/vehicle ${existing.tripOrVehicleCode} (${existing.registrationNumber})`,
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({
          ok: true,
          result: { ...existing, ...updates, id: String(existing._id), updatedAt: now.toISOString() },
        });
      }

      case 'createStakeholderRecord': {
        const input = payload.input as Record<string, unknown>;
        let bizId = cap(input.businessId, 128);

        // Business Manager can ONLY create staff for their own assigned business!
        if (isBusinessManager) {
          bizId = sessionUser.assignedBusinesses;
          if (!bizId || bizId === 'ALL') {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: Business manager must have a specific assigned business unit.' },
              { status: 403 }
            );
          }
          if (input.stakeholderType && input.stakeholderType !== 'employee') {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: Business managers can only hire/register employees for their own unit.' },
              { status: 403 }
            );
          }
        } else if (bizId !== 'ALL' && !checkBusinessAccess(bizId)) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }

        const id = cleanId('stk');
        const stkType = String(input.stakeholderType || 'employee');
        const joiningDate = cap(input.joiningDate || input.appointedAt || now.toISOString().split('T')[0], 32);
        const salaryEffectiveFrom = cap(input.salaryEffectiveFrom || joiningDate, 32);

        const stkDoc = {
          ...input,
          _id: id,
          code: cap(input.code, 40),
          name: cap(input.name, 120),
          phone: cap(input.phone, 40),
          email: cap(input.email, 120),
          address: cap(input.address, 240),
          businessId: bizId,
          businessName: cap(input.businessName, 120),
          designationOrCategory: cap(input.designationOrCategory, 100),
          monthlySalaryOrCreditLimit: Number(input.monthlySalaryOrCreditLimit) || 0,
          outstandingBalance: Number(input.outstandingBalance) || 0,
          appointedBy: sessionUser.displayName || sessionUser.email,
          appointedByRole: sessionUser.role,
          appointedAt: now.toISOString(),
          joiningDate,
          salaryEffectiveFrom,
          photoUrl: cap(input.photoUrl || '', 200000),
          nidNumber: cap(input.nidNumber || '', 50),
          emergencyContact: cap(input.emergencyContact || '', 60),
          status: input.status || 'active',
          ownerId,
          createdAt: now,
          updatedAt: now,
        };

        await Promise.all([
          db.collection('stakeholders').insertOne(stkDoc as unknown as never),
          writeAuditLog({
            action: `CREATE_${stkType.toUpperCase()}`,
            module: 'Stakeholder & HR',
            businessId: bizId,
            details: `Added ${stkType} ${input.name} (${input.code}) appointed by ${sessionUser.displayName || sessionUser.email} (${sessionUser.role})`,
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _stkOmit, ...stkRest } = stkDoc;
        return NextResponse.json({ ok: true, result: { ...stkRest, id } });
      }

      case 'updateStakeholderRecord': {
        const { stakeholderId, updates } = payload as {
          stakeholderId: string;
          updates: Record<string, unknown>;
        };
        const existing = await db
          .collection('stakeholders')
          .findOne({ _id: stakeholderId as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Stakeholder not found.' }, { status: 404 });
        }

        // Business Manager can only update their own business employees
        if (isBusinessManager && existing.businessId !== sessionUser.assignedBusinesses) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You can only update employees of your assigned business.' },
            { status: 403 }
          );
        }

        const safeUpdates: Record<string, unknown> = {
          updatedAt: now,
        };
        if (updates.name) safeUpdates.name = cap(updates.name, 120);
        if (updates.phone) safeUpdates.phone = cap(updates.phone, 40);
        if (updates.email !== undefined) safeUpdates.email = cap(updates.email, 120);
        if (updates.address !== undefined) safeUpdates.address = cap(updates.address, 240);
        if (updates.designationOrCategory) safeUpdates.designationOrCategory = cap(updates.designationOrCategory, 100);
        if (updates.monthlySalaryOrCreditLimit !== undefined) safeUpdates.monthlySalaryOrCreditLimit = Number(updates.monthlySalaryOrCreditLimit) || 0;
        if (updates.joiningDate !== undefined) safeUpdates.joiningDate = cap(updates.joiningDate, 32);
        if (updates.salaryEffectiveFrom !== undefined) safeUpdates.salaryEffectiveFrom = cap(updates.salaryEffectiveFrom, 32);
        if (updates.photoUrl !== undefined) safeUpdates.photoUrl = cap(updates.photoUrl, 200000);
        if (updates.nidNumber !== undefined) safeUpdates.nidNumber = cap(updates.nidNumber, 50);
        if (updates.emergencyContact !== undefined) safeUpdates.emergencyContact = cap(updates.emergencyContact, 60);
        if (updates.status) safeUpdates.status = updates.status;

        await Promise.all([
          db
            .collection('stakeholders')
            .updateOne({ _id: existing._id }, { $set: safeUpdates }),
          writeAuditLog({
            db,
            action: 'UPDATE_STAKEHOLDER',
            module: 'Stakeholder & HR',
            businessId: existing.businessId,
            details: `Updated ${existing.stakeholderType} "${existing.name}" by ${sessionUser.displayName}`,
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteStakeholderRecord': {
        const { stakeholderId } = payload as { stakeholderId: string };
        const existing = await db
          .collection('stakeholders')
          .findOne({ _id: stakeholderId as unknown as never, ownerId });
        if (!existing) {
          return NextResponse.json({ ok: true });
        }

        // Business Manager can only delete/terminate their own business employees
        if (isBusinessManager && existing.businessId !== sessionUser.assignedBusinesses) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You can only terminate employees of your assigned business.' },
            { status: 403 }
          );
        }

        await Promise.all([
          db.collection('stakeholders').deleteOne({ _id: existing._id }),
          writeAuditLog({
            db,
            action: 'TERMINATE_EMPLOYEE_STAKEHOLDER',
            module: 'Stakeholder & HR',
            businessId: existing.businessId,
            details: `Terminated / Removed employee "${existing.name}" (${existing.code}) by ${sessionUser.displayName} (${sessionUser.role})`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deletePoultryBatch': {
        const { batchId } = payload as { batchId: string };
        await Promise.all([
          db.collection('poultry_batches').deleteOne({
            $or: [{ _id: batchId as unknown as never }, { id: batchId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_POULTRY_BATCH',
            module: 'Poultry Farming',
            businessId: 'biz-poultry',
            details: `Deleted poultry batch ${batchId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteLivestockAnimal': {
        const { animalId } = payload as { animalId: string };
        await Promise.all([
          db.collection('livestock_records').deleteOne({
            $or: [{ _id: animalId as unknown as never }, { id: animalId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_LIVESTOCK_ANIMAL',
            module: 'Livestock Farming',
            businessId: 'biz-cattle',
            details: `Deleted livestock animal ${animalId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteFishCycle': {
        const { cycleId } = payload as { cycleId: string };
        await Promise.all([
          db.collection('fish_cycles').deleteOne({
            $or: [{ _id: cycleId as unknown as never }, { id: cycleId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_FISH_CYCLE',
            module: 'Fish Aquaculture',
            businessId: 'biz-fish',
            details: `Deleted fish pond cycle ${cycleId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteTransportOp': {
        const { opId } = payload as { opId: string };
        await Promise.all([
          db.collection('transport_ops').deleteOne({
            $or: [{ _id: opId as unknown as never }, { id: opId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_TRANSPORT_OP',
            module: 'Fleet Logistics',
            businessId: 'biz-trans',
            details: `Deleted transport trip ${opId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteInventoryItem': {
        const { itemId } = payload as { itemId: string };
        await Promise.all([
          db.collection('inventory').deleteOne({
            $or: [{ _id: itemId as unknown as never }, { id: itemId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_INVENTORY_ITEM',
            module: 'Inventory Management',
            businessId: 'ALL',
            details: `Deleted inventory item ${itemId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'deleteJournalEntry': {
        const { entryId } = payload as { entryId: string };
        await Promise.all([
          db.collection('journal_entries').deleteOne({
            $or: [{ _id: entryId as unknown as never }, { id: entryId }],
            ownerId,
          }),
          writeAuditLog({
            action: 'DELETE_JOURNAL_ENTRY',
            module: 'Central Accounting',
            businessId: 'ALL',
            details: `Deleted journal entry ${entryId} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'markNotificationAsRead': {
        const notification = payload.notification as { id: string };
        await db
          .collection('notifications')
          .updateOne(
            { _id: notification.id as unknown as never, ownerId },
            { $set: { isRead: true, updatedAt: now } }
          );
        return NextResponse.json({ ok: true });
      }

      case 'createNotificationRecord': {
        const input = payload.input as Record<string, unknown>;
        const id = cleanId('ntf');
        await db.collection('notifications').insertOne({
          _id: id,
          title: cap(input.title, 140),
          message: cap(input.message, 400),
          category: cap(input.category || 'system', 60),
          priority: cap(input.priority || 'medium', 20),
          businessId: cap(input.businessId || 'ALL', 128),
          isRead: false,
          ownerId,
          createdAt: now,
          updatedAt: now,
        } as unknown as never);
        return NextResponse.json({ ok: true, result: id });
      }

      case 'createErpUserAccount': {
        // Permissions check: Super Admin, Super Manager, or Business Manager (for employee only)
        if (!isSuperAdmin && !isSuperManager && !isBusinessManager) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have permission to create user accounts.' },
            { status: 403 }
          );
        }
        if (tenantDoc && Number(tenantDoc.maxUsers) > 0) {
          const userCount = await db.collection('users').countDocuments({ ownerId });
          if (userCount >= Number(tenantDoc.maxUsers)) {
            return NextResponse.json(
              {
                ok: false,
                error: `User/Staff Limit Reached (${userCount}/${tenantDoc.maxUsers} users). Upgrade your plan to add more staff accounts.`,
              },
              { status: 403 }
            );
          }
        }
        const input = payload.input as {
          email: string;
          displayName: string;
          password?: string;
          role: string;
          assignedBusinesses: string;
          permissionsJson: string;
          status?: string;
          mfaEnabled?: boolean;
          phone?: string;
          monthlySalary?: number;
        };

        const normalizedEmail = cap(input.email, 160).toLowerCase();
        if (!normalizedEmail || !normalizedEmail.includes('@')) {
          return NextResponse.json({ ok: false, error: 'Valid email is required.' }, { status: 400 });
        }

        // Strictly protect Super Admin uniqueness
        if (input.role === 'super_admin') {
          return NextResponse.json(
            {
              ok: false,
              error:
                'Security Policy: Only ONE Super Admin (Owner) can exist. Assign Super Manager, Business Manager or Employee role instead.',
            },
            { status: 403 }
          );
        }

        // Business Manager can ONLY create 'employee' under their own business
        if (isBusinessManager && input.role !== 'employee') {
          return NextResponse.json(
            {
              ok: false,
              error: 'RBAC Denied: Business Managers can only hire/create Employee accounts for their own unit.',
            },
            { status: 403 }
          );
        }

        // Super Manager can create 'business_manager' or 'employee', but not 'super_manager' or 'super_admin'
        if (isSuperManager && input.role === 'super_manager') {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only Super Admin (Owner) can appoint a Super Manager.' },
            { status: 403 }
          );
        }

        const safeRole: UserRole =
          input.role === 'super_manager' && isSuperAdmin
            ? 'super_manager'
            : input.role === 'business_manager' && (isSuperAdmin || isSuperManager)
            ? 'business_manager'
            : 'employee';

        const assignedBiz = isBusinessManager
          ? sessionUser.assignedBusinesses
          : cap(input.assignedBusinesses || 'ALL', 1000);

        const existingEmail = await db.collection('users').findOne({ email: normalizedEmail });
        if (existingEmail) {
          return NextResponse.json(
            { ok: false, error: `User with email "${normalizedEmail}" already exists.` },
            { status: 409 }
          );
        }

        const rawPassword = String(input.password || '').trim() || 'Krishi@1234';
        if (rawPassword.length < 6) {
          return NextResponse.json(
            { ok: false, error: 'Password must be at least 6 characters.' },
            { status: 400 }
          );
        }
        const passwordHash = await bcrypt.hash(rawPassword, 10);

        const newUserId = cleanId('usr');
        const userDoc = {
          _id: newUserId,
          uid: newUserId,
          email: normalizedEmail,
          displayName: cap(input.displayName, 120),
          passwordHash,
          role: safeRole,
          accountScope: sessionUser.accountScope,
          assignedBusinesses: assignedBiz,
          permissionsJson: cap(input.permissionsJson || '{}', 4000),
          status: input.status || 'active',
          mfaEnabled: Boolean(input.mfaEnabled ?? true),
          phone: cap(input.phone || '', 40),
          photoUrl: cap((input as Record<string, unknown>).photoUrl || '', 200000),
          nidNumber: cap((input as Record<string, unknown>).nidNumber || '', 50),
          designation: cap((input as Record<string, unknown>).designation || '', 100),
          address: cap((input as Record<string, unknown>).address || '', 240),
          emergencyContact: cap((input as Record<string, unknown>).emergencyContact || '', 60),
          monthlySalary: Number(input.monthlySalary) || 0,
          appointedBy: sessionUser.displayName || sessionUser.email,
          appointedByRole: sessionUser.role,
          lastLoginAt: '',
          ownerId,
          createdAt: now,
          updatedAt: now,
        };
        await Promise.all([
          db.collection('users').insertOne(userDoc as unknown as never),
          writeAuditLog({
            db,
            action: 'CREATE_USER_ACCESS',
            module: 'User & RBAC Security',
            businessId: assignedBiz,
            details: `Created ERP user "${input.displayName}" (${normalizedEmail}) with role [${safeRole}] and business [${assignedBiz}] appointed by ${sessionUser.displayName} (${sessionUser.role})`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _uOmit, passwordHash: _pwOmit, ...userRest } = userDoc;
        return NextResponse.json({ ok: true, result: { id: newUserId, user: { ...userRest, id: newUserId } } });
      }

      case 'updateErpUserPermissions': {
        const targetUser = payload.targetUser as { id: string };
        const updates = payload.updates as {
          displayName?: string;
          role?: string;
          assignedBusinesses?: string;
          permissionsJson?: string;
          status?: string;
          mfaEnabled?: boolean;
          password?: string;
          phone?: string;
          photoUrl?: string;
          nidNumber?: string;
          designation?: string;
          address?: string;
          emergencyContact?: string;
          monthlySalary?: number;
        };

        const existingUser = await db
          .collection('users')
          .findOne({ _id: targetUser.id as unknown as never, ownerId });
        if (!existingUser) {
          return NextResponse.json({ ok: false, error: 'User not found.' }, { status: 404 });
        }

        // Permissions boundary checks:
        if (isBusinessManager) {
          if (existingUser.role !== 'employee' || existingUser.assignedBusinesses !== sessionUser.assignedBusinesses) {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: You can only edit employees of your own business.' },
              { status: 403 }
            );
          }
        } else if (isSuperManager) {
          if (existingUser.role === 'super_admin' || existingUser.role === 'super_manager') {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: Super Manager cannot modify Super Admin or other Super Managers.' },
              { status: 403 }
            );
          }
        } else if (!isSuperAdmin && !perms.canManageUsers) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have permission to edit user permissions.' },
            { status: 403 }
          );
        }

        // Protect sole super_admin integrity
        if (existingUser.role === 'super_admin' && updates.role && updates.role !== 'super_admin') {
          return NextResponse.json(
            { ok: false, error: 'Cannot downgrade the sole Super Admin account.' },
            { status: 403 }
          );
        }
        if (existingUser.role !== 'super_admin' && updates.role === 'super_admin') {
          return NextResponse.json(
            {
              ok: false,
              error: 'Security Policy: Only ONE Super Admin is permitted in the system.',
            },
            { status: 403 }
          );
        }

        let targetRole = existingUser.role;
        if (isSuperAdmin && updates.role) {
          targetRole = updates.role;
        } else if (isSuperManager && updates.role) {
          targetRole = updates.role === 'business_manager' ? 'business_manager' : 'employee';
        }

        const setFields: Record<string, unknown> = {
          displayName: cap(updates.displayName ?? existingUser.displayName, 120),
          role: existingUser.role === 'super_admin' ? 'super_admin' : targetRole,
          assignedBusinesses: isBusinessManager
            ? existingUser.assignedBusinesses
            : cap(updates.assignedBusinesses ?? existingUser.assignedBusinesses, 1000),
          permissionsJson: cap(updates.permissionsJson ?? existingUser.permissionsJson, 4000),
          status:
            existingUser.role === 'super_admin'
              ? 'active'
              : updates.status ?? existingUser.status,
          mfaEnabled: Boolean(updates.mfaEnabled ?? existingUser.mfaEnabled),
          updatedAt: now,
        };

        if (updates.phone !== undefined) setFields.phone = cap(updates.phone, 40);
        if (updates.photoUrl !== undefined) setFields.photoUrl = cap(updates.photoUrl, 200000);
        if (updates.nidNumber !== undefined) setFields.nidNumber = cap(updates.nidNumber, 50);
        if (updates.designation !== undefined) setFields.designation = cap(updates.designation, 100);
        if (updates.address !== undefined) setFields.address = cap(updates.address, 240);
        if (updates.emergencyContact !== undefined) setFields.emergencyContact = cap(updates.emergencyContact, 60);
        if (updates.monthlySalary !== undefined) setFields.monthlySalary = Number(updates.monthlySalary) || 0;

        if (updates.password && updates.password.trim().length >= 6) {
          setFields.passwordHash = await bcrypt.hash(updates.password.trim(), 10);
        }

        await Promise.all([
          db
            .collection('users')
            .updateOne({ _id: existingUser._id }, { $set: setFields }),
          writeAuditLog({
            db,
            action: 'UPDATE_USER_PERMISSIONS',
            module: 'User & RBAC Security',
            businessId: String(setFields.assignedBusinesses),
            details: `Updated user "${setFields.displayName}" (${existingUser.email}) -> Role: ${setFields.role}, Status: ${setFields.status} by ${sessionUser.displayName}`,
            severity: 'warning',
            actorEmail,
            ownerId,
          }),
        ]);
        const { _id: _euOmit, passwordHash: _epwOmit, ...euRest } = existingUser as Record<string, unknown>;
        const { passwordHash: _sfPw, ...sfRest } = setFields;
        return NextResponse.json({ ok: true, result: { ...euRest, ...sfRest, id: String(existingUser._id) } });
      }

      case 'deleteErpUserAccount': {
        const targetUser = payload.targetUser as { id: string };
        const existingUser = await db
          .collection('users')
          .findOne({ _id: targetUser.id as unknown as never, ownerId });
        if (!existingUser) {
          return NextResponse.json({ ok: true });
        }

        if (existingUser.role === 'super_admin' || String(existingUser._id) === ownerId) {
          return NextResponse.json(
            { ok: false, error: 'Cannot delete the sole Super Admin account.' },
            { status: 403 }
          );
        }

        // Permissions boundary checks:
        if (isBusinessManager) {
          if (existingUser.role !== 'employee' || existingUser.assignedBusinesses !== sessionUser.assignedBusinesses) {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: You can only remove employees of your own business.' },
              { status: 403 }
            );
          }
        } else if (isSuperManager) {
          if (existingUser.role === 'super_admin' || existingUser.role === 'super_manager') {
            return NextResponse.json(
              { ok: false, error: 'RBAC Denied: Super Manager cannot delete Super Admin or Super Managers.' },
              { status: 403 }
            );
          }
        } else if (!isSuperAdmin && !perms.canManageUsers) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have permission to delete users.' },
            { status: 403 }
          );
        }

        await db.collection('users').deleteOne({ _id: existingUser._id });
        await writeAuditLog({
          action: 'DELETE_USER_ACCESS',
          module: 'User & RBAC Security',
          businessId: existingUser.assignedBusinesses || 'ALL',
          details: `Revoked & deleted user account "${existingUser.displayName}" (${existingUser.email}, role: ${existingUser.role}) by ${sessionUser.displayName}`,
          severity: 'critical',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true });
      }

      case 'updateUserProfile': {
        const payloadData = (payload || {}) as Record<string, unknown>;
        const updates = ((payloadData.updates as Record<string, unknown>) || payloadData) as {
          displayName?: string;
          name?: string;
          email?: string;
          phone?: string;
          nidNumber?: string;
          designation?: string;
          address?: string;
          emergencyContact?: string;
          photoUrl?: string;
          password?: string;
        };
        const rawTargetId = String(payloadData.userId || payloadData.targetUserId || '');
        const targetEmail = String(payloadData.email || updates.email || '').trim();
        const isSelf =
          !rawTargetId ||
          rawTargetId === sessionUser.id ||
          rawTargetId.startsWith('actor-') ||
          (targetEmail && targetEmail.toLowerCase() === sessionUser.email.toLowerCase());

        const userIdToUpdate = isSelf ? sessionUser.id : (isSuperAdmin ? rawTargetId : sessionUser.id);
        const setFields: Record<string, unknown> = { updatedAt: now };

        const resolvedName = updates.displayName || updates.name;
        if (resolvedName) setFields.displayName = cap(resolvedName, 120);
        if (updates.phone !== undefined) setFields.phone = cap(updates.phone, 40);
        if (updates.nidNumber !== undefined) setFields.nidNumber = cap(updates.nidNumber, 50);
        if (updates.designation !== undefined) setFields.designation = cap(updates.designation, 100);
        if (updates.address !== undefined) setFields.address = cap(updates.address, 240);
        if (updates.emergencyContact !== undefined) setFields.emergencyContact = cap(updates.emergencyContact, 60);
        if (updates.photoUrl !== undefined) setFields.photoUrl = updates.photoUrl;

        if (updates.password && typeof updates.password === 'string' && updates.password.trim().length >= 6) {
          setFields.passwordHash = await bcrypt.hash(updates.password.trim(), 10);
        }

        // Allow changing login email safely (checks global uniqueness)
        let updatedLoginEmail: string | undefined;
        const requestedNewEmail =
          updates.email && typeof updates.email === 'string'
            ? updates.email.trim().toLowerCase()
            : '';
        if (requestedNewEmail && requestedNewEmail.includes('@')) {
          const existingTargetUser = await db.collection('users').findOne({
            $or: [
              { _id: userIdToUpdate as unknown as never },
              { id: userIdToUpdate },
              { uid: userIdToUpdate },
              ...(isSelf ? [{ email: sessionUser.email }] : []),
            ] as never,
          });
          if (
            existingTargetUser &&
            requestedNewEmail !== String(existingTargetUser.email || '').toLowerCase()
          ) {
            const emailConflict = await db.collection('users').findOne({
              email: requestedNewEmail,
              _id: { $ne: existingTargetUser._id },
            });
            if (emailConflict) {
              return NextResponse.json(
                { ok: false, error: `Email "${requestedNewEmail}" is already registered to another account.` },
                { status: 409 }
              );
            }
            setFields.email = cap(requestedNewEmail, 160);
            updatedLoginEmail = cap(requestedNewEmail, 160);
          }
        }

        // Resilient user query conditions
        const userOrConditions: Record<string, unknown>[] = [
          { _id: userIdToUpdate as unknown as never },
          { id: userIdToUpdate },
          { uid: userIdToUpdate },
        ];
        if (ObjectId.isValid(userIdToUpdate)) {
          userOrConditions.unshift({ _id: new ObjectId(userIdToUpdate) as unknown as never });
        }
        if (targetEmail && !updatedLoginEmail) {
          userOrConditions.push({ email: targetEmail });
          userOrConditions.push({ email: targetEmail.toLowerCase() });
        }
        if (isSelf && sessionUser.email) {
          userOrConditions.push({ email: sessionUser.email });
          userOrConditions.push({ email: sessionUser.email.toLowerCase() });
          if (ObjectId.isValid(sessionUser.id)) {
            userOrConditions.unshift({ _id: new ObjectId(sessionUser.id) as unknown as never });
          }
        }

        // Resilient update matching _id, id, uid, or email
        await db.collection('users').updateOne(
          { ownerId, $or: userOrConditions as never },
          { $set: setFields }
        );

        // If tenant admin changed their own email, keep tenants.ownerEmail in sync
        if (updatedLoginEmail && tenantDoc && (isSuperAdmin || isSelf)) {
          await db.collection('tenants').updateOne(
            { _id: ownerId as unknown as never },
            { $set: { ownerEmail: updatedLoginEmail, updatedAt: now } }
          ).catch(() => {});
        }

        // Also sync stakeholder profile if target is an employee or self
        const stkOrConditions: Record<string, unknown>[] = [
          { _id: userIdToUpdate as unknown as never },
          { id: userIdToUpdate },
        ];
        if (ObjectId.isValid(userIdToUpdate)) {
          stkOrConditions.unshift({ _id: new ObjectId(userIdToUpdate) as unknown as never });
        }
        if (targetEmail) {
          stkOrConditions.push({ email: targetEmail });
        }
        if (isSelf && sessionUser.email) {
          stkOrConditions.push({ email: sessionUser.email });
        }

        await db
          .collection('stakeholders')
          .updateOne(
            { ownerId, $or: stkOrConditions as never },
            {
              $set: {
                ...(resolvedName ? { name: cap(resolvedName, 120) } : {}),
                ...(updatedLoginEmail ? { email: updatedLoginEmail } : {}),
                ...(updates.phone !== undefined ? { phone: cap(updates.phone, 40) } : {}),
                ...(updates.nidNumber !== undefined ? { nidNumber: cap(updates.nidNumber, 50) } : {}),
                ...(updates.designation !== undefined ? { designationOrCategory: cap(updates.designation, 100) } : {}),
                ...(updates.address !== undefined ? { address: cap(updates.address, 240) } : {}),
                ...(updates.emergencyContact !== undefined ? { emergencyContact: cap(updates.emergencyContact, 60) } : {}),
                ...(updates.photoUrl !== undefined ? { photoUrl: updates.photoUrl } : {}),
                updatedAt: now,
              },
            }
          )
          .catch(() => {});

        // If photoUrl was updated, propagate it strictly within this tenant ownerId
        if (updates.photoUrl) {
          const syncEmail = updatedLoginEmail || targetEmail || sessionUser.email;
          const syncConditions: Record<string, unknown>[] = [
            { actorEmail: syncEmail },
            { actorEmail: syncEmail.toLowerCase() },
            { actorName: resolvedName || sessionUser.displayName },
          ];
          if (isSuperAdmin) {
            syncConditions.push({ actorRole: 'super_admin' });
          }
          await Promise.all([
            db.collection('journal_entries').updateMany(
              { ownerId, $or: syncConditions as never },
              { $set: { actorPhoto: updates.photoUrl } }
            ),
            db.collection('audit_logs').updateMany(
              { ownerId, $or: syncConditions as never },
              { $set: { actorPhoto: updates.photoUrl } }
            ),
          ]).catch(() => {});
        }

        await writeAuditLog({
          action: 'UPDATE_USER_PROFILE',
          module: 'Profile & Security',
          businessId: 'ALL',
          details: `Updated profile details for user "${userIdToUpdate}" by ${sessionUser.displayName} (${sessionUser.role})`,
          severity: 'info',
          actorEmail: updatedLoginEmail || actorEmail,
          ownerId,
        });

        const res = NextResponse.json({
          ok: true,
          photoUrl: updates.photoUrl,
          email: updatedLoginEmail || sessionUser.email,
        });

        if (isSelf && updatedLoginEmail) {
          const freshToken = await signSessionToken({
            userId: sessionUser.id,
            ownerId: sessionUser.ownerId,
            email: updatedLoginEmail,
            role: sessionUser.role,
            accountScope: sessionUser.accountScope,
          });
          res.cookies.set({ ...buildSessionCookieOptions(), value: freshToken });
        }

        return res;
      }

      case 'createChartOfAccount': {
        if (!isSuperAdmin && !perms.canPostAccounting) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only authorized users can create accounts.' },
            { status: 403 }
          );
        }
        const name = cap(payload.name, 120);
        const code = cap(payload.code, 32);
        const accountType = payload.accountType as 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
        const subType = cap(payload.subType || 'general', 64);
        const businessId = cap(payload.businessId || 'ALL', 64);
        const openingBalance = Math.max(0, Number(payload.openingBalance) || 0);

        if (!name || !code) {
          return NextResponse.json({ ok: false, error: 'Account code and name are required.' }, { status: 400 });
        }

        const existing = await db.collection('accounts').findOne({
          ownerId,
          $or: [{ code }, { name }],
        });
        if (existing) {
          return NextResponse.json(
            { ok: false, error: 'An account with this code or name already exists.' },
            { status: 400 }
          );
        }

        const accId = cleanId(`acc-${accountType}`);
        await db.collection('accounts').insertOne({
          _id: accId,
          code,
          name,
          accountType,
          subType,
          businessId,
          balance: openingBalance,
          currency: 'BDT',
          isActive: true,
          ownerId,
          createdAt: now,
          updatedAt: now,
        } as unknown as never);

        if (openingBalance > 0) {
          const eqAcc = await db
            .collection('accounts')
            .findOne({ ownerId, accountType: 'equity' });
          if (eqAcc) {
            await db
              .collection('accounts')
              .updateOne(
                { _id: eqAcc._id },
                { $set: { balance: Number(eqAcc.balance) + openingBalance, updatedAt: now } }
              );
          }
          const isDebitNormal = accountType === 'asset' || accountType === 'expense';
          await db.collection('journal_entries').insertOne({
            _id: cleanId('je'),
            referenceNo: `OPN-${Date.now().toString().slice(-5)}`,
            date: new Date().toISOString().split('T')[0],
            businessId,
            businessName: businessId === 'ALL' ? 'Consolidated HQ' : 'Business Unit',
            transactionType: 'capital',
            category: 'Opening Balance / Initial Capital',
            description: `Opening balance registered for ${name}`,
            debitAccountId: isDebitNormal ? accId : eqAcc ? String(eqAcc._id) : 'EQUITY',
            debitAccountName: isDebitNormal ? name : eqAcc ? String(eqAcc.name) : 'Sponsor Equity',
            creditAccountId: isDebitNormal ? (eqAcc ? String(eqAcc._id) : 'EQUITY') : accId,
            creditAccountName: isDebitNormal ? (eqAcc ? String(eqAcc.name) : 'Sponsor Equity') : name,
            amount: openingBalance,
            paymentStatus: 'paid',
            dueAmount: 0,
            counterpartyName: 'Owner / Opening Capital',
            status: 'posted',
            reversedByEntryId: '',
            ownerId,
            createdAt: now,
            updatedAt: now,
          } as unknown as never);
        }

        await writeAuditLog({
          action: 'CREATE_CHART_OF_ACCOUNT',
          module: 'Central Accounting',
          businessId,
          details: `Created ${accountType.toUpperCase()} account "${name}" (${code}) with opening balance BDT ${openingBalance}`,
          severity: 'info',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true, result: accId });
      }

      case 'createTreasuryAccount': {
        if (!isSuperAdmin && !perms.canPostAccounting) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only authorized users can add Cash/Bank accounts.' },
            { status: 403 }
          );
        }
        const name = cap(payload.name, 120);
        const subType = payload.subType === 'cash' ? 'cash' : 'bank';
        const openingBalance = Math.max(0, Number(payload.openingBalance) || 0);
        if (!name) {
          return NextResponse.json({ ok: false, error: 'Account name is required.' }, { status: 400 });
        }

        const accId = cleanId(subType === 'cash' ? 'acc-cash' : 'acc-bank');
        const codePrefix = subType === 'cash' ? '101' : '103';
        const code = `${codePrefix}${Math.floor(1 + Math.random() * 8)}`;

        await db.collection('accounts').insertOne({
          _id: accId,
          code,
          name,
          accountType: 'asset',
          subType,
          businessId: 'ALL',
          balance: openingBalance,
          currency: 'BDT',
          isActive: true,
          ownerId,
          createdAt: now,
          updatedAt: now,
        } as unknown as never);

        if (openingBalance > 0) {
          const eqAcc = await db
            .collection('accounts')
            .findOne({ ownerId, accountType: 'equity' });
          if (eqAcc) {
            await db
              .collection('accounts')
              .updateOne(
                { _id: eqAcc._id },
                { $set: { balance: Number(eqAcc.balance) + openingBalance, updatedAt: now } }
              );
          }
          await db.collection('journal_entries').insertOne({
            _id: cleanId('je'),
            referenceNo: `OPN-${Date.now().toString().slice(-5)}`,
            date: new Date().toISOString().split('T')[0],
            businessId: 'ALL',
            businessName: 'Consolidated HQ',
            transactionType: 'capital',
            category: 'Opening Balance / Capital Deposit',
            description: `Opening balance added to ${name}`,
            debitAccountId: accId,
            debitAccountName: name,
            creditAccountId: eqAcc ? String(eqAcc._id) : 'EQUITY',
            creditAccountName: eqAcc ? String(eqAcc.name) : 'Sponsor Equity',
            amount: openingBalance,
            paymentStatus: 'paid',
            dueAmount: 0,
            counterpartyName: 'Owner / Capital',
            status: 'posted',
            reversedByEntryId: '',
            ownerId,
            createdAt: now,
            updatedAt: now,
          } as unknown as never);
        }

        await writeAuditLog({
          action: 'CREATE_TREASURY_ACCOUNT',
          module: 'Central Accounting',
          businessId: 'ALL',
          details: `Created ${subType.toUpperCase()} account "${name}" with opening balance BDT ${openingBalance}`,
          severity: 'info',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true, result: accId });
      }

      case 'depositToTreasuryAccount': {
        if (!isSuperAdmin && !perms.canPostAccounting) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have permission to deposit funds.' },
            { status: 403 }
          );
        }
        const targetAccountId = cap(payload.targetAccountId, 128);
        const amount = Math.max(0, Number(payload.amount) || 0);
        const sourceType = payload.sourceType === 'income' ? 'income' : 'capital';
        const businessId = cap(payload.businessId || 'ALL', 128);
        const businessName = cap(payload.businessName || 'Consolidated HQ', 120);
        const note = cap(payload.note || '', 300);

        if (!targetAccountId || amount <= 0) {
          return NextResponse.json(
            { ok: false, error: 'Select a valid Cash/Bank account and enter an amount > 0.' },
            { status: 400 }
          );
        }

        const [targetAcc, creditAcc] = await Promise.all([
          db
            .collection('accounts')
            .findOne({ _id: targetAccountId as unknown as never, ownerId }),
          db.collection('accounts').findOne({
            ownerId,
            accountType: sourceType === 'income' ? 'revenue' : 'equity',
          }),
        ]);
        if (!targetAcc) {
          return NextResponse.json({ ok: false, error: 'Target account not found.' }, { status: 404 });
        }

        const refNo = `DEP-${Date.now().toString().slice(-5)}`;
        const depJeId = cleanId('je');
        const depEntryDoc = {
          _id: depJeId,
          referenceNo: refNo,
          date: new Date().toISOString().split('T')[0],
          businessId,
          businessName,
          transactionType: sourceType === 'income' ? 'income' : 'capital',
          category:
            sourceType === 'income' ? 'Cash / Bank Income Deposit' : 'Owner Capital Deposit',
          description:
            note ||
            `${sourceType === 'income' ? 'Direct income' : 'Owner capital'} deposited into ${targetAcc.name}`,
          debitAccountId: String(targetAcc._id),
          debitAccountName: String(targetAcc.name),
          creditAccountId: creditAcc ? String(creditAcc._id) : 'EQUITY',
          creditAccountName: creditAcc ? String(creditAcc.name) : 'Sponsor Equity',
          amount,
          paymentStatus: 'paid',
          dueAmount: 0,
          counterpartyName: sourceType === 'income' ? 'Direct Income' : 'Owner / Sponsor',
          status: 'posted',
          reversedByEntryId: '',
          actorEmail: sessionUser.email,
          actorName: sessionUser.displayName || sessionUser.email,
          actorRole: sessionUser.role,
          actorDesignation: sessionUser.designation || (sessionUser.role === 'super_admin' ? 'Super Admin' : sessionUser.role === 'super_manager' ? 'General Manager' : 'Officer'),
          actorPhoto: sessionUser.photoUrl || '',
          ownerId,
          createdAt: now,
          updatedAt: now,
        };

        const depTasks: Promise<unknown>[] = [
          db
            .collection('accounts')
            .updateOne(
              { _id: targetAcc._id },
              { $inc: { balance: amount }, $set: { updatedAt: now } }
            ),
          db.collection('journal_entries').insertOne(depEntryDoc as unknown as never),
          writeAuditLog({
            db,
            action: 'TREASURY_DEPOSIT',
            module: 'Central Accounting',
            businessId,
            details: `Deposited BDT ${amount} into ${targetAcc.name} (${refNo})`,
            severity: 'info',
            actorEmail,
            ownerId,
          }),
        ];
        if (creditAcc) {
          depTasks.push(
            db
              .collection('accounts')
              .updateOne(
                { _id: creditAcc._id },
                { $inc: { balance: amount }, $set: { updatedAt: now } }
              )
          );
        }
        await Promise.all(depTasks);
        const { _id: _depOmit, ...depRest } = depEntryDoc;
        return NextResponse.json({
          ok: true,
          result: {
            refNo,
            entry: { ...depRest, id: depJeId, createdAt: now.toISOString(), updatedAt: now.toISOString() },
            debitAccountId: String(targetAcc._id),
            creditAccountId: creditAcc ? String(creditAcc._id) : undefined,
            debitDelta: amount,
            creditDelta: creditAcc ? amount : 0,
          },
        });
      }

      case 'resetDemoLedgerToZero': {
        if (!isSuperAdmin) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: Only Super Admin can reset ledger balances.' },
            { status: 403 }
          );
        }
        await db
          .collection('accounts')
          .updateMany({ ownerId }, { $set: { balance: 0, updatedAt: now } });
        await db.collection('journal_entries').deleteMany({ ownerId });
        await writeAuditLog({
          action: 'RESET_LEDGER_TO_ZERO',
          module: 'Central Accounting',
          businessId: 'ALL',
          details:
            'Super Admin reset all Cash, Bank, and Ledger balances to BDT 0 to start fresh with real data.',
          severity: 'critical',
          actorEmail,
          ownerId,
        });
        return NextResponse.json({ ok: true });
      }

      case 'settleStakeholderPayment': {
        if (sessionUser.role === 'employee' && !perms.canPostAccounting) {
          return NextResponse.json(
            { ok: false, error: 'RBAC Denied: You do not have permission to post payments.' },
            { status: 403 }
          );
        }
        const stakeholderId = cap(payload.stakeholderId, 128);
        const walletAccountId = cap(payload.walletAccountId, 128);
        const amount = Math.max(0, Number(payload.amount) || 0);
        const date = cap(payload.date || new Date().toISOString().split('T')[0], 32);
        const note = cap(payload.note || '', 300);

        if (!stakeholderId || !walletAccountId || amount <= 0) {
          return NextResponse.json(
            { ok: false, error: 'Valid person, Cash/Bank account, and amount > 0 are required.' },
            { status: 400 }
          );
        }

        const [stk, walletAcc] = await Promise.all([
          db
            .collection('stakeholders')
            .findOne({ _id: stakeholderId as unknown as never, ownerId }),
          db
            .collection('accounts')
            .findOne({ _id: walletAccountId as unknown as never, ownerId }),
        ]);
        if (!stk) {
          return NextResponse.json({ ok: false, error: 'Stakeholder not found.' }, { status: 404 });
        }
        if (!checkBusinessAccess(String(stk.businessId))) {
          return NextResponse.json({ ok: false, error: 'RBAC Denied' }, { status: 403 });
        }
        if (!walletAcc) {
          return NextResponse.json({ ok: false, error: 'Cash/Bank account not found.' }, { status: 404 });
        }

        const stkType = String(stk.stakeholderType);
        const refNo = `${stkType === 'employee' ? 'PAY' : stkType === 'customer' ? 'COL' : 'SUP'}-${Date.now().toString().slice(-5)}`;

        if (stkType === 'employee') {
          const payAcc =
            (await db.collection('accounts').findOne({ ownerId, subType: 'payroll' })) ||
            (await db.collection('accounts').findOne({ ownerId, accountType: 'expense' }));

          await db
            .collection('accounts')
            .updateOne(
              { _id: walletAcc._id },
              { $set: { balance: Number(walletAcc.balance) - amount, updatedAt: now } }
            );
          if (payAcc) {
            await db
              .collection('accounts')
              .updateOne(
                { _id: payAcc._id },
                { $set: { balance: Number(payAcc.balance) + amount, updatedAt: now } }
              );
          }

          await db.collection('journal_entries').insertOne({
            _id: cleanId('je'),
            referenceNo: refNo,
            date,
            businessId: String(stk.businessId),
            businessName: String(stk.businessName),
            transactionType: 'payroll',
            category: 'Staff Salary Payment (Payroll)',
            description: note || `Salary payment: ${stk.name} (${stk.designationOrCategory})`,
            debitAccountId: payAcc ? String(payAcc._id) : 'PAYROLL',
            debitAccountName: payAcc ? String(payAcc.name) : 'Staff Salaries & Farm Wages',
            creditAccountId: String(walletAcc._id),
            creditAccountName: String(walletAcc.name),
            amount,
            paymentStatus: 'paid',
            dueAmount: 0,
            counterpartyName: String(stk.name),
            status: 'posted',
            reversedByEntryId: '',
            ownerId,
            createdAt: now,
            updatedAt: now,
          } as unknown as never);
        } else if (stkType === 'customer') {
          // Customer pays us -> reduces customer's outstandingBalance & Accounts Receivable, increases Cash/Bank
          const newBal = Math.max(0, Number(stk.outstandingBalance || 0) - amount);
          await db
            .collection('stakeholders')
            .updateOne({ _id: stk._id }, { $set: { outstandingBalance: newBal, updatedAt: now } });

          const arAcc = await db.collection('accounts').findOne({ ownerId, subType: 'receivable' });
          await db
            .collection('accounts')
            .updateOne(
              { _id: walletAcc._id },
              { $set: { balance: Number(walletAcc.balance) + amount, updatedAt: now } }
            );
          if (arAcc) {
            await db
              .collection('accounts')
              .updateOne(
                { _id: arAcc._id },
                { $set: { balance: Math.max(0, Number(arAcc.balance) - amount), updatedAt: now } }
              );
          }

          await db.collection('journal_entries').insertOne({
            _id: cleanId('je'),
            referenceNo: refNo,
            date,
            businessId: String(stk.businessId),
            businessName: String(stk.businessName),
            transactionType: 'adjustment',
            category: 'Customer Due Collection (Accounts Receivable)',
            description: note || `Due collection: ${stk.name} (Remaining Due: BDT ${newBal})`,
            debitAccountId: String(walletAcc._id),
            debitAccountName: String(walletAcc.name),
            creditAccountId: arAcc ? String(arAcc._id) : 'RECEIVABLE',
            creditAccountName: arAcc ? String(arAcc.name) : 'Accounts Receivable',
            amount,
            paymentStatus: 'paid',
            dueAmount: 0,
            counterpartyName: String(stk.name),
            status: 'posted',
            reversedByEntryId: '',
            ownerId,
            createdAt: now,
            updatedAt: now,
          } as unknown as never);
        } else {
          // Supplier: we pay supplier -> reduces supplier's outstandingBalance & Accounts Payable, decreases Cash/Bank
          const newBal = Math.max(0, Number(stk.outstandingBalance || 0) - amount);
          await db
            .collection('stakeholders')
            .updateOne({ _id: stk._id }, { $set: { outstandingBalance: newBal, updatedAt: now } });

          const apAcc = await db.collection('accounts').findOne({ ownerId, subType: 'payable' });
          await db
            .collection('accounts')
            .updateOne(
              { _id: walletAcc._id },
              { $set: { balance: Number(walletAcc.balance) - amount, updatedAt: now } }
            );
          if (apAcc) {
            await db
              .collection('accounts')
              .updateOne(
                { _id: apAcc._id },
                { $set: { balance: Math.max(0, Number(apAcc.balance) - amount), updatedAt: now } }
              );
          }

          await db.collection('journal_entries').insertOne({
            _id: cleanId('je'),
            referenceNo: refNo,
            date,
            businessId: String(stk.businessId),
            businessName: String(stk.businessName),
            transactionType: 'adjustment',
            category: 'Supplier Due Settlement (Accounts Payable)',
            description: note || `Payable settlement: ${stk.name} (Remaining Balance: BDT ${newBal})`,
            debitAccountId: apAcc ? String(apAcc._id) : 'PAYABLE',
            debitAccountName: apAcc ? String(apAcc.name) : 'Accounts Payable',
            creditAccountId: String(walletAcc._id),
            creditAccountName: String(walletAcc.name),
            amount,
            paymentStatus: 'paid',
            dueAmount: 0,
            counterpartyName: String(stk.name),
            status: 'posted',
            reversedByEntryId: '',
            ownerId,
            createdAt: now,
            updatedAt: now,
          } as unknown as never);
        }

        await writeAuditLog({
          action: `STAKEHOLDER_${stkType.toUpperCase()}_PAYMENT`,
          module: 'Stakeholder & HR',
          businessId: String(stk.businessId),
          details: `${stkType === 'customer' ? 'Collected' : 'Paid'} BDT ${amount} for ${stk.name} via ${walletAcc.name} (${refNo})`,
          severity: 'info',
          actorEmail,
          ownerId,
        });

        return NextResponse.json({ ok: true, result: refNo });
      }

      default:
        return NextResponse.json({ ok: false, error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (err) {
    console.error('ERP action error:', err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Server error executing action.' },
      { status: 500 }
    );
  }
}
