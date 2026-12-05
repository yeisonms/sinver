import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Loader2,
  Smartphone,
  Link2,
  CheckCheck,
  RotateCcw,
  Truck,
  UtensilsCrossed,
  ShoppingBag,
  ShieldAlert,
  Save,
  Search,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export interface ReconcileNotification {
  id: string;
  device_id: string;
  device_label: string;
  wallet_package: string | null;
  wallet_label: string;
  raw_title: string | null;
  raw_text: string | null;
  sender_name: string | null;
  payment_reference: string | null;
  amount: number;
  event_ms: number;
  event_iso: string;
  colombia_time: string;
}

export interface ReconcileOrderRow {
  id: string;
  order_number: number;
  type: "mesa" | "domicilio" | "recoger";
  status: string;
  client_name: string | null;
  payment_method: string;
  is_mixed_payment?: boolean;
  order_full_total?: number;
  transfer_amount: number;
  tip_amount: number;
  created_at: string;
  closed_at: string | null;
  colombia_time: string;
  delivery_person_id: string | null;
  driver_name: string | null;
  staff_name: string | null;
  reconciliation_status:
    | "auto_matched"
    | "manual_matched"
    | "manual_approved"
    | "pending_review";
  persisted: boolean;
  matched_notification: ReconcileNotification | null;
  time_diff_minutes: number | null;
  notes: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  review_reason: string | null;
}

interface ReconcileApiResponse {
  shift: {
    date: string;
    startIso: string;
    endIso: string;
    cutoffLabel: string;
    devicesCount: number;
    totalProcessedNotifications: number;
  };
  reconciliationTableMissing?: boolean;
  summary: {
    totalOrders: number;
    totalAmount: number;
    verifiedCount: number;
    verifiedAmount: number;
    pendingCount: number;
    pendingAmount: number;
    unmatchedNotificationsCount: number;
    unmatchedNotificationsAmount: number;
  };
  orders: ReconcileOrderRow[];
  unmatchedNotifications: ReconcileNotification[];
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fecha inicial sugerida YYYY-MM-DD (ej. fecha de apertura del arqueo en hora Colombia) */
  defaultShiftDate?: string;
  cashRegisterId?: string | null;
}

function getTodayColombiaDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function callReconcileApi<T>(
  path: string,
  options?: { method?: "GET" | "POST"; body?: Record<string, unknown> }
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch(path, {
    method: options?.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session?.access_token || ""}`,
    },
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error || `Error HTTP ${res.status}`) as Error & {
      code?: string;
    };
    err.code = payload?.code;
    throw err;
  }
  return payload as T;
}

export function TransferReconciliationDialog({
  open,
  onOpenChange,
  defaultShiftDate,
  cashRegisterId,
}: Props) {
  const qc = useQueryClient();
  const [shiftDate, setShiftDate] = useState<string>(
    defaultShiftDate || getTodayColombiaDate()
  );
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "verified">("all");
  const [searchTerm, setSearchTerm] = useState("");

  // Sub-diálogo para aprobar manualmente o vincular una notificación libre de transferYA
  const [manualActionOrder, setManualActionOrder] = useState<ReconcileOrderRow | null>(
    null
  );
  const [manualMode, setManualMode] = useState<"approve" | "link">("approve");
  const [selectedNotificationId, setSelectedNotificationId] = useState<string>("");
  const [manualNotes, setManualNotes] = useState<string>("");

  useEffect(() => {
    if (open && defaultShiftDate) {
      setShiftDate(defaultShiftDate);
    }
  }, [open, defaultShiftDate]);

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery<ReconcileApiResponse>({
    queryKey: ["transfer-reconciliation", shiftDate],
    queryFn: () =>
      callReconcileApi<ReconcileApiResponse>(
        `/api/reconcile-transfers?date=${encodeURIComponent(shiftDate)}`
      ),
    enabled: open && !!shiftDate,
    staleTime: 0,
  });

  const actionMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      callReconcileApi<{ ok: boolean }>("/api/reconcile-transfers", {
        method: "POST",
        body,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transfer-reconciliation", shiftDate] });
      setManualActionOrder(null);
      setManualNotes("");
      setSelectedNotificationId("");
    },
    onError: (err: any) => {
      toast.error(err?.message || "No se pudo guardar la conciliación");
    },
  });

  const filteredOrders = useMemo(() => {
    const list = data?.orders ?? [];
    return list.filter((o) => {
      const isPending = o.reconciliation_status === "pending_review";
      if (statusFilter === "pending" && !isPending) return false;
      if (statusFilter === "verified" && isPending) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const sender = o.matched_notification?.sender_name?.toLowerCase() || "";
        const ref = o.matched_notification?.payment_reference?.toLowerCase() || "";
        const match =
          String(o.order_number).includes(q) ||
          (o.client_name || "").toLowerCase().includes(q) ||
          (o.driver_name || "").toLowerCase().includes(q) ||
          (o.staff_name || "").toLowerCase().includes(q) ||
          String(o.transfer_amount).includes(q) ||
          sender.includes(q) ||
          ref.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [data?.orders, statusFilter, searchTerm]);

  const unpersistedAutoMatches = useMemo(() => {
    return (data?.orders ?? []).filter(
      (o) =>
        o.reconciliation_status === "auto_matched" &&
        !o.persisted &&
        !!o.matched_notification
    );
  }, [data?.orders]);

  const handleConfirmAutoMatches = () => {
    if (unpersistedAutoMatches.length === 0) return;
    actionMutation.mutate(
      {
        action: "confirm_auto_matches",
        shiftDate,
        cashRegisterId: cashRegisterId || null,
        matches: unpersistedAutoMatches.map((o) => ({
          orderId: o.id,
          notification: o.matched_notification,
        })),
      },
      {
        onSuccess: () => {
          toast.success(
            `${unpersistedAutoMatches.length} cruces automáticos guardados en el cierre`
          );
        },
      }
    );
  };

  const handleOpenManualDialog = (
    order: ReconcileOrderRow,
    mode: "approve" | "link"
  ) => {
    setManualActionOrder(order);
    setManualMode(mode);
    setManualNotes("");

    if (mode === "link") {
      // Preseleccionar si hay una notificación libre con el mismo monto exacto
      const sameAmount = (data?.unmatchedNotifications ?? []).find(
        (n) => n.amount === order.transfer_amount
      );
      setSelectedNotificationId(
        sameAmount?.id || data?.unmatchedNotifications?.[0]?.id || ""
      );
    } else {
      setSelectedNotificationId("");
    }
  };

  const handleSubmitManualAction = () => {
    if (!manualActionOrder) return;
    if (manualMode === "link") {
      if (!selectedNotificationId) {
        toast.warning("Selecciona una notificación de transferYA para vincular");
        return;
      }
      actionMutation.mutate(
        {
          action: "manual_match",
          orderId: manualActionOrder.id,
          notificationId: selectedNotificationId,
          shiftDate,
          cashRegisterId: cashRegisterId || null,
          notes: manualNotes,
        },
        {
          onSuccess: () =>
            toast.success(
              `Pedido #${manualActionOrder.order_number} vinculado con pago de transferYA`
            ),
        }
      );
    } else {
      actionMutation.mutate(
        {
          action: "manual_approve",
          orderId: manualActionOrder.id,
          shiftDate,
          cashRegisterId: cashRegisterId || null,
          notes: manualNotes,
        },
        {
          onSuccess: () =>
            toast.success(
              `Pedido #${manualActionOrder.order_number} marcado como conciliado`
            ),
        }
      );
    }
  };

  const renderOrderTypeBadge = (row: ReconcileOrderRow) => {
    if (row.type === "domicilio") {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
            <Truck className="h-3 w-3" /> Domicilio
          </span>
          {row.driver_name && (
            <div className="text-[11px] text-muted-foreground truncate max-w-[140px]">
              🛵 {row.driver_name}
            </div>
          )}
        </div>
      );
    }
    if (row.type === "mesa") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground bg-secondary px-2 py-0.5 rounded-full">
          <UtensilsCrossed className="h-3 w-3" /> Mesa
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground bg-secondary px-2 py-0.5 rounded-full">
        <ShoppingBag className="h-3 w-3" /> Mostrador
      </span>
    );
  };

  const summary = data?.summary;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-6xl w-[96vw] max-h-[92vh] p-0 flex flex-col overflow-hidden">
          {/* Header */}
          <DialogHeader className="px-5 py-3.5 bg-violet-700 text-white shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pr-6">
              <div>
                <DialogTitle className="text-base sm:text-lg font-bold flex items-center gap-2 text-white">
                  <Smartphone className="h-5 w-5" />
                  Conciliación Nocturna de Transferencias (Sinver × transferYA)
                </DialogTitle>
                <DialogDescription className="text-violet-100 text-xs mt-0.5">
                  Turno 00:00 a 23:30 Hora Colombia (America/Bogota, UTC-5) • Cruce 1 a 1 contra pagos PROCESSED
                </DialogDescription>
              </div>

              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={shiftDate}
                  onChange={(e) => setShiftDate(e.target.value)}
                  className="h-8 w-[145px] text-xs bg-white text-foreground border-0"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 text-xs gap-1.5 font-semibold"
                  onClick={() => refetch()}
                  disabled={isFetching}
                >
                  <RefreshCw
                    className={cn("h-3.5 w-3.5", isFetching && "animate-spin")}
                  />
                  Cruzar
                </Button>
              </div>
            </div>
          </DialogHeader>

          {/* Body scrollable */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-muted/10">
            {/* Estado de error (por ej. variables de entorno faltantes en Vercel) */}
            {error && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-900 space-y-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <ShieldAlert className="h-5 w-5 text-red-600 shrink-0" />
                  <span>No se pudo consultar transferYA</span>
                </div>
                <p className="text-xs leading-relaxed">{(error as Error).message}</p>
                {(error as any)?.code === "MISSING_TRANSFERYA_CONFIG" && (
                  <div className="text-[11px] bg-white/80 rounded-lg p-2.5 border border-red-200 font-mono space-y-0.5">
                    <div>TRANSFERYA_SUPABASE_URL=https://...supabase.co</div>
                    <div>TRANSFERYA_SUPABASE_SERVICE_ROLE_KEY=eyJ...</div>
                    <div>
                      TRANSFERYA_MERCHANT_ID=7ba727b7-5f0a-402c-ad47-e020a259e0c3
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Aviso si aún no han corrido el SQL de tabla transfer_reconciliations */}
            {data?.reconciliationTableMissing && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  El cruce en vivo está activo. Para guardar revisiones manuales en base de datos, ejecuta{" "}
                  <strong>setup-transfer-reconciliation.sql</strong> en el SQL Editor de Sinver.
                </span>
              </div>
            )}

            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                <Loader2 className="h-7 w-7 animate-spin text-violet-600" />
                <p className="text-xs font-medium">
                  Consultando pagos PROCESSED en transferYA y cruzando pedidos del turno...
                </p>
              </div>
            ) : (
              summary && (
                <>
                  {/* 1. RESUMEN SUPERIOR */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-card rounded-xl border border-border p-4 shadow-sm">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Total Pedidos Transferencia
                      </span>
                      <div className="mt-1.5 flex items-baseline justify-between">
                        <span className="text-2xl font-extrabold text-foreground">
                          ${summary.totalAmount.toLocaleString("es-CO")}
                        </span>
                        <Badge variant="secondary" className="text-xs">
                          {summary.totalOrders} pedidos
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Dispositivos transferYA: {data.shift.devicesCount} • Notif. PROCESSED:{" "}
                        {data.shift.totalProcessedNotifications}
                      </p>
                    </div>

                    <div className="bg-emerald-50/80 rounded-xl border border-emerald-200 p-4 shadow-sm">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                        ✅ Verificados (Auto + Manual)
                      </span>
                      <div className="mt-1.5 flex items-baseline justify-between">
                        <span className="text-2xl font-extrabold text-emerald-900">
                          ${summary.verifiedAmount.toLocaleString("es-CO")}
                        </span>
                        <Badge className="bg-emerald-600 text-white text-xs">
                          {summary.verifiedCount} de {summary.totalOrders}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-emerald-700 mt-1">
                        Propinas en efectivo excluidas del monto bancario
                      </p>
                    </div>

                    <div
                      className={cn(
                        "rounded-xl border p-4 shadow-sm",
                        summary.pendingCount === 0
                          ? "bg-emerald-50/40 border-emerald-200"
                          : "bg-amber-50/90 border-amber-300"
                      )}
                    >
                      <span
                        className={cn(
                          "text-[11px] font-bold uppercase tracking-wider",
                          summary.pendingCount === 0
                            ? "text-emerald-800"
                            : "text-amber-900"
                        )}
                      >
                        {summary.pendingCount === 0
                          ? "🎉 Sin Pendientes"
                          : "⚠️ Pendientes de Revisión Manual"}
                      </span>
                      <div className="mt-1.5 flex items-baseline justify-between">
                        <span
                          className={cn(
                            "text-2xl font-extrabold",
                            summary.pendingCount === 0
                              ? "text-emerald-800"
                              : "text-amber-900"
                          )}
                        >
                          ${summary.pendingAmount.toLocaleString("es-CO")}
                        </span>
                        <Badge
                          variant={summary.pendingCount === 0 ? "secondary" : "outline"}
                          className={cn(
                            "text-xs",
                            summary.pendingCount > 0 &&
                              "border-amber-500 text-amber-900 bg-amber-100"
                          )}
                        >
                          {summary.pendingCount} pendientes
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Pagos sueltos en transferYA: {summary.unmatchedNotificationsCount} ($
                        {summary.unmatchedNotificationsAmount.toLocaleString("es-CO")})
                      </p>
                    </div>
                  </div>

                  {/* 2. LISTADO DE PEDIDOS DE TRANSFERENCIA DEL TURNO */}
                  <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
                    <div className="px-4 py-3 border-b border-border bg-muted/30 flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            {
                              key: "all",
                              label: `Todos (${summary.totalOrders})`,
                            },
                            {
                              key: "pending",
                              label: `⚠️ Revisar manual (${summary.pendingCount})`,
                            },
                            {
                              key: "verified",
                              label: `✅ Verificados (${summary.verifiedCount})`,
                            },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.key}
                            onClick={() => setStatusFilter(f.key)}
                            className={cn(
                              "px-3 py-1 rounded-full text-xs font-semibold transition-colors",
                              statusFilter === f.key
                                ? "bg-violet-700 text-white"
                                : "bg-background text-muted-foreground hover:text-foreground border border-border"
                            )}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="relative">
                          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <Input
                            placeholder="Buscar #pedido, cliente, remitente..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="h-8 pl-8 text-xs w-56"
                          />
                        </div>
                        {unpersistedAutoMatches.length > 0 &&
                          !data.reconciliationTableMissing && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs gap-1.5 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                              disabled={actionMutation.isPending}
                              onClick={handleConfirmAutoMatches}
                            >
                              <Save className="h-3.5 w-3.5" />
                              Guardar {unpersistedAutoMatches.length} auto-cruces
                            </Button>
                          )}
                      </div>
                    </div>

                    {filteredOrders.length === 0 ? (
                      <div className="py-10 text-center text-xs text-muted-foreground">
                        No hay pedidos de transferencia para este filtro en el turno {shiftDate}.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow className="text-[11px]">
                              <TableHead className="w-20">Pedido</TableHead>
                              <TableHead className="w-24">Hora COT</TableHead>
                              <TableHead>Tipo / Repartidor</TableHead>
                              <TableHead>Cliente</TableHead>
                              <TableHead className="text-right">Monto Transf.</TableHead>
                              <TableHead>Estado</TableHead>
                              <TableHead>Cruce transferYA / Motivo</TableHead>
                              <TableHead className="text-right w-44">Acción</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredOrders.map((row) => {
                              const isVerified =
                                row.reconciliation_status !== "pending_review";
                              const n = row.matched_notification;

                              return (
                                <TableRow
                                  key={row.id}
                                  className={cn(
                                    "text-xs border-l-4",
                                    isVerified
                                      ? "border-l-emerald-500"
                                      : "border-l-amber-500 bg-amber-50/30"
                                  )}
                                >
                                  <TableCell className="font-mono font-bold text-sm">
                                    #{row.order_number}
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap font-mono text-[11px]">
                                    {row.colombia_time}
                                  </TableCell>
                                  <TableCell>{renderOrderTypeBadge(row)}</TableCell>
                                  <TableCell className="max-w-[150px] truncate">
                                    <div className="font-medium truncate">
                                      {row.client_name || "—"}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground capitalize">
                                      {row.payment_method}
                                    </div>
                                  </TableCell>
                                  <TableCell className="text-right whitespace-nowrap">
                                    <div className="font-bold text-sm">
                                      ${row.transfer_amount.toLocaleString("es-CO")}
                                    </div>
                                    {row.is_mixed_payment && (
                                      <div className="text-[10px] font-semibold text-sky-700">
                                        🔀 Parte transf. (Total $
                                        {(row.order_full_total ?? row.transfer_amount).toLocaleString(
                                          "es-CO"
                                        )}
                                        )
                                      </div>
                                    )}
                                    {row.tip_amount > 0 && (
                                      <div className="text-[10px] text-muted-foreground">
                                        +${row.tip_amount.toLocaleString("es-CO")} propina efec.
                                      </div>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    {row.reconciliation_status === "auto_matched" && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                        <CheckCircle2 className="h-3 w-3" />
                                        Verificado
                                      </span>
                                    )}
                                    {row.reconciliation_status === "manual_matched" && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                        <Link2 className="h-3 w-3" />
                                        Vinculado
                                      </span>
                                    )}
                                    {row.reconciliation_status === "manual_approved" && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-800 border border-blue-300">
                                        <CheckCheck className="h-3 w-3" />
                                        Conciliado manual
                                      </span>
                                    )}
                                    {row.reconciliation_status === "pending_review" && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap">
                                        <AlertTriangle className="h-3 w-3" />
                                        Revisar manual
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell className="max-w-[280px]">
                                    {n ? (
                                      <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <Badge
                                            variant="secondary"
                                            className="text-[10px] px-1.5 py-0 bg-violet-100 text-violet-800"
                                          >
                                            {n.wallet_label}
                                          </Badge>
                                          <span className="font-semibold text-foreground truncate max-w-[160px]">
                                            {n.sender_name || n.raw_title || "Pago confirmado"}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-muted-foreground flex items-center gap-2 flex-wrap">
                                          <span>🕒 {n.colombia_time}</span>
                                          {row.time_diff_minutes !== null && (
                                            <span>(Δ {row.time_diff_minutes} min)</span>
                                          )}
                                          {n.payment_reference && (
                                            <span className="font-mono text-[10px]">
                                              Ref: {n.payment_reference}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    ) : row.reconciliation_status ===
                                      "manual_approved" ? (
                                      <div className="text-[11px] text-blue-900">
                                        <div className="font-medium">
                                          {row.notes || "Revisado manualmente"}
                                        </div>
                                        {row.verified_by_name && (
                                          <div className="text-[10px] text-muted-foreground">
                                            Por: {row.verified_by_name}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-[11px] text-amber-900 font-medium">
                                        {row.review_reason}
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {row.reconciliation_status ===
                                    "pending_review" ? (
                                      <div className="flex items-center justify-end gap-1">
                                        {(data?.unmatchedNotifications?.length ?? 0) >
                                          0 && (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-[11px] gap-1 border-violet-300 text-violet-800 hover:bg-violet-50"
                                            onClick={() =>
                                              handleOpenManualDialog(row, "link")
                                            }
                                          >
                                            <Link2 className="h-3 w-3" />
                                            Vincular
                                          </Button>
                                        )}
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-[11px] gap-1 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                                          onClick={() =>
                                            handleOpenManualDialog(row, "approve")
                                          }
                                        >
                                          <CheckCheck className="h-3 w-3" />
                                          Conciliar
                                        </Button>
                                      </div>
                                    ) : row.persisted ? (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive gap-1"
                                        disabled={actionMutation.isPending}
                                        onClick={() =>
                                          actionMutation.mutate({
                                            action: "reset_order",
                                            orderId: row.id,
                                          })
                                        }
                                        title="Revertir marcación manual"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Deshacer
                                      </Button>
                                    ) : (
                                      <span className="text-[11px] text-emerald-700 font-medium">
                                        Auto 1:1
                                      </span>
                                    )}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>

                  {/* 3. LISTADO DE APOYO: PAGOS PROCESSED DE TRANSFERYA SIN EMPAREJAR */}
                  <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-border bg-violet-50/60 flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-violet-900">
                          Pagos PROCESSED en transferYA sin pedido emparejado (
                          {data.unmatchedNotifications.length})
                        </h3>
                        <p className="text-[11px] text-muted-foreground">
                          Notificaciones válidas del turno (hasta 23:30 COT) disponibles para revisión manual
                        </p>
                      </div>
                    </div>

                    {data.unmatchedNotifications.length === 0 ? (
                      <div className="py-6 text-center text-xs text-muted-foreground">
                        Todas las notificaciones PROCESSED de transferYA en este turno están emparejadas.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow className="text-[11px]">
                              <TableHead className="w-24">Hora COT</TableHead>
                              <TableHead className="w-28 text-right">Monto</TableHead>
                              <TableHead className="w-32">Billetera</TableHead>
                              <TableHead>Remitente / Referencia</TableHead>
                              <TableHead>Título / Detalle Capturado</TableHead>
                              <TableHead className="w-32">Dispositivo</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {data.unmatchedNotifications.map((n) => (
                              <TableRow key={n.id} className="text-xs">
                                <TableCell className="font-mono text-[11px] whitespace-nowrap">
                                  {n.colombia_time}
                                </TableCell>
                                <TableCell className="text-right font-bold text-violet-900 whitespace-nowrap">
                                  ${n.amount.toLocaleString("es-CO")}
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant="secondary"
                                    className="text-[10px] bg-violet-100 text-violet-800"
                                  >
                                    {n.wallet_label}
                                  </Badge>
                                  {n.wallet_package && (
                                    <div className="text-[10px] text-muted-foreground truncate max-w-[120px]">
                                      {n.wallet_package}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div className="font-medium">
                                    {n.sender_name || "—"}
                                  </div>
                                  {n.payment_reference && (
                                    <div className="font-mono text-[10px] text-muted-foreground">
                                      Ref: {n.payment_reference}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="max-w-[280px]">
                                  <div className="font-medium truncate">
                                    {n.raw_title || "—"}
                                  </div>
                                  {n.raw_text && (
                                    <div className="text-[11px] text-muted-foreground truncate">
                                      {n.raw_text}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="text-[11px] text-muted-foreground">
                                  {n.device_label}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                </>
              )
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Sub-diálogo de Conciliación Manual / Vinculación 1 a 1 */}
      <Dialog
        open={!!manualActionOrder}
        onOpenChange={(v) => {
          if (!v) setManualActionOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              {manualMode === "link"
                ? `Vincular Pedido #${manualActionOrder?.order_number} con transferYA`
                : `Marcar Pedido #${manualActionOrder?.order_number} como Conciliado`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Monto esperado de transferencia:{" "}
              <strong>
                ${manualActionOrder?.transfer_amount.toLocaleString("es-CO")}
              </strong>{" "}
              ({manualActionOrder?.client_name || "Cliente"})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {manualMode === "link" && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold">
                  Selecciona el pago PROCESSED libre en transferYA (1 a 1)
                </Label>
                <Select
                  value={selectedNotificationId}
                  onValueChange={setSelectedNotificationId}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Selecciona una notificación..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(data?.unmatchedNotifications ?? []).map((n) => (
                      <SelectItem key={n.id} value={n.id} className="text-xs">
                        {n.colombia_time} — ${n.amount.toLocaleString("es-CO")} •{" "}
                        {n.wallet_label} ({n.sender_name || n.raw_title || "Pago"})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-xs font-semibold">
                Nota de verificación (opcional)
              </Label>
              <Input
                placeholder={
                  manualMode === "link"
                    ? "Ej: Cliente transfirió desde otra cuenta familiar..."
                    : "Ej: Comprobante revisado con el domiciliario..."
                }
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setManualActionOrder(null)}
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                className="bg-violet-700 hover:bg-violet-800 text-white"
                disabled={actionMutation.isPending}
                onClick={handleSubmitManualAction}
              >
                {actionMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                )}
                Confirmar Conciliación
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
