import { useState, useEffect, useRef } from "react";
import { Check, ChevronsUpDown, Plus, UserX, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCustomers, useSearchCustomers } from "@/hooks/useCustomers";
import { CustomerFormDialog } from "@/components/admin/CustomerFormDialog";
import { cn } from "@/lib/utils";
import type { Customer } from "@/types/database";

export interface CustomerSelection {
  customer: Customer | null;
  displayName: string;
}

interface Props {
  value: CustomerSelection;
  onChange: (value: CustomerSelection) => void;
  /** Si es false, solo permite elegir un cliente registrado o crear uno nuevo (obligatorio en Créditos). */
  allowUnregistered?: boolean;
  defaultSearch?: string;
  placeholder?: string;
}

export function CustomerCombobox({
  value,
  onChange,
  allowUnregistered = true,
  defaultSearch = "",
  placeholder = "Seleccionar cliente...",
}: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<Customer | null>(null);
  const [initialNewName, setInitialNewName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const { data: searchResults = [] } = useSearchCustomers(search);
  const { data: allCustomers = [] } = useCustomers();
  const results =
    search.trim().length >= 1 ? searchResults : allCustomers.slice(0, 15);

  useEffect(() => {
    if (open) {
      if (!search && !value.customer && defaultSearch) {
        setSearch(defaultSearch);
      }
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  const handleSelect = (customer: Customer) => {
    onChange({ customer, displayName: customer.name });
    setSearch("");
    setOpen(false);
  };

  const handleUseWithoutSaving = () => {
    onChange({ customer: null, displayName: search });
    setOpen(false);
  };

  const handleOpenNewDialog = () => {
    setEditingTarget(null);
    setInitialNewName(search);
    setOpen(false);
    setDialogOpen(true);
  };

  const handleOpenEditDialog = () => {
    if (!value.customer) return;
    setEditingTarget(value.customer);
    setInitialNewName("");
    setDialogOpen(true);
  };

  return (
    <>
      <div className="flex items-center gap-1.5">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              role="combobox"
              aria-expanded={open}
              className="flex-1 justify-between font-normal min-w-0"
            >
              <span className="truncate">
                {value.displayName || placeholder}
              </span>
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
            <div className="p-2 border-b border-border">
              <Input
                ref={inputRef}
                placeholder="Buscar por nombre o teléfono..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="max-h-60 overflow-auto p-1">
              {results.length === 0 && search.length >= 1 && (
                <p className="text-sm text-muted-foreground text-center py-3">
                  Sin coincidencias
                </p>
              )}
              {results.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => handleSelect(c)}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent text-left",
                    value.customer?.id === c.id && "bg-accent"
                  )}
                >
                  <Check
                    className={cn(
                      "h-4 w-4 shrink-0",
                      value.customer?.id === c.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate">{c.name}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{c.phone || "Sin teléfono"}</span>
                      {c.address && (
                        <span className="truncate max-w-[180px]">• {c.address}</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}

              {(search.length >= 1 || !allowUnregistered) && (
                <div className="border-t border-border mt-1 pt-1 space-y-0.5">
                  {allowUnregistered && search.length >= 1 && (
                    <button
                      type="button"
                      onClick={handleUseWithoutSaving}
                      className="w-full flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent text-left text-muted-foreground"
                    >
                      <UserX className="h-4 w-4 shrink-0" />
                      <span>
                        Usar "<span className="font-medium text-foreground">{search}</span>" sin registrar
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenNewDialog}
                    className="w-full flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent text-left text-primary font-medium"
                  >
                    <Plus className="h-4 w-4 shrink-0" />
                    <span>
                      {search.trim()
                        ? `Nuevo Cliente: "${search.trim()}"`
                        : "Crear nuevo cliente..."}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>

        {value.customer && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={handleOpenEditDialog}
            title="Editar datos de este cliente (nombre, teléfono, dirección)"
            className="shrink-0"
          >
            <Pencil className="h-4 w-4 text-primary" />
          </Button>
        )}
      </div>

      <CustomerFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        customer={editingTarget}
        initialName={initialNewName}
        onSuccess={(saved) => {
          onChange({ customer: saved, displayName: saved.name });
          setSearch("");
        }}
      />
    </>
  );
}
