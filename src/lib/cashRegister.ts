import { classifyPaymentMethod, type PaymentCategory } from "@/lib/deliveryUtils";

export interface CashRegisterRecord {
  id: string;
  opened_at: string;
  closed_at: string | null;
  opened_by: string | null;
  start_amount: number;
  end_amount: number | null;
  total_sold: number;
  total_withdrawn: number;
  difference: number | null;
  status: string;
}

export interface RegisterPaymentInput {
  id: string;
  order_id?: string | null;
  cash_register_id: string | null;
  amount: number;
  method: string | null;
}

export interface RegisterExpenseInput {
  id: string;
  cash_register_id: string | null;
  amount: number;
  payment_method: string | null;
}

export interface MethodBreakdownItem {
  method: string;
  category: PaymentCategory;
  total: number;
  count: number;
}

export interface CashRegisterBreakdown {
  startAmount: number;
  /** Ventas del turno cobradas en efectivo */
  cashSales: number;
  /** Abonos de crédito cobrados en efectivo (entran a la gaveta física) */
  creditPaymentCash: number;
  /** Ventas del turno cobradas por transferencia/digital */
  transferSales: number;
  /** Abonos de crédito cobrados por transferencia/digital (entran al banco) */
  creditPaymentTransfer: number;
  /** Total de transferencias recibidas en el turno (ventas + abonos de crédito) */
  totalTransfersReceived: number;
  /** Total de abonos de crédito recibidos en el turno (efectivo + transferencia) */
  totalCreditPayments: number;
  /** Ventas del turno a crédito / fiado */
  creditSales: number;
  /** Total de medios fuera de gaveta (transferencias recibidas + crédito) */
  nonCashSales: number;
  /** Total vendido del turno (solo ventas reales, sin duplicar abonos de deudas anteriores) */
  totalSales: number;
  cashExpenses: number;
  nonCashExpenses: number;
  totalExpenses: number;
  /** Efectivo físico esperado en la gaveta: Base + Ventas Efectivo + Abonos Efectivo - Egresos Efectivo */
  expectedCashInDrawer: number;
  /** Desglose por cada método de pago recibido en el turno */
  paymentsByMethod: MethodBreakdownItem[];
  /** True si hay pagos vinculados en tabla payments (falso solo en arqueos heredados vacíos) */
  hasPaymentDetails: boolean;
}

export function computeCashRegisterBreakdown(
  register: Pick<CashRegisterRecord, "id" | "start_amount" | "total_sold" | "total_withdrawn">,
  payments: RegisterPaymentInput[],
  expenses: RegisterExpenseInput[]
): CashRegisterBreakdown {
  const startAmount = Number(register.start_amount || 0);
  const regPayments = payments.filter((p) => p.cash_register_id === register.id);
  const regExpenses = expenses.filter((e) => e.cash_register_id === register.id);

  let cashSales = 0;
  let creditPaymentCash = 0;
  let transferSales = 0;
  let creditPaymentTransfer = 0;
  let creditSales = 0;
  const methodMap = new Map<string, MethodBreakdownItem>();

  if (regPayments.length > 0) {
    for (const p of regPayments) {
      const amount = Number(p.amount || 0);
      const rawMethod = (p.method || "Efectivo").trim() || "Efectivo";
      const category = classifyPaymentMethod(rawMethod);
      // Un pago con order_id explícitamente null corresponde a un Abono de Crédito
      const isCreditCollection = p.order_id === null;

      if (isCreditCollection) {
        if (category === "efectivo") creditPaymentCash += amount;
        else if (category === "transferencia") creditPaymentTransfer += amount;
      } else {
        if (category === "efectivo") cashSales += amount;
        else if (category === "credito") creditSales += amount;
        else transferSales += amount;
      }

      const key = rawMethod.toLowerCase();
      const existing = methodMap.get(key);
      if (existing) {
        existing.total += amount;
        existing.count += 1;
      } else {
        methodMap.set(key, {
          method: rawMethod,
          category,
          total: amount,
          count: 1,
        });
      }
    }
  } else if (Number(register.total_sold || 0) > 0) {
    // Respaldo para arqueos históricos sin filas en payments
    cashSales = Number(register.total_sold || 0);
  }

  const totalTransfersReceived = transferSales + creditPaymentTransfer;
  const totalCreditPayments = creditPaymentCash + creditPaymentTransfer;
  const nonCashSales = totalTransfersReceived + creditSales;
  const totalSales =
    regPayments.length > 0
      ? cashSales + transferSales + creditSales
      : Number(register.total_sold || 0);

  let cashExpenses = 0;
  let nonCashExpenses = 0;

  if (regExpenses.length > 0) {
    for (const e of regExpenses) {
      const amount = Number(e.amount || 0);
      const cat = classifyPaymentMethod(e.payment_method);
      if (cat === "efectivo") {
        cashExpenses += amount;
      } else {
        nonCashExpenses += amount;
      }
    }
  } else if (Number(register.total_withdrawn || 0) > 0) {
    cashExpenses = Number(register.total_withdrawn || 0);
  }

  const totalExpenses =
    regExpenses.length > 0
      ? cashExpenses + nonCashExpenses
      : Number(register.total_withdrawn || 0);

  const expectedCashInDrawer = startAmount + cashSales + creditPaymentCash - cashExpenses;

  const paymentsByMethod = Array.from(methodMap.values()).sort(
    (a, b) => b.total - a.total
  );

  return {
    startAmount,
    cashSales,
    creditPaymentCash,
    transferSales,
    creditPaymentTransfer,
    totalTransfersReceived,
    totalCreditPayments,
    creditSales,
    nonCashSales,
    totalSales,
    cashExpenses,
    nonCashExpenses,
    totalExpenses,
    expectedCashInDrawer,
    paymentsByMethod,
    hasPaymentDetails: regPayments.length > 0,
  };
}

export function computeCashDifference(
  countedCash: number,
  expectedCashInDrawer: number
): number {
  return Math.round((Number(countedCash || 0) - Number(expectedCashInDrawer || 0)) * 100) / 100;
}
