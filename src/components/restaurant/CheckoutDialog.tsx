import { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Plus, Trash2, Split, CreditCard, BookOpenCheck, Phone, AlertCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from "@/components/ui/drawer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  classifyPaymentMethod,
  formatSplitsSummary,
  type PaymentSplit,
} from "@/lib/deliveryUtils";
import { CustomerCombobox, type CustomerSelection } from "@/components/restaurant/CustomerCombobox";
import { useCustomerCreditBalance } from "@/hooks/useCredits";
import type { Customer } from "@/types/database";

interface SplitDraft {
  id: string;
  method: string;
  amount: string;
}

export interface CheckoutConfirmData {
  tipAmount: number;
  paymentMethod: string;
  grandTotal: number;
  splits: PaymentSplit[];
  creditAmount: number;
  creditCustomer: Customer | null;
  creditNotes: string;
}

interface CheckoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  consumedTotal: number;
  closing: boolean;
  /** Porcentaje de propina sugerida (ej: 2 para 2%). Si no se pasa se usa 0. */
  tipRate?: number;
  /** Cliente ya vinculado al pedido (si existe) para precargarlo cuando se cobra a Crédito */
  initialCustomerId?: string | null;
  onConfirm: (data: CheckoutConfirmData) => void;
}

export function CheckoutDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  consumedTotal,
  closing,
  tipRate = 0,
  initialCustomerId,
  onConfirm,
}: CheckoutDialogProps) {
  const { data: methods = [], isLoading: isLoadingMethods } = useQuery({
    queryKey: ["active-payment-methods"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payment_methods")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as { id: string; name: string }[];
    },
    enabled: open,
  });

  const [mode, setMode] = useState<"single" | "mixed">("single");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paidWith, setPaidWith] = useState("");
  const [mixedCashTendered, setMixedCashTendered] = useState("");
  const [splits, setSplits] = useState<SplitDraft[]>([]);

  const [tipInput, setTipInput] = useState("");
  const [tipEnabled, setTipEnabled] = useState(false);
  const [tipInitialized, setTipInitialized] = useState(false);
  const [creditCustomerSel, setCreditCustomerSel] = useState<CustomerSelection>({
    customer: null,
    displayName: "",
  });
  const [creditNotes, setCreditNotes] = useState("");
  const isMobile = useIsMobile();

  // Precargar cliente si el pedido ya tenía un customer_id asociado
  const { data: initialCustomer } = useQuery<Customer | null>({
    queryKey: ["customer-by-id", initialCustomerId],
    enabled: open && !!initialCustomerId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .eq("id", initialCustomerId!)
        .maybeSingle();
      if (error) return null;
      return data as Customer | null;
    },
  });

  const { data: existingDebtBalance = 0 } = useCustomerCreditBalance(
    creditCustomerSel.customer?.id
  );

  const suggestedTip = Math.round(consumedTotal * (tipRate / 100));
  const tipAmount = tipEnabled ? Math.max(0, parseFloat(tipInput) || 0) : 0;
  const grandTotal = Math.round(consumedTotal + tipAmount);

  // Métodos preferidos por defecto para Pago Mixto (Efectivo + Transferencia)
  const defaultCashMethod = useMemo(() => {
    return (
      methods.find((m) => classifyPaymentMethod(m.name) === "efectivo")?.name ||
      methods[0]?.name ||
      "Efectivo"
    );
  }, [methods]);

  const defaultTransferMethod = useMemo(() => {
    return (
      methods.find((m) => classifyPaymentMethod(m.name) === "transferencia")
        ?.name ||
      methods.find((m) => m.name !== defaultCashMethod)?.name ||
      "Transferencia"
    );
  }, [methods, defaultCashMethod]);

  // Reset al abrir el modal
  useEffect(() => {
    if (open) {
      setMode("single");
      setPaidWith("");
      setMixedCashTendered("");
      setTipInitialized(false);
      setTipEnabled(false);
      setTipInput("");
      setSplits([]);
      setCreditCustomerSel({ customer: null, displayName: "" });
      setCreditNotes("");
    }
  }, [open]);

  // Si llega el cliente precargado del pedido, rellenarlo automáticamente
  useEffect(() => {
    if (open && initialCustomer && !creditCustomerSel.customer) {
      setCreditCustomerSel({
        customer: initialCustomer,
        displayName: initialCustomer.name,
      });
    }
  }, [open, initialCustomer, creditCustomerSel.customer]);

  // Seleccionar método por defecto cuando carguen los métodos activos
  useEffect(() => {
    if (open && methods.length > 0 && !paymentMethod) {
      setPaymentMethod(methods[0].name);
    }
  }, [open, methods, paymentMethod]);

  // Inicializar filas de Pago Mixto cuando el usuario cambie a modo mixto
  useEffect(() => {
    if (open && mode === "mixed" && splits.length === 0 && methods.length > 0) {
      setSplits([
        { id: "s1", method: defaultCashMethod, amount: "" },
        { id: "s2", method: defaultTransferMethod, amount: "" },
      ]);
    }
  }, [open, mode, splits.length, methods.length, defaultCashMethod, defaultTransferMethod]);

  // Inicializar propina sugerida
  useEffect(() => {
    if (open && !tipInitialized && tipRate > 0 && consumedTotal > 0) {
      const calculated = Math.round(consumedTotal * (tipRate / 100));
      setTipInitialized(true);
      setTipEnabled(false);
      setTipInput(String(calculated));
    }
  }, [open, tipRate, consumedTotal, tipInitialized]);

  // Cálculos Pago Único
  const effectivePaid = paidWith === "" ? grandTotal : parseFloat(paidWith) || 0;
  const change = paidWith === "" ? 0 : effectivePaid - grandTotal;
  const isCashSingle = classifyPaymentMethod(paymentMethod) === "efectivo";

  // Cálculos Pago Mixto
  const parsedSplits = useMemo(
    () =>
      splits.map((s) => ({
        ...s,
        numAmount: Math.max(0, Math.round(parseFloat(s.amount) || 0)),
      })),
    [splits]
  );

  const mixedAssignedTotal = useMemo(
    () => parsedSplits.reduce((acc, s) => acc + s.numAmount, 0),
    [parsedSplits]
  );
  const mixedDifference = grandTotal - mixedAssignedTotal;

  const mixedCashAssigned = useMemo(
    () =>
      parsedSplits
        .filter((s) => classifyPaymentMethod(s.method) === "efectivo")
        .reduce((acc, s) => acc + s.numAmount, 0),
    [parsedSplits]
  );

  const effectiveMixedCashTendered =
    mixedCashTendered === ""
      ? mixedCashAssigned
      : parseFloat(mixedCashTendered) || 0;
  const mixedCashChange =
    mixedCashTendered === "" ? 0 : effectiveMixedCashTendered - mixedCashAssigned;

  const handleUpdateSplitAmount = (index: number, rawValue: string) => {
    setSplits((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], amount: rawValue };

      // Si son exactamente 2 medios de pago (ej. Efectivo + Transferencia), auto-calcular la otra parte al instante
      if (next.length === 2) {
        const entered = Math.max(0, Math.round(parseFloat(rawValue) || 0));
        const otherIndex = index === 0 ? 1 : 0;
        const remainder = Math.max(0, grandTotal - entered);
        next[otherIndex] = {
          ...next[otherIndex],
          amount: rawValue === "" ? "" : String(remainder),
        };
      }
      return next;
    });
  };

  const handleUpdateSplitMethod = (index: number, newMethod: string) => {
    setSplits((prev) =>
      prev.map((item, i) => (i === index ? { ...item, method: newMethod } : item))
    );
  };

  const handleFillHalfAndHalf = () => {
    const half1 = Math.floor(grandTotal / 2);
    const half2 = grandTotal - half1;
    setSplits([
      { id: "s1", method: defaultCashMethod, amount: String(half1) },
      { id: "s2", method: defaultTransferMethod, amount: String(half2) },
    ]);
  };

  const handleFillRemainder = (index: number) => {
    const othersSum = parsedSplits.reduce(
      (acc, s, i) => (i === index ? acc : acc + s.numAmount),
      0
    );
    const rem = Math.max(0, grandTotal - othersSum);
    setSplits((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, amount: String(rem) } : item
      )
    );
  };

  const handleAddSplitRow = () => {
    const usedMethods = new Set(splits.map((s) => s.method));
    const unused =
      methods.find((m) => !usedMethods.has(m.name))?.name ||
      methods[0]?.name ||
      "Efectivo";
    const rem = Math.max(0, grandTotal - mixedAssignedTotal);
    setSplits((prev) => [
      ...prev,
      {
        id: `s-${Date.now()}`,
        method: unused,
        amount: rem > 0 ? String(rem) : "",
      },
    ]);
  };

  const handleRemoveSplitRow = (index: number) => {
    if (splits.length <= 2) return;
    setSplits((prev) => prev.filter((_, i) => i !== index));
  };

  // Consolidar líneas válidas para guardar en BD
  const consolidatedMixedSplits = useMemo<PaymentSplit[]>(() => {
    const map = new Map<string, number>();
    for (const s of parsedSplits) {
      if (s.numAmount <= 0 || !s.method) continue;
      map.set(s.method, (map.get(s.method) || 0) + s.numAmount);
    }
    return Array.from(map.entries()).map(([method, amount]) => ({
      method,
      amount,
    }));
  }, [parsedSplits]);

  // Monto que se va a cargar a Crédito / Fiado (aplica tanto en Pago Único como Pago Mixto)
  const creditAmount = useMemo(() => {
    if (mode === "single") {
      return classifyPaymentMethod(paymentMethod) === "credito" ? grandTotal : 0;
    }
    return consolidatedMixedSplits
      .filter((s) => classifyPaymentMethod(s.method) === "credito")
      .reduce((acc, s) => acc + s.amount, 0);
  }, [mode, paymentMethod, grandTotal, consolidatedMixedSplits]);

  const requiresCreditCustomer = creditAmount > 0;
  const creditCustomerValid = !requiresCreditCustomer || !!creditCustomerSel.customer;

  const canSubmitSingle =
    (isCashSingle
      ? effectivePaid >= grandTotal
      : !!paymentMethod && grandTotal > 0) && creditCustomerValid;

  const canSubmitMixed =
    grandTotal > 0 &&
    mixedDifference === 0 &&
    consolidatedMixedSplits.length >= 1 &&
    (mixedCashAssigned === 0 || effectiveMixedCashTendered >= mixedCashAssigned) &&
    creditCustomerValid;

  const canSubmit = mode === "single" ? canSubmitSingle : canSubmitMixed;

  const handleConfirmClick = () => {
    if (mode === "single") {
      onConfirm({
        tipAmount,
        paymentMethod,
        grandTotal,
        splits: [{ method: paymentMethod, amount: grandTotal }],
        creditAmount,
        creditCustomer: requiresCreditCustomer ? creditCustomerSel.customer : null,
        creditNotes: requiresCreditCustomer ? creditNotes.trim() : "",
      });
    } else {
      const summaryLabel = formatSplitsSummary(consolidatedMixedSplits);
      onConfirm({
        tipAmount,
        paymentMethod: summaryLabel,
        grandTotal,
        splits: consolidatedMixedSplits,
        creditAmount,
        creditCustomer: requiresCreditCustomer ? creditCustomerSel.customer : null,
        creditNotes: requiresCreditCustomer ? creditNotes.trim() : "",
      });
    }
  };

  const checkoutContent = (
    <div className="space-y-4">
      {/* Conmutador Pago Único vs Pago Mixto */}
      <div className="grid grid-cols-2 gap-1.5 bg-muted p-1 rounded-xl">
        <button
          type="button"
          onClick={() => setMode("single")}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            mode === "single"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <CreditCard className="h-4 w-4 text-primary" />
          Pago Único
        </button>
        <button
          type="button"
          onClick={() => setMode("mixed")}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            mode === "mixed"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Split className="h-4 w-4 text-sky-600" />
          Pago Mixto
        </button>
      </div>

      {mode === "single" ? (
        <>
          {/* Payment method tiles */}
          <div>
            <p className="text-sm font-medium text-muted-foreground mb-2.5">
              Selecciona el medio de pago
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {isLoadingMethods ? (
                <div className="col-span-2 flex justify-center py-4">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : methods.length === 0 ? (
                <div className="col-span-2 text-sm text-muted-foreground text-center py-2">
                  No hay métodos de pago configurados.
                </div>
              ) : (
                methods.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    onClick={() => {
                      setPaymentMethod(m.name);
                      setPaidWith("");
                    }}
                    className={`flex flex-col items-start justify-center p-3.5 rounded-xl border-2 transition-all min-h-[64px] ${
                      paymentMethod === m.name
                        ? "border-primary bg-primary/5 shadow-sm"
                        : "border-border bg-card hover:border-muted-foreground/30"
                    }`}
                  >
                    <span className="text-base font-medium capitalize">{m.name}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Cash Calculator */}
          {isCashSingle && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-sm font-medium">Importe recibido</Label>
                <Input
                  type="number"
                  min={0}
                  value={paidWith}
                  onChange={(e) => setPaidWith(e.target.value)}
                  placeholder="0"
                  className="mt-1 h-11 text-lg"
                />
              </div>
              <div>
                <Label className="text-sm font-medium">Vuelto</Label>
                <p
                  className={`text-2xl font-bold mt-2 ${
                    paidWith === ""
                      ? "text-muted-foreground"
                      : change >= 0
                      ? "text-green-600"
                      : "text-destructive"
                  }`}
                >
                  ${" "}
                  {change >= 0
                    ? change.toLocaleString("es-CO", { minimumFractionDigits: 0 })
                    : `(${Math.abs(change).toLocaleString("es-CO")})`}
                </p>
              </div>
            </div>
          )}
        </>
      ) : (
        /* ─── MODO PAGO MIXTO (EJ. EFECTIVO + TRANSFERENCIA) ─── */
        <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-sky-900">
              Dividir cobro (${grandTotal.toLocaleString("es-CO")})
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs border-sky-300 text-sky-800 bg-white hover:bg-sky-100"
                onClick={handleFillHalfAndHalf}
              >
                50% / 50%
              </Button>
              {methods.length > 2 && splits.length < methods.length && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs bg-white gap-1"
                  onClick={handleAddSplitRow}
                >
                  <Plus className="h-3 w-3" /> Medio
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            {splits.map((row, idx) => (
              <div key={row.id} className="flex items-center gap-2">
                <Select
                  value={row.method}
                  onValueChange={(val) => handleUpdateSplitMethod(idx, val)}
                >
                  <SelectTrigger className="w-[140px] sm:w-[155px] h-10 bg-white text-xs sm:text-sm font-medium capitalize shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {methods.map((m) => (
                      <SelectItem key={m.id} value={m.name} className="capitalize">
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                    $
                  </span>
                  <Input
                    type="number"
                    min={0}
                    value={row.amount}
                    onChange={(e) => handleUpdateSplitAmount(idx, e.target.value)}
                    placeholder="0"
                    className="h-10 pl-7 pr-16 bg-white text-base font-semibold"
                  />
                  {splits.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleFillRemainder(idx)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-sky-700 bg-sky-100 hover:bg-sky-200 px-1.5 py-0.5 rounded"
                    >
                      Resto
                    </button>
                  )}
                </div>

                {splits.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-muted-foreground hover:text-destructive shrink-0"
                    onClick={() => handleRemoveSplitRow(idx)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          {/* Estado de cuadre del Pago Mixto */}
          <div
            className={`rounded-lg px-3 py-2 text-xs font-semibold flex items-center justify-between ${
              mixedDifference === 0 && mixedAssignedTotal > 0
                ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                : mixedDifference > 0
                ? "bg-amber-100 text-amber-900 border border-amber-300"
                : "bg-red-100 text-red-900 border border-red-300"
            }`}
          >
            {mixedDifference === 0 && mixedAssignedTotal > 0 ? (
              <>
                <span>✅ Monto cuadrado exacto</span>
                <span>${mixedAssignedTotal.toLocaleString("es-CO")}</span>
              </>
            ) : mixedDifference > 0 ? (
              <>
                <span>Falta por asignar:</span>
                <span>${mixedDifference.toLocaleString("es-CO")}</span>
              </>
            ) : (
              <>
                <span>Excede el total por:</span>
                <span>${Math.abs(mixedDifference).toLocaleString("es-CO")}</span>
              </>
            )}
          </div>

          {/* Calculadora opcional de vuelto para la porción en Efectivo */}
          {mixedCashAssigned > 0 && (
            <div className="pt-2 border-t border-sky-200/80 grid grid-cols-2 gap-3 items-center">
              <div>
                <Label className="text-[11px] text-muted-foreground">
                  Billete recibido (sobre ${mixedCashAssigned.toLocaleString("es-CO")} efec.)
                </Label>
                <Input
                  type="number"
                  min={0}
                  value={mixedCashTendered}
                  onChange={(e) => setMixedCashTendered(e.target.value)}
                  placeholder={String(mixedCashAssigned)}
                  className="mt-1 h-9 bg-white text-sm"
                />
              </div>
              <div>
                <Label className="text-[11px] text-muted-foreground">
                  Vuelto a devolver
                </Label>
                <p
                  className={`text-lg font-bold mt-1 ${
                    mixedCashTendered === ""
                      ? "text-muted-foreground"
                      : mixedCashChange >= 0
                      ? "text-emerald-700"
                      : "text-destructive"
                  }`}
                >
                  ${" "}
                  {mixedCashChange >= 0
                    ? mixedCashChange.toLocaleString("es-CO")
                    : `(${Math.abs(mixedCashChange).toLocaleString("es-CO")})`}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Selección obligatoria de cliente cuando el cobro incluye Crédito / Fiado */}
      {requiresCreditCustomer && (
        <div className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-amber-900">
              <BookOpenCheck className="h-4 w-4 text-amber-700 shrink-0" />
              <span className="text-xs font-bold uppercase tracking-wide">
                Cliente del Crédito *
              </span>
            </div>
            <span className="text-xs font-bold text-amber-900 bg-amber-200/80 px-2 py-0.5 rounded-full tabular-nums">
              Fiado: ${creditAmount.toLocaleString("es-CO")}
            </span>
          </div>

          <CustomerCombobox
            value={creditCustomerSel}
            onChange={setCreditCustomerSel}
            allowUnregistered={false}
            placeholder="Buscar cliente por nombre o número de teléfono..."
          />

          {creditCustomerSel.customer ? (
            <div className="rounded-lg bg-white/90 border border-amber-200 p-2.5 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground flex items-center gap-1">
                  <Phone className="h-3 w-3" />
                  Teléfono:
                </span>
                {creditCustomerSel.customer.phone ? (
                  <span className="font-semibold text-foreground">
                    {creditCustomerSel.customer.phone}
                  </span>
                ) : (
                  <span className="text-amber-700 font-medium">
                    Sin teléfono (usa el lápiz ✏️ para agregarlo)
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Saldo actual en cartera:</span>
                <span className="font-semibold tabular-nums">
                  ${Math.max(0, existingDebtBalance).toLocaleString("es-CO")}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-amber-100 pt-1">
                <span className="font-semibold text-amber-950">Nuevo saldo total:</span>
                <span className="font-bold text-amber-900 tabular-nums">
                  ${Math.max(0, existingDebtBalance + creditAmount).toLocaleString("es-CO")}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-amber-900 flex items-center gap-1.5 font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              Busca el cliente por nombre o teléfono (o créalo aquí) para poder cobrar a crédito.
            </p>
          )}

          <div>
            <Label className="text-[11px] text-amber-900 font-medium">
              Nota del crédito (opcional)
            </Label>
            <Input
              value={creditNotes}
              onChange={(e) => setCreditNotes(e.target.value)}
              placeholder="Ej: Paga el viernes, pidió domicilio para el trabajo..."
              className="mt-1 h-9 bg-white text-xs"
            />
          </div>
        </div>
      )}

      {/* Tip section — toggle + editable input */}
      <div className="space-y-2 rounded-xl border border-border p-3 bg-muted/30">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-medium">Propina ({tipRate}%)</Label>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {tipEnabled ? "Sí" : "No"}
            </span>
            <Switch
              checked={tipEnabled}
              onCheckedChange={(v) => {
                setTipEnabled(v);
                if (v && tipInput === "") setTipInput(String(suggestedTip));
              }}
            />
          </div>
        </div>
        {tipEnabled && (
          <div className="flex items-center gap-2 pt-1">
            <span className="text-sm font-medium text-muted-foreground">$</span>
            <Input
              type="number"
              min={0}
              value={tipInput}
              onChange={(e) => setTipInput(e.target.value)}
              placeholder="0"
              className="h-10 text-base"
            />
            {suggestedTip > 0 && tipInput !== String(suggestedTip) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 text-xs"
                onClick={() => setTipInput(String(suggestedTip))}
              >
                Sugerida
              </Button>
            )}
          </div>
        )}
        {!tipEnabled && (
          <p className="text-xs text-muted-foreground">
            Sin propina para este cobro.
          </p>
        )}
      </div>

      {/* Totals */}
      <div className="border-t border-border pt-3 space-y-1.5">
        <div className="flex justify-between text-sm">
          <span>Cobro pedido</span>
          <span className="font-medium">
            ${consumedTotal.toLocaleString("es-CO", { minimumFractionDigits: 0 })}
          </span>
        </div>
        {tipAmount > 0 && (
          <div className="flex justify-between text-sm">
            <span>Propina</span>
            <span className="font-medium">
              ${tipAmount.toLocaleString("es-CO", { minimumFractionDigits: 0 })}
            </span>
          </div>
        )}
        <div className="flex justify-between text-lg font-bold pt-1">
          <span>Total a cobrar</span>
          <span>
            ${grandTotal.toLocaleString("es-CO", { minimumFractionDigits: 0 })}
          </span>
        </div>
      </div>
    </div>
  );

  const confirmButton = (
    <Button
      onClick={handleConfirmClick}
      disabled={closing || !canSubmit}
      className="w-full h-12 text-base font-semibold"
    >
      {closing && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
      Cobrar
    </Button>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[95vh]">
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </DrawerHeader>
          <div className="px-4 pb-2 overflow-auto flex-1">{checkoutContent}</div>
          <DrawerFooter>{confirmButton}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle ? (
            <DialogDescription>{subtitle}</DialogDescription>
          ) : (
            <DialogDescription className="sr-only">
              Detalles y confirmación de pago
            </DialogDescription>
          )}
        </DialogHeader>
        {checkoutContent}
        <DialogFooter>{confirmButton}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
