import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getDb } from '@/lib/mongodb';
import { getSessionUserWithTenant, isPlatformOwnerSession } from '@/lib/auth';
import { provisionTenantWorkspace } from '@/lib/erp-seed';
import { BusinessTemplateType, TenantPaymentRecord } from '@/lib/erp-types';

export const dynamic = 'force-dynamic';

const VALID_BUSINESS_MODULES: BusinessTemplateType[] = [
  'transport',
  'poultry',
  'cattle',
  'goat',
  'fish',
];

function cap(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function buildTenantAdminPermissions(subscribedModules: string[]): string {
  return JSON.stringify({
    canView: true,
    canCreate: true,
    canEdit: true,
    canDeleteRecords: true,
    canApprove: true,
    canExportPrint: true,
    canCreateBusiness: true,
    canManageUsers: true,
    canViewConsolidatedProfit: true,
    canPostAccounting: true,
    canReverseTransactions: true,
    canManageInventory: true,
    allowedModules: [
      'dashboard',
      ...subscribedModules,
      'accounting',
      'inventory',
      'stakeholders',
      'reports',
      'rbac',
    ],
  });
}

function computeMonthlyFee(params: {
  subscribedModules: string[];
  maxTrucks: number;
  pricePerTruck: number;
  farmModuleFee: number;
  discountAmount: number;
  customFee?: number;
}): number {
  if (typeof params.customFee === 'number' && params.customFee >= 0) {
    return Math.round(params.customFee);
  }
  const hasTransport = params.subscribedModules.includes('transport');
  const truckPart = hasTransport && params.maxTrucks > 0
    ? params.maxTrucks * Math.max(0, params.pricePerTruck)
    : 0;
  const total = truckPart + Math.max(0, params.farmModuleFee) - Math.max(0, params.discountAmount);
  return Math.max(0, Math.round(total));
}

export async function GET() {
  try {
    const authCtx = await getSessionUserWithTenant({ skipPhoto: true });
    const sessionUser = authCtx?.user || null;
    if (!isPlatformOwnerSession(sessionUser)) {
      return NextResponse.json(
        { ok: false, error: 'Forbidden: Only Platform Master Admin can access SaaS Control.' },
        { status: 403 }
      );
    }

    const db = await getDb();
    const tenantDocs = await db
      .collection('tenants')
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    const tenantIds = tenantDocs.map((t) => String(t._id));

    if (tenantIds.length === 0) {
      return NextResponse.json({ ok: true, tenants: [] });
    }

    // Aggregate usage metrics across collections for all tenants efficiently
    const [
      truckAgg,
      tripAgg,
      userAgg,
      bizAgg,
      poultryAgg,
      cattleAgg,
      goatAgg,
      fishAgg,
      ownerUsers,
    ] = await Promise.all([
      db
        .collection('transport_ops')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds }, recordType: 'vehicle' } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('transport_ops')
        .aggregate([
          {
            $match: {
              ownerId: { $in: tenantIds },
              $or: [{ recordType: 'trip' }, { recordType: { $exists: false } }],
            },
          },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('users')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('businesses')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds }, status: { $ne: 'archived' } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('poultry_batches')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('livestock_records')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds }, animalType: { $ne: 'goat' } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('livestock_records')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds }, animalType: 'goat' } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('fish_cycles')
        .aggregate([
          { $match: { ownerId: { $in: tenantIds } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection('users')
        .find({ ownerId: { $in: tenantIds }, role: 'super_admin' })
        .project({ ownerId: 1, email: 1, displayName: 1, lastLoginAt: 1, status: 1 })
        .toArray(),
    ]);

    const toMap = (rows: Record<string, unknown>[]) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(String(r._id), Number(r.count || 0));
      return m;
    };

    const truckMap = toMap(truckAgg);
    const tripMap = toMap(tripAgg);
    const userMap = toMap(userAgg);
    const bizMap = toMap(bizAgg);
    const poultryMap = toMap(poultryAgg);
    const cattleMap = toMap(cattleAgg);
    const goatMap = toMap(goatAgg);
    const fishMap = toMap(fishAgg);
    const ownerUserMap = new Map<string, Record<string, unknown>>();
    for (const u of ownerUsers) {
      ownerUserMap.set(String(u.ownerId), u);
    }

    const tenants = tenantDocs.map((t) => {
      const tid = String(t._id);
      const ownerU = ownerUserMap.get(tid);
      return {
        id: tid,
        tenantId: tid,
        companyName: String(t.companyName || ''),
        ownerName: String(t.ownerName || ownerU?.displayName || ''),
        ownerEmail: String(ownerU?.email || t.ownerEmail || ''),
        ownerUserId: String(t.ownerUserId || ownerU?._id || ''),
        contactPhone: String(t.contactPhone || ''),
        location: String(t.location || ''),
        status: String(t.status || 'active'),
        billingCycle: String(t.billingCycle || 'monthly'),
        subscribedModules: Array.isArray(t.subscribedModules) ? t.subscribedModules : ['transport'],
        maxTrucks: Number(t.maxTrucks ?? 0),
        maxBatches: Number(t.maxBatches ?? (Array.isArray(t.subscribedModules) && t.subscribedModules.includes('poultry') ? 2 : 0)),
        maxUsers: Number(t.maxUsers ?? -1),
        pricePerTruck: Number(t.pricePerTruck ?? 0),
        farmModuleFee: Number(t.farmModuleFee ?? 0),
        discountAmount: Number(t.discountAmount ?? 0),
        monthlyFee: Number(t.monthlyFee ?? 0),
        paymentStatus: String(t.paymentStatus || 'paid'),
        expiryDate: String(t.expiryDate || ''),
        lastPaymentDate: t.lastPaymentDate ? String(t.lastPaymentDate) : undefined,
        lastPaymentAmount: t.lastPaymentAmount !== undefined ? Number(t.lastPaymentAmount) : undefined,
        notes: t.notes ? String(t.notes) : '',
        paymentHistory: Array.isArray(t.paymentHistory) ? t.paymentHistory : [],
        lastLoginAt: ownerU?.lastLoginAt ? String(ownerU.lastLoginAt) : '',
        createdAt: t.createdAt instanceof Date ? t.createdAt.toISOString() : String(t.createdAt || ''),
        updatedAt: t.updatedAt instanceof Date ? t.updatedAt.toISOString() : String(t.updatedAt || ''),
        usage: {
          trucksCount: truckMap.get(tid) || 0,
          tripsCount: tripMap.get(tid) || 0,
          usersCount: userMap.get(tid) || 0,
          businessesCount: bizMap.get(tid) || 0,
          poultryCount: poultryMap.get(tid) || 0,
          cattleCount: cattleMap.get(tid) || 0,
          goatCount: goatMap.get(tid) || 0,
          fishCount: fishMap.get(tid) || 0,
        },
      };
    });

    return NextResponse.json({ ok: true, tenants });
  } catch (err) {
    console.error('SaaS GET tenants error:', err);
    return NextResponse.json({ ok: false, error: 'Failed to load client subscriptions.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authCtx = await getSessionUserWithTenant({ skipPhoto: true });
    const sessionUser = authCtx?.user || null;
    if (!isPlatformOwnerSession(sessionUser)) {
      return NextResponse.json(
        { ok: false, error: 'Forbidden: Only Platform Master Admin can manage subscriptions.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { action, payload = {} } = body as { action: string; payload: Record<string, unknown> };
    const db = await getDb();
    const now = new Date();

    switch (action) {
      case 'createTenant': {
        const companyName = cap(payload.companyName, 140);
        const ownerName = cap(payload.ownerName, 120);
        const ownerEmail = cap(payload.ownerEmail, 160).toLowerCase();
        const password = String(payload.password || '').trim();
        const contactPhone = cap(payload.contactPhone, 40);
        const location = cap(payload.location || 'Bangladesh', 140);
        const billingCycle = payload.billingCycle === 'yearly' ? 'yearly' : 'monthly';
        const rawModules = Array.isArray(payload.subscribedModules) ? payload.subscribedModules : ['transport'];
        const subscribedModules = rawModules.filter((m): m is BusinessTemplateType =>
          VALID_BUSINESS_MODULES.includes(m as BusinessTemplateType)
        );
        if (subscribedModules.length === 0) {
          return NextResponse.json({ ok: false, error: 'Select at least one business module.' }, { status: 400 });
        }
        if (!companyName || !ownerName || !ownerEmail || !ownerEmail.includes('@')) {
          return NextResponse.json(
            { ok: false, error: 'Company name, owner name, and valid login email are required.' },
            { status: 400 }
          );
        }
        if (password.length < 6) {
          return NextResponse.json(
            { ok: false, error: 'Initial password must be at least 6 characters long.' },
            { status: 400 }
          );
        }

        const existingEmail = await db.collection('users').findOne({ email: ownerEmail });
        if (existingEmail) {
          return NextResponse.json(
            { ok: false, error: `A user account with email "${ownerEmail}" already exists.` },
            { status: 409 }
          );
        }

        const maxTrucks = subscribedModules.includes('transport') ? Number(payload.maxTrucks ?? 5) : 0;
        const maxBatches = subscribedModules.includes('poultry') ? Number(payload.maxBatches ?? 2) : 0;
        const maxUsers = Number(payload.maxUsers ?? -1);
        const pricePerTruck = Number(payload.pricePerTruck ?? 500);
        const farmModuleFee = Number(payload.farmModuleFee ?? 0);
        const discountAmount = Number(payload.discountAmount ?? 0);
        const customFee = payload.monthlyFee !== undefined ? Number(payload.monthlyFee) : undefined;
        const monthlyFee = computeMonthlyFee({
          subscribedModules,
          maxTrucks,
          pricePerTruck,
          farmModuleFee,
          discountAmount,
          customFee,
        });

        const defaultExpiry = new Date(now);
        defaultExpiry.setMonth(defaultExpiry.getMonth() + (billingCycle === 'yearly' ? 12 : 1));
        const expiryDate = cap(payload.expiryDate, 20) || defaultExpiry.toISOString().slice(0, 10);
        const paymentStatus = (['paid', 'due', 'partial'].includes(String(payload.paymentStatus))
          ? String(payload.paymentStatus)
          : 'paid') as 'paid' | 'due' | 'partial';

        const tenantId = `tnt-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 5)}`;
        const userId = `usr-ta-${crypto.randomUUID().slice(0, 8)}`;
        const passwordHash = await bcrypt.hash(password, 10);

        const initialPayments: TenantPaymentRecord[] =
          paymentStatus === 'paid' && monthlyFee > 0
            ? [
                {
                  id: `pay-${Date.now()}`,
                  date: now.toISOString().slice(0, 10),
                  amount: billingCycle === 'yearly' ? monthlyFee * 12 : monthlyFee,
                  method: cap(payload.paymentMethod || 'Cash / bKash / Bank', 60),
                  note: 'Initial subscription activation',
                  recordedBy: sessionUser!.email,
                },
              ]
            : [];

        // Note: dropIndex('role_1') already runs once in ensureIndexes; avoid repeating on every tenant creation.
        const tenantDoc = {
          _id: tenantId,
          tenantId,
          companyName,
          ownerName,
          ownerEmail,
          ownerUserId: userId,
          contactPhone,
          location,
          status: (payload.status === 'trial' ? 'trial' : 'active') as 'active' | 'trial',
          billingCycle,
          subscribedModules,
          maxTrucks,
          maxBatches,
          maxUsers,
          pricePerTruck,
          farmModuleFee,
          discountAmount,
          monthlyFee,
          paymentStatus,
          expiryDate,
          lastPaymentDate: paymentStatus === 'paid' ? now.toISOString().slice(0, 10) : '',
          lastPaymentAmount: paymentStatus === 'paid' ? monthlyFee : 0,
          notes: cap(payload.notes || '', 500),
          paymentHistory: initialPayments,
          createdBy: sessionUser!.email,
          createdAt: now,
          updatedAt: now,
        };

        const userDoc = {
          _id: userId,
          uid: userId,
          ownerId: tenantId,
          email: ownerEmail,
          displayName: ownerName,
          passwordHash,
          role: 'super_admin' as const,
          accountScope: 'tenant' as const,
          assignedBusinesses: 'ALL',
          permissionsJson: buildTenantAdminPermissions(subscribedModules),
          status: 'active' as const,
          mfaEnabled: false,
          phone: contactPhone,
          designation: 'Managing Director / Owner',
          address: location,
          appointedBy: sessionUser!.displayName || sessionUser!.email,
          appointedByRole: 'super_admin',
          lastLoginAt: '',
          createdAt: now,
          updatedAt: now,
        };

        // Parallelize user creation, tenant record insertion, and workspace seeding with rollback on error
        try {
          await Promise.all([
            db.collection('users').insertOne(userDoc as unknown as never),
            db.collection('tenants').insertOne(tenantDoc as unknown as never),
            provisionTenantWorkspace({
              ownerId: tenantId,
              companyName,
              ownerName,
              actorEmail: ownerEmail,
              contactPhone,
              location,
              subscribedModules,
            }),
          ]);
        } catch (provErr) {
          await Promise.all([
            db.collection('users').deleteOne({ _id: userId as unknown as never }),
            db.collection('tenants').deleteOne({ _id: tenantId as unknown as never }),
            db.collection('businesses').deleteMany({ ownerId: tenantId }),
            db.collection('accounts').deleteMany({ ownerId: tenantId }),
          ]).catch(() => {});
          throw provErr;
        }

        return NextResponse.json({
          ok: true,
          tenantId,
          userId,
          tenant: {
            ...tenantDoc,
            id: tenantId,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
            lastLoginAt: '',
            usage: {
              trucksCount: 0,
              tripsCount: 0,
              usersCount: 1,
              businessesCount: subscribedModules.length,
              poultryCount: 0,
              cattleCount: 0,
              goatCount: 0,
              fishCount: 0,
            },
          },
        });
      }

      case 'updateTenantPlan': {
        const tenantId = cap(payload.tenantId, 128);
        const existing = await db.collection('tenants').findOne({ _id: tenantId as unknown as never });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Client subscription not found.' }, { status: 404 });
        }

        const rawModules = Array.isArray(payload.subscribedModules)
          ? payload.subscribedModules
          : (existing.subscribedModules as string[]) || ['transport'];
        const subscribedModules = rawModules.filter((m): m is BusinessTemplateType =>
          VALID_BUSINESS_MODULES.includes(m as BusinessTemplateType)
        );
        if (subscribedModules.length === 0) {
          return NextResponse.json({ ok: false, error: 'At least one module must remain enabled.' }, { status: 400 });
        }

        const maxTrucks = subscribedModules.includes('transport')
          ? Number(payload.maxTrucks ?? existing.maxTrucks ?? 5)
          : 0;
        const maxBatches = subscribedModules.includes('poultry')
          ? Number(payload.maxBatches ?? existing.maxBatches ?? 2)
          : 0;
        const maxUsers = Number(payload.maxUsers ?? existing.maxUsers ?? -1);
        const pricePerTruck = Number(payload.pricePerTruck ?? existing.pricePerTruck ?? 500);
        const farmModuleFee = Number(payload.farmModuleFee ?? existing.farmModuleFee ?? 0);
        const discountAmount = Number(payload.discountAmount ?? existing.discountAmount ?? 0);
        const customFee = payload.monthlyFee !== undefined ? Number(payload.monthlyFee) : undefined;
        const monthlyFee = computeMonthlyFee({
          subscribedModules,
          maxTrucks,
          pricePerTruck,
          farmModuleFee,
          discountAmount,
          customFee,
        });

        const nextStatus = (['active', 'suspended', 'expired', 'trial'].includes(String(payload.status))
          ? String(payload.status)
          : String(existing.status || 'active')) as 'active' | 'suspended' | 'expired' | 'trial';

        const updates: Record<string, unknown> = {
          companyName: cap(payload.companyName ?? existing.companyName, 140),
          ownerName: cap(payload.ownerName ?? existing.ownerName, 120),
          contactPhone: cap(payload.contactPhone ?? existing.contactPhone, 40),
          location: cap(payload.location ?? existing.location, 140),
          status: nextStatus,
          billingCycle: payload.billingCycle === 'yearly' ? 'yearly' : (payload.billingCycle === 'monthly' ? 'monthly' : existing.billingCycle || 'monthly'),
          subscribedModules,
          maxTrucks,
          maxBatches,
          maxUsers,
          pricePerTruck,
          farmModuleFee,
          discountAmount,
          monthlyFee,
          paymentStatus: payload.paymentStatus ?? existing.paymentStatus ?? 'paid',
          expiryDate: cap(payload.expiryDate ?? existing.expiryDate, 20),
          notes: cap(payload.notes ?? existing.notes ?? '', 500),
          updatedAt: now,
        };

        await db.collection('tenants').updateOne(
          { _id: tenantId as unknown as never },
          { $set: updates }
        );

        // Provision any newly added business module workspaces automatically
        await provisionTenantWorkspace({
          ownerId: tenantId,
          companyName: String(updates.companyName),
          ownerName: String(updates.ownerName),
          actorEmail: String(existing.ownerEmail || sessionUser!.email),
          contactPhone: String(updates.contactPhone),
          location: String(updates.location),
          subscribedModules,
        });

        // Update existing business units active/inactive based on subscribedModules (non-destructive)
        await db.collection('businesses').updateMany(
          { ownerId: tenantId, templateType: { $in: VALID_BUSINESS_MODULES } },
          [
            {
              $set: {
                status: {
                  $cond: [{ $in: ['$templateType', subscribedModules] }, 'active', 'inactive'],
                },
                updatedAt: now,
              },
            },
          ] as unknown as never
        ).catch(async () => {
          // Fallback for Mongo versions/configurations without pipeline updates
          const bizDocs = await db.collection('businesses').find({ ownerId: tenantId }).toArray();
          for (const b of bizDocs) {
            if (VALID_BUSINESS_MODULES.includes(b.templateType as BusinessTemplateType)) {
              const shouldActive = subscribedModules.includes(b.templateType as BusinessTemplateType);
              await db.collection('businesses').updateOne(
                { _id: b._id },
                { $set: { status: shouldActive ? 'active' : 'inactive', updatedAt: now } }
              );
            }
          }
        });

        // Sync permissionsJson on tenant admin
        await db.collection('users').updateOne(
          { ownerId: tenantId, role: 'super_admin' },
          {
            $set: {
              displayName: String(updates.ownerName),
              permissionsJson: buildTenantAdminPermissions(subscribedModules),
              updatedAt: now,
            },
          }
        );

        return NextResponse.json({ ok: true });
      }

      case 'recordPayment': {
        const tenantId = cap(payload.tenantId, 128);
        const amount = Number(payload.amount || 0);
        const extendMonths = Number(payload.extendMonths ?? 1);
        const method = cap(payload.method || 'bKash / Bank Transfer', 60);
        const note = cap(payload.note || 'Monthly subscription renewal', 200);
        const newExpiryDate = cap(payload.newExpiryDate, 20);

        const existing = await db.collection('tenants').findOne({ _id: tenantId as unknown as never });
        if (!existing) {
          return NextResponse.json({ ok: false, error: 'Client not found.' }, { status: 404 });
        }
        if (amount <= 0) {
          return NextResponse.json({ ok: false, error: 'Payment amount must be greater than 0.' }, { status: 400 });
        }

        let computedExpiry = newExpiryDate;
        if (!computedExpiry) {
          const baseDateStr = String(existing.expiryDate || '');
          const todayStr = now.toISOString().slice(0, 10);
          const base = baseDateStr && baseDateStr > todayStr ? new Date(baseDateStr) : new Date(now);
          base.setMonth(base.getMonth() + Math.max(0, extendMonths));
          computedExpiry = base.toISOString().slice(0, 10);
        }

        const payRec: TenantPaymentRecord = {
          id: `pay-${Date.now()}`,
          date: now.toISOString().slice(0, 10),
          amount,
          method,
          note,
          recordedBy: sessionUser!.email,
        };

        await db.collection('tenants').updateOne(
          { _id: tenantId as unknown as never },
          {
            $set: {
              paymentStatus: 'paid',
              status: 'active',
              expiryDate: computedExpiry,
              lastPaymentDate: payRec.date,
              lastPaymentAmount: amount,
              updatedAt: now,
            },
            $push: { paymentHistory: payRec } as unknown as never,
          }
        );

        return NextResponse.json({ ok: true, expiryDate: computedExpiry });
      }

      case 'resetTenantCredentials': {
        const tenantId = cap(payload.tenantId, 128);
        const newEmail = payload.newEmail ? cap(payload.newEmail, 160).toLowerCase() : '';
        const newPassword = payload.newPassword ? String(payload.newPassword).trim() : '';

        const existingTenant = await db.collection('tenants').findOne({ _id: tenantId as unknown as never });
        if (!existingTenant) {
          return NextResponse.json({ ok: false, error: 'Client not found.' }, { status: 404 });
        }

        await db.collection('users').dropIndex('role_1').catch(() => {});

        const ownerUser = await db.collection('users').findOne({ ownerId: tenantId, role: 'super_admin' });
        if (!ownerUser) {
          // Repair missing owner user + workspace if prior creation failed halfway
          const targetEmail = newEmail || String(existingTenant.ownerEmail || '').trim().toLowerCase();
          if (!targetEmail || !targetEmail.includes('@')) {
            return NextResponse.json({ ok: false, error: 'Valid login email is required.' }, { status: 400 });
          }
          if (!newPassword || newPassword.length < 6) {
            return NextResponse.json(
              { ok: false, error: 'Client login account needs a new password (min 6 chars) to complete activation.' },
              { status: 400 }
            );
          }
          const collision = await db.collection('users').findOne({ email: targetEmail });
          if (collision) {
            return NextResponse.json(
              { ok: false, error: `Email "${targetEmail}" is already in use by another account.` },
              { status: 409 }
            );
          }
          const repairedUserId = `usr-ta-${crypto.randomUUID().slice(0, 8)}`;
          const passwordHash = await bcrypt.hash(newPassword, 10);
          const modules = Array.isArray(existingTenant.subscribedModules)
            ? (existingTenant.subscribedModules as string[])
            : ['transport'];

          await db.collection('users').insertOne({
            _id: repairedUserId,
            uid: repairedUserId,
            ownerId: tenantId,
            email: targetEmail,
            displayName: String(existingTenant.ownerName || 'Client Owner'),
            passwordHash,
            role: 'super_admin' as const,
            accountScope: 'tenant' as const,
            assignedBusinesses: 'ALL',
            permissionsJson: buildTenantAdminPermissions(modules),
            status: 'active' as const,
            mfaEnabled: false,
            phone: String(existingTenant.contactPhone || ''),
            designation: 'Managing Director / Owner',
            address: String(existingTenant.location || 'Bangladesh'),
            appointedBy: sessionUser!.displayName || sessionUser!.email,
            appointedByRole: 'super_admin',
            lastLoginAt: '',
            createdAt: now,
            updatedAt: now,
          } as unknown as never);

          await db.collection('tenants').updateOne(
            { _id: tenantId as unknown as never },
            { $set: { ownerEmail: targetEmail, ownerUserId: repairedUserId, updatedAt: now } }
          );

          await provisionTenantWorkspace({
            ownerId: tenantId,
            companyName: String(existingTenant.companyName || 'Client Business'),
            ownerName: String(existingTenant.ownerName || 'Client Owner'),
            actorEmail: targetEmail,
            contactPhone: String(existingTenant.contactPhone || ''),
            location: String(existingTenant.location || 'Bangladesh'),
            subscribedModules: modules,
          });

          return NextResponse.json({ ok: true, repaired: true });
        }

        const userSet: Record<string, unknown> = { updatedAt: now };
        const tenantSet: Record<string, unknown> = { updatedAt: now };

        if (newEmail && newEmail !== String(ownerUser.email).toLowerCase()) {
          if (!newEmail.includes('@')) {
            return NextResponse.json({ ok: false, error: 'Enter a valid email address.' }, { status: 400 });
          }
          const collision = await db.collection('users').findOne({ email: newEmail });
          if (collision && String(collision._id) !== String(ownerUser._id)) {
            return NextResponse.json(
              { ok: false, error: `Email "${newEmail}" is already in use by another account.` },
              { status: 409 }
            );
          }
          userSet.email = newEmail;
          tenantSet.ownerEmail = newEmail;
        }

        if (newPassword) {
          if (newPassword.length < 6) {
            return NextResponse.json({ ok: false, error: 'Password must be at least 6 characters.' }, { status: 400 });
          }
          userSet.passwordHash = await bcrypt.hash(newPassword, 10);
        }

        await Promise.all([
          db.collection('users').updateOne({ _id: ownerUser._id }, { $set: userSet }),
          db.collection('tenants').updateOne({ _id: tenantId as unknown as never }, { $set: tenantSet }),
        ]);

        return NextResponse.json({ ok: true });
      }

      case 'deleteTenant': {
        const tenantId = cap(payload.tenantId, 128);
        if (!tenantId || tenantId === sessionUser!.ownerId) {
          return NextResponse.json({ ok: false, error: 'Cannot delete platform owner workspace.' }, { status: 400 });
        }

        const collections = [
          'users',
          'businesses',
          'accounts',
          'journal_entries',
          'inventory',
          'stock_movements',
          'stakeholders',
          'poultry_batches',
          'livestock_records',
          'fish_cycles',
          'transport_ops',
          'notifications',
          'audit_logs',
        ];

        await Promise.all([
          db.collection('tenants').deleteOne({ _id: tenantId as unknown as never }),
          ...collections.map((c) => db.collection(c).deleteMany({ ownerId: tenantId })),
        ]);

        return NextResponse.json({ ok: true });
      }

      default:
        return NextResponse.json({ ok: false, error: `Unknown SaaS action: ${action}` }, { status: 400 });
    }
  } catch (err) {
    console.error('SaaS POST tenants error:', err);
    return NextResponse.json({ ok: false, error: 'Failed to process SaaS subscription action.' }, { status: 500 });
  }
}
