import { useState, useEffect } from "react";
import { Loader2 } from "lucide-react";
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
import { useCreateCustomer, useUpdateCustomer } from "@/hooks/useCustomers";
import type { Customer } from "@/types/database";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Si se pasa un cliente existente, el diálogo opera en modo edición */
  customer?: Customer | null;
  /** Nombre inicial sugerido al crear desde un buscador */
  initialName?: string;
  /** Callback con el cliente creado o actualizado */
  onSuccess?: (saved: Customer) => void;
}

export function CustomerFormDialog({
  open,
  onOpenChange,
  customer,
  initialName = "",
  onSuccess,
}: Props) {
  const createCustomer = useCreateCustomer();
  const updateCustomer = useUpdateCustomer();

  const isEditing = !!customer;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open) return;
    if (customer) {
      setName(customer.name || "");
      setPhone(customer.phone || "");
      setAddress(customer.address || "");
      setNotes(customer.notes || "");
    } else {
      setName(initialName);
      setPhone("");
      setAddress("");
      setNotes("");
    }
  }, [open, customer, initialName]);

  const isSaving = createCustomer.isPending || updateCustomer.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.warning("El nombre del cliente es obligatorio");
      return;
    }

    const payload = {
      name: name.trim(),
      phone: phone.trim() || null,
      address: address.trim() || null,
      notes: notes.trim() || null,
    };

    try {
      const saved = isEditing
        ? await updateCustomer.mutateAsync({ id: customer.id, ...payload })
        : await createCustomer.mutateAsync(payload);

      toast.success(isEditing ? "Cliente actualizado" : "Cliente creado exitosamente");
      onSuccess?.(saved);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "No se pudo guardar el cliente");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {isEditing ? "Editar Cliente" : "Nuevo Cliente"}
            </DialogTitle>
            <DialogDescription>
              {isEditing
                ? "Actualiza el nombre, teléfono y dirección para agilizar llamadas, WhatsApp y domicilios."
                : "Registra los datos del cliente para reutilizarlos en futuros pedidos."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="cust-name">Nombre completo *</Label>
              <Input
                id="cust-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. María Gómez"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-phone">Teléfono / WhatsApp</Label>
              <Input
                id="cust-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ej. 3001234567"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-address">Dirección habitual</Label>
              <Textarea
                id="cust-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Calle, barrio, apartamento o referencias..."
                rows={2}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-notes">Notas / Comentario</Label>
              <Textarea
                id="cust-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Opcional: timbre dañado, portería, etc."
                rows={2}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSaving}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={!name.trim() || isSaving}>
              {isSaving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              {isEditing ? "Guardar cambios" : "Guardar cliente"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
