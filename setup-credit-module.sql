-- ======================================================================================
-- MÓDULO DE CRÉDITOS / CARTERA DE CLIENTES (FIADOS Y ABONOS)
-- Ejecutar en el SQL Editor de Supabase
-- ======================================================================================

-- 1. Garantizar que public.payments admita abonos de crédito (order_id NULL) y montos grandes
ALTER TABLE public.payments
  ALTER COLUMN order_id DROP NOT NULL;

-- 2. Tabla principal de movimientos de crédito (cargos/fiados y abonos)
CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  cash_register_id UUID REFERENCES public.cash_registers(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('charge', 'payment')),
  amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT,
  notes TEXT,
  transaction_date TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 3. Índices para búsquedas rápidas por cliente, fecha, pedido y caja
CREATE INDEX IF NOT EXISTS idx_credit_transactions_customer_date
  ON public.credit_transactions (customer_id, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_date
  ON public.credit_transactions (transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_order_id
  ON public.credit_transactions (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_credit_transactions_cash_register_id
  ON public.credit_transactions (cash_register_id)
  WHERE cash_register_id IS NOT NULL;

-- 4. Trigger automático para updated_at
CREATE OR REPLACE FUNCTION public.touch_credit_transactions_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = timezone('utc', now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_credit_transactions_updated_at ON public.credit_transactions;
CREATE TRIGGER trg_credit_transactions_updated_at
  BEFORE UPDATE ON public.credit_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_credit_transactions_updated_at();

-- 5. Seguridad (RLS) para usuarios autenticados
ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permitir lectura de credit_transactions a autenticados" ON public.credit_transactions;
CREATE POLICY "Permitir lectura de credit_transactions a autenticados"
  ON public.credit_transactions
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Permitir inserción de credit_transactions a autenticados" ON public.credit_transactions;
CREATE POLICY "Permitir inserción de credit_transactions a autenticados"
  ON public.credit_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir actualización de credit_transactions a autenticados" ON public.credit_transactions;
CREATE POLICY "Permitir actualización de credit_transactions a autenticados"
  ON public.credit_transactions
  FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir eliminación de credit_transactions a autenticados" ON public.credit_transactions;
CREATE POLICY "Permitir eliminación de credit_transactions a autenticados"
  ON public.credit_transactions
  FOR DELETE
  TO authenticated
  USING (true);

-- 6. Activar en Supabase Realtime (seguro si ya estaba agregada)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.credit_transactions;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;
