import { describe, it, expect } from "vitest";
import {
  extractCreditAmountFromSplits,
  computeCustomerCreditSummaries,
  buildCreditReminderWhatsAppUrl,
} from "@/lib/creditUtils";
import type { CreditTransaction, Customer } from "@/types/database";

describe("credit module utilities", () => {
  it("extracts credit amount accurately from single and mixed payment splits", () => {
    expect(
      extractCreditAmountFromSplits(
        [{ method: "Crédito", amount: 45000 }],
        "Crédito",
        45000
      )
    ).toBe(45000);

    expect(
      extractCreditAmountFromSplits(
        [
          { method: "Efectivo", amount: 20000 },
          { method: "Crédito", amount: 30000 },
        ],
        "Mixto (Efectivo $20.000 + Crédito $30.000)",
        50000
      )
    ).toBe(30000);

    expect(
      extractCreditAmountFromSplits(
        [{ method: "Transferencia", amount: 25000 }],
        "Transferencia",
        25000
      )
    ).toBe(0);
  });

  it("computes per-customer balances and global receivable KPIs", () => {
    const customers: Customer[] = [
      { id: "c1", name: "Carlos Pérez", phone: "3001234567", address: null, notes: null },
      { id: "c2", name: "Ana Gómez", phone: "3109876543", address: null, notes: null },
    ];

    const txs: CreditTransaction[] = [
      {
        id: "t1",
        customer_id: "c1",
        order_id: "o1",
        cash_register_id: "r1",
        payment_id: null,
        type: "charge",
        amount: 50000,
        payment_method: "Crédito",
        notes: "Pedido #101",
        transaction_date: "2026-12-07T15:00:00.000Z",
        created_by: null,
        created_at: "2026-12-07T15:00:00.000Z",
      },
      {
        id: "t2",
        customer_id: "c1",
        order_id: null,
        cash_register_id: "r1",
        payment_id: "pay-1",
        type: "payment",
        amount: 20000,
        payment_method: "Efectivo",
        notes: "Abono parcial",
        transaction_date: "2026-12-07T16:00:00.000Z",
        created_by: null,
        created_at: "2026-12-07T16:00:00.000Z",
      },
      {
        id: "t3",
        customer_id: "c2",
        order_id: "o2",
        cash_register_id: "r1",
        payment_id: null,
        type: "charge",
        amount: 40000,
        payment_method: "Crédito",
        notes: "Pedido #102",
        transaction_date: "2026-12-06T20:00:00.000Z",
        created_by: null,
        created_at: "2026-12-06T20:00:00.000Z",
      },
      {
        id: "t4",
        customer_id: "c2",
        order_id: null,
        cash_register_id: "r1",
        payment_id: "pay-2",
        type: "payment",
        amount: 40000,
        payment_method: "Transferencia",
        notes: "Pago total",
        transaction_date: "2026-12-07T17:00:00.000Z",
        created_by: null,
        created_at: "2026-12-07T17:00:00.000Z",
      },
    ];

    const { summaries, kpis } = computeCustomerCreditSummaries(
      customers,
      txs,
      new Date("2026-12-07T18:00:00.000Z")
    );

    expect(summaries).toHaveLength(2);
    expect(summaries[0].customer.id).toBe("c1");
    expect(summaries[0].balance).toBe(30000);
    expect(summaries[1].customer.id).toBe("c2");
    expect(summaries[1].balance).toBe(0);

    expect(kpis.totalReceivable).toBe(30000);
    expect(kpis.debtorsCount).toBe(1);
    expect(kpis.todayCharges).toBe(50000);
    expect(kpis.todayPayments).toBe(60000);
  });

  it("builds a properly normalized Colombian WhatsApp reminder URL", () => {
    const url = buildCreditReminderWhatsAppUrl({
      phone: "300 555 1234",
      customerName: "Carlos",
      balance: 35000,
      restaurantName: "La Sinvergüencería Burguer",
      recentCharges: [
        {
          transaction_date: "2026-12-06T20:00:00.000Z",
          amount: 35000,
          orderNumber: 145,
        },
      ],
    });

    expect(url).not.toBeNull();
    expect(url!.startsWith("https://wa.me/573005551234?text=")).toBe(true);
    const decoded = decodeURIComponent(url!.split("?text=")[1]);
    expect(decoded).toContain("La Sinvergüencería Burguer");
    expect(decoded).toContain("Carlos");
    expect(decoded).toContain("35.000");
    expect(decoded).toContain("Pedido #145");
  });
});
