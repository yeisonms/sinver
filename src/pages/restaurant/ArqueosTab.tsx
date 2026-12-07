import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { format, startOfDay, endOfDay, differenceInMinutes } from "date-fns";
import {
  CalendarIcon,
  Loader2,
  Printer,
  Trash2,
  ArrowLeft,
  Smartphone,
  Banknote,
  CreditCard,
} from "lucide-react";
import { TransferReconciliationDialog } from "@/components/restaurant/TransferReconciliationDialog";
import { classifyPaymentMethod } from "@/lib/deliveryUtils";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";

interface CashRegister {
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

interface RegisterPaymentRow {
  cash_register_id: string | null;
  amount: number;
  method: string | null;
}

interface RegisterExpenseRow {
  cash_register_id: string | null;
  amount: number;
  payment_method: string | null;
}

interface RegisterBreakdown {
  cashSold: number;
  transferSold: number;
  creditSold: number;
  totalSalesAllMethods: number;
  transferByMethod: Record<string, number>;
  cashWithdrawn: number;
  otherWithdrawn: number;
  expectedCash: number;
  hasPaymentRows: boolean;
}

function computeRegisterBreakdown(
  r: CashRegister,
  payments: RegisterPaymentRow[],
  expenses: RegisterExpenseRow[]
): RegisterBreakdown {
  const hasPaymentRows = payments.length > 0;
  let cashSold = 0;
  let transferSold = 0;
  let creditSold = 0;
  const transferByMethod: Record<string, number> = {};

  if (hasPaymentRows) {
    for (const p of payments) {
      const amt = Number(p.amount) || 0;
      const cat = classifyPaymentMethod(p.method);
      if (cat === "efectivo") {
        cashSold += amt;
      } else if (cat === "credito") {
        creditSold += amt;
      } else {
        transferSold += amt;
        const label = p.method || "Transferencia";
        transferByMethod[label] = (transferByMethod[label] || 0) + amt;
      }
    }
  } else {
    // Respaldo para arqueos históricos antiguos que no tengan filas asociadas en payments
    cashSold = Number(r.total_sold) || 0;
  }

  let cashWithdrawn = 0;
  let otherWithdrawn = 0;

  if (expenses.length > 0) {
    for (const e of expenses) {
      const amt = Number(e.amount) || 0;
      const cat = classifyPaymentMethod(e.payment_method);
      if (cat === "efectivo") {
        cashWithdrawn += amt;
      } else {
        otherWithdrawn += amt;
      }
    }
  } else {
    cashWithdrawn = Number(r.total_withdrawn) || 0;
  }

  const totalSalesAllMethods = hasPaymentRows
    ? cashSold + transferSold + creditSold
    : Number(r.total_sold) || 0;

  // Efectivo físico esperado en el cajón = Base inicial + Ventas en Efectivo - Egresos en Efectivo
  // (Transferencias van al banco y Crédito es cartera aparte)
  const expectedCash = (Number(r.start_amount) || 0) + cashSold - cashWithdrawn;

  return {
    cashSold,
    transferSold,
    creditSold,
    totalSalesAllMethods,
    transferByMethod,
    cashWithdrawn,
    otherWithdrawn,
    expectedCash,
    hasPaymentRows,
  };
}

function formatDuration(openedAt: string, closedAt: string | null): string {
  if (!closedAt) return "—";
  const mins = differenceInMinutes(new Date(closedAt), new Date(openedAt));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

export default function ArqueosTab() {
  const now = new Date();
  const [dateFrom, setDateFrom] = useState<Date>(startOfDay(now));
  const [dateTo, setDateTo] = useState<Date>(endOfDay(now));
  const [showOpenDialog, setShowOpenDialog] = useState(false);
  const [showCloseDialog, setShowCloseDialog] = useState(false);
  const [startAmount, setStartAmount] = useState("");
  const [endAmount, setEndAmount] = useState("");
  const [openDate, setOpenDate] = useState(format(now, "yyyy-MM-dd"));
  const [openTime, setOpenTime] = useState(format(now, "HH:mm:ss"));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showReconcileDialog, setShowReconcileDialog] = useState(false);
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: registers = [], isLoading } = useQuery({
    queryKey: ["cash-registers", dateFrom.toISOString(), dateTo.toISOString()],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cash_registers")
        .select("*")
        .gte("opened_at", dateFrom.toISOString())
        .lte("opened_at", dateTo.toISOString())
        .order("opened_at", { ascending: false });
      if (error) throw error;
      return data as CashRegister[];
    },
  });

  const registerIdsKey = useMemo(
    () => registers.map((r) => r.id).sort().join(","),
    [registers]
  );

  // Consultar pagos asociados a estos arqueos para separar Efectivo vs Transferencias vs Crédito
  const { data: registerPayments = [] } = useQuery<RegisterPaymentRow[]>({
    queryKey: ["cash-register-payments", registerIdsKey],
    queryFn: async () => {
      const ids = registerIdsKey ? registerIdsKey.split(",") : [];
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from("payments")
        .select("cash_register_id, amount, method")
        .in("cash_register_id", ids);
      if (error) throw error;
      return (data ?? []) as RegisterPaymentRow[];
    },
    enabled: registerIdsKey.length > 0,
  });

  // Consultar gastos asociados a estos arqueos para descontar solo egresos en efectivo del cajón físico
  const { data: registerExpenses = [] } = useQuery<RegisterExpenseRow[]>({
    queryKey: ["cash-register-expenses", registerIdsKey],
    queryFn: async () => {
      const ids = registerIdsKey ? registerIdsKey.split(",") : [];
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from("expenses")
        .select("cash_register_id, amount, payment_method")
        .in("cash_register_id", ids);
      if (error) throw error;
      return (data ?? []) as RegisterExpenseRow[];
    },
    enabled: registerIdsKey.length > 0,
  });

  const breakdownByRegisterId = useMemo(() => {
    const payMap = new Map<string, RegisterPaymentRow[]>();
    for (const p of registerPayments) {
      if (!p.cash_register_id) continue;
      if (!payMap.has(p.cash_register_id)) payMap.set(p.cash_register_id, []);
      payMap.get(p.cash_register_id)!.push(p);
    }

    const expMap = new Map<string, RegisterExpenseRow[]>();
    for (const e of registerExpenses) {
      if (!e.cash_register_id) continue;
      if (!expMap.has(e.cash_register_id)) expMap.set(e.cash_register_id, []);
      expMap.get(e.cash_register_id)!.push(e);
    }

    const result = new Map<string, RegisterBreakdown>();
    for (const r of registers) {
      result.set(
        r.id,
        computeRegisterBreakdown(r, payMap.get(r.id) ?? [], expMap.get(r.id) ?? [])
      );
    }
    return result;
  }, [registers, registerPayments, registerExpenses]);

  const openCashMutation = useMutation({
    mutationFn: async ({ amount, dateTime }: { amount: number; dateTime: string }) => {
      const { error } = await supabase.from("cash_registers").insert({
        opened_by: user?.id ?? null,
        start_amount: amount,
        status: "open",
        total_sold: 0,
        total_withdrawn: 0,
        opened_at: dateTime,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      toast.success("Caja abierta correctamente");
      setShowOpenDialog(false);
      setStartAmount("");
    },
    onError: (err: any) => {
      toast.error("Error al abrir caja: " + err.message);
    },
  });

  const handleOpenCash = () => {
    const amount = parseFloat(startAmount) || 0;
    const dateTime = new Date(`${openDate}T${openTime}`).toISOString();
    openCashMutation.mutate({ amount, dateTime });
  };

  const closeCashMutation = useMutation({
    mutationFn: async ({ id, amount, dateTime }: { id: string; amount: number; dateTime: string }) => {
      const register = registers.find((r) => r.id === id);
      if (!register) throw new Error("Arqueo no encontrado");

      // Consultar pagos y egresos frescos directamente de BD al momento exacto del cierre
      const [{ data: freshPays, error: payErr }, { data: freshExps, error: expErr }] =
        await Promise.all([
          supabase
            .from("payments")
            .select("cash_register_id, amount, method")
            .eq("cash_register_id", id),
          supabase
            .from("expenses")
            .select("cash_register_id, amount, payment_method")
            .eq("cash_register_id", id),
        ]);

      if (payErr) throw payErr;
      if (expErr) throw expErr;

      const freshBreakdown = computeRegisterBreakdown(
        register,
        (freshPays ?? []) as RegisterPaymentRow[],
        (freshExps ?? []) as RegisterExpenseRow[]
      );

      // Diferencia real de caja física = Efectivo Contado - (Base + Ventas Efectivo - Egresos Efectivo)
      const difference = amount - freshBreakdown.expectedCash;

      const { error } = await supabase
        .from("cash_registers")
        .update({
          end_amount: amount,
          difference,
          status: "closed",
          closed_at: dateTime,
        })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register-payments"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register-expenses"] });
      toast.success("Caja cerrada correctamente (cuadre por efectivo físico)");
      setShowCloseDialog(false);
      setEndAmount("");
    },
    onError: (err: any) => {
      toast.error("Error al cerrar caja: " + err.message);
    },
  });

  const handleCloseCash = () => {
    if (!selectedId) return;
    const amount = parseFloat(endAmount) || 0;
    const dateTime = new Date(`${openDate}T${openTime}`).toISOString();
    closeCashMutation.mutate({ id: selectedId, amount, dateTime });
  };

  const handleOpenCloseDialog = () => {
    const n = new Date();
    setOpenDate(format(n, "yyyy-MM-dd"));
    setOpenTime(format(n, "HH:mm:ss"));
    setEndAmount("");
    setShowCloseDialog(true);
  };

  const handleOpenDialog = () => {
    const n = new Date();
    setOpenDate(format(n, "yyyy-MM-dd"));
    setOpenTime(format(n, "HH:mm:ss"));
    setStartAmount("");
    setShowOpenDialog(true);
  };

  const { data: profiles = [] } = useQuery({
    queryKey: ["all-profiles"],
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name");
      if (error) throw error;
      return data as { id: string; full_name: string }[];
    },
  });

  const profileMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.full_name])),
    [profiles]
  );

  const kpis = useMemo(() => {
    const count = registers.length;
    let totalCashSold = 0;
    let totalTransferSold = 0;
    let totalCreditSold = 0;
    for (const r of registers) {
      const b = breakdownByRegisterId.get(r.id);
      if (b) {
        totalCashSold += b.cashSold;
        totalTransferSold += b.transferSold;
        totalCreditSold += b.creditSold;
      }
    }
    const totalReal = registers.reduce((s, r) => s + (r.end_amount ?? 0), 0);
    const totalDiff = registers.reduce((s, r) => s + (r.difference ?? 0), 0);
    return {
      count,
      totalCashSold,
      totalTransferSold,
      totalCreditSold,
      totalReal,
      totalDiff,
    };
  }, [registers, breakdownByRegisterId]);

  const selectedRegister = registers.find((r) => r.id === selectedId);
  const selectedBreakdown = selectedRegister
    ? breakdownByRegisterId.get(selectedRegister.id)
    : undefined;

  const selectedRegisterColombiaDate = selectedRegister
    ? new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Bogota",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(selectedRegister.opened_at))
    : undefined;

  const closePreviewDiff =
    selectedBreakdown && endAmount !== ""
      ? (parseFloat(endAmount) || 0) - selectedBreakdown.expectedCash
      : null;

  return (
    <div className="flex h-full relative">
      <div
        className={cn(
          "flex-1 flex flex-col min-w-0 overflow-hidden",
          selectedId ? "hidden md:flex" : "flex"
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-card">
          <h1 className="text-sm font-bold tracking-tight uppercase text-foreground">
            Arqueos
          </h1>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-violet-300 text-violet-800 hover:bg-violet-50 text-xs h-8 gap-1.5 font-semibold"
              onClick={() => setShowReconcileDialog(true)}
            >
              <Smartphone className="h-3.5 w-3.5 text-violet-600" />
              Conciliar Transferencias
            </Button>
            <Button
              size="sm"
              className="bg-amber-500 hover:bg-amber-600 text-white text-xs h-8"
              onClick={handleOpenDialog}
            >
              Abrir la caja
            </Button>
          </div>
        </div>

        {/* Dialog Nuevo Arqueo */}
        <Dialog open={showOpenDialog} onOpenChange={setShowOpenDialog}>
          <DialogContent className="sm:max-w-[480px] p-0 overflow-hidden">
            <DialogHeader className="bg-amber-500 px-4 py-2 text-left">
              <DialogTitle className="text-sm font-bold uppercase tracking-wide text-white">
                Nuevo Arqueo de Caja
              </DialogTitle>
              <DialogDescription className="sr-only">
                Formulario para iniciar un nuevo arqueo de caja
              </DialogDescription>
            </DialogHeader>
            <div className="p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-28 shrink-0">
                  Hora de apertura *
                </label>
                <div className="flex items-center gap-2 flex-1">
                  <Input
                    type="date"
                    value={openDate}
                    onChange={(e) => setOpenDate(e.target.value)}
                    className="h-9 sm:h-8 text-xs flex-1"
                  />
                  <Input
                    type="time"
                    step="1"
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="h-9 sm:h-8 text-xs flex-1"
                  />
                </div>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-28 shrink-0">
                  Base Inicial *
                </label>
                <Input
                  type="number"
                  placeholder="0"
                  value={startAmount}
                  onChange={(e) => setStartAmount(e.target.value)}
                  min={0}
                  className="h-9 sm:h-8 text-xs border-amber-300 focus-visible:ring-amber-400 w-full sm:flex-1"
                />
              </div>
            </div>
            <DialogFooter className="px-4 pb-4 flex flex-col sm:flex-row gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowOpenDialog(false)}
                className="w-full sm:w-auto order-1 sm:order-none"
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                className="bg-amber-500 hover:bg-amber-600 text-white w-full sm:w-auto"
                onClick={handleOpenCash}
                disabled={openCashMutation.isPending}
              >
                {openCashMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Iniciar Arqueo"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog Cerrar Arqueo (cuadre por Efectivo físico vs Transferencias aparte) */}
        <Dialog open={showCloseDialog} onOpenChange={setShowCloseDialog}>
          <DialogContent className="sm:max-w-[500px] p-0 overflow-hidden">
            <DialogHeader className="bg-red-500 px-4 py-2 text-left">
              <DialogTitle className="text-sm font-bold uppercase tracking-wide text-white">
                Cerrar Arqueo de Caja
              </DialogTitle>
              <DialogDescription className="sr-only">
                Formulario para cerrar el arqueo de caja actual contando solo el efectivo físico
              </DialogDescription>
            </DialogHeader>
            <div className="p-4 space-y-4">
              {selectedRegister && selectedBreakdown && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-emerald-900 uppercase tracking-wide text-[11px] flex items-center gap-1.5">
                    <Banknote className="h-3.5 w-3.5" />
                    Resumen de Efectivo en Cajón
                  </div>
                  <div className="flex justify-between text-emerald-800">
                    <span>Base inicial</span>
                    <span>${selectedRegister.start_amount.toLocaleString("es-CO")}</span>
                  </div>
                  <div className="flex justify-between text-emerald-800">
                    <span>+ Ventas en Efectivo</span>
                    <span>${selectedBreakdown.cashSold.toLocaleString("es-CO")}</span>
                  </div>
                  <div className="flex justify-between text-emerald-800">
                    <span>- Egresos en Efectivo</span>
                    <span>${selectedBreakdown.cashWithdrawn.toLocaleString("es-CO")}</span>
                  </div>
                  <Separator className="bg-emerald-200" />
                  <div className="flex justify-between font-bold text-sm text-emerald-950">
                    <span>Efectivo esperado en caja</span>
                    <span>${selectedBreakdown.expectedCash.toLocaleString("es-CO")}</span>
                  </div>
                  {(selectedBreakdown.transferSold > 0 || selectedBreakdown.creditSold > 0) && (
                    <div className="pt-1 text-[11px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>
                        📱 Transferencias (banco aparte):{" "}
                        <strong className="text-violet-800">
                          ${selectedBreakdown.transferSold.toLocaleString("es-CO")}
                        </strong>
                      </span>
                      {selectedBreakdown.creditSold > 0 && (
                        <span>
                          📝 Crédito:{" "}
                          <strong className="text-amber-800">
                            ${selectedBreakdown.creditSold.toLocaleString("es-CO")}
                          </strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-32 shrink-0">
                  Hora de cierre *
                </label>
                <div className="flex items-center gap-2 flex-1">
                  <Input
                    type="date"
                    value={openDate}
                    onChange={(e) => setOpenDate(e.target.value)}
                    className="h-9 sm:h-8 text-xs flex-1"
                  />
                  <Input
                    type="time"
                    step="1"
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="h-9 sm:h-8 text-xs flex-1"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                  <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-32 shrink-0">
                    Efectivo Contado *
                  </label>
                  <Input
                    type="number"
                    placeholder="Solo billetes y monedas"
                    value={endAmount}
                    onChange={(e) => setEndAmount(e.target.value)}
                    min={0}
                    className="h-9 sm:h-8 text-xs border-red-300 focus-visible:ring-red-400 w-full sm:flex-1"
                  />
                </div>
                {closePreviewDiff !== null && (
                  <div className="flex justify-end text-xs font-semibold">
                    <span
                      className={cn(
                        closePreviewDiff === 0
                          ? "text-emerald-700"
                          : closePreviewDiff > 0
                          ? "text-blue-700"
                          : "text-red-600"
                      )}
                    >
                      {closePreviewDiff === 0
                        ? "✅ Caja física cuadrada ($0)"
                        : closePreviewDiff > 0
                        ? `Sobrante en efectivo: +$${closePreviewDiff.toLocaleString("es-CO")}`
                        : `Faltante en efectivo: -$${Math.abs(closePreviewDiff).toLocaleString("es-CO")}`}
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-violet-200 bg-violet-50/70 p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-violet-900 font-medium">
                  Verifica aparte las transferencias en banco con transferYA
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs border-violet-300 text-violet-800 bg-white hover:bg-violet-100 shrink-0 gap-1"
                  onClick={() => setShowReconcileDialog(true)}
                >
                  <Smartphone className="h-3 w-3" />
                  Conciliar
                </Button>
              </div>
            </div>
            <DialogFooter className="px-4 pb-4 flex flex-col sm:flex-row sm:justify-end gap-2 sm:gap-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowCloseDialog(false)}
                className="w-full sm:w-auto order-1 sm:order-none"
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="w-full sm:w-auto"
                onClick={handleCloseCash}
                disabled={closeCashMutation.isPending}
              >
                {closeCashMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Confirmar Cierre"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Filters */}
        <div className="border-b border-border bg-card px-4 py-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground">Desde:</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                  <CalendarIcon className="h-3 w-3" />
                  {format(dateFrom, "dd/MM/yy")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={dateFrom}
                  onSelect={(d) => d && setDateFrom(startOfDay(d))}
                  className="p-3 pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
            <span className="text-xs text-muted-foreground">Hasta:</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                  <CalendarIcon className="h-3 w-3" />
                  {format(dateTo, "dd/MM/yy")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={dateTo}
                  onSelect={(d) => d && setDateTo(endOfDay(d))}
                  className="p-3 pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* KPIs */}
        <div className="flex items-center gap-5 overflow-x-auto border-b border-border bg-card px-4 py-2">
          <div className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">Arqueos</div>
            <div className="text-sm font-bold text-foreground">{kpis.count}</div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">Ventas Efectivo</div>
            <div className="text-sm font-bold text-emerald-700">
              ${kpis.totalCashSold.toLocaleString("es-CO")}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">Transferencias</div>
            <div className="text-sm font-bold text-violet-700">
              ${kpis.totalTransferSold.toLocaleString("es-CO")}
            </div>
          </div>
          {kpis.totalCreditSold > 0 && (
            <div className="text-right shrink-0">
              <div className="text-[10px] text-muted-foreground">Crédito</div>
              <div className="text-sm font-bold text-amber-700">
                ${kpis.totalCreditSold.toLocaleString("es-CO")}
              </div>
            </div>
          )}
          <div className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">Efectivo Contado</div>
            <div className="text-sm font-bold text-foreground">
              ${kpis.totalReal.toLocaleString("es-CO")}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">Diferencia Efec.</div>
            <div
              className={cn(
                "text-sm font-bold",
                kpis.totalDiff >= 0 ? "text-green-600" : "text-red-600"
              )}
            >
              ${kpis.totalDiff.toLocaleString("es-CO")}
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto">
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="text-[11px]">
                  <TableHead className="pl-4">Número</TableHead>
                  <TableHead>Apertura</TableHead>
                  <TableHead>Cierre</TableHead>
                  <TableHead className="hidden lg:table-cell">Tiempo</TableHead>
                  <TableHead>Cajero</TableHead>
                  <TableHead className="text-right">Base</TableHead>
                  <TableHead className="text-right text-emerald-700">Efectivo</TableHead>
                  <TableHead className="text-right text-violet-700">Transf.</TableHead>
                  <TableHead className="text-right">Egresos Ef.</TableHead>
                  <TableHead className="text-right">Esperado Ef.</TableHead>
                  <TableHead className="text-right">Contado</TableHead>
                  <TableHead className="text-right">Diferencia</TableHead>
                  <TableHead className="text-center pr-4">Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {registers.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={13}
                      className="text-center text-muted-foreground py-8 text-sm"
                    >
                      Sin arqueos en este rango.
                    </TableCell>
                  </TableRow>
                )}
                {registers.map((r) => {
                  const isOpen = r.status === "open";
                  const b = breakdownByRegisterId.get(r.id);
                  const expectedCash = b
                    ? b.expectedCash
                    : r.start_amount + r.total_sold - r.total_withdrawn;
                  return (
                    <TableRow
                      key={r.id}
                      onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}
                      className={cn(
                        "cursor-pointer text-xs border-l-4 transition-colors",
                        isOpen ? "border-l-red-500" : "border-l-green-500",
                        r.id === selectedId
                          ? "bg-amber-100/80 hover:bg-amber-100/80"
                          : "hover:bg-muted/40"
                      )}
                    >
                      <TableCell className="font-mono pl-4">{r.id.slice(0, 8)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {format(new Date(r.opened_at), "dd/MM/yy HH:mm")}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {r.closed_at ? format(new Date(r.closed_at), "dd/MM/yy HH:mm") : "—"}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {formatDuration(r.opened_at, r.closed_at)}
                      </TableCell>
                      <TableCell>{r.opened_by ? profileMap[r.opened_by] ?? "" : ""}</TableCell>
                      <TableCell className="text-right">
                        ${r.start_amount.toLocaleString("es-CO")}
                      </TableCell>
                      <TableCell className="text-right font-medium text-emerald-700">
                        ${(b?.cashSold ?? r.total_sold).toLocaleString("es-CO")}
                      </TableCell>
                      <TableCell className="text-right font-medium text-violet-700">
                        ${(b?.transferSold ?? 0).toLocaleString("es-CO")}
                      </TableCell>
                      <TableCell className="text-right">
                        ${(b?.cashWithdrawn ?? r.total_withdrawn).toLocaleString("es-CO")}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        ${expectedCash.toLocaleString("es-CO")}
                      </TableCell>
                      <TableCell className="text-right">
                        {r.end_amount !== null
                          ? `$${r.end_amount.toLocaleString("es-CO")}`
                          : "—"}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-medium",
                          (r.difference ?? 0) >= 0 ? "text-green-600" : "text-red-600"
                        )}
                      >
                        {r.difference !== null
                          ? `$${r.difference.toLocaleString("es-CO")}`
                          : "—"}
                      </TableCell>
                      <TableCell className="text-center pr-4">
                        <span
                          className={cn(
                            "inline-block text-[10px] font-semibold px-2 py-0.5 rounded",
                            isOpen
                              ? "bg-red-100 text-red-700 border border-red-300"
                              : "bg-green-100 text-green-700 border border-green-300"
                          )}
                        >
                          {isOpen ? "Abierta" : "Cerrada"}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </div>

      {/* Right: Detail panel */}
      <div
        className={cn(
          "w-full md:w-80 border-l border-border flex-col shrink-0 bg-card absolute md:static inset-0 z-10 md:z-auto h-full overflow-hidden",
          selectedId ? "flex" : "hidden md:flex"
        )}
      >
        <div className="flex items-center justify-between px-4 py-2 bg-amber-500">
          <div className="flex items-center gap-2">
            <button
              className="md:hidden text-white hover:opacity-80 active:opacity-60 transition-opacity"
              onClick={() => setSelectedId(null)}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-sm font-bold uppercase tracking-wide text-white">
              Arqueo de Caja
            </h2>
          </div>
          <div className="flex items-center gap-0.5">
            {selectedRegister?.status === "open" && (
              <Button
                size="sm"
                variant="destructive"
                className="h-7 text-xs px-2 mr-2"
                onClick={handleOpenCloseDialog}
              >
                Cerrar Caja
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-white hover:bg-amber-600"
            >
              <Printer className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-white hover:bg-amber-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {selectedRegister && selectedBreakdown ? (
          <ScrollArea className="flex-1">
            <div className="p-4 space-y-4">
              {/* Acceso rápido a conciliación bancaria */}
              <Button
                variant="outline"
                size="sm"
                className="w-full h-8 text-xs font-semibold border-violet-300 text-violet-800 bg-violet-50/60 hover:bg-violet-100 gap-1.5"
                onClick={() => setShowReconcileDialog(true)}
              >
                <Smartphone className="h-3.5 w-3.5 text-violet-600" />
                Conciliar Transferencias (transferYA)
              </Button>

              {/* Info general */}
              <div className="space-y-2">
                {[
                  {
                    label: "Hora de apertura",
                    value: format(new Date(selectedRegister.opened_at), "dd/MM/yy HH:mm:ss"),
                  },
                  {
                    label: "Creado Por",
                    value: selectedRegister.opened_by
                      ? profileMap[selectedRegister.opened_by] ?? ""
                      : "",
                  },
                  {
                    label: "Hora de cierre",
                    value: selectedRegister.closed_at
                      ? format(new Date(selectedRegister.closed_at), "dd/MM/yy HH:mm:ss")
                      : "—",
                  },
                  {
                    label: "Estado",
                    value: selectedRegister.status === "open" ? "Abierto" : "Cerrado",
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-start">
                    <span className="text-xs text-muted-foreground w-28 shrink-0">
                      {row.label}
                    </span>
                    <span className="text-xs font-medium text-foreground">{row.value}</span>
                  </div>
                ))}
              </div>

              <Separator />

              {/* 1. CAJA FÍSICA (SOLO EFECTIVO) */}
              <div>
                <div className="bg-emerald-50 border-y border-emerald-200 px-3 py-1.5 -mx-4 mb-3 flex items-center gap-1.5">
                  <Banknote className="h-3.5 w-3.5 text-emerald-700" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                    Efectivo Físico (Cajón)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Base Inicial</span>
                    <span className="font-medium text-foreground">
                      ${selectedRegister.start_amount.toLocaleString("es-CO")}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">+ Ventas en Efectivo</span>
                    <span className="font-semibold text-emerald-700">
                      ${selectedBreakdown.cashSold.toLocaleString("es-CO")}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">- Egresos en Efectivo</span>
                    <span className="font-medium text-foreground">
                      ${selectedBreakdown.cashWithdrawn.toLocaleString("es-CO")}
                    </span>
                  </div>
                  <Separator />
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-emerald-900">Esperado en Caja</span>
                    <span className="text-emerald-900">
                      ${selectedBreakdown.expectedCash.toLocaleString("es-CO")}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              {/* 2. BANCO / OTROS MEDIOS (VERIFICACIÓN APARTE) */}
              <div>
                <div className="bg-violet-50 border-y border-violet-200 px-3 py-1.5 -mx-4 mb-3 flex items-center gap-1.5">
                  <Smartphone className="h-3.5 w-3.5 text-violet-700" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-violet-900">
                    Transferencias y Otros (Aparte)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Transferencias (Banco)</span>
                    <span className="font-semibold text-violet-700">
                      ${selectedBreakdown.transferSold.toLocaleString("es-CO")}
                    </span>
                  </div>
                  {Object.entries(selectedBreakdown.transferByMethod).length > 1 &&
                    Object.entries(selectedBreakdown.transferByMethod).map(
                      ([methodName, amt]) => (
                        <div
                          key={methodName}
                          className="flex justify-between text-[11px] pl-3 text-muted-foreground"
                        >
                          <span className="capitalize">↳ {methodName}</span>
                          <span>${amt.toLocaleString("es-CO")}</span>
                        </div>
                      )
                    )}
                  {selectedBreakdown.creditSold > 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground flex items-center gap-1">
                        <CreditCard className="h-3 w-3 text-amber-600" />
                        Crédito (Por cobrar)
                      </span>
                      <span className="font-semibold text-amber-700">
                        ${selectedBreakdown.creditSold.toLocaleString("es-CO")}
                      </span>
                    </div>
                  )}
                  {selectedBreakdown.otherWithdrawn > 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Egresos por Transf.</span>
                      <span className="font-medium text-foreground">
                        ${selectedBreakdown.otherWithdrawn.toLocaleString("es-CO")}
                      </span>
                    </div>
                  )}
                  <Separator />
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-muted-foreground">Total Vendido (Todos)</span>
                    <span className="text-foreground">
                      ${selectedBreakdown.totalSalesAllMethods.toLocaleString("es-CO")}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              {/* 3. CONTEO DEL CAJERO (SEGÚN USUARIO) Y DIFERENCIA */}
              <div>
                <div className="bg-muted/60 px-3 py-1.5 -mx-4 mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Conteo Físico (Según Cajero)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Efectivo Contado</span>
                    <span className="font-semibold text-foreground">
                      {selectedRegister.end_amount !== null
                        ? `$${selectedRegister.end_amount.toLocaleString("es-CO")}`
                        : "Pendiente cierre"}
                    </span>
                  </div>
                  <Separator />
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-foreground">Diferencia Efectivo</span>
                    <span
                      className={cn(
                        (selectedRegister.difference ?? 0) >= 0
                          ? "text-green-600"
                          : "text-red-600"
                      )}
                    >
                      {selectedRegister.difference !== null
                        ? `$${selectedRegister.difference.toLocaleString("es-CO")}`
                        : "—"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </ScrollArea>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <p className="text-xs text-muted-foreground">Selecciona un arqueo</p>
          </div>
        )}
      </div>

      <TransferReconciliationDialog
        open={showReconcileDialog}
        onOpenChange={setShowReconcileDialog}
        defaultShiftDate={selectedRegisterColombiaDate}
        cashRegisterId={selectedRegister?.id ?? null}
      />
    </div>
  );
}
