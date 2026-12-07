import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isMissingCreditTableError } from "@/lib/creditUtils";
import type { CreditTransaction, OrderItem } from "@/types/database";

export interface CreditOrderSummary {
  id: string;
  order_number: number;
  type: string;
  total_amount: number;
  created_at: string;
  items: OrderItem[];
}

export function useCreditTransactions() {
  return useQuery<{ rows: CreditTransaction[]; missingTable: boolean }>({
    queryKey: ["credit-transactions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("credit_transactions" as any)
        .select("*")
        .order("transaction_date", { ascending: false });

      if (error) {
        if (isMissingCreditTableError(error)) {
          return { rows: [], missingTable: true };
        }
        throw error;
      }

      const rows = ((data ?? []) as any[]).map((r) => ({
        ...r,
        amount: Number(r.amount || 0),
      })) as CreditTransaction[];

      return { rows, missingTable: false };
    },
    refetchOnMount: "always",
  });
}

export function useCustomerCreditBalance(customerId: string | null | undefined) {
  return useQuery<number>({
    queryKey: ["credit-balance", customerId],
    enabled: !!customerId,
    queryFn: async () => {
      if (!customerId) return 0;
      const { data, error } = await supabase
        .from("credit_transactions" as any)
        .select("type, amount")
        .eq("customer_id", customerId);

      if (error) {
        if (isMissingCreditTableError(error)) return 0;
        throw error;
      }

      let balance = 0;
      for (const row of (data ?? []) as any[]) {
        const amt = Number(row.amount || 0);
        if (row.type === "charge") balance += amt;
        else balance -= amt;
      }
      return Math.round(balance * 100) / 100;
    },
  });
}

export function useCreditOrdersDetails(orderIds: string[]) {
  const idsKey = [...new Set(orderIds.filter(Boolean))].sort().join(",");
  return useQuery<Record<string, CreditOrderSummary>>({
    queryKey: ["credit-orders-details", idsKey],
    enabled: idsKey.length > 0,
    queryFn: async () => {
      const ids = idsKey.split(",").filter(Boolean);
      if (ids.length === 0) return {};

      const [{ data: ordersData, error: oErr }, { data: itemsData, error: iErr }] =
        await Promise.all([
          supabase
            .from("orders")
            .select("id, order_number, type, total_amount, created_at")
            .in("id", ids),
          supabase
            .from("order_items")
            .select("id, order_id, product_id, quantity, unit_price, notes, modifiers, products:product_id(name)")
            .in("order_id", ids)
            .neq("status", "cancelado"),
        ]);

      if (oErr) throw oErr;
      if (iErr) throw iErr;

      const itemsByOrder = new Map<string, OrderItem[]>();
      for (const raw of (itemsData ?? []) as any[]) {
        const oid = raw.order_id as string;
        if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
        itemsByOrder.get(oid)!.push({
          id: raw.id,
          order_id: oid,
          product_id: raw.product_id,
          product_name: raw.products?.name ?? "Producto",
          quantity: Number(raw.quantity || 0),
          unit_price: Number(raw.unit_price || 0),
          notes: raw.notes ?? null,
          modifiers: raw.modifiers ?? [],
        });
      }

      const map: Record<string, CreditOrderSummary> = {};
      for (const o of (ordersData ?? []) as any[]) {
        map[o.id] = {
          id: o.id,
          order_number: o.order_number,
          type: o.type,
          total_amount: Number(o.total_amount || 0),
          created_at: o.created_at,
          items: itemsByOrder.get(o.id) ?? [],
        };
      }
      return map;
    },
  });
}

export function useCreateCreditCharge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      customer_id: string;
      amount: number;
      transaction_date: string;
      notes?: string | null;
      created_by?: string | null;
    }) => {
      const { data, error } = await supabase
        .from("credit_transactions" as any)
        .insert({
          customer_id: input.customer_id,
          order_id: null,
          cash_register_id: null,
          payment_id: null,
          type: "charge",
          amount: Math.round(input.amount * 100) / 100,
          payment_method: "Crédito",
          notes: input.notes?.trim() || "Saldo / fiado manual",
          transaction_date: input.transaction_date,
          created_by: input.created_by ?? null,
        })
        .select()
        .single();
      if (error) throw error;
      return data as unknown as CreditTransaction;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["credit-balance"] });
    },
  });
}

