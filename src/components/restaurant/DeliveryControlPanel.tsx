import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format, startOfDay, endOfDay, isSameDay } from "date-fns";
import { es } from "date-fns/locale";
import {
  Banknote,
  Smartphone,
  CreditCard,
  CheckCircle2,
  Clock,
  Truck,
  CalendarIcon,
  Loader2,
  User,
  CheckCheck,
  MapPin,
  Phone,
  RotateCcw,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  classifyPaymentMethod,
  getDeliveryPersonId,
  getPaymentBadgeClasses,
  isMixedPaymentLabel,
  resolveOrderPaymentSplits,
} from "@/lib/deliveryUtils";
import type { Order, OrderItem } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import { TransferReconciliationDialog } from "@/components/restaurant/TransferReconciliationDialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProfileBasic {
  id: string;
  full_name: string | null;
  role: string | null;
}

type StateFilter = "all" | "entregados" | "en_ruta";
type SettleFilter = "all" | "pending" | "settled";

export function DeliveryControlPanel() {
  const { user, role } = useAuth();
  const qc = useQueryClient();

  const isDriverOnly = role === "domiciliario";
  const canSettle = ["admin", "subadmin", "cajero"].includes(role || "");

  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [driverFilter, setDriverFilter] = useState<string>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [paymentCategoryFilter, setPaymentCategoryFilter] = useState<string>("all");
  const [settleFilter, setSettleFilter] = useState<SettleFilter>("all");
  const [search, setSearch] = useState("");
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [reconcileOpen, setReconcileOpen] = useState(false);

  const fromIso = startOfDay(selectedDate).toISOString();
  const toIso = endOfDay(selectedDate).toISOString();
  const isToday = isSameDay(selectedDate, new Date());

  // Consultar todos los perfiles para mapear nombres y roles de domiciliarios
  const { data: profiles = [] } = useQuery<ProfileBasic[]>({
    queryKey: ["delivery-profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .order("full_name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ProfileBasic[];
    },
  });

  const profileNameMap = useMemo(
    () =>
      Object.fromEntries(
        profiles.map((p) => [p.id, p.full_name || "Sin nombre"])
      ),
    [profiles]
  );

  const profileRoleMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.role || ""])),
    [profiles]
  );

  const driversList = useMemo(
    () => profiles.filter((p) => p.role === "domiciliario"),
    [profiles]
  );

  // Todos los pedidos de domicilio del día seleccionado (activos y entregados)
  const { data: dayOrders = [], isLoading } = useQuery<Order[]>({
    queryKey: ["delivered-orders-today", fromIso, toIso],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("type", "domicilio")
        .neq("status", "cancelado")
        .gte("created_at", fromIso)
        .lte("created_at", toIso)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Order[];
    },
    refetchInterval: 8000,
  });

  const deliveredOrderIdsKey = useMemo(
    () =>
      dayOrders
        .filter((o) => ["cerrado", "entregado"].includes(o.status))
        .map((o) => o.id)
        .sort()
        .join(","),
    [dayOrders]
  );

  // Pagos desglosados en public.payments para soportar Pago Mixto al peso exacto
  const { data: dayPayments = [] } = useQuery({
    queryKey: ["delivery-payments", fromIso, deliveredOrderIdsKey],
    queryFn: async () => {
      const ids = deliveredOrderIdsKey ? deliveredOrderIdsKey.split(",") : [];
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from("payments")
        .select("order_id, amount, method")
        .in("order_id", ids);
      if (error) throw error;
      return (data ?? []) as {
        order_id: string;
        amount: number;
        method: string | null;
      }[];
    },
    enabled: deliveredOrderIdsKey.length > 0,
  });

  const paymentsByOrderId = useMemo(() => {
    const map = new Map<string, { method: string | null; amount: number }[]>();
    for (const p of dayPayments) {
      if (!p.order_id) continue;
      if (!map.has(p.order_id)) map.set(p.order_id, []);
      map.get(p.order_id)!.push({ method: p.method, amount: Number(p.amount) || 0 });
    }
    return map;
  }, [dayPayments]);

  // Items para modal de detalle rápido
  const { data: detailItems = [], isLoading: loadingDetailItems } = useQuery<OrderItem[]>({
    queryKey: ["order-items-control", detailOrder?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("order_items")
        .select("*, products:product_id(name)")
        .eq("order_id", detailOrder!.id)
        .neq("status", "cancelado");
      if (error) throw error;
      return (data ?? []).map((it: any) => ({
        ...it,
        product_name: it.products?.name || "Producto",
      })) as OrderItem[];
    },
    enabled: !!detailOrder?.id,
  });

  // Mutación para marcar/desmarcar liquidación en caja (individual o masiva)
  const settleMutation = useMutation({
    mutationFn: async ({
      orderIds,
      settled,
    }: {
      orderIds: string[];
      settled: boolean;
    }) => {
      const { error } = await supabase
        .from("orders")
        .update({
          delivery_settled: settled,
          delivery_settled_at: settled ? new Date().toISOString() : null,
        })
        .in("id", orderIds);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["delivered-orders-today"] });
      toast.success(
        vars.settled
          ? vars.orderIds.length > 1
            ? `${vars.orderIds.length} domicilios marcados como liquidados en caja`
            : "Domicilio marcado como recibido en caja"
          : "Liquidación revertida a pendiente"
      );
    },
    onError: (err: any) => {
      if (
        String(err?.message || "").includes("delivery_settled") ||
        err?.code === "PGRST204"
      ) {
        toast.error(
          "Falta ejecutar setup-delivery-control.sql en Supabase para guardar el estado de liquidación."
        );
      } else {
        toast.error("Error al actualizar liquidación: " + (err?.message || ""));
      }
    },
  });

  const effectiveDriverFilter = isDriverOnly ? user?.id || "all" : driverFilter;

  // Filtrar base por domiciliario (para calcular los KPIs de ese domiciliario o de todos)
  const scopedOrders = useMemo(() => {
    return dayOrders.filter((o) => {
      const dId = getDeliveryPersonId(o, profileRoleMap);
      if (effectiveDriverFilter !== "all") {
        if (effectiveDriverFilter === "unassigned") return !dId;
        // Para un domiciliario en su celular: ver los suyos entregados y activos asignados
        return dId === effectiveDriverFilter;
      }
      return true;
    });
  }, [dayOrders, effectiveDriverFilter, profileRoleMap]);

  // Resumen financiero en tiempo real
  const summary = useMemo(() => {
    const delivered = scopedOrders.filter((o) =>
      ["cerrado", "entregado"].includes(o.status)
    );
    const inRoute = scopedOrders.filter(
      (o) => !["cerrado", "entregado", "cancelado"].includes(o.status)
    );

    let efectivoTotal = 0;
    let efectivoPendiente = 0;
    let transferenciaTotal = 0;
    let creditoTotal = 0;
    let enviosTotal = 0;
    let totalGeneral = 0;
    const transferMethodsBreakdown: Record<string, number> = {};
    const pendingSettleIds: string[] = [];

    for (const o of delivered) {
      const splits = resolveOrderPaymentSplits(o, paymentsByOrderId.get(o.id), true);
      const isSettled = !!o.delivery_settled;

      enviosTotal += Number(o.delivery_fee) || 0;

      if (!isSettled) {
        pendingSettleIds.push(o.id);
      }

      for (const s of splits) {
        totalGeneral += s.amount;
        const cat = classifyPaymentMethod(s.method);
        if (cat === "efectivo") {
          efectivoTotal += s.amount;
          if (!isSettled) efectivoPendiente += s.amount;
        } else if (cat === "credito") {
          creditoTotal += s.amount;
        } else {
          transferenciaTotal += s.amount;
          const label = s.method || "Transferencia";
          transferMethodsBreakdown[label] =
            (transferMethodsBreakdown[label] || 0) + s.amount;
        }
      }
    }

    return {
      deliveredCount: delivered.length,
      inRouteCount: inRoute.length,
      efectivoTotal,
      efectivoPendiente,
      transferenciaTotal,
      creditoTotal,
      enviosTotal,
      totalGeneral,
      transferMethodsBreakdown,
      pendingSettleIds,
    };
  }, [scopedOrders, paymentsByOrderId]);

  // Resumen rápido por cada domiciliario (visible para Caja/Admin cuando ve "Todos")
  const perDriverSummary = useMemo(() => {
    if (isDriverOnly) return [];
    const map = new Map<
      string,
      {
        driverId: string;
        driverName: string;
        delivered: number;
        inRoute: number;
        efectivo: number;
        efectivoPendiente: number;
        transferencia: number;
        credito: number;
      }
    >();

    for (const o of dayOrders) {
      const dId = getDeliveryPersonId(o, profileRoleMap) || "unassigned";
      const dName =
        dId === "unassigned"
          ? "Sin repartidor asignado"
          : profileNameMap[dId] || "Domiciliario";

      if (!map.has(dId)) {
        map.set(dId, {
          driverId: dId,
          driverName: dName,
          delivered: 0,
          inRoute: 0,
          efectivo: 0,
          efectivoPendiente: 0,
          transferencia: 0,
          credito: 0,
        });
      }
      const entry = map.get(dId)!;
      if (["cerrado", "entregado"].includes(o.status)) {
        entry.delivered += 1;
        const splits = resolveOrderPaymentSplits(o, paymentsByOrderId.get(o.id), true);
        for (const s of splits) {
          const cat = classifyPaymentMethod(s.method);
          if (cat === "efectivo") {
            entry.efectivo += s.amount;
            if (!o.delivery_settled) entry.efectivoPendiente += s.amount;
          } else if (cat === "credito") {
            entry.credito += s.amount;
          } else {
            entry.transferencia += s.amount;
          }
        }
      } else {
        entry.inRoute += 1;
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.driverId === "unassigned") return 1;
      if (b.driverId === "unassigned") return -1;
      return b.delivered - a.delivered;
    });
  }, [dayOrders, isDriverOnly, profileNameMap, profileRoleMap, paymentsByOrderId]);

  // Filtrar filas de la tabla según subfiltros (Estado, Tipo de pago, Liquidación, Búsqueda)
  const filteredRows = useMemo(() => {
    return scopedOrders.filter((o) => {
      const isDelivered = ["cerrado", "entregado"].includes(o.status);
      if (stateFilter === "entregados" && !isDelivered) return false;
      if (stateFilter === "en_ruta" && isDelivered) return false;

      if (paymentCategoryFilter !== "all") {
        if (!isDelivered) return false;
        const splits = resolveOrderPaymentSplits(o, paymentsByOrderId.get(o.id), true);
        if (!splits.some((s) => classifyPaymentMethod(s.method) === paymentCategoryFilter)) {
          return false;
        }
      }

      if (settleFilter === "pending") {
        if (!isDelivered || o.delivery_settled) return false;
      } else if (settleFilter === "settled") {
        if (!isDelivered || !o.delivery_settled) return false;
      }

      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const dId = getDeliveryPersonId(o, profileRoleMap);
        const dName = (dId && profileNameMap[dId]?.toLowerCase()) || "";
        const match =
          String(o.order_number).includes(q) ||
          (o.client_name || "").toLowerCase().includes(q) ||
          (o.delivery_address || "").toLowerCase().includes(q) ||
          dName.includes(q);
        if (!match) return false;
      }

      return true;
    });
  }, [
    scopedOrders,
    stateFilter,
    paymentCategoryFilter,
    settleFilter,
    search,
    profileRoleMap,
    profileNameMap,
    paymentsByOrderId,
  ]);

  return (
    <div className="flex-1 overflow-auto p-4 space-y-4 bg-muted/10">
      {/* Barra de filtros superiores */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-card p-3 rounded-xl border border-border shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {/* Selector de fecha */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-medium">
                <CalendarIcon className="h-3.5 w-3.5 text-primary" />
                {isToday
                  ? `Hoy (${format(selectedDate, "d MMM", { locale: es })})`
                  : format(selectedDate, "dd/MM/yyyy")}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={(d) => d && setSelectedDate(d)}
                className="p-3 pointer-events-auto"
              />
            </PopoverContent>
          </Popover>

          {!isToday && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 text-xs text-primary"
              onClick={() => setSelectedDate(new Date())}
            >
              Volver a Hoy
            </Button>
          )}

          {/* Filtro por Domiciliario (solo Admin / Subadmin / Cajero) */}
          {!isDriverOnly && (
            <Select value={driverFilter} onValueChange={setDriverFilter}>
              <SelectTrigger className="w-[200px] h-9 text-xs font-medium">
                <User className="h-3.5 w-3.5 mr-1.5 text-muted-foreground shrink-0" />
                <SelectValue placeholder="Todos los domiciliarios" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los domiciliarios</SelectItem>
                {driversList.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    🛵 {d.full_name || "Domiciliario"}
                  </SelectItem>
                ))}
                <SelectItem value="unassigned">Sin domiciliario asignado</SelectItem>
              </SelectContent>
            </Select>
          )}

          {/* Filtro por categoría de pago */}
          <Select value={paymentCategoryFilter} onValueChange={setPaymentCategoryFilter}>
            <SelectTrigger className="w-[155px] h-9 text-xs">
              <SelectValue placeholder="Tipo de pago" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los pagos</SelectItem>
              <SelectItem value="efectivo">💵 Efectivo</SelectItem>
              <SelectItem value="transferencia">📱 Transferencias</SelectItem>
              <SelectItem value="credito">📝 Crédito</SelectItem>
            </SelectContent>
          </Select>

          {/* Filtro por liquidación */}
          {!isDriverOnly && (
            <Select
              value={settleFilter}
              onValueChange={(v) => setSettleFilter(v as SettleFilter)}
            >
              <SelectTrigger className="w-[165px] h-9 text-xs">
                <SelectValue placeholder="Estado de cuadre" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Cuadre: Todos</SelectItem>
                <SelectItem value="pending">Pendientes por recibir</SelectItem>
                <SelectItem value="settled">Ya recibidos en caja</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Input
            placeholder="Buscar #pedido, cliente o dirección..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 text-xs w-full sm:w-60"
          />
          {canSettle && summary.pendingSettleIds.length > 0 && (
            <Button
              size="sm"
              className="h-9 text-xs font-semibold gap-1.5 whitespace-nowrap bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={settleMutation.isPending}
              onClick={() =>
                settleMutation.mutate({
                  orderIds: summary.pendingSettleIds,
                  settled: true,
                })
              }
            >
              <CheckCheck className="h-4 w-4" />
              Liquidar pendientes ({summary.pendingSettleIds.length})
            </Button>
          )}
        </div>
      </div>

      {/* Tarjetas de Control de Pagos y Estado */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Estado de Entregas */}
        <div className="bg-card rounded-xl border border-border p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Estado Domicilios
            </span>
            <Truck className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">
              {summary.deliveredCount}
            </span>
            <span className="text-xs text-emerald-600 font-semibold">
              entregados
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>
              ⏳ En ruta: <strong className="text-amber-600">{summary.inRouteCount}</strong>
            </span>
            <span>Envíos: ${summary.enviosTotal.toLocaleString("es-CO")}</span>
          </div>
        </div>

        {/* 2. Efectivo */}
        <div className="bg-emerald-50/70 dark:bg-emerald-950/20 rounded-xl border border-emerald-200 p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-emerald-800 dark:text-emerald-300">
            <span className="text-xs font-bold uppercase tracking-wider">
              Efectivo Recaudado
            </span>
            <Banknote className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-extrabold text-emerald-900 dark:text-emerald-200">
              ${summary.efectivoTotal.toLocaleString("es-CO")}
            </span>
          </div>
          <div className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Por entregar en caja:{" "}
            <strong className="underline">
              ${summary.efectivoPendiente.toLocaleString("es-CO")}
            </strong>
          </div>
        </div>

        {/* 3. Transferencias */}
        <div className="bg-violet-50/70 dark:bg-violet-950/20 rounded-xl border border-violet-200 p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-violet-800 dark:text-violet-300 gap-1">
            <span className="text-xs font-bold uppercase tracking-wider">
              Transferencias
            </span>
            {canSettle ? (
              <button
                onClick={() => setReconcileOpen(true)}
                className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-600 text-white hover:bg-violet-700 transition-colors"
              >
                Cruzar transferYA
              </button>
            ) : (
              <Smartphone className="h-4 w-4 text-violet-600" />
            )}
          </div>
          <div className="mt-2">
            <span className="text-2xl font-extrabold text-violet-900 dark:text-violet-200">
              ${summary.transferenciaTotal.toLocaleString("es-CO")}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-violet-700 dark:text-violet-400 truncate">
            {Object.keys(summary.transferMethodsBreakdown).length === 0
              ? "Nequi, Daviplata, QR, Tarjeta..."
              : Object.entries(summary.transferMethodsBreakdown)
                  .map(([m, val]) => `${m}: $${val.toLocaleString("es-CO")}`)
                  .join(" • ")}
          </div>
        </div>

        {/* 4. Crédito */}
        <div className="bg-amber-50/70 dark:bg-amber-950/20 rounded-xl border border-amber-200 p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-amber-800 dark:text-amber-300">
            <span className="text-xs font-bold uppercase tracking-wider">
              Crédito / Por Cobrar
            </span>
            <CreditCard className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-extrabold text-amber-900 dark:text-amber-200">
              ${summary.creditoTotal.toLocaleString("es-CO")}
            </span>
          </div>
          <div className="mt-1 text-xs text-amber-700 dark:text-amber-400">
            Total general entregado:{" "}
            <strong>${summary.totalGeneral.toLocaleString("es-CO")}</strong>
          </div>
        </div>
      </div>

      {/* Tarjetas rápidas por Domiciliario (para Admin/Caja) */}
      {!isDriverOnly && perDriverSummary.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Resumen por Domiciliario (clic para filtrar)
            </h3>
            {driverFilter !== "all" && (
              <button
                onClick={() => setDriverFilter("all")}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Ver todos
              </button>
            )}
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {perDriverSummary.map((d) => {
              const selected = driverFilter === d.driverId;
              return (
                <button
                  key={d.driverId}
                  onClick={() =>
                    setDriverFilter(selected ? "all" : d.driverId)
                  }
                  className={cn(
                    "min-w-[230px] text-left rounded-xl border p-3 transition-all shrink-0",
                    selected
                      ? "border-primary bg-primary/5 ring-1 ring-primary shadow-sm"
                      : "border-border bg-card hover:border-primary/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm truncate">
                      🛵 {d.driverName}
                    </span>
                    <Badge variant="secondary" className="text-[10px]">
                      {d.delivered} ent. {d.inRoute > 0 ? `/ ${d.inRoute} ruta` : ""}
                    </Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1 text-[11px]">
                    <div>
                      <span className="text-muted-foreground block">Efectivo</span>
                      <span className="font-bold text-emerald-700">
                        ${d.efectivo.toLocaleString("es-CO")}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Transf.</span>
                      <span className="font-bold text-violet-700">
                        ${d.transferencia.toLocaleString("es-CO")}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Crédito</span>
                      <span className="font-bold text-amber-700">
                        ${d.credito.toLocaleString("es-CO")}
                      </span>
                    </div>
                  </div>
                  {d.efectivoPendiente > 0 && (
                    <div className="mt-1.5 pt-1.5 border-t border-border/60 text-[11px] font-semibold text-emerald-800 flex items-center justify-between">
                      <span>Debe entregar en efectivo:</span>
                      <span>${d.efectivoPendiente.toLocaleString("es-CO")}</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Sub-pestañas de estado + Tabla en tiempo real */}
      <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/30">
          <div className="flex items-center gap-1.5">
            {(
              [
                {
                  key: "all",
                  label: `Todos (${scopedOrders.length})`,
                },
                {
                  key: "entregados",
                  label: `✅ Entregados (${summary.deliveredCount})`,
                },
                {
                  key: "en_ruta",
                  label: `⏳ En Ruta (${summary.inRouteCount})`,
                },
              ] as { key: StateFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setStateFilter(tab.key)}
                className={cn(
                  "px-3 py-1.5 rounded-full text-xs font-semibold transition-colors",
                  stateFilter === tab.key
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "bg-background text-muted-foreground hover:text-foreground border border-border"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-muted-foreground">
            Actualización automática en tiempo real
          </span>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            No hay domicilios para los filtros seleccionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead className="w-20">Pedido</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Hora</TableHead>
                  <TableHead>Cliente / Dirección</TableHead>
                  <TableHead>Domiciliario</TableHead>
                  <TableHead>Método de Pago</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  {canSettle && (
                    <TableHead className="text-center w-36">Cuadre Caja</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.map((o) => {
                  const isDelivered = ["cerrado", "entregado"].includes(o.status);
                  const dId = getDeliveryPersonId(o, profileRoleMap);
                  const driverName = dId ? profileNameMap[dId] : null;
                  const amount =
                    (Number(o.total_amount) || 0) + (Number(o.tip_amount) || 0);

                  return (
                    <TableRow
                      key={o.id}
                      onClick={() => setDetailOrder(o)}
                      className={cn(
                        "cursor-pointer text-xs transition-colors border-l-4",
                        isDelivered
                          ? "border-l-emerald-500 hover:bg-muted/40"
                          : "border-l-amber-500 bg-amber-50/20 hover:bg-amber-50/40"
                      )}
                    >
                      <TableCell className="font-mono font-bold text-sm">
                        #{o.order_number}
                      </TableCell>
                      <TableCell>
                        {isDelivered ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Entregado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                            <Clock className="h-3 w-3" />
                            En curso
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {isDelivered && o.closed_at ? (
                          <div>
                            <div className="font-semibold text-foreground">
                              {format(new Date(o.closed_at), "HH:mm")}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              Salió {format(new Date(o.created_at), "HH:mm")}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">
                            {format(new Date(o.created_at), "HH:mm")}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[220px]">
                        <div className="font-semibold text-foreground truncate">
                          {o.client_name || "Cliente"}
                        </div>
                        {o.delivery_address && (
                          <div className="text-[11px] text-muted-foreground truncate">
                            📍 {o.delivery_address}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {driverName ? (
                          <span className="font-medium text-foreground">
                            🛵 {driverName}
                          </span>
                        ) : (
                          <span className="text-muted-foreground italic">
                            Sin asignar
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {isDelivered ? (
                          (() => {
                            const splits = resolveOrderPaymentSplits(
                              o,
                              paymentsByOrderId.get(o.id),
                              true
                            );
                            if (splits.length > 1 || isMixedPaymentLabel(o.payment_method)) {
                              return (
                                <div className="space-y-0.5">
                                  <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border bg-sky-100 text-sky-800 border-sky-300">
                                    🔀 Pago Mixto
                                  </span>
                                  <div className="text-[10px] text-muted-foreground leading-tight">
                                    {splits
                                      .map(
                                        (s) =>
                                          `${s.method}: $${Math.round(s.amount).toLocaleString("es-CO")}`
                                      )
                                      .join(" • ")}
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <span
                                className={cn(
                                  "inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize",
                                  getPaymentBadgeClasses(splits[0]?.method || o.payment_method)
                                )}
                              >
                                {splits[0]?.method || o.payment_method || "Efectivo"}
                              </span>
                            );
                          })()
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            Pendiente al entregar
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-bold text-sm whitespace-nowrap">
                        ${amount.toLocaleString("es-CO")}
                      </TableCell>
                      {canSettle && (
                        <TableCell
                          className="text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!isDelivered ? (
                            <span className="text-[11px] text-muted-foreground">—</span>
                          ) : o.delivery_settled ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-emerald-700 hover:text-amber-700 gap-1"
                              onClick={() =>
                                settleMutation.mutate({
                                  orderIds: [o.id],
                                  settled: false,
                                })
                              }
                              title="Clic para desmarcar liquidación"
                            >
                              <CheckCheck className="h-3.5 w-3.5" />
                              Recibido
                              <RotateCcw className="h-2.5 w-2.5 opacity-60 ml-0.5" />
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2.5 text-[11px] font-semibold border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                              onClick={() =>
                                settleMutation.mutate({
                                  orderIds: [o.id],
                                  settled: true,
                                })
                              }
                            >
                              Recibir
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Modal de Detalle del Domicilio */}
      <Dialog
        open={!!detailOrder}
        onOpenChange={(open) => {
          if (!open) setDetailOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between pr-4">
              <span>Domicilio #{detailOrder?.order_number}</span>
              {detailOrder &&
                (["cerrado", "entregado"].includes(detailOrder.status) ? (
                  <Badge className="bg-emerald-600 text-white">Entregado</Badge>
                ) : (
                  <Badge variant="outline" className="border-amber-500 text-amber-700">
                    En Curso
                  </Badge>
                ))}
            </DialogTitle>
            <DialogDescription>
              Detalle completo de entrega, método de pago y productos
            </DialogDescription>
          </DialogHeader>

          {detailOrder && (
            <div className="space-y-3 text-sm">
              <div className="bg-muted/40 rounded-lg p-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Cliente:</span>
                  <span className="font-semibold">
                    {detailOrder.client_name || "—"}
                  </span>
                </div>
                {detailOrder.delivery_phone && (
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Teléfono:</span>
                    <span className="font-medium flex items-center gap-1">
                      <Phone className="h-3 w-3" /> {detailOrder.delivery_phone}
                    </span>
                  </div>
                )}
                {detailOrder.delivery_address && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-muted-foreground shrink-0">Dirección:</span>
                    <span className="font-medium text-right flex items-start gap-1">
                      <MapPin className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                      {detailOrder.delivery_address}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Domiciliario:</span>
                  <span className="font-semibold">
                    {(() => {
                      const dId = getDeliveryPersonId(detailOrder, profileRoleMap);
                      return dId ? `🛵 ${profileNameMap[dId]}` : "Sin asignar";
                    })()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Hora creación:</span>
                  <span>
                    {format(new Date(detailOrder.created_at), "dd/MM/yy HH:mm")}
                  </span>
                </div>
                {detailOrder.closed_at && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Hora entrega:</span>
                    <span className="font-semibold text-emerald-700">
                      {format(new Date(detailOrder.closed_at), "dd/MM/yy HH:mm:ss")}
                    </span>
                  </div>
                )}
                {["cerrado", "entregado"].includes(detailOrder.status) && (
                  <div className="pt-1 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Método de pago:</span>
                      <span
                        className={cn(
                          "px-2.5 py-0.5 rounded-full text-xs font-bold border",
                          getPaymentBadgeClasses(detailOrder.payment_method)
                        )}
                      >
                        {isMixedPaymentLabel(detailOrder.payment_method)
                          ? "🔀 Pago Mixto"
                          : detailOrder.payment_method || "Efectivo"}
                      </span>
                    </div>
                    {(() => {
                      const splits = resolveOrderPaymentSplits(
                        detailOrder,
                        paymentsByOrderId.get(detailOrder.id),
                        true
                      );
                      if (splits.length <= 1) return null;
                      return (
                        <div className="rounded-md bg-sky-50 border border-sky-200 p-2 space-y-1">
                          {splits.map((s, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between text-[11px] font-semibold text-sky-900"
                            >
                              <span className="capitalize">{s.method}</span>
                              <span>${Math.round(s.amount).toLocaleString("es-CO")}</span>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              <Separator />

              <div className="space-y-1.5 max-h-48 overflow-auto">
                <p className="text-xs font-bold uppercase text-muted-foreground">
                  Productos
                </p>
                {loadingDetailItems ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  </div>
                ) : detailItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin productos</p>
                ) : (
                  detailItems.map((it, idx) => (
                    <div
                      key={it.id ?? idx}
                      className="flex justify-between text-xs py-1 border-b border-border/40 last:border-0"
                    >
                      <span>
                        <strong>{it.quantity}x</strong> {it.product_name}
                      </span>
                      <span className="font-medium">
                        ${(it.quantity * it.unit_price).toLocaleString("es-CO")}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <Separator />

              <div className="space-y-1 text-xs">
                {(detailOrder.delivery_fee ?? 0) > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Costo de envío:</span>
                    <span>
                      ${(detailOrder.delivery_fee ?? 0).toLocaleString("es-CO")}
                    </span>
                  </div>
                )}
                {(detailOrder.tip_amount ?? 0) > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Propina:</span>
                    <span>
                      ${(detailOrder.tip_amount ?? 0).toLocaleString("es-CO")}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold pt-1">
                  <span>Total Cobrado:</span>
                  <span>
                    $
                    {(
                      (Number(detailOrder.total_amount) || 0) +
                      (Number(detailOrder.tip_amount) || 0)
                    ).toLocaleString("es-CO")}
                  </span>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {canSettle && (
        <TransferReconciliationDialog
          open={reconcileOpen}
          onOpenChange={setReconcileOpen}
          defaultShiftDate={format(selectedDate, "yyyy-MM-dd")}
        />
      )}
    </div>
  );
}
