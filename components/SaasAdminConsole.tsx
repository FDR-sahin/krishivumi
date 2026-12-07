'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Building2,
  Truck,
  Users,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  PauseCircle,
  PlayCircle,
  KeyRound,
  CreditCard,
  Edit3,
  Trash2,
  Copy,
  Check,
  X,
  RefreshCw,
  ShieldAlert,
  Calendar,
  Bird,
  Beef,
  Fish,
  ShieldCheck,
  Sliders,
  DollarSign,
  Loader2,
} from 'lucide-react';
import { BusinessTemplateType, TenantSubscription, formatBDT } from '@/lib/erp-types';
import { triggerGlobalToast, triggerConfirmDelete } from './GlobalToastAndConfirmModal';

const MODULE_OPTIONS: {
  id: BusinessTemplateType;
  label: string;
  short: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeClass: string;
}[] = [
  {
    id: 'transport',
    label: 'Truck & Transport Fleet',
    short: 'Transport',
    icon: Truck,
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
  },
  {
    id: 'poultry',
    label: 'Poultry Farming',
    short: 'Poultry',
    icon: Bird,
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
  {
    id: 'cattle',
    label: 'Cattle & Dairy Farming',
    short: 'Cattle',
    icon: Beef,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  },
  {
    id: 'goat',
    label: 'Goat Farming',
    short: 'Goat',
    icon: ShieldCheck,
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800',
  },
  {
    id: 'fish',
    label: 'Fish & Aquaculture',
    short: 'Fish',
    icon: Fish,
    badgeClass: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800',
  },
];

function generateRandomPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#';
  let pwd = '';
  for (let i = 0; i < 8; i++) {
    pwd += chars[Math.floor(Math.random() * chars.length)];
  }
  return pwd;
}

function addDaysToDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export default function SaasAdminConsole() {
  const [tenants, setTenants] = useState<TenantSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters & search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');

  // Create Tenant Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<{
    companyName: string;
    ownerName: string;
    email: string;
    password: string;
    maxTrucks: number;
    modules: string[];
    monthlyFee: number;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Create Form State
  const [fCompanyName, setFCompanyName] = useState('');
  const [fOwnerName, setFOwnerName] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fPassword, setFPassword] = useState(() => generateRandomPassword());
  const [fPhone, setFPhone] = useState('');
  const [fLocation, setFLocation] = useState('');
  const [fModules, setFModules] = useState<BusinessTemplateType[]>(['transport']);
  const [fMaxTrucks, setFMaxTrucks] = useState<number>(5);
  const [fMaxBatches, setFMaxBatches] = useState<number>(2);
  const [fMaxUsers, setFMaxUsers] = useState<number>(-1);
  const [fPricePerTruck, setFPricePerTruck] = useState<number>(500);
  const [fFarmModuleFee, setFFarmModuleFee] = useState<number>(0);
  const [fDiscount, setFDiscount] = useState<number>(0);
  const [fCustomFeeOverride, setFCustomFeeOverride] = useState<string>('');
  const [fBillingCycle, setFBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [fExpiryDate, setFExpiryDate] = useState<string>(() => addDaysToDate(30));
  const [fPaymentStatus, setFPaymentStatus] = useState<'paid' | 'due'>('paid');
  const [fNotes, setFNotes] = useState('');

  // Edit / Adjust Plan Modal
  const [editingTenant, setEditingTenant] = useState<TenantSubscription | null>(null);
  const [eCompanyName, setECompanyName] = useState('');
  const [eOwnerName, setEOwnerName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [eLocation, setELocation] = useState('');
  const [eModules, setEModules] = useState<BusinessTemplateType[]>(['transport']);
  const [eMaxTrucks, setEMaxTrucks] = useState<number>(5);
  const [eMaxBatches, setEMaxBatches] = useState<number>(2);
  const [eMaxUsers, setEMaxUsers] = useState<number>(-1);
  const [ePricePerTruck, setEPricePerTruck] = useState<number>(500);
  const [eFarmModuleFee, setEFarmModuleFee] = useState<number>(0);
  const [eDiscount, setEDiscount] = useState<number>(0);
  const [eCustomFeeOverride, setECustomFeeOverride] = useState<string>('');
  const [eBillingCycle, setEBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [eExpiryDate, setEExpiryDate] = useState<string>('');
  const [eStatus, setEStatus] = useState<'active' | 'suspended' | 'expired' | 'trial'>('active');
  const [eNotes, setENotes] = useState('');

  // Payment Modal
  const [paymentTenant, setPaymentTenant] = useState<TenantSubscription | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payExtendMonths, setPayExtendMonths] = useState<number>(1);
  const [payMethod, setPayMethod] = useState('bKash / Nagad');
  const [payNote, setPayNote] = useState('Monthly subscription fee');

  // Credentials Reset Modal
  const [credsTenant, setCredsTenant] = useState<TenantSubscription | null>(null);
  const [credNewEmail, setCredNewEmail] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');

  const loadTenants = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/saas/tenants', { cache: 'no-store' });
      const json = await res.json();
      if (json.ok && Array.isArray(json.tenants)) {
        setTenants(json.tenants);
      } else {
        triggerGlobalToast(json.error || 'Failed to load client subscriptions', 'info');
      }
    } catch {
      triggerGlobalToast('Network error loading SaaS subscribers', 'info');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants]);

  const callSaasApi = async (action: string, payload: Record<string, unknown>) => {
    const res = await fetch('/api/saas/tenants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Request failed');
    }
    return json;
  };

  const parseNumInput = (val: string): number => {
    const cleaned = val.replace(/^0+(?=\d)/, '').replace(/[^0-9]/g, '');
    return cleaned === '' ? 0 : Number(cleaned);
  };

  // Auto-calculated Create Fee
  const computedCreateFee = useMemo(() => {
    if (fCustomFeeOverride.trim() !== '' && !isNaN(Number(fCustomFeeOverride))) {
      return Math.max(0, Math.round(Number(fCustomFeeOverride)));
    }
    const hasFarm = fModules.some((m) => ['poultry', 'cattle', 'goat', 'fish'].includes(m));
    const truckFee = fModules.includes('transport') && fMaxTrucks > 0 ? fMaxTrucks * fPricePerTruck : 0;
    const farmFee = hasFarm ? fFarmModuleFee : 0;
    return Math.max(0, Math.round(truckFee + farmFee - fDiscount));
  }, [fCustomFeeOverride, fModules, fMaxTrucks, fPricePerTruck, fFarmModuleFee, fDiscount]);

  // Auto-calculated Edit Fee
  const computedEditFee = useMemo(() => {
    if (eCustomFeeOverride.trim() !== '' && !isNaN(Number(eCustomFeeOverride))) {
      return Math.max(0, Math.round(Number(eCustomFeeOverride)));
    }
    const hasFarm = eModules.some((m) => ['poultry', 'cattle', 'goat', 'fish'].includes(m));
    const truckFee = eModules.includes('transport') && eMaxTrucks > 0 ? eMaxTrucks * ePricePerTruck : 0;
    const farmFee = hasFarm ? eFarmModuleFee : 0;
    return Math.max(0, Math.round(truckFee + farmFee - eDiscount));
  }, [eCustomFeeOverride, eModules, eMaxTrucks, ePricePerTruck, eFarmModuleFee, eDiscount]);

  const todayStr = new Date().toISOString().slice(0, 10);

  // KPIs
  const kpis = useMemo(() => {
    let activeCount = 0;
    let suspendedCount = 0;
    let totalSubscribedTrucks = 0;
    let activeTrucksUsed = 0;
    let mrr = 0;
    let dueOrExpiring = 0;

    for (const t of tenants) {
      const isExpired = t.status === 'expired' || (t.expiryDate && t.expiryDate < todayStr);
      if (t.status === 'suspended') {
        suspendedCount++;
      } else if (t.status === 'active' || t.status === 'trial') {
        activeCount++;
        mrr += Number(t.monthlyFee || 0);
      }
      if (t.subscribedModules.includes('transport') && t.maxTrucks > 0) {
        totalSubscribedTrucks += t.maxTrucks;
      }
      activeTrucksUsed += Number(t.usage?.trucksCount || 0);

      if (t.paymentStatus === 'due' || isExpired) {
        dueOrExpiring++;
      }
    }

    return {
      totalClients: tenants.length,
      activeCount,
      suspendedCount,
      totalSubscribedTrucks,
      activeTrucksUsed,
      mrr,
      dueOrExpiring,
    };
  }, [tenants, todayStr]);

  // Filtered Tenants
  const filteredTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((t) => {
      if (q) {
        const hay = `${t.companyName} ${t.ownerName} ${t.ownerEmail} ${t.contactPhone} ${t.location || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'ALL') {
        const isExpired = t.status === 'expired' || (t.expiryDate && t.expiryDate < todayStr);
        if (statusFilter === 'due' && t.paymentStatus !== 'due') return false;
        else if (statusFilter === 'expired' && !isExpired) return false;
        else if (['active', 'suspended', 'trial'].includes(statusFilter) && t.status !== statusFilter) return false;
      }
      if (moduleFilter !== 'ALL') {
        if (!t.subscribedModules.includes(moduleFilter as BusinessTemplateType)) return false;
      }
      return true;
    });
  }, [tenants, searchQuery, statusFilter, moduleFilter, todayStr]);

  const toggleModule = (
    list: BusinessTemplateType[],
    setList: React.Dispatch<React.SetStateAction<BusinessTemplateType[]>>,
    mod: BusinessTemplateType
  ) => {
    if (list.includes(mod)) {
      if (list.length === 1) {
        triggerGlobalToast('At least one business module must be selected.', 'info');
        return;
      }
      setList(list.filter((m) => m !== mod));
    } else {
      setList([...list, mod]);
    }
  };

  const resetCreateForm = () => {
    setFCompanyName('');
    setFOwnerName('');
    setFEmail('');
    setFPassword(generateRandomPassword());
    setFPhone('');
    setFLocation('');
    setFModules(['transport']);
    setFMaxTrucks(5);
    setFMaxBatches(2);
    setFMaxUsers(-1);
    setFPricePerTruck(500);
    setFFarmModuleFee(0);
    setFDiscount(0);
    setFCustomFeeOverride('');
    setFBillingCycle('monthly');
    setFExpiryDate(addDaysToDate(30));
    setFPaymentStatus('paid');
    setFNotes('');
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const hasFarm = fModules.some((m) => ['poultry', 'cattle', 'goat', 'fish'].includes(m));
      const resJson = await callSaasApi('createTenant', {
        companyName: fCompanyName.trim(),
        ownerName: fOwnerName.trim(),
        ownerEmail: fEmail.trim().toLowerCase(),
        password: fPassword.trim(),
        contactPhone: fPhone.trim(),
        location: fLocation.trim() || 'Bangladesh',
        subscribedModules: fModules,
        maxTrucks: fModules.includes('transport') ? fMaxTrucks : 0,
        maxBatches: fModules.includes('poultry') ? fMaxBatches : 0,
        maxUsers: fMaxUsers,
        pricePerTruck: fPricePerTruck,
        farmModuleFee: hasFarm ? fFarmModuleFee : 0,
        discountAmount: fDiscount,
        monthlyFee: computedCreateFee,
        billingCycle: fBillingCycle,
        expiryDate: fExpiryDate,
        paymentStatus: fPaymentStatus,
        notes: fNotes.trim(),
      });

      if (resJson.tenant) {
        setTenants((prev) => [resJson.tenant as TenantSubscription, ...prev]);
      }

      setCreatedCredentials({
        companyName: fCompanyName.trim(),
        ownerName: fOwnerName.trim(),
        email: fEmail.trim().toLowerCase(),
        password: fPassword.trim(),
        maxTrucks: fModules.includes('transport') ? fMaxTrucks : 0,
        modules: fModules,
        monthlyFee: computedCreateFee,
      });
      setShowCreateModal(false);
      resetCreateForm();
      triggerGlobalToast('Client workspace & subscription ready!', 'success');
      void loadTenants();
    } catch (err: any) {
      triggerGlobalToast(err?.message || 'Failed to create client', 'info');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (t: TenantSubscription) => {
    setEditingTenant(t);
    setECompanyName(t.companyName);
    setEOwnerName(t.ownerName);
    setEPhone(t.contactPhone || '');
    setELocation(t.location || '');
    setEModules(t.subscribedModules || ['transport']);
    setEMaxTrucks(t.maxTrucks || 5);
    setEMaxBatches(t.maxBatches ?? 2);
    setEMaxUsers(t.maxUsers ?? -1);
    setEPricePerTruck(t.pricePerTruck ?? 500);
    setEFarmModuleFee(t.farmModuleFee ?? 0);
    setEDiscount(t.discountAmount ?? 0);
    setECustomFeeOverride('');
    setEBillingCycle(t.billingCycle || 'monthly');
    setEExpiryDate(t.expiryDate || addDaysToDate(30));
    setEStatus(t.status || 'active');
    setENotes(t.notes || '');
  };

  const handleUpdatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    setSubmitting(true);
    try {
      await callSaasApi('updateTenantPlan', {
        tenantId: editingTenant.tenantId,
        companyName: eCompanyName.trim(),
        ownerName: eOwnerName.trim(),
        contactPhone: ePhone.trim(),
        location: eLocation.trim(),
        subscribedModules: eModules,
        maxTrucks: eModules.includes('transport') ? eMaxTrucks : 0,
        maxBatches: eModules.includes('poultry') ? eMaxBatches : 0,
        maxUsers: eMaxUsers,
        pricePerTruck: ePricePerTruck,
        farmModuleFee: eFarmModuleFee,
        discountAmount: eDiscount,
        monthlyFee: computedEditFee,
        billingCycle: eBillingCycle,
        expiryDate: eExpiryDate,
        status: eStatus,
        notes: eNotes.trim(),
      });
      setEditingTenant(null);
      triggerGlobalToast('Client plan & limits updated!', 'success');
      await loadTenants();
    } catch (err: any) {
      triggerGlobalToast(err?.message || 'Failed to update client plan', 'info');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleSuspend = async (t: TenantSubscription) => {
    const nextStatus = t.status === 'suspended' ? 'active' : 'suspended';
    try {
      await callSaasApi('updateTenantPlan', {
        tenantId: t.tenantId,
        status: nextStatus,
      });
      triggerGlobalToast(
        nextStatus === 'suspended'
          ? `${t.companyName} suspended. Login blocked.`
          : `${t.companyName} activated!`,
        nextStatus === 'suspended' ? 'info' : 'success'
      );
      await loadTenants();
    } catch (err: any) {
      triggerGlobalToast(err?.message || 'Failed to update status', 'info');
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTenant) return;
    setSubmitting(true);
    try {
      await callSaasApi('recordPayment', {
        tenantId: paymentTenant.tenantId,
        amount: payAmount,
        extendMonths: payExtendMonths,
        method: payMethod,
        note: payNote,
      });
      setPaymentTenant(null);
      triggerGlobalToast(`Payment of ${formatBDT(payAmount)} recorded & plan extended!`, 'success');
      await loadTenants();
    } catch (err: any) {
      triggerGlobalToast(err?.message || 'Failed to record payment', 'info');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credsTenant) return;
    setSubmitting(true);
    try {
      await callSaasApi('resetTenantCredentials', {
        tenantId: credsTenant.tenantId,
        newEmail: credNewEmail.trim().toLowerCase(),
        newPassword: credNewPassword.trim() || undefined,
      });
      setCredsTenant(null);
      triggerGlobalToast('Client login email/password updated successfully!', 'success');
      await loadTenants();
    } catch (err: any) {
      triggerGlobalToast(err?.message || 'Failed to update credentials', 'info');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTenant = (t: TenantSubscription) => {
    triggerConfirmDelete({
      title: 'Delete Client Workspace Permanently',
      message: `Are you sure you want to permanently delete "${t.companyName}" (${t.ownerEmail}) and ALL their ERP data (trucks, trips, farms, journals)? This cannot be undone.`,
      itemName: t.companyName,
      onConfirm: async () => {
        await callSaasApi('deleteTenant', { tenantId: t.tenantId });
        setTenants((prev) => prev.filter((item) => item.tenantId !== t.tenantId));
      },
    });
  };

  const copyCredentialsMessage = async () => {
    if (!createdCredentials) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const msg = [
      `RegardsAgro Enterprise ERP — Login Access`,
      `Company: ${createdCredentials.companyName}`,
      `Owner: ${createdCredentials.ownerName}`,
      `Login URL: ${origin}`,
      `Email: ${createdCredentials.email}`,
      `Password: ${createdCredentials.password}`,
      `Modules: ${createdCredentials.modules.join(', ').toUpperCase()}`,
      createdCredentials.maxTrucks > 0 ? `Truck Quota: ${createdCredentials.maxTrucks} Trucks` : '',
      `Monthly Subscription: ৳${createdCredentials.monthlyFee.toLocaleString()}/month`,
      `(Note: You can change your email & password anytime from Profile Settings inside your dashboard.)`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(msg);
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 2500);
    } catch {}
  };

  return (
    <div className="space-y-5">
      {/* Top SaaS Command Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="h-10 w-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
            <Sliders className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                SaaS Client &amp; Subscription Control Center
              </h1>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                Master Admin Only
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Onboard transport &amp; agro clients with isolated fresh workspaces, manage per-truck quotas, adjust modules, and track monthly billing.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadTenants()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>+ Add Client Subscription</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-[11px] font-medium text-slate-500">Total Clients</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white font-display kpi-num mt-1">{kpis.totalClients}</div>
          <div className="text-[11px] text-slate-500 font-medium mt-1">
            {kpis.activeCount} Active · {kpis.suspendedCount} Suspended
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-[11px] font-medium text-slate-500">Subscribed Trucks</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white font-display kpi-num mt-1">
            {kpis.totalSubscribedTrucks}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {kpis.activeTrucksUsed} active trucks added by clients
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Monthly Recurring (MRR)</div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono mt-1">
            {formatBDT(kpis.mrr)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Estimated active monthly billing</div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Attention / Due</div>
          <div className={`text-2xl font-black font-mono mt-1 ${kpis.dueOrExpiring > 0 ? 'text-amber-600' : 'text-slate-900 dark:text-white'}`}>
            {kpis.dueOrExpiring}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Due payment or expired plans</div>
        </div>

        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Data Isolation</div>
          <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200 mt-1.5 flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>100% Tenant Locked</span>
          </div>
          <div className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80 mt-1">
            Each client gets a fresh isolated DB scope
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search client by company name, owner, email, phone, or city..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">All Modules</option>
            {MODULE_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">All Status</option>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
            <option value="due">Payment Due</option>
            <option value="expired">Expired</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
      </div>

      {/* Client Directory List */}
      {loading && tenants.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500">
          Loading client subscriptions...
        </div>
      ) : filteredTenants.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-2.5">
          <Building2 className="h-8 w-8 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
            {tenants.length === 0 ? 'No client subscriptions created yet' : 'No matching clients found'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click &ldquo;+ Add Client Subscription&rdquo; to create an isolated ERP account for a transport or agro business client.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredTenants.map((t) => {
            const isExpired = t.status === 'expired' || (t.expiryDate && t.expiryDate < todayStr);
            const truckUsed = t.usage?.trucksCount || 0;
            const hasTransport = t.subscribedModules.includes('transport');
            const truckPct =
              hasTransport && t.maxTrucks > 0 ? Math.min(100, Math.round((truckUsed / t.maxTrucks) * 100)) : 0;

            return (
              <div
                key={t.tenantId}
                className={`rounded-2xl border p-4 sm:p-5 bg-white dark:bg-slate-900 shadow-2xs space-y-4 transition-all ${
                  t.status === 'suspended'
                    ? 'border-rose-300 dark:border-rose-900/60 bg-rose-50/20 dark:bg-rose-950/10'
                    : isExpired
                    ? 'border-amber-300 dark:border-amber-900/60'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                        {t.companyName}
                      </h3>
                      {t.status === 'suspended' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          Suspended
                        </span>
                      ) : isExpired ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Expired
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                          {t.status === 'trial' ? 'Trial' : 'Active'}
                        </span>
                      )}
                      {t.paymentStatus === 'due' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          Fee Due
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-1 font-medium">
                      Owner: <span className="font-bold">{t.ownerName}</span> ·{' '}
                      <span className="font-mono text-[11px]">{t.ownerEmail}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      {t.contactPhone && <span>📞 {t.contactPhone}</span>}
                      {t.location && <span>📍 {t.location}</span>}
                      <span className="font-mono">
                        Last Login: {t.lastLoginAt ? t.lastLoginAt.slice(0, 10) : 'Never'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-base font-black font-mono text-emerald-700 dark:text-emerald-400">
                      {formatBDT(t.monthlyFee)}
                    </div>
                    <div className="text-[10px] text-slate-500 uppercase font-bold">
                      /{t.billingCycle === 'yearly' ? 'yr plan' : 'month'}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 mt-1 flex items-center justify-end gap-1">
                      <Calendar className="h-3 w-3" />
                      <span>Exp: {t.expiryDate || 'N/A'}</span>
                    </div>
                  </div>
                </div>

                {/* Subscribed Modules */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {t.subscribedModules.map((modId) => {
                    const m = MODULE_OPTIONS.find((x) => x.id === modId);
                    if (!m) return null;
                    const Icon = m.icon;
                    return (
                      <span
                        key={modId}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${m.badgeClass}`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{m.short}</span>
                      </span>
                    );
                  })}
                  <span className="ml-auto text-[11px] text-slate-500 font-mono">
                    Staff Users: {t.usage?.usersCount || 1}
                    {t.maxUsers > 0 ? ` / ${t.maxUsers}` : ' (Unlimited)'}
                  </span>
                </div>

                {/* Truck Quota Bar & Live Counts */}
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 p-3 space-y-2 text-xs">
                  {hasTransport && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <Truck className="h-3.5 w-3.5 text-sky-600" />
                          <span>
                            Truck Subscription Quota: {truckUsed} /{' '}
                            {t.maxTrucks > 0 ? `${t.maxTrucks} Trucks` : 'Unlimited'}
                          </span>
                        </span>
                        <span className="font-mono text-slate-500">
                          {t.usage?.tripsCount || 0} trips logged · {formatBDT(t.pricePerTruck)}/truck
                        </span>
                      </div>
                      {t.maxTrucks > 0 && (
                        <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              truckPct >= 100
                                ? 'bg-rose-500'
                                : truckPct >= 80
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                            style={{ width: `${truckPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Farm Module Counts (when subscribed) */}
                  {(t.subscribedModules.includes('poultry') ||
                    t.subscribedModules.includes('cattle') ||
                    t.subscribedModules.includes('goat') ||
                    t.subscribedModules.includes('fish')) && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                      {t.subscribedModules.includes('poultry') && (
                        <span>
                          Poultry Batches: <b>{t.usage?.poultryCount || 0} / {t.maxBatches && t.maxBatches > 0 ? t.maxBatches : t.maxBatches === -1 ? 'Unlimited' : 2}</b>
                        </span>
                      )}
                      {t.subscribedModules.includes('cattle') && (
                        <span>🐄 Cattle: <b>{t.usage?.cattleCount || 0}</b></span>
                      )}
                      {t.subscribedModules.includes('goat') && (
                        <span>🐐 Goats: <b>{t.usage?.goatCount || 0}</b></span>
                      )}
                      {t.subscribedModules.includes('fish') && (
                        <span>🐟 Fish Cycles: <b>{t.usage?.fishCount || 0}</b></span>
                      )}
                    </div>
                  )}
                </div>

                {/* Quick Admin Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-700 dark:text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>Adjust Plan & Trucks</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentTenant(t);
                        setPayAmount(t.monthlyFee || 0);
                        setPayExtendMonths(t.billingCycle === 'yearly' ? 12 : 1);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <CreditCard className="h-3 w-3" />
                      <span>Pay / Renew</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCredsTenant(t);
                        setCredNewEmail(t.ownerEmail);
                        setCredNewPassword('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-600 hover:text-white text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <KeyRound className="h-3 w-3" />
                      <span>Login Reset</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleSuspend(t)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        t.status === 'suspended'
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-600 hover:text-white'
                      }`}
                    >
                      {t.status === 'suspended' ? (
                        <>
                          <PlayCircle className="h-3 w-3" />
                          <span>Activate</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="h-3 w-3" />
                          <span>Suspend</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteTenant(t)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      title="Delete Client"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* CREATED CREDENTIALS COPY MODAL */}
      {createdCredentials && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setCreatedCredentials(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <div className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">Client Account Ready!</h3>
                <p className="text-xs text-slate-500">Share these login details with {createdCredentials.ownerName}.</p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5 text-xs font-mono">
              <div>Company: <span className="font-bold">{createdCredentials.companyName}</span></div>
              <div>Email: <span className="font-bold text-emerald-600">{createdCredentials.email}</span></div>
              <div>Password: <span className="font-bold text-emerald-600">{createdCredentials.password}</span></div>
              {createdCredentials.maxTrucks > 0 && (
                <div>Truck Quota: <span className="font-bold">{createdCredentials.maxTrucks} Trucks</span></div>
              )}
              <div>Monthly Fee: <span className="font-bold">{formatBDT(createdCredentials.monthlyFee)}/mo</span></div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={copyCredentialsMessage}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                {copiedCreds ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedCreds ? 'Copied for WhatsApp!' : 'Copy Login Details'}</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE NEW CLIENT MODAL */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto"
          onClick={() => setShowCreateModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-emerald-600" />
                <span>Create New Client Subscription & Fresh Workspace</span>
              </h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTenant} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-bold">Client Company / Business Name *</label>
                  <input
                    type="text"
                    required
                    value={fCompanyName}
                    onChange={(e) => setFCompanyName(e.target.value)}
                    placeholder="e.g. Rohim Transport Agency"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Owner Full Name *</label>
                  <input
                    type="text"
                    required
                    value={fOwnerName}
                    onChange={(e) => setFOwnerName(e.target.value)}
                    placeholder="e.g. Md. Rohim Uddin"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Login Email (Client can change later) *</label>
                  <input
                    type="email"
                    required
                    value={fEmail}
                    onChange={(e) => setFEmail(e.target.value)}
                    placeholder="rohim@company.com"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold">Initial Password *</label>
                    <button
                      type="button"
                      onClick={() => setFPassword(generateRandomPassword())}
                      className="text-[10px] font-bold text-emerald-600 hover:underline cursor-pointer"
                    >
                      Generate New
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={fPassword}
                    onChange={(e) => setFPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Mobile Number</label>
                  <input
                    type="text"
                    value={fPhone}
                    onChange={(e) => setFPhone(e.target.value)}
                    placeholder="017XX-XXXXXX"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">City / District</label>
                  <input
                    type="text"
                    value={fLocation}
                    onChange={(e) => setFLocation(e.target.value)}
                    placeholder="e.g. Dhaka / Gazipur"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
              </div>

              {/* Subscribed Modules Selector */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  Select Business Modules Included in Client Plan *
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {MODULE_OPTIONS.map((m) => {
                    const checked = fModules.includes(m.id);
                    const Icon = m.icon;
                    return (
                      <label
                        key={m.id}
                        className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                          checked
                            ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-bold'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleModule(fModules, setFModules, m.id)}
                          className="rounded text-emerald-600"
                        />
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{m.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Truck Quotas & Pricing */}
              <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                    <DollarSign className="h-4 w-4" />
                    <span>Subscription Quota &amp; Monthly Billing</span>
                  </div>
                  <div className="text-[11px] font-mono font-black text-emerald-700 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-lg">
                    Total: {formatBDT(computedCreateFee)} / month
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {fModules.includes('transport') && (
                    <>
                      <div>
                        <label className="block mb-1 font-semibold">Truck Slots (Limit)</label>
                        <input
                          type="number"
                          min={0}
                          placeholder="5"
                          value={fMaxTrucks === 0 ? '' : fMaxTrucks}
                          onChange={(e) => setFMaxTrucks(parseNumInput(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-semibold">Rate / Truck (৳/mo)</label>
                        <input
                          type="number"
                          min={0}
                          placeholder="500"
                          value={fPricePerTruck === 0 ? '' : fPricePerTruck}
                          onChange={(e) => setFPricePerTruck(parseNumInput(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                        />
                      </div>
                    </>
                  )}
                  {fModules.includes('poultry') && (
                    <div>
                      <label className="block mb-1 font-semibold">Poultry Batch Limit (-1 = Unlimited)</label>
                      <input
                        type="number"
                        min={-1}
                        placeholder="2"
                        value={fMaxBatches}
                        onChange={(e) => setFMaxBatches(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-bold"
                      />
                    </div>
                  )}
                  {fModules.some((m) => ['poultry', 'cattle', 'goat', 'fish'].includes(m)) && (
                    <div>
                      <label className="block mb-1 font-semibold">Farm Modules Fee (৳/mo)</label>
                      <input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={fFarmModuleFee === 0 ? '' : fFarmModuleFee}
                        onChange={(e) => setFFarmModuleFee(parseNumInput(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block mb-1 font-semibold">Discount (৳)</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={fDiscount === 0 ? '' : fDiscount}
                      onChange={(e) => setFDiscount(parseNumInput(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  <div>
                    <label className="block mb-1 font-semibold">Final Monthly Fee (৳)</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={
                        fCustomFeeOverride !== ''
                          ? fCustomFeeOverride
                          : computedCreateFee === 0
                          ? ''
                          : computedCreateFee
                      }
                      onChange={(e) => setFCustomFeeOverride(e.target.value.replace(/^0+(?=\d)/, ''))}
                      className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-black text-emerald-700 dark:text-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold" title="How many Manager/Employee logins this client can create inside their own company">
                      Staff Accounts Allowed
                    </label>
                    <select
                      value={fMaxUsers}
                      onChange={(e) => setFMaxUsers(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 font-semibold"
                    >
                      <option value={-1}>Unlimited Staff</option>
                      <option value={1}>Owner Only (1)</option>
                      <option value={3}>Up to 3 Users</option>
                      <option value={5}>Up to 5 Users</option>
                      <option value={10}>Up to 10 Users</option>
                      <option value={25}>Up to 25 Users</option>
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold">Expiry Date</label>
                    <input
                      type="date"
                      value={fExpiryDate}
                      onChange={(e) => setFExpiryDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold">Payment Status</label>
                    <select
                      value={fPaymentStatus}
                      onChange={(e) => setFPaymentStatus(e.target.value as 'paid' | 'due')}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 font-semibold"
                    >
                      <option value="paid">Paid</option>
                      <option value="due">Due</option>
                    </select>
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Tip: &ldquo;Staff Accounts Allowed&rdquo; controls how many Manager/Employee sub-logins this client can create inside their workspace.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{submitting ? 'Provisioning...' : 'Create Client & Fresh Dashboard'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT / ADJUST PLAN & TRUCK QUOTA MODAL */}
      {editingTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto"
          onClick={() => setEditingTenant(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Sliders className="h-4 w-4 text-emerald-600" />
                <span>Adjust Plan, Truck Slots & Modules — {editingTenant.companyName}</span>
              </h3>
              <button type="button" onClick={() => setEditingTenant(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUpdatePlan} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-bold">Company Name</label>
                  <input
                    type="text"
                    required
                    value={eCompanyName}
                    onChange={(e) => setECompanyName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Owner Name</label>
                  <input
                    type="text"
                    required
                    value={eOwnerName}
                    onChange={(e) => setEOwnerName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Phone</label>
                  <input
                    type="text"
                    value={ePhone}
                    onChange={(e) => setEPhone(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">Account Status</label>
                  <select
                    value={eStatus}
                    onChange={(e) => setEStatus(e.target.value as any)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-bold"
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="expired">Expired (Read-Only)</option>
                    <option value="suspended">Suspended (Blocked)</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="font-bold">Subscribed Modules</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MODULE_OPTIONS.map((m) => {
                    const checked = eModules.includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleModule(eModules, setEModules, m.id)}
                        />
                        <span className="font-semibold">{m.short}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {eModules.includes('transport') && (
                  <>
                    <div>
                      <label className="block mb-1 font-semibold">Truck Limit ({editingTenant.usage?.trucksCount || 0} used)</label>
                      <input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={eMaxTrucks === 0 ? '' : eMaxTrucks}
                        onChange={(e) => setEMaxTrucks(parseNumInput(e.target.value))}
                        className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-black"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-semibold">Rate / Truck (৳)</label>
                      <input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={ePricePerTruck === 0 ? '' : ePricePerTruck}
                        onChange={(e) => setEPricePerTruck(parseNumInput(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </>
                )}
                {eModules.includes('poultry') && (
                  <div>
                    <label className="block mb-1 font-semibold">Batch Limit ({editingTenant.usage?.poultryCount || 0} used)</label>
                    <input
                      type="number"
                      min={-1}
                      placeholder="2"
                      value={eMaxBatches}
                      onChange={(e) => setEMaxBatches(Number(e.target.value))}
                      className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-bold"
                    />
                  </div>
                )}
                {eModules.some((m) => ['poultry', 'cattle', 'goat', 'fish'].includes(m)) && (
                  <div>
                    <label className="block mb-1 font-semibold">Farm Modules Fee (৳)</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={eFarmModuleFee === 0 ? '' : eFarmModuleFee}
                      onChange={(e) => setEFarmModuleFee(parseNumInput(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                    />
                  </div>
                )}
                <div>
                  <label className="block mb-1 font-semibold">Monthly Fee (৳)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={
                      eCustomFeeOverride !== ''
                        ? eCustomFeeOverride
                        : computedEditFee === 0
                        ? ''
                        : computedEditFee
                    }
                    onChange={(e) => setECustomFeeOverride(e.target.value.replace(/^0+(?=\d)/, ''))}
                    className="w-full rounded-lg border border-emerald-500 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono font-black text-emerald-700"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold">Expiry Date</label>
                  <input
                    type="date"
                    value={eExpiryDate}
                    onChange={(e) => setEExpiryDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold">Staff Accounts Allowed</label>
                  <select
                    value={eMaxUsers}
                    onChange={(e) => setEMaxUsers(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 font-semibold"
                  >
                    <option value={-1}>Unlimited Staff</option>
                    <option value={1}>Owner Only (1)</option>
                    <option value={3}>Up to 3 Users</option>
                    <option value={5}>Up to 5 Users</option>
                    <option value={10}>Up to 10 Users</option>
                    <option value={25}>Up to 25 Users</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingTenant(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{submitting ? 'Saving...' : 'Save Plan Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECORD PAYMENT / RENEW MODAL */}
      {paymentTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setPaymentTenant(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-black">Record Payment & Extend — {paymentTenant.companyName}</h3>
              <button type="button" onClick={() => setPaymentTenant(null)} className="text-slate-400 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-bold">Amount Received (BDT) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="0"
                  value={payAmount === 0 ? '' : payAmount}
                  onChange={(e) => setPayAmount(parseNumInput(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-black"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-bold">Extend Expiry By</label>
                  <select
                    value={payExtendMonths}
                    onChange={(e) => setPayExtendMonths(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-semibold"
                  >
                    <option value={1}>+1 Month</option>
                    <option value={3}>+3 Months</option>
                    <option value={6}>+6 Months</option>
                    <option value={12}>+12 Months (1 Year)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-bold">Payment Method</label>
                  <input
                    type="text"
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-bold">Reference / Note</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPaymentTenant(null)} className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{submitting ? 'Recording...' : 'Confirm Payment & Activate'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET CLIENT CREDENTIALS MODAL */}
      {credsTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setCredsTenant(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-black flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-sky-600" />
                <span>Update Client Credentials — {credsTenant.companyName}</span>
              </h3>
              <button type="button" onClick={() => setCredsTenant(null)} className="text-slate-400 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleResetCredentials} className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-bold">Client Login Email</label>
                <input
                  type="email"
                  required
                  value={credNewEmail}
                  onChange={(e) => setCredNewEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold">New Password (leave blank to keep unchanged)</label>
                  <button
                    type="button"
                    onClick={() => setCredNewPassword(generateRandomPassword())}
                    className="text-[10px] font-bold text-emerald-600 hover:underline cursor-pointer"
                  >
                    Generate
                  </button>
                </div>
                <input
                  type="text"
                  minLength={6}
                  value={credNewPassword}
                  onChange={(e) => setCredNewPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCredsTenant(null)} className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{submitting ? 'Updating...' : 'Update Credentials'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
