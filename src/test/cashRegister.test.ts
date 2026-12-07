import { describe, it, expect } from "vitest";
import {
  computeCashRegisterBreakdown,
  computeCashDifference,
} from "@/lib/cashRegister";

describe("cash register breakdown (Efectivo vs Transferencias/Crédito)", () => {
  it("separates cash sales from transfers and credit when computing expected cash in drawer", () => {
    const register = {
      id: "reg-1",
      start_amount: 100000,
      total_sold: 185000,
      total_withdrawn: 15000,
    };

    const payments = [
      { id: "p1", cash_register_id: "reg-1", amount: 50000, method: "Efectivo" },
      { id: "p2", cash_register_id: "reg-1", amount: 80000, method: "Transferencia" },
      { id: "p3", cash_register_id: "reg-1", amount: 35000, method: "Nequi" },
      { id: "p4", cash_register_id: "reg-1", amount: 20000, method: "Crédito" },
      // Pago de otra caja: debe ignorarse
      { id: "p5", cash_register_id: "reg-other", amount: 999000, method: "Efectivo" },
    ];

    const expenses = [
      { id: "e1", cash_register_id: "reg-1", amount: 15000, payment_method: "Efectivo" },
    ];

    const b = computeCashRegisterBreakdown(register, payments, expenses);

    expect(b.cashSales).toBe(50000);
    expect(b.transferSales).toBe(115000); // 80k + 35k
    expect(b.creditSales).toBe(20000);
    expect(b.nonCashSales).toBe(135000);
    expect(b.totalSales).toBe(185000);
    expect(b.cashExpenses).toBe(15000);

    // Efectivo esperado en gaveta = 100,000 (base) + 50,000 (efectivo) - 15,000 (egreso efectivo) = 135,000
    expect(b.expectedCashInDrawer).toBe(135000);

    expect(computeCashDifference(135000, b.expectedCashInDrawer)).toBe(0);
    expect(computeCashDifference(130000, b.expectedCashInDrawer)).toBe(-5000);
  });

  it("ignores non-cash expenses when computing physical cash in drawer", () => {
    const register = {
      id: "reg-2",
      start_amount: 50000,
      total_sold: 40000,
      total_withdrawn: 30000,
    };

    const payments = [
      { id: "p1", cash_register_id: "reg-2", amount: 40000, method: "Efectivo" },
    ];

    const expenses = [
      { id: "e1", cash_register_id: "reg-2", amount: 10000, payment_method: "Efectivo" },
      { id: "e2", cash_register_id: "reg-2", amount: 20000, payment_method: "Transferencia" },
    ];

    const b = computeCashRegisterBreakdown(register, payments, expenses);
    expect(b.cashExpenses).toBe(10000);
    expect(b.nonCashExpenses).toBe(20000);
    expect(b.expectedCashInDrawer).toBe(80000); // 50k + 40k - 10k
  });

  it("handles mixed payments split across cash and transfer rows with exact per-method counts", () => {
    const register = {
      id: "reg-mix",
      start_amount: 100000,
      total_sold: 60000,
      total_withdrawn: 0,
    };

    // Un pedido pagado en Pago Mixto ($25.000 Efectivo + $25.000 Transferencia) + otro de $10.000 Transferencia
    const payments = [
      { id: "p1", cash_register_id: "reg-mix", amount: 25000, method: "Efectivo" },
      { id: "p2", cash_register_id: "reg-mix", amount: 25000, method: "Transferencia" },
      { id: "p3", cash_register_id: "reg-mix", amount: 10000, method: "Transferencia" },
    ];

    const b = computeCashRegisterBreakdown(register, payments, []);
    expect(b.cashSales).toBe(25000);
    expect(b.transferSales).toBe(35000);
    expect(b.expectedCashInDrawer).toBe(125000);

    const transferItems = b.paymentsByMethod.filter((m) => m.category === "transferencia");
    expect(transferItems).toEqual([
      { method: "Transferencia", category: "transferencia", total: 35000, count: 2 },
    ]);
  });

  it("includes cash and transfer credit abonos in drawer and bank totals without inflating shift sales", () => {
    const register = {
      id: "reg-abono",
      start_amount: 100000,
      total_sold: 130000,
      total_withdrawn: 0,
    };

    const payments = [
      { id: "p1", order_id: "ord-1", cash_register_id: "reg-abono", amount: 50000, method: "Efectivo" },
      { id: "p2", order_id: "ord-2", cash_register_id: "reg-abono", amount: 30000, method: "Transferencia" },
      // Abonos de crédito de clientes (order_id = null)
      { id: "p3", order_id: null, cash_register_id: "reg-abono", amount: 20000, method: "Efectivo" },
      { id: "p4", order_id: null, cash_register_id: "reg-abono", amount: 30000, method: "Transferencia" },
    ];

    const b = computeCashRegisterBreakdown(register, payments, []);
    expect(b.cashSales).toBe(50000);
    expect(b.creditPaymentCash).toBe(20000);
    expect(b.transferSales).toBe(30000);
    expect(b.creditPaymentTransfer).toBe(30000);
    expect(b.totalTransfersReceived).toBe(60000);
    expect(b.totalSales).toBe(80000); // Solo ventas reales del turno
    expect(b.expectedCashInDrawer).toBe(170000); // 100k base + 50k ventas + 20k abono efec.
  });

  it("falls back cleanly to register totals when legacy register has no payment rows", () => {
    const register = {
      id: "reg-legacy",
      start_amount: 100000,
      total_sold: 60000,
      total_withdrawn: 10000,
    };

    const b = computeCashRegisterBreakdown(register, [], []);
    expect(b.hasPaymentDetails).toBe(false);
    expect(b.cashSales).toBe(60000);
    expect(b.expectedCashInDrawer).toBe(150000);
  });
});
