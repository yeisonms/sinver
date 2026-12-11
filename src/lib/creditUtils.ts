import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import {
  classifyPaymentMethod,
  formatWhatsAppPhone,
  type PaymentSplit,
} from "@/lib/deliveryUtils";
import type { CreditTransaction, Customer } from "@/types/database";

export interface CustomerCreditSummary {
  customer: Customer;
  totalCharged: number;
  totalPaid: number;
  balance: number;
  chargeCount: number;
  paymentCount: number;
  lastActivityAt: string | null;
  transactions: CreditTransaction[];
}

export interface CreditModuleKpis {
  totalReceivable: number;
  debtorsCount: number;
  todayCharges: number;
  todayPayments: number;
  totalChargedAll: number;
  totalPaidAll: number;
}

export function isMissingCreditTableError(err: unknown): boolean {
  const e = err as { message?: string; code?: string } | null;
  const msg = String(e?.message || "").toLowerCase();
  return (
    e?.code === "42P01" ||
    e?.code === "PGRST205" ||
    (msg.includes("credit_transactions") &&
      (msg.includes("does not exist") || msg.includes("could not find")))
  );
}

/**
 * Calcula cuánto del cobro de un pedido corresponde a la categoría "credito",
 * tanto en Pago Único como en Pago Mixto.
 */
export function extractCreditAmountFromSplits(
  splits: PaymentSplit[] | undefined,
  fallbackMethod: string | null | undefined,
  fallbackTotal: number
): number {
  if (splits && splits.length > 0) {
    return splits
      .filter((s) => classifyPaymentMethod(s.method) === "credito")
      .reduce((acc, s) => acc + Math.max(0, Number(s.amount || 0)), 0);
  }
  if (classifyPaymentMethod(fallbackMethod) === "credito") {
    return Math.max(0, Number(fallbackTotal || 0));
  }
  return 0;
}

function toColombiaDateKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Agrega los movimientos de crédito por cliente y calcula los KPIs globales del módulo.
 */
export function computeCustomerCreditSummaries(
  customers: Customer[],
  transactions: CreditTransaction[],
  referenceDate: Date = new Date()
): { summaries: CustomerCreditSummary[]; kpis: CreditModuleKpis } {
  const todayKey = toColombiaDateKey(referenceDate);
  const customerMap = new Map<string, Customer>(customers.map((c) => [c.id, c]));
  const grouped = new Map<string, CreditTransaction[]>();

  let todayCharges = 0;
  let todayPayments = 0;
  let totalChargedAll = 0;
  let totalPaidAll = 0;

  for (const tx of transactions) {
    const amount = Number(tx.amount || 0);
    const txDay = toColombiaDateKey(tx.transaction_date);

    if (tx.type === "charge") {
      totalChargedAll += amount;
      if (txDay === todayKey) todayCharges += amount;
    } else {
      totalPaidAll += amount;
      if (txDay === todayKey) todayPayments += amount;
    }

    if (!grouped.has(tx.customer_id)) {
      grouped.set(tx.customer_id, []);
    }
    grouped.get(tx.customer_id)!.push(tx);
  }

  const summaries: CustomerCreditSummary[] = [];

  for (const [customerId, txs] of grouped.entries()) {
    const customer = customerMap.get(customerId) ?? {
      id: customerId,
      name: "Cliente eliminado",
      phone: null,
      address: null,
      notes: null,
    };

    const sortedTxs = [...txs].sort(
      (a, b) =>
        new Date(b.transaction_date).getTime() -
        new Date(a.transaction_date).getTime()
    );

    let totalCharged = 0;
    let totalPaid = 0;
    let chargeCount = 0;
    let paymentCount = 0;

    for (const tx of sortedTxs) {
      const amt = Number(tx.amount || 0);
      if (tx.type === "charge") {
        totalCharged += amt;
        chargeCount += 1;
      } else {
        totalPaid += amt;
        paymentCount += 1;
      }
    }

    const balance = Math.round((totalCharged - totalPaid) * 100) / 100;

    summaries.push({
      customer,
      totalCharged,
      totalPaid,
      balance,
      chargeCount,
      paymentCount,
      lastActivityAt: sortedTxs[0]?.transaction_date ?? null,
      transactions: sortedTxs,
    });
  }

  // Ordenar: primero quienes deben más, luego por última actividad y nombre
  summaries.sort((a, b) => {
    const aHasDebt = a.balance > 0 ? 1 : 0;
    const bHasDebt = b.balance > 0 ? 1 : 0;
    if (aHasDebt !== bHasDebt) return bHasDebt - aHasDebt;
    if (b.balance !== a.balance) return b.balance - a.balance;
    const aTime = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
    const bTime = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
    if (bTime !== aTime) return bTime - aTime;
    return a.customer.name.localeCompare(b.customer.name, "es");
  });

  let totalReceivable = 0;
  let debtorsCount = 0;
  for (const s of summaries) {
    if (s.balance > 0) {
      totalReceivable += s.balance;
      debtorsCount += 1;
    }
  }

  return {
    summaries,
    kpis: {
      totalReceivable,
      debtorsCount,
      todayCharges,
      todayPayments,
      totalChargedAll,
      totalPaidAll,
    },
  };
}

