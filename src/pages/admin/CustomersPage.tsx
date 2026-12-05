import { useMemo, useState } from "react";
import {
  Users,
  Plus,
  Search,
  Pencil,
  Trash2,
  Phone,
  MapPin,
  MessageCircle,
  AlertTriangle,
  Loader2,
  CheckCircle2,
} from "lucide-react";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { CustomerFormDialog } from "@/components/admin/CustomerFormDialog";
import { useCustomers, useDeleteCustomer } from "@/hooks/useCustomers";
import { formatWhatsAppPhone } from "@/lib/deliveryUtils";
import type { Customer } from "@/types/database";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type FilterMode = "all" | "missing_phone" | "missing_address" | "complete";

export default function CustomersPage() {
  const { data: customers = [], isLoading } = useCustomers();
  const deleteCustomer = useDeleteCustomer();

  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);

  const stats = useMemo(() => {
    const total = customers.length;
    const withPhone = customers.filter((c) => !!c.phone?.trim()).length;
    const missingPhone = total - withPhone;
    const withAddress = customers.filter((c) => !!c.address?.trim()).length;
    return { total, withPhone, missingPhone, withAddress };
  }, [customers]);

  const filtered = useMemo(() => {
    return customers.filter((c) => {
      const hasPhone = !!c.phone?.trim();
      const hasAddress = !!c.address?.trim();

      if (filterMode === "missing_phone" && hasPhone) return false;
      if (filterMode === "missing_address" && hasAddress) return false;
      if (filterMode === "complete" && (!hasPhone || !hasAddress)) return false;

      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const match =
          c.name.toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q) ||
          (c.address || "").toLowerCase().includes(q) ||
          (c.notes || "").toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [customers, filterMode, search]);

  const handleCreate = () => {
    setEditingCustomer(null);
    setFormOpen(true);
  };

  const handleEdit = (c: Customer) => {
    setEditingCustomer(c);
    setFormOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!deletingCustomer) return;
    try {
      await deleteCustomer.mutateAsync(deletingCustomer.id);
      toast.success(`Cliente "${deletingCustomer.name}" eliminado`);
      setDeletingCustomer(null);
    } catch (err: any) {
      toast.error(err?.message || "No se pudo eliminar el cliente");
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
            <Users className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Gestión de Clientes
            </h1>
            <p className="text-sm text-muted-foreground">
              Edita nombres, completa teléfonos para WhatsApp/llamadas y administra direcciones
            </p>
          </div>
        </div>
        <Button onClick={handleCreate} className="gap-2 w-full sm:w-auto">
          <Plus className="h-4 w-4" />
          Nuevo Cliente
        </Button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          onClick={() => setFilterMode("all")}
          className={cn(
            "text-left rounded-xl border p-4 bg-card transition-all",
            filterMode === "all" && "ring-2 ring-primary border-primary"
          )}
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Total Clientes
          </span>
          <div className="text-2xl font-extrabold mt-1">{stats.total}</div>
        </button>

        <button
          onClick={() => setFilterMode("missing_phone")}
          className={cn(
            "text-left rounded-xl border p-4 bg-amber-50/80 border-amber-200 transition-all",
            filterMode === "missing_phone" && "ring-2 ring-amber-500"
          )}
        >
          <span className="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5" />
            Sin Teléfono
          </span>
          <div className="text-2xl font-extrabold text-amber-900 mt-1">
            {stats.missingPhone}
          </div>
          <span className="text-[11px] text-amber-700">Clic para completar</span>
        </button>

        <button
          onClick={() => setFilterMode("missing_address")}
          className={cn(
            "text-left rounded-xl border p-4 bg-card transition-all",
            filterMode === "missing_address" && "ring-2 ring-primary border-primary"
          )}
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Con Dirección
          </span>
          <div className="text-2xl font-extrabold text-foreground mt-1">
            {stats.withAddress}
          </div>
          <span className="text-[11px] text-muted-foreground">
            {stats.total - stats.withAddress} sin dirección
          </span>
        </button>

        <button
          onClick={() => setFilterMode("complete")}
          className={cn(
            "text-left rounded-xl border p-4 bg-emerald-50/70 border-emerald-200 transition-all",
            filterMode === "complete" && "ring-2 ring-emerald-500"
          )}
        >
          <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Con Teléfono
          </span>
          <div className="text-2xl font-extrabold text-emerald-900 mt-1">
            {stats.withPhone}
          </div>
          <span className="text-[11px] text-emerald-700">Listos para WhatsApp</span>
        </button>
      </div>

      {/* Buscador y filtros */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-card p-3 rounded-xl border border-border">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "all", label: `Todos (${stats.total})` },
              { key: "missing_phone", label: `⚠️ Sin teléfono (${stats.missingPhone})` },
              {
                key: "missing_address",
                label: `Sin dirección (${stats.total - stats.withAddress})`,
              },
              { key: "complete", label: "✅ Completos" },
            ] as { key: FilterMode; label: string }[]
          ).map((tab) => (
            <button
              key={tab.key}
              onClick={() => setFilterMode(tab.key)}
              className={cn(
                "px-3 py-1.5 rounded-full text-xs font-semibold transition-colors",
                filterMode === tab.key
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            placeholder="Buscar nombre, teléfono o dirección..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-9 text-sm"
          />
        </div>
      </div>

      {/* Tabla */}
      <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            {customers.length === 0
              ? "Aún no hay clientes registrados."
              : "No hay clientes que coincidan con la búsqueda o filtro."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead>Nombre</TableHead>
                  <TableHead>Teléfono / WhatsApp</TableHead>
                  <TableHead>Dirección</TableHead>
                  <TableHead className="hidden md:table-cell">Notas</TableHead>
                  <TableHead className="text-right w-32">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((c) => {
                  const waDigits = formatWhatsAppPhone(c.phone);
                  return (
                    <TableRow key={c.id} className="text-sm">
                      <TableCell className="font-semibold text-foreground">
                        {c.name}
                      </TableCell>
                      <TableCell>
                        {c.phone?.trim() ? (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-medium">
                              <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                              {c.phone}
                            </span>
                            {waDigits && (
                              <a
                                href={`https://wa.me/${waDigits}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-[#25D366]/15 text-[#128C7E] hover:bg-[#25D366] hover:text-white transition-colors"
                                title="Abrir chat en WhatsApp"
                              >
                                <MessageCircle className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[11px] border-amber-300 bg-amber-50 text-amber-800 cursor-pointer"
                            onClick={() => handleEdit(c)}
                          >
                            Sin teléfono (agregar)
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        {c.address?.trim() ? (
                          <span className="inline-flex items-start gap-1 text-xs text-muted-foreground">
                            <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-primary/70" />
                            <span className="truncate max-w-[220px]" title={c.address}>
                              {c.address}
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground/70 italic">
                            —
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-xs text-muted-foreground max-w-[200px] truncate">
                        {c.notes || "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-primary"
                            onClick={() => handleEdit(c)}
                            title="Editar cliente"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setDeletingCustomer(c)}
                            title="Eliminar cliente"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Modal Crear / Editar */}
      <CustomerFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        customer={editingCustomer}
      />

      {/* Confirmación Eliminar */}
      <AlertDialog
        open={!!deletingCustomer}
        onOpenChange={(open) => {
          if (!open) setDeletingCustomer(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Eliminar a "{deletingCustomer?.name}"?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Esta acción eliminará el registro del cliente de tu directorio. Sus pedidos y ventas anteriores se conservarán intactos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteCustomer.isPending}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              disabled={deleteCustomer.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteCustomer.isPending ? "Eliminando..." : "Eliminar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
