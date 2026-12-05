import type { Order } from "@/types/database";

export type PaymentCategory = "efectivo" | "transferencia" | "credito";

export interface PaymentSplit {
  method: string;
  amount: number;
}

export function isMixedPaymentLabel(method: string | null | undefined): boolean {
  if (!method) return false;
  const low = method.toLowerCase().trim();
  return low.startsWith("mixto") || low.includes(" + ");
}

export function formatSplitsSummary(splits: PaymentSplit[]): string {
  const valid = splits.filter((s) => s.amount > 0 && s.method.trim());
  if (valid.length === 0) return "Efectivo";
  if (valid.length === 1) return valid[0].method;
  const parts = valid.map(
    (s) => `${s.method} $${Math.round(s.amount).toLocaleString("es-CO")}`
  );
  return `Mixto (${parts.join(" + ")})`;
}

/**
 * Clasifica cualquier nombre de método de pago individual configurado en el restaurante
 * en una de las 3 bolsas operativas del cuadre:
 * - Efectivo
 * - Transferencia (Nequi, Daviplata, Bancolombia, QR, Tarjeta, etc.)
 * - Crédito (Crédito, Fiado, Por cobrar, etc.)
 */
export function classifyPaymentMethod(method: string | null | undefined): PaymentCategory {
  if (!method) return "efectivo";
  const normalized = method
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  if (normalized.includes("efectivo") || normalized === "cash") {
    return "efectivo";
  }
  if (
    normalized.includes("credito") ||
    normalized.includes("fiado") ||
    normalized.includes("por cobrar") ||
    normalized.includes("cartera")
  ) {
    return "credito";
  }
  return "transferencia";
}

export function getPaymentBadgeClasses(method: string | null | undefined): string {
  if (isMixedPaymentLabel(method)) {
    return "bg-sky-100 text-sky-800 border-sky-300";
  }
  const cat = classifyPaymentMethod(method);
  if (cat === "efectivo") {
    return "bg-emerald-100 text-emerald-800 border-emerald-300";
  }
  if (cat === "credito") {
    return "bg-amber-100 text-amber-800 border-amber-300";
  }
  return "bg-violet-100 text-violet-800 border-violet-300";
}

/**
 * Devuelve las líneas reales de pago de una orden.
 * Prioriza los registros en `public.payments` (donde cada método del pago mixto
 * tiene su propia fila y monto exacto), con respaldo al campo `orders.payment_method`.
 */
export function resolveOrderPaymentSplits(
  order: {
    total_amount?: number | null;
    tip_amount?: number | null;
    payment_method?: string | null;
  },
  orderPayments?: { method: string | null; amount: number }[],
  includeTipInFallback = true
): PaymentSplit[] {
  if (orderPayments && orderPayments.length > 0) {
    const valid = orderPayments
      .map((p) => ({
        method: p.method || "Efectivo",
        amount: Number(p.amount) || 0,
      }))
      .filter((p) => p.amount > 0);
    if (valid.length > 0) return valid;
  }

  const fallbackTotal =
    (Number(order.total_amount) || 0) +
    (includeTipInFallback ? Number(order.tip_amount) || 0 : 0);

  return [
    {
      method: order.payment_method || "Efectivo",
      amount: fallbackTotal,
    },
  ];
}

/**
 * Obtiene el ID del domiciliario responsable del pedido.
 * Prioriza `delivery_person_id`; si aún no existe o es nulo, usa `waiter_id` como respaldo.
 */
export function getDeliveryPersonId(
  order: Order,
  roleByProfileId?: Record<string, string>
): string | null {
  if (order.delivery_person_id) return order.delivery_person_id;
  if (!order.waiter_id) return null;
  if (roleByProfileId) {
    if (roleByProfileId[order.waiter_id] === "domiciliario") {
      return order.waiter_id;
    }
    return null;
  }
  return order.waiter_id;
}

/**
 * Normaliza un número telefónico para enlaces `https://wa.me/`.
 * Si es un celular colombiano de 10 dígitos que inicia por 3 (ej. 3001234567),
 * le antepone automáticamente el indicativo 57 para que WhatsApp lo abra sin error.
 */
export function formatWhatsAppPhone(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  let digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (digits.length === 10 && digits.startsWith("3")) {
    digits = `57${digits}`;
  }
  return digits.length >= 10 ? digits : null;
}

/**
 * Construye el enlace `https://wa.me/...` con el mensaje precargado del domiciliario
 * avisándole al cliente que su pedido ya va en camino hacia el destino.
 */
export function buildDriverOnWayWhatsAppUrl(params: {
  phone: string | null | undefined;
  orderNumber: number;
  clientName?: string | null;
  deliveryAddress?: string | null;
  totalAmount?: number | null;
  restaurantName?: string | null;
  items?: { quantity: number; product_name?: string }[];
}): string | null {
  const cleanPhone = formatWhatsAppPhone(params.phone);
  if (!cleanPhone) return null;

  const clientGreeting = params.clientName?.trim()
    ? `¡Hola ${params.clientName.trim()}! 👋🛵`
    : "¡Hola! 👋🛵";

  const businessLine = params.restaurantName?.trim()
    ? `\nTe escribimos de *${params.restaurantName.trim()}*.`
    : "";

  const addressLine = params.deliveryAddress?.trim()
    ? `\n📍 *Destino:* ${params.deliveryAddress.trim()}`
    : "";

  const itemsLines =
    params.items && params.items.length > 0
      ? `\n\n📦 *Detalle de tu pedido:*\n` +
        params.items
          .map((i) => `• ${i.quantity}x ${i.product_name || "Producto"}`)
          .join("\n")
      : "";

  const totalLine =
    typeof params.totalAmount === "number" && params.totalAmount > 0
      ? `\n💰 *Total:* $${Math.round(params.totalAmount).toLocaleString("es-CO")}`
      : "";

  const message =
    `${clientGreeting}${businessLine}\n\n` +
    `Tu domicilio *Pedido #${params.orderNumber}* ya salió y se dirige hacia tu ubicación.${addressLine}` +
    `${itemsLines}${totalLine}\n\n` +
    `Por favor quédate muy pendiente del teléfono y de la puerta, ¡ya vamos en camino! 🙌`;

  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Reproduce un tono corto y agradable (doble campana suave) usando Web Audio API
 * cuando un domiciliario marca un domicilio como entregado/cerrado.
 */
export function playDeliveryCompletedSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [587.33, 880]; // D5 -> A5 chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.36);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Ignorar si el navegador bloquea WebAudio sin interacción previa
  }
}
