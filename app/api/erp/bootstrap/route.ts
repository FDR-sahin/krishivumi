import { NextResponse } from 'next/server';
import { getDb } from '@/lib/mongodb';
import { getSessionUser, parseUserPermissions } from '@/lib/auth';
import {
  formatToEnglishBusiness,
  formatToEnglishCategory,
  formatToEnglishDescription,
  formatToEnglishAccount,
  formatToEnglishParty,
  formatToEnglishDesignation,
} from '@/lib/erp-types';

export const dynamic = 'force-dynamic';

function serializeDocs(docs: Record<string, unknown>[]) {
  return docs.map((d) => {
    const { _id, ...rest } = d;
    const out: Record<string, unknown> = { id: String(_id) };
    for (const [k, v] of Object.entries(rest)) {
      if (k === 'passwordHash') continue;
      if (v instanceof Date) {
        out[k] = v.toISOString();
      } else {
        out[k] = v;
      }
    }
    return out;
  });
}

export async function GET() {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const db = await getDb();
    const ownerFilter = { ownerId: sessionUser.ownerId };

    const isTenantAccount = sessionUser.accountScope === 'tenant';
    const [
      businesses,
      accounts,
      journalEntries,
      inventoryItems,
      stockMovements,
      stakeholders,
      poultryBatches,
      livestockRecords,
      fishCycles,
      transportOps,
      notifications,
      auditLogs,
      erpUsers,
      tenantDoc,
    ] = await Promise.all([
      db.collection('businesses').find(ownerFilter).toArray(),
      db.collection('accounts').find(ownerFilter).toArray(),
      db.collection('journal_entries').find(ownerFilter).sort({ createdAt: -1 }).toArray(),
      db.collection('inventory').find(ownerFilter).toArray(),
      db.collection('stock_movements').find(ownerFilter).sort({ createdAt: -1 }).toArray(),
      db.collection('stakeholders').find(ownerFilter).toArray(),
      db.collection('poultry_batches').find(ownerFilter).toArray(),
      db.collection('livestock_records').find(ownerFilter).toArray(),
      db.collection('fish_cycles').find(ownerFilter).toArray(),
      db.collection('transport_ops').find(ownerFilter).toArray(),
      db.collection('notifications').find(ownerFilter).sort({ createdAt: -1 }).limit(100).toArray(),
      db.collection('audit_logs').find(ownerFilter).sort({ createdAt: -1 }).limit(200).toArray(),
      db.collection('users').find({ $or: [ownerFilter, { email: sessionUser.email }] }).toArray(),
      isTenantAccount
        ? db.collection('tenants').findOne({ _id: sessionUser.ownerId as unknown as never })
        : Promise.resolve(null),
    ]);

    const isSuperAdmin = sessionUser.role === 'super_admin';
    const hasSuperAdmin = isSuperAdmin || Boolean((erpUsers as any[]).some((u) => u.role === 'super_admin'));
    const assignedIds =
      sessionUser.assignedBusinesses === 'ALL'
        ? null
        : sessionUser.assignedBusinesses
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

    const filterByBiz = (docs: Record<string, unknown>[], allowAllTag = false) => {
      const serialized = serializeDocs(docs);
      if (isSuperAdmin || !assignedIds) return serialized;
      return serialized.filter((item) => {
        const bid = String(item.businessId || item.id || '');
        if (allowAllTag && bid === 'ALL') return true;
        return assignedIds.includes(bid);
      });
    };

    const perms = parseUserPermissions(sessionUser.permissionsJson);
    const canManageUsers = isSuperAdmin || Boolean(perms.canManageUsers);

    const subscribedModulesSet =
      tenantDoc && Array.isArray(tenantDoc.subscribedModules)
        ? new Set((tenantDoc.subscribedModules as string[]).map((m) => String(m)))
        : null;

    const rawFilteredBusinesses = serializeDocs(businesses as Record<string, unknown>[]).filter(
      (b) => {
        if (b.status === 'inactive') return false;
        if (subscribedModulesSet) {
          const tpl = String(b.templateType || '');
          if (['transport', 'poultry', 'cattle', 'goat', 'fish'].includes(tpl) && !subscribedModulesSet.has(tpl)) {
            return false;
          }
        }
        return isSuperAdmin || !assignedIds || assignedIds.includes(String(b.id));
      }
    );

    // Deduplicate businesses by code or templateType (ensures Truck & Transport never appears twice)
    const seenBizKeys = new Set<string>();
    const filteredBusinesses: Record<string, unknown>[] = [];
    for (const b of rawFilteredBusinesses) {
      const isTransport =
        b.templateType === 'transport' ||
        String(b.name || '').toLowerCase().includes('transport') ||
        String(b.nameBn || '').includes('ট্রাক') ||
        String(b.code || '').toUpperCase().startsWith('BIZ-TRAN');

      const key = isTransport
        ? 'SINGLE_TRANSPORT_BUSINESS_KEY'
        : String(b.code || b.templateType || b.name || b.id).trim().toUpperCase();

      if (seenBizKeys.has(key) || String(b.code || '').toUpperCase() === 'BIZ-TRAN-06') {
        continue;
      }
      seenBizKeys.add(key);
      filteredBusinesses.push(b);
    }

    const visibleUsers = canManageUsers
      ? serializeDocs(erpUsers as Record<string, unknown>[])
      : serializeDocs(erpUsers as Record<string, unknown>[]).filter(
          (u) => String(u.id) === sessionUser.id
        );

    const sanitizedBusinesses = filteredBusinesses.map((b) => ({
      ...b,
      name: formatToEnglishBusiness(String(b.name || ''), String(b.id || b._id || '')),
      nameBn: formatToEnglishBusiness(String(b.name || ''), String(b.id || b._id || '')),
    }));

    const sanitizedAccounts = serializeDocs(accounts as Record<string, unknown>[]).map((a) => ({
      ...a,
      name: formatToEnglishAccount(String(a.name || ''), String(a.code || '')),
    }));

    const sanitizedStakeholders = filterByBiz(stakeholders as Record<string, unknown>[]).map((s) => ({
      ...s,
      businessName: formatToEnglishBusiness(String(s.businessName || ''), String(s.businessId || '')),
      designationOrCategory: formatToEnglishDesignation(String(s.designationOrCategory || '')),
    }));

    const sanitizedJournalEntries = filterByBiz(journalEntries as Record<string, unknown>[], true).map((j) => ({
      ...j,
      businessName: formatToEnglishBusiness(String(j.businessName || ''), String(j.businessId || '')),
      category: formatToEnglishCategory(String(j.category || '')),
      description: formatToEnglishDescription(String(j.description || ''), String(j.category || '')),
      counterpartyName: formatToEnglishParty(String(j.counterpartyName || '')),
      debitAccountName: formatToEnglishAccount(String(j.debitAccountName || '')),
      creditAccountName: formatToEnglishAccount(String(j.creditAccountName || '')),
      actorDesignation: formatToEnglishDesignation(String(j.actorDesignation || '')),
    }));

    const sanitizedUsers = visibleUsers.map((u) => ({
      ...u,
      designation: formatToEnglishDesignation(String(u.designation || '')),
    }));

    const serializedTransportOps = filterByBiz(transportOps as Record<string, unknown>[]);
    const serializedPoultry = filterByBiz(poultryBatches as Record<string, unknown>[]);
    const serializedLivestock = filterByBiz(livestockRecords as Record<string, unknown>[]);
    const serializedFish = filterByBiz(fishCycles as Record<string, unknown>[]);

    const subscriptionView = tenantDoc
      ? {
          id: String(tenantDoc._id),
          tenantId: String(tenantDoc._id),
          companyName: String(tenantDoc.companyName || ''),
          ownerName: String(tenantDoc.ownerName || ''),
          ownerEmail: String(tenantDoc.ownerEmail || sessionUser.email),
          contactPhone: String(tenantDoc.contactPhone || ''),
          location: String(tenantDoc.location || ''),
          status: String(tenantDoc.status || 'active'),
          billingCycle: String(tenantDoc.billingCycle || 'monthly'),
          subscribedModules: Array.isArray(tenantDoc.subscribedModules) ? tenantDoc.subscribedModules : ['transport'],
          maxTrucks: Number(tenantDoc.maxTrucks ?? 0),
          maxBatches: Number(tenantDoc.maxBatches ?? (Array.isArray(tenantDoc.subscribedModules) && tenantDoc.subscribedModules.includes('poultry') ? 2 : 0)),
          maxUsers: Number(tenantDoc.maxUsers ?? -1),
          pricePerTruck: Number(tenantDoc.pricePerTruck ?? 0),
          farmModuleFee: Number(tenantDoc.farmModuleFee ?? 0),
          discountAmount: Number(tenantDoc.discountAmount ?? 0),
          monthlyFee: Number(tenantDoc.monthlyFee ?? 0),
          paymentStatus: String(tenantDoc.paymentStatus || 'paid'),
          expiryDate: String(tenantDoc.expiryDate || ''),
          lastPaymentDate: tenantDoc.lastPaymentDate ? String(tenantDoc.lastPaymentDate) : undefined,
          lastPaymentAmount: tenantDoc.lastPaymentAmount !== undefined ? Number(tenantDoc.lastPaymentAmount) : undefined,
          usage: {
            trucksCount: (transportOps as Record<string, unknown>[]).filter((t) => t.recordType === 'vehicle').length,
            tripsCount: (transportOps as Record<string, unknown>[]).filter((t) => t.recordType === 'trip' || (!t.recordType && t.origin)).length,
            usersCount: (erpUsers as Record<string, unknown>[]).length,
            businessesCount: sanitizedBusinesses.length,
            poultryCount: (poultryBatches as Record<string, unknown>[]).length,
            cattleCount: (livestockRecords as Record<string, unknown>[]).filter((l) => l.animalType !== 'goat').length,
            goatCount: (livestockRecords as Record<string, unknown>[]).filter((l) => l.animalType === 'goat').length,
            fishCount: (fishCycles as Record<string, unknown>[]).length,
          },
        }
      : null;

    return NextResponse.json({
      ok: true,
      hasSuperAdmin,
      user: sessionUser,
      subscription: subscriptionView,
      data: {
        businesses: sanitizedBusinesses,
        accounts: sanitizedAccounts,
        journalEntries: sanitizedJournalEntries,
        inventoryItems: filterByBiz(inventoryItems as Record<string, unknown>[]),
        stockMovements: filterByBiz(stockMovements as Record<string, unknown>[]),
        stakeholders: sanitizedStakeholders,
        poultryBatches: serializedPoultry,
        livestockRecords: serializedLivestock,
        fishCycles: serializedFish,
        transportOps: serializedTransportOps,
        notifications: filterByBiz(notifications as Record<string, unknown>[], true),
        auditLogs: isSuperAdmin
          ? serializeDocs(auditLogs as Record<string, unknown>[])
          : filterByBiz(auditLogs as Record<string, unknown>[], true),
        erpUsers: sanitizedUsers,
      },
    });
  } catch (err) {
    console.error('ERP bootstrap error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to load ERP data from MongoDB.' },
      { status: 500 }
    );
  }
}
