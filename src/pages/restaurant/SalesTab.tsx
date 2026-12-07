import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { format, startOfDay, endOfDay, startOfMonth, endOfMonth, startOfWeek, endOfWeek } from "date-fns";
import { CalendarIcon, Loader2, Printer, Filter, ArrowLeft } from "lucide-react";
import { printSaleSummary } from "@/lib/printableSummary";
import { useRestaurantInfo } from "@/hooks/useRestaurantInfo";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  classifyPaymentMethod,
  getPaymentBadgeClasses,
  isMixedPaymentLabel,
  resolveOrderPaymentSplits,
} from "@/lib/deliveryUtils";
import type { Order, OrderItem } from "@/types/database";

type PeriodType = "diario" | "semanal" | "mensual" | "rango";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function buildDateRange(
  period: PeriodType,
  dailyDay: number,
  dailyMonth: number,
  dailyYear: number,
  customFrom?: Date,
  customTo?: Date
) {
  const now = new Date();
  switch (period) {
    case "diario": {
      const d = new Date(dailyYear, dailyMonth, dailyDay);
      return { from: startOfDay(d), to: endOfDay(d) };
    }
    case "semanal":
      return { from: startOfWeek(now, { weekStartsOn: 1 }), to: endOfWeek(now, { weekStartsOn: 1 }) };
    case "mensual": {
      const d = new Date(dailyYear, dailyMonth, 1);
      return { from: startOfMonth(d), to: endOfMonth(d) };
    }
    case "rango":
      return {
        from: customFrom ? startOfDay(customFrom) : startOfDay(now),
        to: customTo ? endOfDay(customTo) : endOfDay(now),
      };
  }
}

const typeLabels: Record<string, string> = { mesa: "Mesas", domicilio: "Domicilio", recoger: "Mostrador" };

