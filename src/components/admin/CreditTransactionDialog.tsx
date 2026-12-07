import { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Loader2,
  Banknote,
  Smartphone,
  BookOpenCheck,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CustomerCombobox,
  type CustomerSelection,
} from "@/components/restaurant/CustomerCombobox";
import { classifyPaymentMethod } from "@/lib/deliveryUtils";
import {
  useCreateCreditCharge,
  useCreateCreditPayment,
  useUpdateCreditTransaction,
  useCustomerCreditBalance,
} from "@/hooks/useCredits";
import type { CashRegister, CreditTransaction, Customer } from "@/types/database";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "charge" | "payment";
  defaultCustomer?: Customer | null;
  defaultBalance?: number;
  editingTransaction?: CreditTransaction | null;
  editingCustomer?: Customer | null;
}

export function CreditTransactionDialog({
  open,
  onOpenChange,
  mode,
  defaultCustomer = null,
  defaultBalance,
  editingTransaction = null,
  editingCustomer = null,
}: Props) {
  const { user } = useAuth();
  const isEditing = !!editingTransaction;
  const effectiveType = editingTransaction?.type ?? mode;

  const [customerSel, setCustomerSel] = useState<CustomerSelection>({
    customer: null,
    displayName: "",
  });
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Efectivo");
  const [cashRegisterId, setCashRegisterId] = useState<string>("none");
  const [txDate, setTxDate] = useState(format(new Date(), "yyyy-MM-dd'T'HH:mm"));
  const [notes, setNotes] = useState("");

  const createCharge = useCreateCreditCharge();
  const createPayment = useCreateCreditPayment();
  const updateTx = useUpdateCreditTransaction();

  // Métodos de pago activos (para abonos, excluimos la categoría 'credito')
  const { data: methods = [] } = useQuery({
    queryKey: ["active-payment-methods-credit-dialog"],
    enabled: open && effectiveType === "payment",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payment_methods")
        .select("id, name")
        .eq("is_active", true)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as { id: string; name: string }[];
    },
  });

  const nonCreditMethods = useMemo(() => {
    const filtered = methods.filter(
      (m) => classifyPaymentMethod(m.name) !== "credito"
    );
    if (filtered.length > 0) return filtered;
    return [
      { id: "fallback-cash", name: "Efectivo" },
      { id: "fallback-transfer", name: "Transferencia" },
    ];
  }, [methods]);

  // Cajas abiertas (para vincular automáticamente el abono a la caja en turno)
  const { data: openRegisters = [] } = useQuery<CashRegister[]>({
    queryKey: ["open-cash-registers-credit"],
    enabled: open && effectiveType === "payment",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cash_registers")
        .select("*")
        .eq("status", "open")
        .order("opened_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CashRegister[];
    },
    refetchOnMount: "always",
  });

  // Saldo actual del cliente seleccionado (útil al registrar abonos)
  const { data: fetchedBalance = 0 } = useCustomerCreditBalance(
    customerSel.customer?.id
  );
  const currentBalance =
    defaultCustomer &&
    customerSel.customer?.id === defaultCustomer.id &&
    typeof defaultBalance === "number"
      ? defaultBalance
      : fetchedBalance;

  // Inicializar campos al abrir
  useEffect(() => {
    if (!open) return;

    if (editingTransaction) {
      setCustomerSel({
        customer: editingCustomer ?? defaultCustomer ?? null,
        displayName: editingCustomer?.name ?? defaultCustomer?.name ?? "",
      });
      setAmount(String(Math.round(Number(editingTransaction.amount || 0))));
      setPaymentMethod(editingTransaction.payment_method || "Efectivo");
      setCashRegisterId(editingTransaction.cash_register_id || "none");
      setTxDate(
        format(new Date(editingTransaction.transaction_date), "yyyy-MM-dd'T'HH:mm")
      );
      setNotes(editingTransaction.notes || "");
    } else {
      setCustomerSel({
        customer: defaultCustomer ?? null,
        displayName: defaultCustomer?.name ?? "",
      });
      setAmount("");
      setPaymentMethod(nonCreditMethods[0]?.name || "Efectivo");
      setCashRegisterId(openRegisters[0]?.id ?? "none");
      setTxDate(format(new Date(), "yyyy-MM-dd'T'HH:mm"));
      setNotes("");
    }
  }, [open, editingTransaction, editingCustomer, defaultCustomer]);

  // Auto-seleccionar caja abierta recién cargada si no estamos editando
  useEffect(() => {
    if (
      open &&
      !editingTransaction &&
      effectiveType === "payment" &&
      cashRegisterId === "none" &&
      openRegisters.length > 0
    ) {
      setCashRegisterId(openRegisters[0].id);
    }
  }, [open, editingTransaction, effectiveType, cashRegisterId, openRegisters]);

  // Asegurar que el método por defecto sea uno válido
  useEffect(() => {
    if (
      open &&
      !editingTransaction &&
      effectiveType === "payment" &&
      nonCreditMethods.length > 0 &&
      !nonCreditMethods.some((m) => m.name === paymentMethod)
    ) {
      setPaymentMethod(nonCreditMethods[0].name);
    }
  }, [open, editingTransaction, effectiveType, nonCreditMethods, paymentMethod]);

  const numericAmount = Math.max(0, parseFloat(amount) || 0);
  const methodCategory = classifyPaymentMethod(paymentMethod);
  const isSubmitting =
    createCharge.isPending || createPayment.isPending || updateTx.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerSel.customer) {
      toast.error("Selecciona o crea un cliente primero.");
      return;
    }
    if (numericAmount <= 0) {
      toast.error("Ingresa un monto mayor a $0.");
      return;
    }

    const isoDate = new Date(txDate).toISOString();

    try {
      if (isEditing && editingTransaction) {
        await updateTx.mutateAsync({
          existing: editingTransaction,
          customer_id: customerSel.customer.id,
          amount: numericAmount,
          transaction_date: isoDate,
          notes,
          payment_method: effectiveType === "payment" ? paymentMethod : "Crédito",
          cash_register_id:
            effectiveType === "payment"
              ? cashRegisterId === "none"
                ? null
                : cashRegisterId
              : editingTransaction.cash_register_id,
        });
        toast.success("Movimiento actualizado correctamente");
      } else if (effectiveType === "payment") {
        await createPayment.mutateAsync({
          customer_id: customerSel.customer.id,
          amount: numericAmount,
          payment_method: paymentMethod,
          cash_register_id: cashRegisterId === "none" ? null : cashRegisterId,
          transaction_date: isoDate,
          notes,
          created_by: user?.id ?? null,
        });
        toast.success(
          cashRegisterId !== "none"
            ? `Abono de $${Math.round(numericAmount).toLocaleString("es-CO")} (${paymentMethod}) registrado y reflejado en caja`
            : `Abono de $${Math.round(numericAmount).toLocaleString("es-CO")} registrado`
        );
      } else {
        await createCharge.mutateAsync({
          customer_id: customerSel.customer.id,
          amount: numericAmount,
          transaction_date: isoDate,
          notes,
          created_by: user?.id ?? null,
        });
        toast.success(
          `Fiado de $${Math.round(numericAmount).toLocaleString("es-CO")} cargado a ${customerSel.customer.name}`
        );
      }
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "No se pudo guardar el registro");
    }
  };

  // Si estamos editando un abono cuya caja original ya fue cerrada, mostrarla en el select para no perder la referencia
  const showOriginalClosedRegister =
    isEditing &&
    editingTransaction?.cash_register_id &&
    !openRegisters.some((r) => r.id === editingTransaction.cash_register_id);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px] p-0 overflow-hidden">
        <DialogHeader
          className={
            effectiveType === "payment"
              ? "bg-emerald-600 px-4 py-3 text-left"
              : "bg-amber-500 px-4 py-3 text-left"
          }
        >
          <DialogTitle className="text-sm font-bold uppercase tracking-wide text-white flex items-center gap-2">
            {effectiveType === "payment" ? (
              <Banknote className="h-4 w-4" />
            ) : (
              <BookOpenCheck className="h-4 w-4" />
            )}
            {isEditing
              ? effectiveType === "payment"
                ? "Editar Abono de Crédito"
                : "Editar Registro de Fiado"
              : effectiveType === "payment"
              ? "Registrar Abono de Cliente"
              : "Registrar Fiado / Saldo Manual"}
          </DialogTitle>
          <DialogDescription className="text-xs text-white/85">
            {effectiveType === "payment"
              ? "El abono descuenta la deuda del cliente y entra a la caja seleccionada según el medio de pago."
              : "Úsalo para pasar deudas del cuaderno físico o registrar un crédito manual."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          {/* Cliente */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Cliente *</Label>
            <CustomerCombobox
              value={customerSel}
              onChange={setCustomerSel}
              allowUnregistered={false}
              placeholder="Buscar por nombre o número de teléfono..."
            />
            {customerSel.customer && (
              <div className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-muted/60">
                <span className="text-muted-foreground">
                  Tel: {customerSel.customer.phone || "Sin teléfono"}
                </span>
                <span className="font-semibold">
                  Saldo actual:{" "}
                  <span
                    className={
                      currentBalance > 0 ? "text-amber-700" : "text-emerald-700"
                    }
                  >
                    ${Math.round(Math.max(0, currentBalance)).toLocaleString("es-CO")}
                  </span>
                </span>
              </div>
            )}
          </div>

          {/* Monto */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">
                {effectiveType === "payment" ? "Valor del Abono *" : "Valor del Fiado *"}
              </Label>
              {effectiveType === "payment" && !isEditing && currentBalance > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAmount(String(Math.round(currentBalance / 2)))}
                    className="text-[11px] font-semibold px-2 py-0.5 rounded bg-muted hover:bg-muted/80 text-foreground"
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    onClick={() => setAmount(String(Math.round(currentBalance)))}
                    className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-800"
                  >
                    Pagar todo (${Math.round(currentBalance).toLocaleString("es-CO")})
                  </button>
                </div>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                $
              </span>
              <Input
                type="number"
                min={1}
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
                className="pl-7 text-base font-bold h-10"
              />
            </div>
            {effectiveType === "payment" &&
              !isEditing &&
              numericAmount > 0 &&
              currentBalance > 0 && (
                <p className="text-[11px] text-muted-foreground text-right">
                  Saldo restante después del abono:{" "}
                  <strong className="text-foreground">
                    $
                    {Math.round(
                      Math.max(0, currentBalance - numericAmount)
                    ).toLocaleString("es-CO")}
                  </strong>
                </p>
              )}
          </div>

          {/* Medio de pago y Caja (solo para Abonos) */}
          {effectiveType === "payment" && (
            <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Medio de pago *</Label>
                  <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                    <SelectTrigger className="h-9 text-xs bg-background capitalize">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {nonCreditMethods.map((m) => (
                        <SelectItem
                          key={m.id}
                          value={m.name}
                          className="capitalize text-xs"
                        >
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Reflejar en Caja</Label>
                  <Select value={cashRegisterId} onValueChange={setCashRegisterId}>
                    <SelectTrigger className="h-9 text-xs bg-background">
                      <SelectValue placeholder="Seleccionar caja" />
                    </SelectTrigger>
                    <SelectContent>
                      {openRegisters.map((r) => (
                        <SelectItem key={r.id} value={r.id} className="text-xs">
                          Caja abierta #{r.id.slice(0, 6)} ({format(new Date(r.opened_at), "dd/MM HH:mm")})
                        </SelectItem>
                      ))}
                      {showOriginalClosedRegister && (
                        <SelectItem
                          value={editingTransaction!.cash_register_id!}
                          className="text-xs"
                        >
                          Caja original #{editingTransaction!.cash_register_id!.slice(0, 6)} (Cerrada)
                        </SelectItem>
                      )}
                      <SelectItem value="none" className="text-xs text-muted-foreground">
                        Sin vincular a caja
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {cashRegisterId !== "none" ? (
                <div
                  className={
                    methodCategory === "efectivo"
                      ? "rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-2 text-[11px] text-emerald-900 flex items-center gap-2"
                      : "rounded-lg bg-violet-50 border border-violet-200 px-2.5 py-2 text-[11px] text-violet-900 flex items-center gap-2"
                  }
                >
                  {methodCategory === "efectivo" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <Smartphone className="h-3.5 w-3.5 text-violet-700 shrink-0" />
                  )}
                  <span>
                    {methodCategory === "efectivo"
                      ? "Se sumará al Efectivo Esperado en Gaveta de la caja seleccionada."
                      : "Se reflejará en Transferencias / Digital de la caja seleccionada (fuera de gaveta física)."}
                  </span>
                </div>
              ) : (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900 flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  <span>
                    {openRegisters.length === 0
                      ? "No hay ninguna caja abierta en este momento. El abono descontará la deuda pero no se sumará a ningún arqueo."
                      : "Abono sin caja: descontará la deuda del cliente pero no afectará el arqueo."}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Fecha y Notas */}
          <div className="grid grid-cols-1 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Fecha y hora *</Label>
              <Input
                type="datetime-local"
                required
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notas / Detalle</Label>
              <Textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  effectiveType === "payment"
                    ? "Ej: Abono en efectivo en mostrador, Nequi ref #..."
                    : "Ej: Saldo traído del cuaderno, 2 hamburguesas + gaseosa..."
                }
                className="text-xs resize-none"
              />
            </div>
          </div>

          <DialogFooter className="pt-1 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting || !customerSel.customer || numericAmount <= 0}
              className={
                effectiveType === "payment"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-amber-500 hover:bg-amber-600 text-white"
              }
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              {isEditing
                ? "Guardar cambios"
                : effectiveType === "payment"
                ? "Confirmar Abono"
                : "Guardar Fiado"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
