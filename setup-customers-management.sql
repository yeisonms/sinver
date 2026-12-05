-- ======================================================================================
-- GESTIÓN COMPLETA DE CLIENTES (DIRECCIÓN + BORRADO SEGURO)
-- Ejecuta este script en el SQL Editor de Supabase
-- ======================================================================================

DO $$
BEGIN
  -- 1. Agregar columna de dirección a la tabla de clientes si aún no existe
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'address'
  ) THEN
    ALTER TABLE public.customers ADD COLUMN address TEXT;
  END IF;

  -- 2. Permitir eliminar un cliente sin romper pedidos históricos (ON DELETE SET NULL)
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'orders'
      AND constraint_name = 'orders_customer_id_fkey'
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_customer_id_fkey;
  END IF;

  ALTER TABLE public.orders
    ADD CONSTRAINT orders_customer_id_fkey
    FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;
END $$;

-- Recargar caché del esquema en PostgREST
NOTIFY pgrst, 'reload schema';
