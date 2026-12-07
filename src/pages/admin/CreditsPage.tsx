import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfDay, endOfDay, subDays, startOfMonth } from "date-fns";
import {
  Search,
  Plus,
  Banknote,
  BookOpenCheck,
  MessageCircle,
  Phone,
  Pencil,
  Trash2,
  ArrowLeft,
  Loader2,
  CalendarIcon,
  Receipt,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  Users,
  TrendingUp,
  TrendingDown,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCustomers } from "@/hooks/useCustomers";
import { useRestaurantInfo } from "@/hooks/useRestaurantInfo";
import {
  useCreditTransactions,
  useCreditOrdersDetails,
  useDeleteCreditTransaction,
} from "@/hooks/useCredits";
import {
  computeCustomerCreditSummaries,
  buildCreditReminderWhatsAppUrl,
  type CustomerCreditSummary,
} from "@/lib/creditUtils";
import { getPaymentBadgeClasses } from "@/lib/deliveryUtils";
import { CreditTransactionDialog } from "@/components/admin/CreditTransactionDialog";
import { CustomerFormDialog } from "@/components/admin/CustomerFormDialog";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { CreditTransaction, Customer } from "@/types/database";
import { toast } from "sonner";

function formatMoney(value: number): string {
  const num = Math.round(Number(value || 0));
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toLocaleString("es-CO")}`;
}

export default function CreditsPage() {
  const { info: restaurantInfo } = useRestaurantInfo();
  const { data: customers = [], isLoading: loadingCustomers } = useCustomers();
  const { data: txResult, isLoading: loadingTx } = useCreditTransactions();
  const deleteTxMutation = useDeleteCreditTransaction();

  const transactions = txResult?.rows ?? [];
  const missingTable = txResult?.missingTable ?? false;

  const { data: profiles = [] } = useQuery({
    queryKey: ["all-profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name");
      if (error) throw error;
      return (data ?? []) as { id: string; full_name: string }[];
    },
  });

  const profileMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.full_name])),
    [profiles]
  );

  const customerMap = useMemo(
    () => Object.fromEntries(customers.map((c) => [c.id, c])),
    [customers]
  );

  // Cargar detalle de productos de todos los pedidos vinculados a créditos
  const linkedOrderIds = useMemo(
    () =>
      transactions
        .map((t) => t.order_id)
        .filter((id): id is string => Boolean(id)),
    [transactions]
  );
  const { data: orderDetailsMap = {} } = useCreditOrdersDetails(linkedOrderIds);

  // Agregación por cliente + KPIs globales
  const { summaries, kpis } = useMemo(
    () => computeCustomerCreditSummaries(customers, transactions),
    [customers, transactions]
  );

  // Estado UI: Pestaña Cuentas por Cliente
  const [searchCustomer, setSearchCustomer] = useState("");
  const [debtFilter, setDebtFilter] = useState<"debtors" | "settled" | "all">(
    "debtors"
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    null
  );

  // Estado UI: Pestaña Registro Diario
  const [dailyPreset, setDailyPreset] = useState<"today" | "7d" | "month" | "all">(
    "7d"
  );
  const [dailyFrom, setDailyFrom] = useState<Date>(startOfDay(subDays(new Date(), 6)));
  const [dailyTo, setDailyTo] = useState<Date>(endOfDay(new Date()));
  const [dailyType, setDailyType] = useState<"all" | "charge" | "payment">("all");
  const [dailySearch, setDailySearch] = useState("");

  // Diálogos
  const [txDialogOpen, setTxDialogOpen] = useState(false);
  const [txDialogMode, setTxDialogMode] = useState<"charge" | "payment">("payment");
  const [txDialogCustomer, setTxDialogCustomer] = useState<Customer | null>(null);
  const [txDialogBalance, setTxDialogBalance] = useState<number | undefined>(
    undefined
  );
  const [editingTx, setEditingTx] = useState<CreditTransaction | null>(null);

  const [editCustomerDialogOpen, setEditCustomerDialogOpen] = useState(false);
  const [customerToEdit, setCustomerToEdit] = useState<Customer | null>(null);

  const [deletingTx, setDeletingTx] = useState<CreditTransaction | null>(null);

  // Filtrado de clientes con crédito
  const filteredSummaries = useMemo(() => {
    const q = searchCustomer.trim().toLowerCase();
    return summaries.filter((s) => {
      if (debtFilter === "debtors" && s.balance <= 0) return false;
      if (debtFilter === "settled" && s.balance > 0) return false;
      if (q) {
        const nameMatch = s.customer.name.toLowerCase().includes(q);
        const phoneMatch = (s.customer.phone || "").toLowerCase().includes(q);
        return nameMatch || phoneMatch;
      }
      return true;
    });
  }, [summaries, debtFilter, searchCustomer]);

  const selectedSummary: CustomerCreditSummary | null = useMemo(() => {
    if (!selectedCustomerId) return null;
    return summaries.find((s) => s.customer.id === selectedCustomerId) ?? null;
  }, [summaries, selectedCustomerId]);

  // Filtrado del Registro Diario
  const applyDailyPreset = (preset: "today" | "7d" | "month" | "all") => {
    setDailyPreset(preset);
    const now = new Date();
    if (preset === "today") {
      setDailyFrom(startOfDay(now));
      setDailyTo(endOfDay(now));
    } else if (preset === "7d") {
      setDailyFrom(startOfDay(subDays(now, 6)));
      setDailyTo(endOfDay(now));
    } else if (preset === "month") {
      setDailyFrom(startOfMonth(now));
      setDailyTo(endOfDay(now));
    }
  };

  const filteredDailyTx = useMemo(() => {
    const q = dailySearch.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (dailyType !== "all" && tx.type !== dailyType) return false;
      if (dailyPreset !== "all") {
        const d = new Date(tx.transaction_date);
        if (d < dailyFrom || d > dailyTo) return false;
      }
      if (q) {
        const cust = customerMap[tx.customer_id];
        const ord = tx.order_id ? orderDetailsMap[tx.order_id] : undefined;
        const haystack = [
          cust?.name,
          cust?.phone,
          tx.notes,
          tx.payment_method,
          ord ? `#${ord.order_number}` : "",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      }
      return true;
    });
  }, [
    transactions,
    dailyType,
    dailyPreset,
    dailyFrom,
    dailyTo,
    dailySearch,
    customerMap,
    orderDetailsMap,
  ]);

  const dailyTotals = useMemo(() => {
    let charges = 0;
    let payments = 0;
    for (const tx of filteredDailyTx) {
      if (tx.type === "charge") charges += tx.amount;
      else payments += tx.amount;
    }
    return { charges, payments, net: charges - payments };
  }, [filteredDailyTx]);

  // Acciones
  const openNewDialog = (
    mode: "charge" | "payment",
    summary?: CustomerCreditSummary | null
  ) => {
    setEditingTx(null);
    setTxDialogMode(mode);
    setTxDialogCustomer(summary?.customer ?? null);
    setTxDialogBalance(summary?.balance);
    setTxDialogOpen(true);
  };

  const openEditDialog = (tx: CreditTransaction) => {
    setEditingTx(tx);
    setTxDialogMode(tx.type);
    setTxDialogCustomer(customerMap[tx.customer_id] ?? null);
    setTxDialogBalance(undefined);
    setTxDialogOpen(true);
  };

  const handleWhatsAppCollect = (summary: CustomerCreditSummary) => {
    if (summary.balance <= 0) {
      toast.info("Este cliente está al día, no tiene saldo pendiente.");
      return;
    }
    const recentCharges = summary.transactions
      .filter((t) => t.type === "charge")
      .slice(0, 5)
      .map((t) => ({
        transaction_date: t.transaction_date,
        amount: t.amount,
        orderNumber: t.order_id ? orderDetailsMap[t.order_id]?.order_number : null,
        notes: t.notes,
      }));

    const url = buildCreditReminderWhatsAppUrl({
      phone: summary.customer.phone,
      customerName: summary.customer.name,
      balance: summary.balance,
      restaurantName: restaurantInfo?.restaurant_name,
      recentCharges,
    });

    if (!url) {
      toast.warning(
        `${summary.customer.name} no tiene un teléfono válido. Agrégalo con el botón de editar para enviar WhatsApp.`
      );
      setCustomerToEdit(summary.customer);
      setEditCustomerDialogOpen(true);
      return;
    }

    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleConfirmDelete = async () => {
    if (!deletingTx) return;
    try {
      await deleteTxMutation.mutateAsync(deletingTx);
      toast.success(
        deletingTx.type === "payment" && deletingTx.payment_id
          ? "Abono eliminado y descontado de la caja asociada"
          : "Registro eliminado correctamente"
      );
      setDeletingTx(null);
    } catch (err: any) {
      toast.error(err?.message || "No se pudo eliminar el registro");
    }
  };

  const isLoading = loadingCustomers || loadingTx;

  if (missingTable) {
    return (
      <div className="max-w-2xl mx-auto mt-8 rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-6 space-y-3">
        <div className="flex items-center gap-2 text-amber-900">
          <AlertTriangle className="h-5 w-5 text-amber-700" />
          <h1 className="text-base font-bold">
            Falta crear la tabla de Créditos en Supabase
          </h1>
        </div>
        <p className="text-sm text-amber-900/90">
          Para activar el módulo de <strong>Créditos y Cartera</strong>, ejecuta el
          archivo <code className="font-mono font-semibold">setup-credit-module.sql</code>{" "}
          en el <strong>SQL Editor</strong> de tu proyecto de Supabase y recarga esta
          página.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <BookOpenCheck className="h-5 w-5 text-amber-600" />
            Créditos y Cartera
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Control digital de fiados por cliente, abonos reflejados en caja y cobro
            directo por WhatsApp
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            className="border-amber-300 text-amber-800 hover:bg-amber-50 gap-1.5"
            onClick={() => openNewDialog("charge", selectedSummary)}
          >
            <Plus className="h-4 w-4" />
            Fiado Manual
          </Button>
          <Button
            size="sm"
            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
            onClick={() => openNewDialog("payment", selectedSummary)}
          >
            <Banknote className="h-4 w-4" />
            Registrar Abono
          </Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
          <div className="flex items-center justify-between text-xs text-amber-900/80 font-medium">
            <span>Total Por Cobrar</span>
            <Wallet className="h-4 w-4 text-amber-600" />
          </div>
          <div className="text-xl font-bold text-amber-950 mt-1 tabular-nums">
            {formatMoney(kpis.totalReceivable)}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground font-medium">
            <span>Clientes con Saldo</span>
            <Users className="h-4 w-4 text-primary" />
          </div>
          <div className="text-xl font-bold text-foreground mt-1 tabular-nums">
            {kpis.debtorsCount}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground font-medium">
            <span>Fiado Hoy</span>
            <TrendingUp className="h-4 w-4 text-rose-600" />
          </div>
          <div className="text-xl font-bold text-rose-700 mt-1 tabular-nums">
            {formatMoney(kpis.todayCharges)}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="flex items-center justify-between text-xs text-emerald-900/80 font-medium">
            <span>Abonos Hoy</span>
            <TrendingDown className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">
            {formatMoney(kpis.todayPayments)}
          </div>
        </div>
      </div>

      {/* Tabs principales */}
      <Tabs defaultValue="clientes" className="flex-1 flex flex-col min-h-0">
        <TabsList className="w-fit">
          <TabsTrigger value="clientes" className="gap-1.5 text-xs sm:text-sm">
            <Users className="h-3.5 w-3.5" />
            Cuentas por Cliente ({summaries.length})
          </TabsTrigger>
          <TabsTrigger value="diario" className="gap-1.5 text-xs sm:text-sm">
            <Receipt className="h-3.5 w-3.5" />
            Registro Diario ({transactions.length})
          </TabsTrigger>
        </TabsList>

        {/* ─── TAB 1: CUENTAS POR CLIENTE (MASTER-DETAIL) ─── */}
        <TabsContent
          value="clientes"
          className="flex-1 mt-3 min-h-[520px] rounded-xl border border-border bg-card overflow-hidden flex relative"
        >
          {/* Lista de clientes */}
          <div
            className={cn(
              "w-full md:w-[360px] lg:w-[400px] border-r border-border flex-col shrink-0",
              selectedSummary ? "hidden md:flex" : "flex"
            )}
          >
            <div className="p-3 border-b border-border space-y-2.5 bg-muted/20">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchCustomer}
                  onChange={(e) => setSearchCustomer(e.target.value)}
                  placeholder="Buscar cliente por nombre o teléfono..."
                  className="pl-9 h-9 text-xs bg-background"
                />
              </div>
              <div className="flex items-center gap-1.5">
                {[
                  { id: "debtors" as const, label: `Con deuda (${kpis.debtorsCount})` },
                  { id: "settled" as const, label: "Al día" },
                  { id: "all" as const, label: "Todos" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDebtFilter(opt.id)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors",
                      debtFilter === opt.id
                        ? "bg-amber-500 text-white"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <ScrollArea className="flex-1">
              {isLoading ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : filteredSummaries.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <BookOpenCheck className="h-8 w-8 text-muted-foreground/50 mx-auto" />
                  <p className="text-sm font-medium text-muted-foreground">
                    Sin clientes en esta vista
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Cuando cobres un pedido con medio <strong>Crédito</strong> o agregues
                    un <strong>Fiado Manual</strong>, aparecerá aquí.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {filteredSummaries.map((s) => {
                    const isSelected = selectedCustomerId === s.customer.id;
                    return (
                      <div
                        key={s.customer.id}
                        onClick={() => setSelectedCustomerId(s.customer.id)}
                        className={cn(
                          "p-3.5 cursor-pointer transition-colors flex items-center justify-between gap-2",
                          isSelected
                            ? "bg-amber-100/75"
                            : "hover:bg-muted/40"
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-sm text-foreground truncate">
                              {s.customer.name}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                            <span className="flex items-center gap-1 truncate">
                              <Phone className="h-3 w-3 shrink-0" />
                              {s.customer.phone || "Sin teléfono"}
                            </span>
                            <span>•</span>
                            <span>
                              {s.chargeCount}{" "}
                              {s.chargeCount === 1 ? "fiado" : "fiados"}
                            </span>
                          </div>
                          {s.lastActivityAt && (
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              Último mov.:{" "}
                              {format(new Date(s.lastActivityAt), "dd/MM/yy HH:mm")}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            {s.balance > 0 ? (
                              <span className="inline-block font-bold text-sm text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-lg tabular-nums">
                                {formatMoney(s.balance)}
                              </span>
                            ) : (
                              <Badge
                                variant="secondary"
                                className="bg-emerald-100 text-emerald-800 border-0 text-[11px]"
                              >
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Al día
                              </Badge>
                            )}
                          </div>
                          {s.balance > 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title="Enviar cobro por WhatsApp"
                              className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleWhatsAppCollect(s);
                              }}
                            >
                              <MessageCircle className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>

          {/* Detalle del cliente seleccionado */}
          <div
            className={cn(
              "flex-1 flex-col min-w-0 bg-card",
              selectedSummary ? "flex" : "hidden md:flex"
            )}
          >
            {selectedSummary ? (
              <>
                {/* Cabecera del cliente */}
                <div className="p-4 border-b border-border bg-muted/20 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="md:hidden h-8 w-8 shrink-0"
                        onClick={() => setSelectedCustomerId(null)}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </Button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h2 className="text-base font-bold text-foreground truncate">
                            {selectedSummary.customer.name}
                          </h2>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-muted-foreground hover:text-primary"
                            title="Editar datos y teléfono del cliente"
                            onClick={() => {
                              setCustomerToEdit(selectedSummary.customer);
                              setEditCustomerDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                          <Phone className="h-3 w-3" />
                          {selectedSummary.customer.phone || "Sin teléfono registrado"}
                          {selectedSummary.customer.address && (
                            <span>• {selectedSummary.customer.address}</span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {selectedSummary.balance > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs border-emerald-400 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 gap-1.5 font-semibold"
                          onClick={() => handleWhatsAppCollect(selectedSummary)}
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          Cobrar por WhatsApp
                        </Button>
                      )}
                      <Button
                        size="sm"
                        className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                        onClick={() => openNewDialog("payment", selectedSummary)}
                      >
                        <Banknote className="h-3.5 w-3.5" />
                        Abonar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs border-amber-300 text-amber-800 hover:bg-amber-50 gap-1"
                        onClick={() => openNewDialog("charge", selectedSummary)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Fiado
                      </Button>
                    </div>
                  </div>

                  {/* Resumen numérico del cliente */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-lg border border-border bg-background p-2.5">
                      <div className="text-[11px] text-muted-foreground">Total Fiado</div>
                      <div className="text-sm font-bold text-foreground tabular-nums">
                        {formatMoney(selectedSummary.totalCharged)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-background p-2.5">
                      <div className="text-[11px] text-muted-foreground">Total Abonado</div>
                      <div className="text-sm font-bold text-emerald-700 tabular-nums">
                        {formatMoney(selectedSummary.totalPaid)}
                      </div>
                    </div>
                    <div
                      className={cn(
                        "rounded-lg border p-2.5",
                        selectedSummary.balance > 0
                          ? "border-amber-300 bg-amber-50"
                          : "border-emerald-300 bg-emerald-50"
                      )}
                    >
                      <div className="text-[11px] font-medium text-muted-foreground">
                        Saldo Pendiente
                      </div>
                      <div
                        className={cn(
                          "text-sm font-bold tabular-nums",
                          selectedSummary.balance > 0
                            ? "text-amber-900"
                            : "text-emerald-800"
                        )}
                      >
                        {formatMoney(Math.max(0, selectedSummary.balance))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Historial de pedidos y abonos del cliente */}
                <ScrollArea className="flex-1 p-4">
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Historial de Pedidos Fiados y Abonos (
                      {selectedSummary.transactions.length})
                    </h3>

                    {selectedSummary.transactions.map((tx) => {
                      const isCharge = tx.type === "charge";
                      const orderInfo = tx.order_id
                        ? orderDetailsMap[tx.order_id]
                        : undefined;
                      const staffName = tx.created_by
                        ? profileMap[tx.created_by]
                        : undefined;

                      return (
                        <div
                          key={tx.id}
                          className={cn(
                            "rounded-xl border p-3.5 space-y-2 transition-colors",
                            isCharge
                              ? "border-l-4 border-l-amber-500 bg-background"
                              : "border-l-4 border-l-emerald-500 bg-emerald-50/25"
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge
                                  variant="secondary"
                                  className={cn(
                                    "text-[10px] font-bold border-0",
                                    isCharge
                                      ? "bg-amber-100 text-amber-900"
                                      : "bg-emerald-100 text-emerald-900"
                                  )}
                                >
                                  {isCharge ? "FIADO" : "ABONO"}
                                </Badge>
                                {orderInfo && (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] font-mono"
                                  >
                                    Pedido #{orderInfo.order_number}
                                  </Badge>
                                )}
                                {!isCharge && tx.payment_method && (
                                  <span
                                    className={cn(
                                      "text-[10px] font-semibold px-2 py-0.5 rounded-full border capitalize",
                                      getPaymentBadgeClasses(tx.payment_method)
                                    )}
                                  >
                                    {tx.payment_method}
                                  </span>
                                )}
                                {!isCharge && tx.cash_register_id && (
                                  <span className="text-[10px] text-emerald-700 font-medium bg-emerald-100/70 px-1.5 py-0.5 rounded">
                                    Reflejado en caja
                                  </span>
                                )}
                                <span className="text-[11px] text-muted-foreground">
                                  {format(
                                    new Date(tx.transaction_date),
                                    "dd/MM/yyyy HH:mm"
                                  )}
                                </span>
                              </div>

                              {tx.notes && (
                                <p className="text-xs text-foreground">{tx.notes}</p>
                              )}
                              {staffName && (
                                <p className="text-[11px] text-muted-foreground">
                                  Registrado por: {staffName}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={cn(
                                  "text-sm font-bold tabular-nums mr-1",
                                  isCharge ? "text-amber-800" : "text-emerald-700"
                                )}
                              >
                                {isCharge ? "+" : "-"}
                                {formatMoney(tx.amount)}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title="Editar movimiento"
                                className="h-7 w-7 text-muted-foreground hover:text-primary"
                                onClick={() => openEditDialog(tx)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title="Eliminar movimiento"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => setDeletingTx(tx)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>

                          {/* Productos del pedido fiado */}
                          {orderInfo && orderInfo.items.length > 0 && (
                            <>
                              <Separator className="my-1.5" />
                              <div className="space-y-1 pl-1">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Detalle del Pedido #{orderInfo.order_number}
                                </p>
                                {orderInfo.items.map((item, idx) => (
                                  <div
                                    key={item.id ?? idx}
                                    className="flex items-center justify-between text-xs text-muted-foreground"
                                  >
                                    <span>
                                      <strong className="text-foreground">
                                        {item.quantity}x
                                      </strong>{" "}
                                      {item.product_name}
                                    </span>
                                    <span className="tabular-nums">
                                      {formatMoney(item.quantity * item.unit_price)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                <BookOpenCheck className="h-10 w-10 text-muted-foreground/40" />
                <p className="text-sm font-medium text-muted-foreground">
                  Selecciona un cliente para ver sus pedidos fiados, registrar abonos o
                  enviar cobro por WhatsApp
                </p>
              </div>
            )}
          </div>
        </TabsContent>

        {/* ─── TAB 2: REGISTRO DIARIO (CUADERNO CRONOLÓGICO) ─── */}
        <TabsContent
          value="diario"
          className="flex-1 mt-3 rounded-xl border border-border bg-card overflow-hidden flex flex-col"
        >
          {/* Filtros del libro diario */}
          <div className="p-3 border-b border-border space-y-2.5 bg-muted/20">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: "today" as const, label: "Hoy" },
                { id: "7d" as const, label: "7 días" },
                { id: "month" as const, label: "Este mes" },
                { id: "all" as const, label: "Todo" },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyDailyPreset(p.id)}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors",
                    dailyPreset === p.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-background border border-border text-muted-foreground hover:text-foreground"
                  )}
                >
                  {p.label}
                </button>
              ))}

              {dailyPreset !== "all" && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                        <CalendarIcon className="h-3 w-3" />
                        {format(dailyFrom, "dd/MM/yy")}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={dailyFrom}
                        onSelect={(d) => d && setDailyFrom(startOfDay(d))}
                        className="p-3 pointer-events-auto"
                      />
                    </PopoverContent>
                  </Popover>
                  <span className="text-xs text-muted-foreground">a</span>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                        <CalendarIcon className="h-3 w-3" />
                        {format(dailyTo, "dd/MM/yy")}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={dailyTo}
                        onSelect={(d) => d && setDailyTo(endOfDay(d))}
                        className="p-3 pointer-events-auto"
                      />
                    </PopoverContent>
                  </Popover>
                </div>
              )}

              <Select
                value={dailyType}
                onValueChange={(v) => setDailyType(v as "all" | "charge" | "payment")}
              >
                <SelectTrigger className="w-[140px] h-7 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    Todos los mov.
                  </SelectItem>
                  <SelectItem value="charge" className="text-xs">
                    Solo Fiados
                  </SelectItem>
                  <SelectItem value="payment" className="text-xs">
                    Solo Abonos
                  </SelectItem>
                </SelectContent>
              </Select>

              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={dailySearch}
                  onChange={(e) => setDailySearch(e.target.value)}
                  placeholder="Buscar cliente, teléfono, #pedido o nota..."
                  className="pl-8 h-7 text-xs bg-background"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs pt-1">
              <span className="text-muted-foreground">
                Registros: <strong className="text-foreground">{filteredDailyTx.length}</strong>
              </span>
              <span className="text-muted-foreground">
                Fiados:{" "}
                <strong className="text-amber-800 tabular-nums">
                  +{formatMoney(dailyTotals.charges)}
                </strong>
              </span>
              <span className="text-muted-foreground">
                Abonos:{" "}
                <strong className="text-emerald-700 tabular-nums">
                  -{formatMoney(dailyTotals.payments)}
                </strong>
              </span>
              <span className="text-muted-foreground">
                Neto del período:{" "}
                <strong className="text-foreground tabular-nums">
                  {formatMoney(dailyTotals.net)}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow className="text-[11px]">
                  <TableHead className="pl-4">Fecha</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Pedido / Detalle</TableHead>
                  <TableHead>Medio / Caja</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead className="text-right pr-4">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDailyTx.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="text-center text-muted-foreground py-8 text-sm"
                    >
                      Sin registros de crédito en este filtro.
                    </TableCell>
                  </TableRow>
                )}
                {filteredDailyTx.map((tx) => {
                  const isCharge = tx.type === "charge";
                  const cust = customerMap[tx.customer_id];
                  const orderInfo = tx.order_id
                    ? orderDetailsMap[tx.order_id]
                    : undefined;
                  return (
                    <TableRow key={tx.id} className="text-xs">
                      <TableCell className="pl-4 whitespace-nowrap">
                        {format(new Date(tx.transaction_date), "dd/MM/yy HH:mm")}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-foreground">
                          {cust?.name ?? "Cliente"}
                        </div>
                        {cust?.phone && (
                          <div className="text-[11px] text-muted-foreground">
                            {cust.phone}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "text-[10px] border-0",
                            isCharge
                              ? "bg-amber-100 text-amber-900"
                              : "bg-emerald-100 text-emerald-900"
                          )}
                        >
                          {isCharge ? "Fiado" : "Abono"}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        {orderInfo && (
                          <span className="font-mono text-[11px] font-semibold mr-1.5">
                            #{orderInfo.order_number}
                          </span>
                        )}
                        <span className="text-muted-foreground">
                          {tx.notes || "—"}
                        </span>
                      </TableCell>
                      <TableCell>
                        {isCharge ? (
                          <span className="text-muted-foreground">Crédito</span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={cn(
                                "text-[10px] font-semibold px-2 py-0.5 rounded-full border capitalize",
                                getPaymentBadgeClasses(tx.payment_method)
                              )}
                            >
                              {tx.payment_method || "Efectivo"}
                            </span>
                            {tx.cash_register_id && (
                              <span className="text-[10px] text-emerald-700 font-medium">
                                En caja
                              </span>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-bold tabular-nums",
                          isCharge ? "text-amber-800" : "text-emerald-700"
                        )}
                      >
                        {isCharge ? "+" : "-"}
                        {formatMoney(tx.amount)}
                      </TableCell>
                      <TableCell className="text-right pr-4 whitespace-nowrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-primary"
                          onClick={() => openEditDialog(tx)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeletingTx(tx)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      {/* Diálogo Crear / Editar Fiado o Abono */}
      <CreditTransactionDialog
        open={txDialogOpen}
        onOpenChange={setTxDialogOpen}
        mode={txDialogMode}
        defaultCustomer={txDialogCustomer}
        defaultBalance={txDialogBalance}
        editingTransaction={editingTx}
        editingCustomer={
          editingTx ? customerMap[editingTx.customer_id] ?? null : null
        }
      />

      {/* Diálogo Editar Cliente (para completar teléfono / nombre rápidamente) */}
      <CustomerFormDialog
        open={editCustomerDialogOpen}
        onOpenChange={setEditCustomerDialogOpen}
        customer={customerToEdit}
      />

      {/* Confirmación de eliminación */}
      <AlertDialog
        open={!!deletingTx}
        onOpenChange={(v) => {
          if (!v) setDeletingTx(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar este movimiento de crédito?</AlertDialogTitle>
            <AlertDialogDescription>
              {deletingTx?.type === "payment" && deletingTx?.payment_id
                ? `Se eliminará el abono por ${formatMoney(deletingTx.amount)} y también se revertirá automáticamente de la caja registradora vinculada.`
                : `Se eliminará este registro por ${formatMoney(deletingTx?.amount ?? 0)} y se recalculará el saldo del cliente.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
