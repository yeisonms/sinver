import { describe, it, expect } from "vitest";
import {
  formatPaymentMethodDisplay,
  validatePaymentAdjustment,
  buildPaymentChangeAuditNote,
  resolveOrderPaymentTotal,
} from "@/lib/paymentAdjustment";

describe("paymentAdjustment — Cambio de Método de Pago en Ventas", () => {
  it("formatea correctamente pago único y pago mixto sin duplicar nombres", () => {
    expect(
      formatPaymentMethodDisplay([{ method: "Efectivo", amount: 50000 }])
    ).toBe("Efectivo");

    expect(
      formatPaymentMethodDisplay([
        { method: "Efectivo", amount: 20000 },
        { method: "Nequi", amount: 30000 },
      ])
    ).toBe("Mixto (Efectivo + Nequi)");

    expect(
      formatPaymentMethodDisplay([
        { method: "Efectivo", amount: 50000 },
        { method: "Nequi", amount: 0 },
      ])
    ).toBe("Efectivo");
  });

  it("resuelve el total real priorizando la suma de payments (incluye propina) o fallback", () => {
    expect(
      resolveOrderPaymentTotal(
        { total_amount: 40000, tip_amount: 4000 },
        [{ amount: 44000 }]
      )
    ).toBe(44000);

    expect(
      resolveOrderPaymentTotal({ total_amount: 40000, tip_amount: 4000 }, [])
    ).toBe(44000);
  });

  it("valida motivo, cuadre de suma, cliente obligatorio en crédito y método distinto", () => {
    const noReason = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [{ method: "Efectivo", amount: 50000 }],
      previousLabel: "Transferencia",
      reason: "  ",
      hasCustomerForCredit: false,
    });
    expect(noReason.valid).toBe(false);

    const badSum = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [
        { method: "Efectivo", amount: 20000 },
        { method: "Nequi", amount: 25000 },
      ],
      previousLabel: "Transferencia",
      reason: "Ajuste caja",
      hasCustomerForCredit: false,
    });
    expect(badSum.valid).toBe(false);

    const noCust = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [{ method: "Crédito", amount: 50000 }],
      previousLabel: "Efectivo",
      reason: "Cliente pidió fiado",
      hasCustomerForCredit: false,
    });
    expect(noCust.valid).toBe(false);

    const sameMethod = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [{ method: "efectivo", amount: 50000 }],
      previousLabel: "Efectivo",
      reason: "Prueba",
      hasCustomerForCredit: false,
    });
    expect(sameMethod.valid).toBe(false);

    const okSingle = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [{ method: "Efectivo", amount: 50000 }],
      previousLabel: "Transferencia",
      reason: "Cajero se equivocó al cobrar, pagó en efectivo",
      hasCustomerForCredit: false,
    });
    expect(okSingle.valid).toBe(true);
    expect(okSingle.newLabel).toBe("Efectivo");
    expect(okSingle.creditAmount).toBe(0);

    const okMixed = validatePaymentAdjustment({
      targetTotal: 50000,
      splits: [
        { method: "Efectivo", amount: 30000 },
        { method: "Crédito", amount: 20000 },
      ],
      previousLabel: "Efectivo",
      reason: "Solo abonó 30 mil en efectivo y el resto fiado",
      hasCustomerForCredit: true,
    });
    expect(okMixed.valid).toBe(true);
    expect(okMixed.newLabel).toBe("Mixto (Efectivo + Crédito)");
    expect(okMixed.creditAmount).toBe(20000);
  });

  it("construye nota auditable preservando observaciones previas de la orden", () => {
    const fixedDate = new Date(2026, 11, 10, 21, 15);
    const note = buildPaymentChangeAuditNote({
      existingNotes: "Sin cebolla",
      oldMethod: "Transferencia",
      newMethod: "Efectivo",
      reason: "Cliente entregó billete",
      actorName: "Yeison",
      at: fixedDate,
    });

    expect(note).toBe(
      "Sin cebolla · [Cambio pago 10/12 21:15 por Yeison: Transferencia → Efectivo | Motivo: Cliente entregó billete]"
    );
  });
});
