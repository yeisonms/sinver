import { useState, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Plus,
  Loader2,
  Truck,
  MapPin,
  Phone,
  ChevronRight,
  ClipboardCheck,
  UserCheck,
  MessageCircle,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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
import { useOrders } from "@/hooks/useOrders";
import { useOrderItems } from "@/hooks/useOrderItems";
import { NewDeliverySheet } from "@/components/restaurant/NewDeliverySheet";
import { WebOrderInboxCard } from "@/components/restaurant/WebOrderInboxCard";
import { OrderDetailPanel } from "@/components/restaurant/OrderDetailPanel";
import { CheckoutDialog, type CheckoutConfirmData } from "@/components/restaurant/CheckoutDialog";
import { recordOrderCreditCharge } from "@/lib/creditUtils";
import { DeliveryControlPanel } from "@/components/restaurant/DeliveryControlPanel";
import { useRestaurantInfo } from "@/hooks/useRestaurantInfo";
import { useAuth } from "@/contexts/AuthContext";
import { useDeliveryNotificationStore } from "@/hooks/useDeliveryNotificationStore";
import {
  buildDriverOnWayWhatsAppUrl,
  getDeliveryPersonId,
} from "@/lib/deliveryUtils";
import type { Order } from "@/types/database";
import { format, startOfDay, endOfDay } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsMobile } from "@/hooks/use-mobile";

const statusLabels: Record<string, string> = {
  pendiente: "Pendiente",
  en_preparacion: "En Curso",
  pendiente_online: "Nuevo",
};

const statusFilters = [
  { label: "Todos", value: "all" },
  { label: "En Curso", value: "en_preparacion" },
  { label: "Pendiente", value: "pendiente" },
];

