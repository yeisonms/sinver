import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Customer } from "@/types/database";

function isMissingAddressColumnError(err: unknown): boolean {
  const e = err as { message?: string; code?: string } | null;
  const msg = String(e?.message || "");
  return msg.includes("address") && (e?.code === "PGRST204" || msg.includes("column"));
}

export function useCustomers() {
  return useQuery<Customer[]>({
    queryKey: ["customers", "all"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Customer[];
    },
  });
}

export function useSearchCustomers(search: string) {
  return useQuery({
    queryKey: ["customers", "search", search],
    queryFn: async () => {
      if (!search || search.length < 1) return [];
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .or(`name.ilike.%${search}%,phone.ilike.%${search}%`)
        .order("name", { ascending: true })
        .limit(15);
      if (error) throw error;
      return data as Customer[];
    },
    enabled: search.length >= 1,
  });
}

export function useCreateCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (customer: Omit<Customer, "id" | "created_at">) => {
      let { data, error } = await supabase
        .from("customers")
        .insert(customer)
        .select()
        .single();

      // Respaldo si aún no se ejecutó setup-customers-management.sql (sin columna address)
      if (error && isMissingAddressColumnError(error)) {
        const { address: _ignored, ...legacyPayload } = customer;
        const retry = await supabase
          .from("customers")
          .insert(legacyPayload)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      return data as Customer;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });
}

export function useUpdateCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...updates
    }: Partial<Omit<Customer, "id" | "created_at">> & { id: string }) => {
      let { data, error } = await supabase
        .from("customers")
        .update(updates)
        .eq("id", id)
        .select()
        .single();

      // Respaldo si aún no existe columna address en BD
      if (error && isMissingAddressColumnError(error)) {
        const { address: _ignored, ...legacyUpdates } = updates;
        const retry = await supabase
          .from("customers")
          .update(legacyUpdates)
          .eq("id", id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      return data as Customer;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });
}

export function useDeleteCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      // Desvincular pedidos históricos para que la eliminación sea siempre segura sin borrar historial de ventas
      await supabase
        .from("orders")
        .update({ customer_id: null })
        .eq("customer_id", id);

      const { error } = await supabase.from("customers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });
}