export function useCreateCreditPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      customer_id: string;
      amount: number;
      payment_method: string;
      cash_register_id: string | null;
      transaction_date: string;
      notes?: string | null;
      created_by?: string | null;
    }) => {
      const cleanAmount = Math.round(input.amount * 100) / 100;
      let paymentId: string | null = null;

      // Si se asocia a una caja (abierta o seleccionada), insertar en public.payments
      // con order_id = null para que se refleje automáticamente en Efectivo / Transferencias del Arqueo
      if (input.cash_register_id) {
        const { data: payRow, error: payErr } = await supabase
          .from("payments")
          .insert({
            order_id: null,
            cash_register_id: input.cash_register_id,
            amount: cleanAmount,
            method: input.payment_method,
          })
          .select("id")
          .single();
        if (payErr) throw payErr;
        paymentId = payRow.id;
      }

      const { data, error } = await supabase
        .from("credit_transactions" as any)
        .insert({
          customer_id: input.customer_id,
          order_id: null,
          cash_register_id: input.cash_register_id,
          payment_id: paymentId,
          type: "payment",
          amount: cleanAmount,
          payment_method: input.payment_method,
          notes: input.notes?.trim() || null,
          transaction_date: input.transaction_date,
          created_by: input.created_by ?? null,
        })
        .select()
        .single();

      if (error) {
        // Revertir pago en caja si falló la inserción en credit_transactions
        if (paymentId) {
          await supabase.from("payments").delete().eq("id", paymentId);
        }
        throw error;
      }

      return data as unknown as CreditTransaction;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["credit-balance"] });
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register-payments"] });
    },
  });
}

export function useUpdateCreditTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      existing: CreditTransaction;
      customer_id: string;
      amount: number;
      transaction_date: string;
      notes?: string | null;
      payment_method?: string | null;
      cash_register_id?: string | null;
    }) => {
      const cleanAmount = Math.round(input.amount * 100) / 100;
      const nextMethod =
        input.existing.type === "payment"
          ? input.payment_method || input.existing.payment_method || "Efectivo"
          : "Crédito";
      const nextRegisterId =
        input.existing.type === "payment"
          ? input.cash_register_id ?? null
          : input.existing.cash_register_id;

      let nextPaymentId = input.existing.payment_id;

      // Para abonos, mantener sincronizada la fila en public.payments mediante delete + insert
      // para que el trigger AFTER INSERT OR DELETE actualice cash_registers.total_sold con exactitud.
      if (input.existing.type === "payment") {
        const paymentChanged =
          Number(input.existing.amount) !== cleanAmount ||
          (input.existing.payment_method || "") !== nextMethod ||
          (input.existing.cash_register_id || null) !== nextRegisterId;

        if (paymentChanged) {
          if (input.existing.payment_id) {
            await supabase
              .from("payments")
              .delete()
              .eq("id", input.existing.payment_id);
            nextPaymentId = null;
          }

          if (nextRegisterId) {
            const { data: newPay, error: payErr } = await supabase
              .from("payments")
              .insert({
                order_id: null,
                cash_register_id: nextRegisterId,
                amount: cleanAmount,
                method: nextMethod,
              })
              .select("id")
              .single();
            if (payErr) throw payErr;
            nextPaymentId = newPay.id;
          }
        }
      }

      const { data, error } = await supabase
        .from("credit_transactions" as any)
        .update({
          customer_id: input.customer_id,
          amount: cleanAmount,
          transaction_date: input.transaction_date,
          notes: input.notes?.trim() || null,
          payment_method: nextMethod,
          cash_register_id: nextRegisterId,
          payment_id: nextPaymentId,
        })
        .eq("id", input.existing.id)
        .select()
        .single();

      if (error) throw error;
      return data as unknown as CreditTransaction;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["credit-balance"] });
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register-payments"] });
    },
  });
}

export function useDeleteCreditTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (tx: CreditTransaction) => {
      const { error } = await supabase
        .from("credit_transactions" as any)
        .delete()
        .eq("id", tx.id);
      if (error) throw error;

      // Si era un abono vinculado a caja, eliminar también su registro en public.payments
      if (tx.type === "payment" && tx.payment_id) {
        await supabase.from("payments").delete().eq("id", tx.payment_id);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["credit-balance"] });
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register-payments"] });
    },
  });
}
