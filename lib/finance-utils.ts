import { ErpJournalEntry, ErpTransportOp } from './erp-types';
import { MonthFilterValue, matchesMonthFilter } from '@/components/MonthFilterBar';

/**
 * Identifies owner capital injections, initial equity funding, and account opening balance
 * journals so treasury funding increases Cash/Bank Assets and Owner Equity rather than
 * inflating Operating Revenue or Net Profit.
 */
export function isCapitalOrOpeningJournal(
  j: Pick<ErpJournalEntry, 'transactionType' | 'category' | 'referenceNo' | 'creditAccountName'> & {
    description?: string;
    counterpartyName?: string;
  }
): boolean {
  const txType = String(j.transactionType || '').toLowerCase();
  if (txType === 'capital' || txType === 'equity') return true;
  const cat = String(j.category || '').toLowerCase();
  const ref = String(j.referenceNo || '').toUpperCase();
  const credit = String(j.creditAccountName || '').toLowerCase();
  const desc = String(j.description || '').toLowerCase();
  const party = String(j.counterpartyName || '').toLowerCase();
  if (
    cat.includes('owner capital') ||
    cat.includes('opening balance') ||
    cat.includes('capital deposit') ||
    cat.includes('initial capital') ||
    cat.includes('sponsor equity') ||
    cat.includes('capital') ||
    cat.includes('equity') ||
    cat.includes('মূলধন') ||
    credit.includes('equity') ||
    credit.includes('capital') ||
    credit.includes('মূলধন') ||
    desc.includes('owner capital') ||
    desc.includes('opening balance') ||
    party.includes('owner / capital') ||
    party.includes('owner / sponsor')
  ) {
    return true;
  }
  if (ref.startsWith('OPN-')) return true;
  return false;
}

/**
 * Returns true strictly for genuine operating sales / revenue journals (excluding
 * owner capital deposits and account opening balances).
 */
export function isOperatingRevenueJournal(
  j: Pick<ErpJournalEntry, 'transactionType' | 'category' | 'referenceNo' | 'creditAccountName'> & {
    description?: string;
    counterpartyName?: string;
  }
): boolean {
  return (
    (j.transactionType === 'sale' || j.transactionType === 'income') &&
    !isCapitalOrOpeningJournal(j)
  );
}

/**
 * Reconciles posted ledger journals with authoritative Transport operational records
 * (`transportOps`: trips, standalone fuel, standalone workshop maintenance) for a given period.
 *
 * Ensures Executive Dashboard, Business-Wise P&L, and Financial Reports show the exact same
 * earned revenue, expenses, and net profit as the Transport Dashboard—even when trips have
 * partial advances, unpaid freight dues, or post-creation edits.
 */