export default function DeliveryPage() {
  const { info: restaurantInfo } = useRestaurantInfo();
  const { user, role } = useAuth();
  const tipRate = restaurantInfo?.default_tip_percentage ?? 0;

  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") === "entregados" ? "entregados" : "activos";
  const setActiveTab = (tab: "activos" | "entregados") => {
    if (tab === "activos") {
      searchParams.delete("tab");
      setSearchParams(searchParams, { replace: true });
    } else {
      setSearchParams({ tab: "entregados" }, { replace: true });
    }
  };

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const [checkoutOrder, setCheckoutOrder] = useState<Order | null>(null);
  const [closing, setClosing] = useState(false);

  const isMobile = useIsMobile();
  const qc = useQueryClient();
  const canManageDrivers = ["admin", "subadmin", "cajero"].includes(role || "");

  const { data: profiles = [] } = useQuery({
    queryKey: ["delivery-profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .order("full_name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as { id: string; full_name: string | null; role: string | null }[];
    },
  });

  const profileNameMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.full_name || "Sin nombre"])),
    [profiles]
  );
  const profileRoleMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.role || ""])),
    [profiles]
  );
  const activeDrivers = useMemo(
    () => profiles.filter((p) => p.role === "domiciliario"),
    [profiles]
  );

  // Contador rápido de entregados hoy para la pestaña de Control y Cuadre
  const todayFromIso = startOfDay(new Date()).toISOString();
  const todayToIso = endOfDay(new Date()).toISOString();
  const { data: todayOrders = [] } = useQuery<Order[]>({
    queryKey: ["delivered-orders-today", todayFromIso, todayToIso],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("type", "domicilio")
        .neq("status", "cancelado")
        .gte("created_at", todayFromIso)
        .lte("created_at", todayToIso)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Order[];
    },
    refetchInterval: 8000,
  });

  const deliveredTodayCount = useMemo(() => {
    const delivered = todayOrders.filter((o) =>
      ["cerrado", "entregado"].includes(o.status)
    );
    if (role === "domiciliario" && user?.id) {
      return delivered.filter(
        (o) => getDeliveryPersonId(o, profileRoleMap) === user.id
      ).length;
    }
    return delivered.length;
  }, [todayOrders, role, user?.id, profileRoleMap]);

  const { data: inboxOrders = [], isLoading: loadInbox } = useOrders(["pendiente_online"]);
  const webInbox = inboxOrders.filter((o) => o.type === "domicilio");

  const { data: allActive = [], isLoading: loadActive } = useOrders(["pendiente", "en_preparacion"]);
  const activeDeliveries = useMemo(() => {
    const list = allActive.filter((o) => o.type === "domicilio");
    if (role === "domiciliario" && user?.id) {
      // Un domiciliario ve pedidos asignados a él o pedidos sin repartidor asignado aún
      return list.filter((o) => {
        const dId = getDeliveryPersonId(o, profileRoleMap);
        return !dId || dId === user.id;
      });
    }
    return list;
  }, [allActive, role, user?.id, profileRoleMap]);

  const filtered = activeDeliveries.filter((o) => {
    if (statusFilter !== "all" && o.status !== statusFilter) return false;
    if (searchTerm) {
      return (
        o.client_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        String(o.order_number).includes(searchTerm) ||
        o.delivery_address?.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }
    return true;
  });

  const selectedOrder = activeDeliveries.find((o) => o.id === selectedOrderId) ?? null;
  const { data: selectedOrderItems = [] } = useOrderItems(selectedOrder?.id ?? null);
  const selectedActiveItems = useMemo(
    () => selectedOrderItems.filter((i) => i.status !== "cancelado"),
    [selectedOrderItems]
  );

  const { data: checkoutItems = [] } = useOrderItems(checkoutOrder?.id ?? null);
  const checkoutActiveItems = checkoutItems.filter((i) => i.status !== "cancelado");
  const consumedTotal = checkoutActiveItems.reduce((s, i) => s + i.quantity * i.unit_price, 0);

  const handleAssignDriver = async (order: Order, driverValue: string) => {
    const newDriverId = driverValue === "none" ? null : driverValue;
    try {
      let { error } = await supabase
        .from("orders")
        .update({
          delivery_person_id: newDriverId,
          ...(newDriverId ? { waiter_id: newDriverId } : {}),
        })
        .eq("id", order.id);

      if (
        error &&
        (String(error.message || "").includes("delivery_person_id") ||
          error.code === "PGRST204")
      ) {
        const retry = await supabase
          .from("orders")
          .update({ waiter_id: newDriverId })
          .eq("id", order.id);
        error = retry.error;
      }

      if (error) throw error;
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["delivered-orders-today"] });
      toast.success(
        newDriverId
          ? `Asignado a ${profileNameMap[newDriverId] || "domiciliario"}`
          : "Domiciliario desasignado"
      );
    } catch (err: any) {
      toast.error("Error al asignar domiciliario: " + (err?.message || ""));
    }
  };

  const handleCheckout = async (data: CheckoutConfirmData) => {
    if (!checkoutOrder) return;
    setClosing(true);
    try {
      // Marcar localmente antes del UPDATE para evitar duplicar el chime de notificación en este mismo equipo
      useDeliveryNotificationStore.getState().markLocallyClosed(checkoutOrder.id);

      const { data: openRegisters } = await supabase
        .from("cash_registers")
        .select("id")
        .eq("status", "open")
        .order("opened_at", { ascending: false })
        .limit(1);
      const openRegisterId = openRegisters?.[0]?.id ?? null;

      const paymentRows = (
        data.splits && data.splits.length > 0
          ? data.splits
          : [{ method: data.paymentMethod, amount: data.grandTotal }]
      ).map((s) => ({
        order_id: checkoutOrder.id,
        cash_register_id: openRegisterId,
        amount: s.amount,
        method: s.method,
      }));

      const { error: payErr } = await supabase.from("payments").insert(paymentRows);
      if (payErr) throw payErr;

      // Si quien cierra el pedido desde su celular tiene rol "domiciliario", se auto-asigna como repartidor de la entrega
      const currentAssigned = getDeliveryPersonId(checkoutOrder, profileRoleMap);
      const effectiveDriverId =
        role === "domiciliario" && user?.id
          ? user.id
          : currentAssigned || null;

      const finalOrderTotal = consumedTotal + (checkoutOrder.delivery_fee ?? 0);
      const closedAtIso = new Date().toISOString();

      let { error: orderErr } = await supabase
        .from("orders")
        .update({
          status: "cerrado",
          total_amount: finalOrderTotal,
          tip_amount: data.tipAmount,
          closed_at: closedAtIso,
          payment_method: data.paymentMethod,
          delivery_person_id: effectiveDriverId,
          ...(effectiveDriverId ? { waiter_id: effectiveDriverId } : {}),
          ...(data.creditCustomer
            ? {
                customer_id: data.creditCustomer.id,
                client_name: data.creditCustomer.name,
                ...(data.creditCustomer.phone && !checkoutOrder.delivery_phone
                  ? { delivery_phone: data.creditCustomer.phone }
                  : {}),
              }
            : {}),
        })
        .eq("id", checkoutOrder.id);

      // Respaldo automático si aún no se ha corrido setup-delivery-control.sql
      if (
        orderErr &&
        (String(orderErr.message || "").includes("delivery_person_id") ||
          orderErr.code === "PGRST204")
      ) {
        const retry = await supabase
          .from("orders")
          .update({
            status: "cerrado",
            total_amount: finalOrderTotal,
            tip_amount: data.tipAmount,
            closed_at: closedAtIso,
            payment_method: data.paymentMethod,
            ...(effectiveDriverId ? { waiter_id: effectiveDriverId } : {}),
            ...(data.creditCustomer
              ? {
                  customer_id: data.creditCustomer.id,
                  client_name: data.creditCustomer.name,
                }
              : {}),
          })
          .eq("id", checkoutOrder.id);
        orderErr = retry.error;
      }

      if (orderErr) throw orderErr;

      if (data.creditAmount > 0 && data.creditCustomer) {
        const creditRes = await recordOrderCreditCharge({
          customer: data.creditCustomer,
          orderId: checkoutOrder.id,
          orderNumber: checkoutOrder.order_number,
          cashRegisterId: openRegisterId,
          creditAmount: data.creditAmount,
          notes: data.creditNotes,
          createdBy: user?.id ?? null,
        });
        if (!creditRes.ok) {
          toast.warning(
            creditRes.missingTable
              ? "Domicilio cerrado, pero falta ejecutar setup-credit-module.sql en Supabase para registrar el crédito."
              : `Domicilio cerrado, pero no se pudo registrar en cartera: ${creditRes.error}`
          );
        }
      }

      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["delivered-orders-today"] });
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      qc.invalidateQueries({ queryKey: ["credit-transactions"] });
      qc.invalidateQueries({ queryKey: ["credit-balance"] });
      toast.success(
        data.creditAmount > 0 && data.creditCustomer
          ? `Domicilio #${checkoutOrder.order_number} cargado a crédito de ${data.creditCustomer.name}`
          : `Domicilio #${checkoutOrder.order_number} entregado (${data.paymentMethod})`
      );
      setCheckoutOrder(null);
      setSelectedOrderId(null);
    } catch (err: any) {
      toast.error(err?.message || "Error al cerrar pedido");
    } finally {
      setClosing(false);
    }
  };

  const checkoutDialog = (
    <CheckoutDialog
      open={!!checkoutOrder}
      onOpenChange={(v) => { if (!v) setCheckoutOrder(null); }}
      title="Entregar y Cerrar Domicilio"
      subtitle={`Pedido #${checkoutOrder?.order_number ?? ""} • ${checkoutOrder?.client_name ?? "Cliente"}`}
      consumedTotal={consumedTotal + (checkoutOrder?.delivery_fee ?? 0)}
      closing={closing}
      tipRate={tipRate}
      initialCustomerId={checkoutOrder?.customer_id}
      onConfirm={handleCheckout}
    />
  );

  // Barra superior de pestañas operativas: En Curso vs Entregados y Cuadre
  const modeTabsBar = (
    <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card shrink-0">
      <div className="flex items-center gap-1.5 bg-muted p-1 rounded-xl">
        <button
          onClick={() => setActiveTab("activos")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            activeTab === "activos"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Truck className="h-4 w-4 text-primary" />
          <span>En Curso</span>
          <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[11px] bg-primary/10 text-primary font-bold">
            {activeDeliveries.length + webInbox.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab("entregados")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            activeTab === "entregados"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <ClipboardCheck className="h-4 w-4 text-emerald-600" />
          <span>{role === "domiciliario" ? "Mis Entregas / Cuadre" : "Entregados y Cuadre"}</span>
          <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[11px] bg-emerald-100 text-emerald-800 font-bold">
            {deliveredTodayCount}
          </span>
        </button>
      </div>

      {!isMobile && activeTab === "activos" && (
        <div className="flex items-center gap-2.5 flex-1 justify-end max-w-lg">
          <Input
            placeholder="Buscar por cliente, dirección o ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="h-9 max-w-xs"
          />
          <Button
            onClick={() => setSheetOpen(true)}
            className="h-9 gap-1.5 whitespace-nowrap px-4 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" /> Crear pedido
          </Button>
        </div>
      )}

      {!isMobile && activeTab === "entregados" && (
        <Button
          onClick={() => setSheetOpen(true)}
          size="sm"
          className="h-9 gap-1.5 whitespace-nowrap px-4 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" /> Crear pedido
        </Button>
      )}
    </div>
  );

  // Bloque reutilizable de cabecera de dirección + teléfono + WhatsApp en camino + asignación de domiciliario
  const renderOrderDeliveryBanner = (order: Order) => {
    const currentDriverId = getDeliveryPersonId(order, profileRoleMap);
    const whatsappUrl = buildDriverOnWayWhatsAppUrl({
      phone: order.delivery_phone,
      orderNumber: order.order_number,
      clientName: order.client_name,
      deliveryAddress: order.delivery_address,
      totalAmount: order.total_amount,
      restaurantName:
        restaurantInfo?.restaurant_name || restaurantInfo?.description || undefined,
      items: order.id === selectedOrder?.id ? selectedActiveItems : undefined,
    });

    return (
      <div className="px-4 py-2.5 bg-blue-50 border-b border-blue-200 space-y-2">
        {order.delivery_address && (
          <div className="flex items-start gap-1.5 text-sm">
            <MapPin className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
            <span className="font-medium text-blue-900">{order.delivery_address}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {order.delivery_phone && (
              <a
                href={`tel:${order.delivery_phone.replace(/\s+/g, "")}`}
                className="flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"
                title="Llamar al cliente"
              >
                <Phone className="h-3.5 w-3.5" />
                <span>{order.delivery_phone}</span>
              </a>
            )}
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#25D366] hover:bg-[#1da851] text-white shadow-sm transition-colors"
                title="Abrir WhatsApp con mensaje de pedido en camino"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Avisar por WhatsApp
              </a>
            )}
            {(order.delivery_fee ?? 0) > 0 && (
              <span className="text-xs font-semibold text-blue-600 bg-blue-100 px-2 py-0.5 rounded">
                Envío: ${(order.delivery_fee ?? 0).toLocaleString("es-CO")}
              </span>
            )}
          </div>

          {/* Selector rápido de domiciliario para Admin / Cajero */}
          {canManageDrivers && (
            <div className="flex items-center gap-1.5">
              <UserCheck className="h-3.5 w-3.5 text-blue-700" />
              <Select
                value={currentDriverId || "none"}
                onValueChange={(val) => handleAssignDriver(order, val)}
              >
                <SelectTrigger className="h-7 text-xs bg-white border-blue-200 w-[180px]">
                  <SelectValue placeholder="Asignar domiciliario" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sin asignar (auto al cobrar)</SelectItem>
                  {activeDrivers.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      🛵 {d.full_name || "Domiciliario"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </div>
    );
  };

  // Si está activa la pestaña de Control y Cuadre, renderizar el panel unificado (móvil y desktop)
  if (activeTab === "entregados") {
    return (
      <div className="flex flex-col h-full">
        {modeTabsBar}
        <DeliveryControlPanel />
        <NewDeliverySheet open={sheetOpen} onOpenChange={setSheetOpen} />
      </div>
    );
  }

  // ─── MOBILE LAYOUT (EN CURSO) ───
  if (isMobile) {
    return (
      <div className="flex flex-col h-full">
        {modeTabsBar}

        <div className="flex items-center gap-2 px-4 pt-3 pb-2">
          <div className="flex-1">
            <Input
              placeholder="Buscar domicilio..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-9"
            />
          </div>
          {role !== "domiciliario" && (
            <Button
              onClick={() => setSheetOpen(true)}
              className="h-9 px-3 gap-1.5 whitespace-nowrap bg-primary text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" /> Crear pedido
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 px-4 pb-3">
          {statusFilters.map((f) => (
            <button
              key={f.value}
              onClick={() => setStatusFilter(f.value)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                statusFilter === f.value
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Delivery inbox (solo visible para Caja / Admin) */}
        {role !== "domiciliario" && webInbox.length > 0 && (
          <div className="px-4 pb-2">
            <div className="bg-orange-50 rounded-lg border border-orange-200 space-y-0 overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2 border-b border-orange-100">
                <Truck className="h-4 w-4 text-orange-600" />
                <span className="text-xs font-bold uppercase text-orange-700">
                  Web - Domicilio ({webInbox.length})
                </span>
              </div>
              <div className="divide-y divide-orange-100/50">
                {webInbox.map((o) => (
                  <WebOrderInboxCard
                    key={o.id}
                    order={o}
                    restaurantName={restaurantInfo?.restaurant_name ?? undefined}
                    compact
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Delivery list */}
        <div className="flex-1 overflow-auto">
          {loadActive ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              Sin domicilios en curso.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {filtered.map((o) => {
                const dId = getDeliveryPersonId(o, profileRoleMap);
                const dName = dId ? profileNameMap[dId] : null;
                const rowWhatsappUrl = buildDriverOnWayWhatsAppUrl({
                  phone: o.delivery_phone,
                  orderNumber: o.order_number,
                  clientName: o.client_name,
                  deliveryAddress: o.delivery_address,
                  totalAmount: o.total_amount,
                  restaurantName:
                    restaurantInfo?.restaurant_name ||
                    restaurantInfo?.description ||
                    undefined,
                });
                return (
                  <div
                    key={o.id}
                    onClick={() => setSelectedOrderId(o.id)}
                    className="w-full flex items-center justify-between gap-2 px-4 py-3.5 text-left hover:bg-muted/50 active:bg-muted transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-sm">Pedido #{o.order_number}</p>
                        <span className="text-xs font-bold text-primary">
                          ${(o.total_amount || 0).toLocaleString("es-CO")}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(o.created_at), "HH:mm")} • {o.client_name ?? "Cliente"}
                      </p>
                      {o.delivery_address && (
                        <p className="text-xs text-foreground/80 truncate">
                          📍 {o.delivery_address}
                        </p>
                      )}
                      {o.delivery_phone && (
                        <p className="text-[11px] text-blue-700 font-medium">
                          📞 {o.delivery_phone}
                        </p>
                      )}
                      {dName && (
                        <p className="text-[11px] text-emerald-700 font-medium">
                          🛵 {dName}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {rowWhatsappUrl && (
                        <a
                          href={rowWhatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold bg-[#25D366] hover:bg-[#1da851] text-white shadow-sm"
                          title="Enviar WhatsApp: pedido en camino"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      )}
                      <ChevronRight className="h-5 w-5 text-muted-foreground" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <NewDeliverySheet open={sheetOpen} onOpenChange={setSheetOpen} />

        {selectedOrder && (
          <div className="fixed inset-0 z-50 bg-background flex flex-col">
            <div className="bg-navbar text-navbar-foreground h-14 flex items-center px-4 gap-3 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className="text-navbar-foreground hover:bg-white/10"
                onClick={() => setSelectedOrderId(null)}
              >
                <ChevronRight className="h-5 w-5 rotate-180" />
              </Button>
              <h2 className="font-bold">Pedido #{selectedOrder.order_number}</h2>
            </div>
            {renderOrderDeliveryBanner(selectedOrder)}
            <div className="flex-1 overflow-auto">
              <OrderDetailPanel
                order={selectedOrder}
                onCheckout={(order) => setCheckoutOrder(order)}
              />
            </div>
          </div>
        )}

        {checkoutDialog}
      </div>
    );
  }

  // ─── DESKTOP LAYOUT (EN CURSO) ───
  return (
    <div className="flex flex-col h-full">
      {modeTabsBar}

      <div className="flex flex-1 overflow-hidden">
        <div className="w-2/5 overflow-auto border-r border-border flex flex-col">
          {/* Web Inbox */}
          {(webInbox.length > 0 || loadInbox) && (
            <div className="border-b border-border">
              <div className="px-4 py-2 bg-destructive/10 flex items-center gap-2">
                <Truck className="h-4 w-4 text-destructive" />
                <span className="text-xs font-bold uppercase tracking-wide text-destructive">
                  Pedidos Web Entrantes ({webInbox.length})
                </span>
              </div>
              {loadInbox ? (
                <div className="flex justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {webInbox.map((o) => (
                    <WebOrderInboxCard
                      key={o.id}
                      order={o}
                      restaurantName={restaurantInfo?.restaurant_name ?? undefined}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Active deliveries */}
          <div className="flex-1 overflow-auto">
            <div className="px-4 py-2 bg-muted/50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                <span className="text-xs font-bold uppercase tracking-wide">
                  Domicilios Activos ({filtered.length})
                </span>
              </div>
            </div>
            {loadActive ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : filtered.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                Sin domicilios en curso.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-16 text-xs">ID</TableHead>
                    <TableHead className="text-xs">Hora</TableHead>
                    <TableHead className="text-xs">Cliente / Repartidor</TableHead>
                    <TableHead className="text-right text-xs">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((o) => {
                    const dId = getDeliveryPersonId(o, profileRoleMap);
                    const dName = dId ? profileNameMap[dId] : null;
                    return (
                      <TableRow
                        key={o.id}
                        className={`cursor-pointer transition-colors ${
                          selectedOrderId === o.id
                            ? "bg-yellow-100 hover:bg-yellow-100"
                            : "hover:bg-muted/50"
                        }`}
                        onClick={() => setSelectedOrderId(o.id)}
                      >
                        <TableCell className="font-mono text-xs font-bold">
                          #{o.order_number}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          <div>{format(new Date(o.created_at), "HH:mm")}</div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-blue-100 text-blue-700 border border-blue-300">
                            {statusLabels[o.status] ?? o.status}
                          </span>
                        </TableCell>
                        <TableCell className="text-sm">
                          <div className="font-medium">{o.client_name ?? "—"}</div>
                          {o.delivery_address && (
                            <div className="text-[11px] text-muted-foreground truncate max-w-[180px]">
                              📍 {o.delivery_address}
                            </div>
                          )}
                          {dName ? (
                            <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                              🛵 {dName}
                            </div>
                          ) : (
                            <div className="text-[10px] text-muted-foreground italic mt-0.5">
                              Sin repartidor asignado
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium text-sm whitespace-nowrap">
                          ${(o.total_amount || 0).toLocaleString("es-CO")}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </div>

        {/* Detail panel */}
        <div className="w-3/5 h-full overflow-hidden">
          {selectedOrder ? (
            <div className="flex flex-col h-full">
              {renderOrderDeliveryBanner(selectedOrder)}
              <div className="flex-1 overflow-hidden">
                <OrderDetailPanel
                  order={selectedOrder}
                  onCheckout={(order) => setCheckoutOrder(order)}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
              Selecciona un domicilio para ver detalles
            </div>
          )}
        </div>
      </div>

      <NewDeliverySheet open={sheetOpen} onOpenChange={setSheetOpen} />
      {checkoutDialog}
    </div>
  );
}