/**
 * Construye el enlace de WhatsApp precargado para recordatorio de cobro de crédito.
 */
export function buildCreditReminderWhatsAppUrl(params: {
  phone: string | null | undefined;
  customerName: string;
  balance: number;
  restaurantName?: string | null;
  recentCharges?: {
    transaction_date: string;
    amount: number;
    orderNumber?: number | null;
    notes?: string | null;
  }[];
}): string | null {
  const cleanPhone = formatWhatsAppPhone(params.phone);
  if (!cleanPhone) return null;

  const businessName =
    params.restaurantName?.trim() || "La Sinvergüencería Burguer";
  const formattedBalance = `$${Math.round(Math.max(0, params.balance)).toLocaleString("es-CO")}`;

  const detailLines =
    params.recentCharges && params.recentCharges.length > 0
      ? `\n\n📋 *Últimos registros:*\n` +
        params.recentCharges
          .slice(0, 5)
          .map((c) => {
            const dateLabel = format(new Date(c.transaction_date), "dd/MM");
            const desc = c.orderNumber
              ? `Pedido #${c.orderNumber}`
              : c.notes?.trim()
              ? c.notes.trim().slice(0, 40)
              : "Fiado";
            return `• ${dateLabel} - ${desc}: $${Math.round(c.amount).toLocaleString("es-CO")}`;
          })
          .join("\n")
      : "";

  const message =
    `¡Hola *${params.customerName.trim()}*! 👋🍔\n` +
    `Te saludamos de *${businessName}*.\n\n` +
    `Te escribimos amablemente para recordarte que tienes un saldo pendiente en tu cuenta de crédito por valor de *${formattedBalance}*.` +
    `${detailLines}\n\n` +
    `Cuando puedas realizar el pago en efectivo o por transferencia, por favor nos confirmas por este medio para registrar tu abono. ¡Muchas gracias por tu preferencia! 🙌`;

  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Registra el cargo de crédito asociado a un pedido cerrado con método Crédito (único o mixto).
 */
export async function recordOrderCreditCharge(params: {
  customer: Customer;
  orderId: string;
  orderNumber?: number | null;
  cashRegisterId: string | null;
  creditAmount: number;
  notes?: string;
  createdBy?: string | null;
}): Promise<{ ok: boolean; missingTable?: boolean; error?: string }> {
  if (params.creditAmount <= 0) return { ok: true };

  const noteText =
    params.notes?.trim() ||
    (params.orderNumber ? `Pedido #${params.orderNumber} a crédito` : "Pedido a crédito");

  const { error } = await supabase.from("credit_transactions" as any).insert({
    customer_id: params.customer.id,
    order_id: params.orderId,
    cash_register_id: params.cashRegisterId,
    type: "charge",
    amount: Math.round(params.creditAmount * 100) / 100,
    payment_method: "Crédito",
    notes: noteText,
    transaction_date: new Date().toISOString(),
    created_by: params.createdBy ?? null,
  });

  if (error) {
    if (isMissingCreditTableError(error)) {
      return { ok: false, missingTable: true, error: error.message };
    }
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

/**
 * Elimina los cargos de crédito (`type = 'charge'`) asociados a una orden
 * (por ejemplo cuando cambia de Crédito a Efectivo/Transferencia o se anula),
 * evitando dejar deuda fantasma en la cartera del cliente.
 */
export async function voidOrderCreditCharges(orderId: string): Promise<void> {
  const { error } = await supabase
    .from("credit_transactions" as any)
    .delete()
    .eq("order_id", orderId)
    .eq("type", "charge");

  if (error && !isMissingCreditTableError(error)) {
    throw error;
  }
}
