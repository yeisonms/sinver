import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRestaurantInfo } from "@/hooks/useRestaurantInfo";
import { format, startOfDay, endOfDay, differenceInMinutes } from "date-fns";
import {
  CalendarIcon,
  Loader2,
  Printer,
  ArrowLeft,
  Smartphone,
  Banknote,
  CreditCard,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { TransferReconciliationDialog } from "@/components/restaurant/TransferReconciliationDialog";
import { printCashRegisterSummary } from "@/lib/printableSummary";
import {
  computeCashRegisterBreakdown,
  computeCashDifference,
  type CashRegisterRecord,
  type RegisterPaymentInput,
  type RegisterExpenseInput,
  type CashRegisterBreakdown,
} from "@/lib/cashRegister";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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

function formatDuration(openedAt: string, closedAt: string | null): string {
  if (!closedAt) return "—";
  const mins = differenceInMinutes(new Date(closedAt), new Date(openedAt));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function formatMoney(value: number): string {
  const num = Math.round(Number(value || 0));
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toLocaleString("es-CO")}`;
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
  const { info: restaurantInfo } = useRestaurantInfo();
  const queryClient = useQueryClient();

  const { data: registers = [], isLoading } = useQuery<CashRegisterRecord[]>({
    queryKey: ["cash-registers", dateFrom.toISOString(), dateTo.toISOString()],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cash_registers")
        .select("*")
        .gte("opened_at", dateFrom.toISOString())
        .lte("opened_at", dateTo.toISOString())
        .order("opened_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CashRegisterRecord[];
    },
    refetchOnMount: "always",
  });

  const registerIds = useMemo(() => registers.map((r) => r.id), [registers]);

  // Pagos vinculados a los arqueos visibles (para separar Efectivo vs Transferencias vs Crédito)
  const { data: registerPayments = [] } = useQuery<RegisterPaymentInput[]>({
    queryKey: ["cash-register-payments", registerIds],
    enabled: registerIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("id, order_id, cash_register_id, amount, method")
        .in("cash_register_id", registerIds);
      if (error) throw error;
      return (data ?? []) as RegisterPaymentInput[];
    },
    refetchOnMount: "always",
  });

  // Egresos vinculados a los arqueos visibles (para separar egresos en efectivo vs otros medios)
  const { data: registerExpenses = [] } = useQuery<RegisterExpenseInput[]>({
    queryKey: ["cash-register-expenses", registerIds],
    enabled: registerIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("expenses")
        .select("id, cash_register_id, amount, payment_method")
        .in("cash_register_id", registerIds);
      if (error) throw error;
      return (data ?? []) as RegisterExpenseInput[];
    },
    refetchOnMount: "always",
  });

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

  // Desglose por cada arqueo
  const breakdownById = useMemo(() => {
    const map = new Map<string, CashRegisterBreakdown>();
    for (const r of registers) {
      map.set(r.id, computeCashRegisterBreakdown(r, registerPayments, registerExpenses));
    }
    return map;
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
    mutationFn: async ({
      id,
      amount,
      dateTime,
    }: {
      id: string;
      amount: number;
      dateTime: string;
    }) => {
      const register = registers.find((r) => r.id === id);
      if (!register) throw new Error("Arqueo no encontrado");

      // Consultar pagos y gastos frescos del turno justo antes de cerrar para evitar desfase
      const [{ data: freshPayments, error: pErr }, { data: freshExpenses, error: eErr }] =
        await Promise.all([
          supabase
            .from("payments")
            .select("id, order_id, cash_register_id, amount, method")
            .eq("cash_register_id", id),
          supabase
            .from("expenses")
            .select("id, cash_register_id, amount, payment_method")
            .eq("cash_register_id", id),
        ]);
      if (pErr) throw pErr;
      if (eErr) throw eErr;

      const freshBreakdown = computeCashRegisterBreakdown(
        register,
        (freshPayments ?? []) as RegisterPaymentInput[],
        (freshExpenses ?? []) as RegisterExpenseInput[]
      );

      // La diferencia real de gaveta se calcula contra el EFECTIVO ESPERADO (sin transferencias ni crédito)
      const difference = computeCashDifference(amount, freshBreakdown.expectedCashInDrawer);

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
      toast.success("Caja cerrada correctamente");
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

  const kpis = useMemo(() => {
    const count = registers.length;
    let totalCashSales = 0;
    let totalNonCashSales = 0;
    let totalReal = 0;
    let totalDiff = 0;

    for (const r of registers) {
      const b = breakdownById.get(r.id);
      if (b) {
        totalCashSales += b.cashSales;
        totalNonCashSales += b.nonCashSales;
      }
      totalReal += Number(r.end_amount ?? 0);
      totalDiff += Number(r.difference ?? 0);
    }

    return { count, totalCashSales, totalNonCashSales, totalReal, totalDiff };
  }, [registers, breakdownById]);

  const selectedRegister = registers.find((r) => r.id === selectedId);
  const selectedBreakdown = selectedRegister
    ? breakdownById.get(selectedRegister.id)
    : undefined;

  const liveCloseDiff = useMemo(() => {
    if (!selectedBreakdown || endAmount.trim() === "") return null;
    return computeCashDifference(
      parseFloat(endAmount) || 0,
      selectedBreakdown.expectedCashInDrawer
    );
  }, [selectedBreakdown, endAmount]);

  const selectedRegisterColombiaDate = selectedRegister
    ? new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Bogota",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(selectedRegister.opened_at))
    : undefined;

  const handlePrintSelectedRegister = () => {
    if (!selectedRegister || !selectedBreakdown) return;
    const ok = printCashRegisterSummary({
      register: selectedRegister,
      breakdown: selectedBreakdown,
      cashierName: selectedRegister.opened_by
        ? profileMap[selectedRegister.opened_by]
        : undefined,
      restaurantName: restaurantInfo?.restaurant_name,
    });
    if (!ok) {
      toast.error("Permite ventanas emergentes en el navegador para imprimir el resumen.");
    }
  };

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
          <h1 className="text-sm font-bold tracking-tight uppercase text-foreground">Arqueos</h1>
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
              className="bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs h-8"
              onClick={handleOpenDialog}
            >
              Abrir la caja
            </Button>
          </div>
        </div>

        {/* Dialog Nuevo Arqueo */}
        <Dialog open={showOpenDialog} onOpenChange={setShowOpenDialog}>
          <DialogContent className="sm:max-w-[480px] p-0 overflow-hidden rounded-2xl">
            <DialogHeader className="bg-amber-500 px-4 py-2.5 text-left">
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
                  Base en Efectivo *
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
                className="w-full sm:w-auto order-1 sm:order-none rounded-xl"
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                className="bg-amber-500 hover:bg-amber-600 text-white w-full sm:w-auto rounded-xl"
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

        {/* Dialog Cerrar Arqueo */}
        <Dialog open={showCloseDialog} onOpenChange={setShowCloseDialog}>
          <DialogContent className="sm:max-w-[500px] p-0 overflow-hidden">
            <DialogHeader className="bg-red-500 px-4 py-2 text-left">
              <DialogTitle className="text-sm font-bold uppercase tracking-wide text-white">
                Cerrar Arqueo de Caja (Cuadre de Efectivo)
              </DialogTitle>
              <DialogDescription className="sr-only">
                Formulario para cerrar el arqueo de caja actual comparando contra el efectivo físico esperado
              </DialogDescription>
            </DialogHeader>
            <div className="p-4 space-y-4">
              {selectedBreakdown && (
                <div className="rounded-xl border border-border/70 bg-secondary/35 p-3 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Base inicial en efectivo:</span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(selectedBreakdown.startAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">(+) Ventas en efectivo:</span>
                    <span className="font-medium text-emerald-700 tabular-nums">
                      +{formatMoney(selectedBreakdown.cashSales)}
                    </span>
                  </div>
                  {selectedBreakdown.creditPaymentCash > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">(+) Abonos de crédito (efec.):</span>
                      <span className="font-medium text-emerald-700 tabular-nums">
                        +{formatMoney(selectedBreakdown.creditPaymentCash)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">(-) Egresos en efectivo de caja:</span>
                    <span className="font-medium text-rose-700 tabular-nums">
                      -{formatMoney(selectedBreakdown.cashExpenses)}
                    </span>
                  </div>
                  <Separator className="my-1" />
                  <div className="flex justify-between text-sm font-bold">
                    <span className="text-foreground">Efectivo esperado en gaveta:</span>
                    <span className="text-amber-700 tabular-nums">
                      {formatMoney(selectedBreakdown.expectedCashInDrawer)}
                    </span>
                  </div>
                  {selectedBreakdown.nonCashSales > 0 && (
                    <div className="pt-1 text-[11px] text-muted-foreground flex flex-wrap justify-between gap-1 border-t border-border/40">
                      <span>Aparte (no entra en efectivo físico):</span>
                      <span className="font-semibold text-violet-700">
                        Transf. {formatMoney(selectedBreakdown.totalTransfersReceived)}
                        {selectedBreakdown.creditSales > 0
                          ? ` · Créd. ${formatMoney(selectedBreakdown.creditSales)}`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-28 shrink-0">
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

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label className="text-xs font-semibold sm:font-normal text-muted-foreground w-full sm:w-28 shrink-0">
                  Efectivo Contado *
                </label>
                <Input
                  type="number"
                  placeholder="Ingresa solo los billetes y monedas contados"
                  value={endAmount}
                  onChange={(e) => setEndAmount(e.target.value)}
                  min={0}
                  className="h-9 sm:h-8 text-xs border-red-300 focus-visible:ring-red-400 w-full sm:flex-1"
                />
              </div>

              {liveCloseDiff !== null && (
                <div
                  className={cn(
                    "rounded-lg px-3 py-2 text-xs flex items-center justify-between font-semibold border",
                    liveCloseDiff === 0
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : liveCloseDiff > 0
                      ? "bg-blue-50 border-blue-200 text-blue-800"
                      : "bg-rose-50 border-rose-200 text-rose-800"
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    {liveCloseDiff === 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    )}
                    {liveCloseDiff === 0
                      ? "Caja cuadrada exactamente"
                      : liveCloseDiff > 0
                      ? "Sobrante de efectivo"
                      : "Faltante de efectivo"}
                  </span>
                  <span className="tabular-nums">
                    {liveCloseDiff > 0 ? "+" : ""}
                    {formatMoney(liveCloseDiff)}
                  </span>
                </div>
              )}

              <div className="rounded-lg border border-violet-200 bg-violet-50/70 p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-violet-900 font-medium">
                  Verifica las transferencias recibidas aparte con transferYA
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
            <DialogFooter className="px-4 pb-4 flex flex-col sm:flex-row sm:justify-end gap-2">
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
        <div className="flex flex-wrap items-center gap-6 border-b border-border bg-card px-4 py-2.5">
          <div>
            <div className="text-[10px] text-muted-foreground">Arqueos</div>
            <div className="text-sm font-bold text-foreground">{kpis.count}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Ventas Efectivo</div>
            <div className="text-sm font-bold text-emerald-700">
              {formatMoney(kpis.totalCashSales)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Transf. / Crédito</div>
            <div className="text-sm font-bold text-violet-700">
              {formatMoney(kpis.totalNonCashSales)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Efectivo Contado</div>
            <div className="text-sm font-bold text-foreground">
              {formatMoney(kpis.totalReal)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Diferencia Efectivo</div>
            <div
              className={cn(
                "text-sm font-bold",
                kpis.totalDiff >= 0 ? "text-green-600" : "text-red-600"
              )}
            >
              {formatMoney(kpis.totalDiff)}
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
                  <TableHead>Tiempo</TableHead>
                  <TableHead>Cajero</TableHead>
                  <TableHead className="text-right">Base</TableHead>
                  <TableHead className="text-right">Efectivo</TableHead>
                  <TableHead className="text-right">Transf./Créd.</TableHead>
                  <TableHead className="text-right">Egresos</TableHead>
                  <TableHead className="text-right">Esperado Ef.</TableHead>
                  <TableHead className="text-right">Real Ef.</TableHead>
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
                  const b = breakdownById.get(r.id);
                  return (
                    <TableRow
                      key={r.id}
                      onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}
                      className={cn(
                        "cursor-pointer text-xs border-l-4 transition-colors",
                        isOpen ? "border-l-red-500" : "border-l-green-500",
                        r.id === selectedId
                          ? "bg-amber-100/80 hover:bg-amber-100"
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
                      <TableCell>{formatDuration(r.opened_at, r.closed_at)}</TableCell>
                      <TableCell>{r.opened_by ? profileMap[r.opened_by] ?? "" : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(r.start_amount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700 font-medium">
                        {formatMoney(b?.cashSales ?? r.total_sold)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-violet-700">
                        {formatMoney(b?.nonCashSales ?? 0)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(b?.cashExpenses ?? r.total_withdrawn)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">
                        {formatMoney(
                          b?.expectedCashInDrawer ??
                            r.start_amount + r.total_sold - r.total_withdrawn
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.end_amount !== null ? formatMoney(r.end_amount) : "—"}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-medium tabular-nums",
                          (r.difference ?? 0) >= 0 ? "text-green-600" : "text-red-600"
                        )}
                      >
                        {r.status === "closed" ? formatMoney(r.difference ?? 0) : "—"}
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
          "w-full md:w-[340px] border-l border-border flex-col shrink-0 bg-card absolute md:static inset-0 z-10 md:z-auto h-full overflow-hidden",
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
          <div className="flex items-center gap-1">
            {selectedRegister?.status === "open" && (
              <Button
                size="sm"
                variant="destructive"
                className="h-7 text-xs px-2.5 rounded-lg"
                onClick={handleOpenCloseDialog}
              >
                Cerrar Caja
              </Button>
            )}
            {selectedRegister && (
              <Button
                variant="ghost"
                size="icon"
                title="Imprimir resumen de arqueo"
                onClick={handlePrintSelectedRegister}
                className="h-7 w-7 text-white hover:bg-white/15"
              >
                <Printer className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        {selectedRegister && selectedBreakdown ? (
          <ScrollArea className="flex-1">
            <div className="p-4 space-y-4">
              {/* Conciliar Transferencias */}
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
              <div className="space-y-1.5">
                {[
                  {
                    label: "Hora de apertura",
                    value: format(new Date(selectedRegister.opened_at), "dd/MM/yy HH:mm:ss"),
                  },
                  {
                    label: "Cajero",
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

              {/* Bloque 1: Efectivo físico en gaveta */}
              <div>
                <div className="bg-emerald-50/90 border-y border-emerald-200/70 px-3 py-1.5 -mx-4 mb-3 flex items-center gap-1.5">
                  <Banknote className="h-3.5 w-3.5 text-emerald-700" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                    Efectivo en Gaveta (Cuadre Físico)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Base Inicial</span>
                    <span className="font-medium text-foreground tabular-nums">
                      {formatMoney(selectedBreakdown.startAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">(+) Ventas en Efectivo</span>
                    <span className="font-medium text-emerald-700 tabular-nums">
                      +{formatMoney(selectedBreakdown.cashSales)}
                    </span>
                  </div>
                  {selectedBreakdown.creditPaymentCash > 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">(+) Abonos Crédito (Efec.)</span>
                      <span className="font-medium text-emerald-700 tabular-nums">
                        +{formatMoney(selectedBreakdown.creditPaymentCash)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">(-) Egresos en Efectivo</span>
                    <span className="font-medium text-rose-700 tabular-nums">
                      -{formatMoney(selectedBreakdown.cashExpenses)}
                    </span>
                  </div>
                  <Separator />
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-foreground">Efectivo Esperado en Caja</span>
                    <span className="text-amber-700 tabular-nums">
                      {formatMoney(selectedBreakdown.expectedCashInDrawer)}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              {/* Bloque 2: Medios digitales y crédito (fuera de gaveta) */}
              <div>
                <div className="bg-violet-50/90 border-y border-violet-200/70 px-3 py-1.5 -mx-4 mb-3 flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-violet-700" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-violet-900">
                    Otros Medios (Fuera de Gaveta)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Transferencias / Digital</span>
                    <span className="font-medium text-violet-700 tabular-nums">
                      {formatMoney(selectedBreakdown.totalTransfersReceived)}
                    </span>
                  </div>
                  {selectedBreakdown.paymentsByMethod
                    .filter((m) => m.category === "transferencia")
                    .map((m) => (
                      <div key={m.method} className="flex justify-between text-[11px] pl-3">
                        <span className="text-muted-foreground">
                          ↳ {m.method} ({m.count})
                        </span>
                        <span className="tabular-nums text-foreground">
                          {formatMoney(m.total)}
                        </span>
                      </div>
                    ))}
                  {selectedBreakdown.creditPaymentTransfer > 0 && (
                    <div className="flex justify-between text-[11px] pl-3 text-violet-700">
                      <span>↳ Incluye abonos crédito</span>
                      <span className="tabular-nums font-medium">
                        {formatMoney(selectedBreakdown.creditPaymentTransfer)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Crédito / Fiado</span>
                    <span className="font-medium text-amber-700 tabular-nums">
                      {formatMoney(selectedBreakdown.creditSales)}
                    </span>
                  </div>
                  {selectedBreakdown.nonCashExpenses > 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">
                        Egresos no-efectivo ligados
                      </span>
                      <span className="font-medium text-muted-foreground tabular-nums">
                        {formatMoney(selectedBreakdown.nonCashExpenses)}
                      </span>
                    </div>
                  )}
                  <Separator />
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-foreground">Total Vendido del Turno</span>
                    <span className="text-foreground tabular-nums">
                      {formatMoney(selectedBreakdown.totalSales)}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              {/* Bloque 3: Conteo Físico y Diferencia */}
              <div>
                <div className="bg-muted/60 px-3 py-1.5 -mx-4 mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Según Usuario (Conteo Físico)
                  </h3>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Efectivo Contado</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {selectedRegister.end_amount !== null
                        ? formatMoney(selectedRegister.end_amount)
                        : "Pendiente cierre"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs font-bold pt-1">
                    <span className="text-foreground">Diferencia de Efectivo</span>
                    {selectedRegister.status === "closed" ? (
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "text-[10px] px-1.5 py-0 border-0",
                            (selectedRegister.difference ?? 0) === 0
                              ? "bg-emerald-100 text-emerald-800"
                              : (selectedRegister.difference ?? 0) > 0
                              ? "bg-blue-100 text-blue-800"
                              : "bg-rose-100 text-rose-800"
                          )}
                        >
                          {(selectedRegister.difference ?? 0) === 0
                            ? "Cuadrado"
                            : (selectedRegister.difference ?? 0) > 0
                            ? "Sobrante"
                            : "Faltante"}
                        </Badge>
                        <span
                          className={cn(
                            "tabular-nums",
                            (selectedRegister.difference ?? 0) >= 0
                              ? "text-green-600"
                              : "text-red-600"
                          )}
                        >
                          {formatMoney(selectedRegister.difference ?? 0)}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground font-normal">—</span>
                    )}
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