export default function SalesTab() {
  const isMobile = useIsMobile();
  const { info: restaurantInfo } = useRestaurantInfo();
  const now = new Date();
  const [hourFilter, setHourFilter] = useState("hora_cierre");
  const [turnoFilter, setTurnoFilter] = useState("all");
  const [periodType, setPeriodType] = useState<PeriodType>("diario");
  const [dailyDay, setDailyDay] = useState(now.getDate());
  const [dailyMonth, setDailyMonth] = useState(now.getMonth());
  const [dailyYear, setDailyYear] = useState(now.getFullYear());
  const [customFrom, setCustomFrom] = useState<Date>();
  const [customTo, setCustomTo] = useState<Date>();
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [waiterFilter, setWaiterFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const { from, to } = buildDateRange(periodType, dailyDay, dailyMonth, dailyYear, customFrom, customTo);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["sales-orders", from.toISOString(), to.toISOString()],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString())
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Order[];
    },
    refetchOnMount: "always",
    staleTime: 0,
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ["all-profiles"],
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name");
      if (error) throw error;
      return data as { id: string; full_name: string }[];
    },
  });

  const { data: tables = [] } = useQuery({
    queryKey: ["all-tables-sales"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tables").select("id, name");
      if (error) throw error;
      return data as { id: string; name: string }[];
    },
  });

  const { data: paymentMethods = [] } = useQuery({
    queryKey: ["all-payment-methods-sales"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payment_methods").select("id, name").eq("is_active", true).order("created_at", { ascending: true });
      if (error) throw error;
      return data as { id: string; name: string }[];
    },
  });

  const profileMap = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p.full_name])), [profiles]);
  const tableMap = useMemo(() => Object.fromEntries(tables.map((t) => [t.id, t.name])), [tables]);

  const closedOrderIdsKey = useMemo(
    () =>
      orders
        .filter((o) => ["cerrado", "entregado"].includes(o.status))
        .map((o) => o.id)
        .sort()
        .join(","),
    [orders]
  );

  const { data: salesPayments = [] } = useQuery({
    queryKey: ["sales-payments", from.toISOString(), to.toISOString(), closedOrderIdsKey],
    queryFn: async () => {
      const ids = closedOrderIdsKey ? closedOrderIdsKey.split(",") : [];
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from("payments")
        .select("order_id, amount, method")
        .in("order_id", ids);
      if (error) throw error;
      return (data ?? []) as { order_id: string; amount: number; method: string | null }[];
    },
    enabled: closedOrderIdsKey.length > 0,
  });

  const paymentsByOrderId = useMemo(() => {
    const map = new Map<string, { method: string | null; amount: number }[]>();
    for (const p of salesPayments) {
      if (!p.order_id) continue;
      if (!map.has(p.order_id)) map.set(p.order_id, []);
      map.get(p.order_id)!.push({ method: p.method, amount: Number(p.amount) || 0 });
    }
    return map;
  }, [salesPayments]);

  const filtered = useMemo(() => {
    let result = orders;
    if (statusFilter !== "all") {
      const map: Record<string, string[]> = {
        pendiente: ["pendiente", "pendiente_online", "en_preparacion"],
        cerrada: ["cerrado"],
        cancelada: ["cancelado"],
      };
      result = result.filter((o) => map[statusFilter]?.includes(o.status));
    }
    if (typeFilter !== "all") result = result.filter((o) => o.type === typeFilter);
    if (waiterFilter !== "all") {
      result = result.filter(
        (o) => o.delivery_person_id === waiterFilter || o.waiter_id === waiterFilter
      );
    }
    if (paymentFilter !== "all") {
      const target = paymentFilter.toLowerCase();
      result = result.filter((o) => {
        if (o.payment_method?.toLowerCase() === target) return true;
        const splits = paymentsByOrderId.get(o.id);
        return splits ? splits.some((s) => s.method?.toLowerCase() === target) : false;
      });
    }
    return result;
  }, [orders, statusFilter, typeFilter, waiterFilter, paymentFilter, paymentsByOrderId]);

  const kpis = useMemo(() => {
    const count = filtered.length;
    const totalMoney = filtered.reduce((s, o) => s + o.total_amount, 0);
    const totalPeople = filtered.reduce((s, o) => s + (o.diner_count ?? 0), 0);
    let efectivo = 0;
    let transferencia = 0;
    let credito = 0;
    for (const o of filtered) {
      if (!["cerrado", "entregado"].includes(o.status)) continue;
      const orderPays = paymentsByOrderId.get(o.id);
      if (orderPays && orderPays.length > 0) {
        // Si el filtro es por un método específico, sumar solo ese método o todos los del pedido según corresponda
        const tipToDiscount = Number(o.tip_amount) || 0;
        const sumPays = orderPays.reduce((acc, p) => acc + p.amount, 0);
        const ratio =
          sumPays > 0 && tipToDiscount > 0 && Math.round(sumPays) === Math.round(o.total_amount + tipToDiscount)
            ? o.total_amount / sumPays
            : 1;
        for (const p of orderPays) {
          const val = Math.round(p.amount * ratio);
          const cat = classifyPaymentMethod(p.method);
          if (cat === "efectivo") efectivo += val;
          else if (cat === "credito") credito += val;
          else transferencia += val;
        }
      } else {
        const cat = classifyPaymentMethod(o.payment_method);
        if (cat === "efectivo") efectivo += o.total_amount;
        else if (cat === "credito") credito += o.total_amount;
        else transferencia += o.total_amount;
      }
    }
    return {
      count,
      avgSale: count ? totalMoney / count : 0,
      people: totalPeople,
      avgPerson: totalPeople ? totalMoney / totalPeople : 0,
      efectivo,
      transferencia,
      credito,
      total: totalMoney,
    };
  }, [filtered, paymentsByOrderId]);

  const selectedOrder = filtered.find((o) => o.id === selectedOrderId);

  const { data: orderItems = [], isLoading: loadingItems } = useQuery({
    queryKey: ["order-items", selectedOrderId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("order_items")
        .select("*, products:product_id(name)")
        .eq("order_id", selectedOrderId!);
      if (error) throw error;
      return (data ?? []).map((item: any) => ({
        ...item,
        product_name: item.products?.name ?? "Producto",
      })) as OrderItem[];
    },
    enabled: !!selectedOrderId,
  });

  const statusBorderColor = (status: string) => {
    if (["cerrado", "entregado"].includes(status)) return "border-l-green-500";
    if (status === "cancelado") return "border-l-muted-foreground";
    return "border-l-amber-500";
  };

  const renderStatusBadge = (status: string) => {
    if (["cerrado", "entregado"].includes(status))
      return <span className="text-green-600 text-xs font-medium">Cerrada</span>;
    if (status === "cancelado")
      return <span className="text-muted-foreground text-xs font-medium">Cancelada</span>;
    return (
      <span className="inline-block border border-amber-500 text-amber-600 text-[10px] font-semibold px-2 py-0.5 rounded">
        En curso
      </span>
    );
  };

  const statusLabel = (status: string) => {
    if (["cerrado", "entregado"].includes(status)) return "Cerrada";
    if (status === "cancelado") return "Cancelada";
    return "En curso";
  };

  const handleSelectOrder = (orderId: string) => {
    setSelectedOrderId(orderId === selectedOrderId ? null : orderId);
  };

  const handlePrintSelectedOrder = () => {
    if (!selectedOrder) return;
    const staffId = selectedOrder.delivery_person_id || selectedOrder.waiter_id;
    const orderPays = paymentsByOrderId.get(selectedOrder.id);
    const splits =
      orderPays && orderPays.length > 1
        ? resolveOrderPaymentSplits(selectedOrder, orderPays, true)
        : undefined;
    const ok = printSaleSummary({
      order: selectedOrder,
      items: orderItems,
      tableName: selectedOrder.table_id ? tableMap[selectedOrder.table_id] : undefined,
      staffName: staffId ? profileMap[staffId] : undefined,
      restaurantName: restaurantInfo?.restaurant_name,
      paymentSplits: splits,
    });
    if (!ok) {
      toast.error("Permite ventanas emergentes en el navegador para imprimir el comprobante.");
    }
  };

  /* ---- Filters UI (shared between mobile collapsible and desktop inline) ---- */
  const filtersContent = (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Select value={hourFilter} onValueChange={setHourFilter}>
          <SelectTrigger className="w-[120px] h-7 text-xs bg-green-600 text-white border-green-600 hover:bg-green-700">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="hora_cierre">Hora Cierre</SelectItem>
            <SelectItem value="hora_inicio">Hora Inicio</SelectItem>
          </SelectContent>
        </Select>
        <Select value={turnoFilter} onValueChange={setTurnoFilter}>
          <SelectTrigger className="w-[100px] h-7 text-xs"><SelectValue placeholder="Turno" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Turno</SelectItem>
            <SelectItem value="manana">Mañana</SelectItem>
            <SelectItem value="tarde">Tarde</SelectItem>
            <SelectItem value="noche">Noche</SelectItem>
          </SelectContent>
        </Select>
        <Select value={periodType} onValueChange={(v) => setPeriodType(v as PeriodType)}>
          <SelectTrigger className="w-[110px] h-7 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="diario">Diario</SelectItem>
            <SelectItem value="semanal">Semanal</SelectItem>
            <SelectItem value="mensual">Mensual</SelectItem>
            <SelectItem value="rango">Rango</SelectItem>
          </SelectContent>
        </Select>
        {(periodType === "diario" || periodType === "mensual") && (
          <>
            {periodType === "diario" && (
              <Input type="number" value={dailyDay} onChange={(e) => setDailyDay(Number(e.target.value))} className="w-14 h-7 text-xs text-center" min={1} max={31} />
            )}
            <Select value={String(dailyMonth)} onValueChange={(v) => setDailyMonth(Number(v))}>
              <SelectTrigger className="w-[80px] h-7 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => (<SelectItem key={i} value={String(i)}>{m}</SelectItem>))}
              </SelectContent>
            </Select>
            <Input type="number" value={dailyYear} onChange={(e) => setDailyYear(Number(e.target.value))} className="w-[70px] h-7 text-xs text-center" min={2020} max={2030} />
          </>
        )}
        {periodType === "rango" && (
          <>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                  <CalendarIcon className="h-3 w-3" />
                  {customFrom ? format(customFrom, "dd/MM/yy") : "Desde"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar mode="single" selected={customFrom} onSelect={setCustomFrom} className="p-3 pointer-events-auto" />
              </PopoverContent>
            </Popover>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                  <CalendarIcon className="h-3 w-3" />
                  {customTo ? format(customTo, "dd/MM/yy") : "Hasta"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar mode="single" selected={customTo} onSelect={setCustomTo} className="p-3 pointer-events-auto" />
              </PopoverContent>
            </Popover>
          </>
        )}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[130px] h-7 text-xs"><SelectValue placeholder="Estado de Venta" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Estado de Venta</SelectItem>
            <SelectItem value="pendiente">Pendiente</SelectItem>
            <SelectItem value="cerrada">Cerrada</SelectItem>
            <SelectItem value="cancelada">Cancelada</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[130px] h-7 text-xs"><SelectValue placeholder="Tipo de Venta" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tipo de Venta</SelectItem>
            <SelectItem value="mesa">Mesa</SelectItem>
            <SelectItem value="recoger">Mostrador</SelectItem>
            <SelectItem value="domicilio">Domicilio</SelectItem>
          </SelectContent>
        </Select>
        <Select value={waiterFilter} onValueChange={setWaiterFilter}>
          <SelectTrigger className="w-[140px] h-7 text-xs"><SelectValue placeholder="Cam / Rep" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Cam / Rep</SelectItem>
            {profiles.map((p) => (<SelectItem key={p.id} value={p.id}>{p.full_name}</SelectItem>))}
          </SelectContent>
        </Select>
        <Select value={paymentFilter} onValueChange={setPaymentFilter}>
          <SelectTrigger className="w-[130px] h-7 text-xs"><SelectValue placeholder="Medio de pago" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Medio de pago</SelectItem>
            {paymentMethods.map((pm) => (
              <SelectItem key={pm.id} value={pm.name} className="capitalize">{pm.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  /* ---- Detail panel content (shared between desktop sidebar and mobile sheet) ---- */
  const detailContent = selectedOrder ? (
    <>
      <ScrollArea className="flex-1">
        <div className="p-4 space-y-4">
          <div className="space-y-2">
            {[
              { label: "Hora Inicio", value: format(new Date(selectedOrder.created_at), "dd/MM/yy HH:mm:ss") },
              { label: "Hora de cierre", value: selectedOrder.status === "cerrado" && selectedOrder.closed_at ? format(new Date(selectedOrder.closed_at), "dd/MM/yy HH:mm:ss") : "" },
              { label: "Tipo", value: typeLabels[selectedOrder.type] ?? selectedOrder.type },
              { label: "Estado", value: statusLabel(selectedOrder.status) },
              { label: "Medio de pago", value: selectedOrder.payment_method ?? "—" },
              ...(paymentsByOrderId.get(selectedOrder.id) &&
              paymentsByOrderId.get(selectedOrder.id)!.length > 1
                ? resolveOrderPaymentSplits(
                    selectedOrder,
                    paymentsByOrderId.get(selectedOrder.id),
                    true
                  ).map((s) => ({
                    label: `↳ ${s.method}`,
                    value: `$${Math.round(s.amount).toLocaleString("es-CO")}`,
                  }))
                : []),
              { label: "Mesa", value: selectedOrder.table_id ? tableMap[selectedOrder.table_id] ?? "" : "" },
              { label: "Personas", value: String(selectedOrder.diner_count ?? 1) },
              {
                label: selectedOrder.type === "domicilio" ? "Domiciliario" : "Mesero",
                value:
                  (selectedOrder.delivery_person_id
                    ? profileMap[selectedOrder.delivery_person_id]
                    : selectedOrder.waiter_id
                    ? profileMap[selectedOrder.waiter_id]
                    : "") ?? "",
              },
            ].map((row) => (
              <div key={row.label} className="flex items-start">
                <span className="text-xs text-muted-foreground w-24 shrink-0">{row.label}</span>
                <span className="text-xs font-medium text-foreground">{row.value}</span>
              </div>
            ))}
          </div>
          <Separator />
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground mb-3">Adiciones</h3>
            {loadingItems ? (
              <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
            ) : orderItems.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sin productos.</p>
            ) : (
              <div className="space-y-2">
                {orderItems.map((item, i) => (
                  <div key={item.id ?? i} className="flex items-start justify-between gap-2 text-xs">
                    <div className="flex gap-2">
                      <span className="text-muted-foreground w-4 text-right shrink-0">{item.quantity}</span>
                      <span className="text-foreground font-medium">{item.product_name}</span>
                    </div>
                    <span className="text-foreground font-medium shrink-0">${(item.quantity * item.unit_price).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>
      <div className="border-t border-border px-4 py-3 flex justify-between items-center bg-muted/30">
        <span className="text-xs text-muted-foreground">Total:</span>
        <span className="text-base font-bold text-foreground">${selectedOrder.total_amount.toLocaleString()}</span>
      </div>
    </>
  ) : (
    <div className="flex-1 flex items-center justify-center">
      <p className="text-xs text-muted-foreground">Selecciona una venta</p>
    </div>
  );

  /* ---- KPIs row ---- */
  const kpisRow = (
    <div className="flex items-center justify-between border-b border-border bg-card px-4 py-2">
      <div className="text-[11px] text-muted-foreground leading-tight">
        <div>Del {format(from, "dd/MM/yy HH:mm")} hs al {format(to, "dd/MM/yy HH:mm")} hs</div>
        <div>{filtered.length} registros</div>
      </div>
      <div className="flex items-center gap-3 md:gap-5 overflow-x-auto">
        {[
          { label: "Ventas", value: String(kpis.count), cls: "text-foreground" },
          { label: "Efectivo", value: `$${kpis.efectivo.toLocaleString()}`, cls: "text-emerald-700" },
          { label: "Transferencias", value: `$${kpis.transferencia.toLocaleString()}`, cls: "text-violet-700" },
          { label: "Crédito", value: `$${kpis.credito.toLocaleString()}`, cls: "text-amber-700" },
          { label: "Total", value: `$${kpis.total.toLocaleString()}`, cls: "text-foreground" },
        ].map((k) => (
          <div key={k.label} className="text-right shrink-0">
            <div className="text-[10px] text-muted-foreground">{k.label}</div>
            <div className={cn("text-sm font-bold", k.cls)}>{k.value}</div>
          </div>
        ))}
      </div>
    </div>
  );

  /* ---- Sales table (mobile: simplified, desktop: full) ---- */
  const salesTable = (
    <div className="flex-1 overflow-auto">
      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="text-[11px]">
              <TableHead className="w-20 pl-4">ID</TableHead>
              <TableHead className="hidden md:table-cell w-36">Hora Inicio</TableHead>
              <TableHead className="w-36">Hora cierre</TableHead>
              <TableHead className="w-20">Estado</TableHead>
              <TableHead className="hidden md:table-cell w-14">Mesa</TableHead>
              <TableHead className="hidden md:table-cell">Cam / Rep</TableHead>
              <TableHead className="hidden md:table-cell">Cliente</TableHead>
              <TableHead className="w-28">Medio Pago</TableHead>
              <TableHead className="hidden lg:table-cell w-24">Facturación</TableHead>
              <TableHead className="text-right w-24 pr-4">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="text-center text-muted-foreground py-8 text-sm">
                  Sin ventas en este rango.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((o) => {
              const staffId = o.delivery_person_id || o.waiter_id;
              return (
              <TableRow
                key={o.id}
                onClick={() => handleSelectOrder(o.id)}
                className={cn(
                  "cursor-pointer border-l-4 transition-colors text-xs",
                  statusBorderColor(o.status),
                  o.id === selectedOrderId ? "bg-amber-100/80 hover:bg-amber-100/80" : "hover:bg-muted/40"
                )}
              >
                <TableCell className="font-mono pl-4">{o.order_number}</TableCell>
                <TableCell className="hidden md:table-cell">{format(new Date(o.created_at), "dd/MM/yy HH:mm:ss")}</TableCell>
                <TableCell>{o.status === "cerrado" && o.closed_at ? format(new Date(o.closed_at), "dd/MM/yy HH:mm:ss") : format(new Date(o.created_at), "dd/MM/yy HH:mm")}</TableCell>
                <TableCell>{renderStatusBadge(o.status)}</TableCell>
                <TableCell className="hidden md:table-cell text-center">{o.table_id ? tableMap[o.table_id] ?? "" : o.type === "domicilio" ? "🛵" : ""}</TableCell>
                <TableCell className="hidden md:table-cell">{staffId ? profileMap[staffId] ?? "" : ""}</TableCell>
                <TableCell className="hidden md:table-cell">{o.client_name ?? ""}</TableCell>
                <TableCell>
                  {o.payment_method ? (
                    <span className={cn("inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border", getPaymentBadgeClasses(o.payment_method))}>
                      {isMixedPaymentLabel(o.payment_method) ? "🔀 Mixto" : o.payment_method}
                    </span>
                  ) : (
                    <span className="text-muted-foreground text-[11px]">—</span>
                  )}
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground border-muted-foreground/30">
                    No facturado
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-medium pr-4">${o.total_amount.toLocaleString()}</TableCell>
              </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );

  return (
    <div className="flex h-full">
      {/* Main list column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-card">
          <h1 className="text-sm font-bold tracking-tight uppercase text-foreground">Ventas</h1>
          <div className="flex items-center gap-2">
            {/* Mobile filter toggle */}
            {isMobile && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => setFiltersOpen(!filtersOpen)}
              >
                <Filter className="h-3.5 w-3.5" />
                Filtros
              </Button>
            )}
          </div>
        </div>

        {/* Filters: collapsible on mobile, always visible on desktop */}
        {isMobile ? (
          <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
            <CollapsibleContent className="border-b border-border bg-card px-4 py-2">
              {filtersContent}
            </CollapsibleContent>
          </Collapsible>
        ) : (
          <div className="border-b border-border bg-card px-4 py-2">
            {filtersContent}
          </div>
        )}

        {/* KPIs */}
        {kpisRow}

        {/* Sales table */}
        {salesTable}
      </div>

      {/* Desktop detail panel */}
      <div className="hidden md:flex w-72 border-l border-border flex-col shrink-0 bg-card">
        <div className="flex items-center justify-between px-4 py-2 bg-amber-500">
          <h2 className="text-sm font-bold uppercase tracking-wide text-white">
            {selectedOrder ? `Venta #${selectedOrder.order_number}` : "Venta"}
          </h2>
          <div className="flex items-center gap-0.5">
            {selectedOrder && (
              <Button
                variant="ghost"
                size="icon"
                title="Imprimir comprobante de venta"
                onClick={handlePrintSelectedOrder}
                className="h-7 w-7 text-white hover:bg-amber-600"
              >
                <Printer className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
        {detailContent}
      </div>

      {/* Mobile detail sheet */}
      {isMobile && (
        <Sheet open={!!selectedOrder && isMobile} onOpenChange={(open) => { if (!open) setSelectedOrderId(null); }}>
          <SheetContent side="bottom" className="h-[90vh] flex flex-col p-0">
            <div className="flex items-center justify-between px-4 py-2 bg-amber-500">
              <Button
                variant="ghost"
                size="sm"
                className="text-white hover:bg-amber-600 gap-1 h-7 px-2 text-xs"
                onClick={() => setSelectedOrderId(null)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Volver
              </Button>
              <h2 className="text-sm font-bold uppercase tracking-wide text-white">Venta #{selectedOrder?.order_number}</h2>
              <div className="flex items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  title="Imprimir comprobante de venta"
                  onClick={handlePrintSelectedOrder}
                  className="h-7 w-7 text-white hover:bg-amber-600"
                >
                  <Printer className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            {detailContent}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