export function reconcilePeriodJournalsWithTransport(
  journalEntries: ErpJournalEntry[],
  transportOps: ErpTransportOp[],
  monthFilter: MonthFilterValue
): ErpJournalEntry[] {
  const periodTrips = transportOps.filter(
    (t) =>
      (t.recordType === 'trip' || (!t.recordType && Boolean(t.origin))) &&
      matchesMonthFilter(t.date, monthFilter)
  );
  const periodFuelLogs = transportOps.filter(
    (o) => o.recordType === 'fuel' && matchesMonthFilter(o.date, monthFilter)
  );
  const periodMaintLogs = transportOps.filter(
    (o) =>
      (o.recordType === 'maintenance' || o.recordType === 'vehicle_maintenance') &&
      matchesMonthFilter(o.date, monthFilter)
  );

  // Build set of ALL transport op codes (all-time) so paired journals (ADV-/EXP-/PAY-/FUL-/MNT-)
  // are never double-counted or mixed against trips/logs when reconciling transport operations.
  const coveredTripRefs = new Set<string>();
  const coveredOpRefs = new Set<string>();
  for (const op of transportOps) {
    if (op.recordType === 'trip' || (!op.recordType && Boolean(op.origin))) {
      if (op.tripOrVehicleCode) coveredTripRefs.add(op.tripOrVehicleCode);
      if (op.challanNumber) coveredTripRefs.add(op.challanNumber);
    } else if (
      op.recordType === 'fuel' ||
      op.recordType === 'maintenance' ||
      op.recordType === 'vehicle_maintenance'
    ) {
      if (op.tripOrVehicleCode) coveredOpRefs.add(op.tripOrVehicleCode);
    }
  }

  const isPairedTransportJournal = (j: ErpJournalEntry): boolean => {
    const ref = j.referenceNo || '';
    const cat = j.category || '';
    if (coveredOpRefs.has(ref)) return true;
    for (const code of coveredTripRefs) {
      if (ref === `ADV-${code}` || ref === `EXP-${code}` || ref.startsWith(`PAY-${code}`)) {
        return true;
      }
    }
    if (
      cat.startsWith('Trip Advance Received') ||
      cat.startsWith('Garments Trip Advance') ||
      cat.startsWith('Trip Direct Outflow') ||
      cat.startsWith('Trip Payment') ||
      cat.startsWith('Fleet Fuel & Diesel Log') ||
      cat.startsWith('Vehicle Repair & Maintenance')
    ) {
      return true;
    }
    return false;
  };

  // Keep all non-paired journals (all Poultry/Cattle/Goat/Fish entries + standalone Transport payroll/vouchers)
  const keptJournals = journalEntries.filter(
    (j) =>
      j.status === 'posted' &&
      matchesMonthFilter(j.date, monthFilter) &&
      !isPairedTransportJournal(j)
  );

  const syntheticTransportJournals: ErpJournalEntry[] = [];

  for (const t of periodTrips) {
    const totalIncome =
      Number(t.tripRevenue || t.estimatedTripFare || 0) + Number(t.demurrageAmount || 0);
    const tripExp =
      Number(t.tripExpense || 0) > 0
        ? Number(t.tripExpense)
        : Number(t.fuelCost || 0) +
          Number(t.tollCost || 0) +
          Number(t.ferryCost || 0) +
          Number(t.driverKhoraki || t.driverAllowance || 0) +
          Number(t.policeRoadCost || 0) +
          Number(t.labourLoadingCost || 0) +
          Number(t.otherCosts ?? t.maintenanceCost ?? 0) +
          Number(t.driverCommission || 0) +
          Number(t.commission || 0);
    const advPaid = Number(t.advanceReceived ?? t.advancePaid ?? 0);
    const dueAmt =
      t.outstandingDue !== undefined
        ? Math.max(0, Number(t.outstandingDue))
        : t.remainingDue !== undefined
        ? Math.max(0, Number(t.remainingDue))
        : Math.max(0, totalIncome - advPaid);
    const code = t.challanNumber || t.tripOrVehicleCode || t.id;

    if (totalIncome > 0) {
      syntheticTransportJournals.push({
        id: `trp-rev-${t.id}`,
        referenceNo: `TRP-${code}`,
        date: t.date,
        businessId: t.businessId,
        businessName: 'Truck & Transport Business',
        transactionType: 'sale',
        category: 'Trip Freight Revenue',
        description: `${t.registrationNumber || 'Truck'} (${t.origin || ''} -> ${t.destination || ''})`,
        debitAccountId: 'AR',
        debitAccountName: 'Cash / Accounts Receivable',
        creditAccountId: 'REV',
        creditAccountName: 'Operating Sales & Freight Revenue',
        amount: totalIncome,
        paymentStatus: dueAmt <= 0 ? 'paid' : advPaid > 0 ? 'partial' : 'due',
        dueAmount: dueAmt,
        counterpartyName: t.customerName || t.clientName || t.driverName || 'Client',
        status: 'posted',
        reversedByEntryId: '',
        ownerId: t.ownerId,
      });
    }

    if (tripExp > 0) {
      syntheticTransportJournals.push({
        id: `trp-exp-${t.id}`,
        referenceNo: `EXP-${code}`,
        date: t.date,
        businessId: t.businessId,
        businessName: 'Truck & Transport Business',
        transactionType: 'expense',
        category: 'Trip Outflows & Fuel',
        description: `${t.registrationNumber || 'Truck'} (${t.origin || ''} -> ${t.destination || ''})`,
        debitAccountId: 'EXP',
        debitAccountName: 'Fleet Operating Expenses',
        creditAccountId: 'CASH',
        creditAccountName: 'Cash / Treasury',
        amount: tripExp,
        paymentStatus: 'paid',
        dueAmount: 0,
        counterpartyName: t.driverName || 'Driver',
        status: 'posted',
        reversedByEntryId: '',
        ownerId: t.ownerId,
      });
    }
  }

  for (const f of periodFuelLogs) {
    const amt = Number(f.fuelCost || 0);
    if (amt > 0) {
      syntheticTransportJournals.push({
        id: `trp-fuel-${f.id}`,
        referenceNo: f.tripOrVehicleCode || `FUL-${f.id}`,
        date: f.date,
        businessId: f.businessId,
        businessName: 'Truck & Transport Business',
        transactionType: 'expense',
        category: 'Fleet Fuel & Diesel Log',
        description: `${f.registrationNumber || 'Truck'} — ${f.fuelLitres || 0}L Fuel`,
        debitAccountId: 'EXP',
        debitAccountName: 'Fleet Fuel Expenses',
        creditAccountId: 'CASH',
        creditAccountName: 'Cash / Treasury',
        amount: amt,
        paymentStatus: 'paid',
        dueAmount: 0,
        counterpartyName: f.fuelStation || f.customerName || 'Fuel Pump',
        status: 'posted',
        reversedByEntryId: '',
        ownerId: f.ownerId,
      });
    }
  }

  for (const m of periodMaintLogs) {
    const amt = Number(m.maintenanceCost || m.partsCost || 0);
    if (amt > 0) {
      syntheticTransportJournals.push({
        id: `trp-maint-${m.id}`,
        referenceNo: m.tripOrVehicleCode || `MNT-${m.id}`,
        date: m.date,
        businessId: m.businessId,
        businessName: 'Truck & Transport Business',
        transactionType: 'expense',
        category: 'Vehicle Repair & Maintenance',
        description: `${m.registrationNumber || 'Truck'} — ${m.cargoDetails || m.maintenanceDetails || 'Maintenance'}`,
        debitAccountId: 'EXP',
        debitAccountName: 'Fleet Maintenance Expenses',
        creditAccountId: 'CASH',
        creditAccountName: 'Cash / Treasury',
        amount: amt,
        paymentStatus: 'paid',
        dueAmount: 0,
        counterpartyName: m.origin || m.garageName || 'Workshop',
        status: 'posted',
        reversedByEntryId: '',
        ownerId: m.ownerId,
      });
    }
  }

  return [...syntheticTransportJournals, ...keptJournals];
}
