-- ======================================================================================
-- DATOS DE PRUEBA PARA SINVERDEV (SOLO AMBIENTE DE PRUEBAS)
-- Ejecutar DESPUÉS de schema_completo_sinver.sql en el SQL Editor de SINVERDEV
-- Crea: Configuración base, Salón/Mesas, 4 Categorías, 12 Productos y 8 Clientes
--       (+ 2 movimientos iniciales de ejemplo para probar la vista de Créditos al instante)
-- ======================================================================================

BEGIN;

-- ======================================================================================
-- 1. CONFIGURACIÓN BÁSICA DEL RESTAURANTE (si no existe)
-- ======================================================================================
INSERT INTO public.restaurant_info (
  name,
  restaurant_name,
  description,
  slogan,
  address,
  phone,
  whatsapp,
  enable_pickup,
  enable_delivery,
  default_delivery_fee,
  default_tip_percentage
)
SELECT
  'La Sinvergüencería Burguer (Pruebas)',
  'LA SINVERGUENCERIA BURGUER',
  'Ambiente de pruebas SINVERDEV',
  'Las mejores hamburguesas al carbón',
  'Calle Principal #10-20',
  '3001112233',
  '573001112233',
  true,
  true,
  4000,
  0
WHERE NOT EXISTS (SELECT 1 FROM public.restaurant_info);

-- ======================================================================================
-- 2. SALÓN Y MESAS DE PRUEBA (para probar cobros a crédito también desde Mesas)
-- ======================================================================================
DO $$
DECLARE
  v_area_id UUID;
BEGIN
  SELECT id INTO v_area_id FROM public.areas WHERE name = 'Salón Principal' LIMIT 1;
  IF v_area_id IS NULL THEN
    INSERT INTO public.areas (name, is_active)
    VALUES ('Salón Principal', true)
    RETURNING id INTO v_area_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.tables) THEN
    INSERT INTO public.tables (name, area_id, capacity, status, x_position, y_position, shape, size_label, is_active)
    VALUES
      ('Mesa 1', v_area_id, 4, 'libre', 1, 1, 'square', 'medium', true),
      ('Mesa 2', v_area_id, 4, 'libre', 3, 1, 'square', 'medium', true),
      ('Mesa 3', v_area_id, 2, 'libre', 1, 3, 'round',  'small',  true),
      ('Mesa 4', v_area_id, 6, 'libre', 3, 3, 'square', 'large',  true);
  END IF;
END $$;

-- ======================================================================================
-- 3. CATEGORÍAS Y PRODUCTOS DE PRUEBA
-- ======================================================================================
DO $$
DECLARE
  v_cat_burgers UUID;
  v_cat_dogs    UUID;
  v_cat_drinks  UUID;
  v_cat_extras  UUID;
BEGIN
  -- Categoría: Hamburguesas
  SELECT id INTO v_cat_burgers FROM public.categories WHERE name = 'Hamburguesas' LIMIT 1;
  IF v_cat_burgers IS NULL THEN
    INSERT INTO public.categories (name, sort_order, is_visible_online, show_in_app, show_in_store, show_in_qr)
    VALUES ('Hamburguesas', 1, true, true, true, true)
    RETURNING id INTO v_cat_burgers;
  END IF;

  -- Categoría: Perros y Salchipapas
  SELECT id INTO v_cat_dogs FROM public.categories WHERE name = 'Perros y Salchipapas' LIMIT 1;
  IF v_cat_dogs IS NULL THEN
    INSERT INTO public.categories (name, sort_order, is_visible_online, show_in_app, show_in_store, show_in_qr)
    VALUES ('Perros y Salchipapas', 2, true, true, true, true)
    RETURNING id INTO v_cat_dogs;
  END IF;

  -- Categoría: Bebidas
  SELECT id INTO v_cat_drinks FROM public.categories WHERE name = 'Bebidas' LIMIT 1;
  IF v_cat_drinks IS NULL THEN
    INSERT INTO public.categories (name, sort_order, is_visible_online, show_in_app, show_in_store, show_in_qr)
    VALUES ('Bebidas', 3, true, true, true, true)
    RETURNING id INTO v_cat_drinks;
  END IF;

  -- Categoría: Adicionales
  SELECT id INTO v_cat_extras FROM public.categories WHERE name = 'Adicionales' LIMIT 1;
  IF v_cat_extras IS NULL THEN
    INSERT INTO public.categories (name, sort_order, is_visible_online, show_in_app, show_in_store, show_in_qr)
    VALUES ('Adicionales', 4, true, true, true, true)
    RETURNING id INTO v_cat_extras;
  END IF;

  -- Insertar 12 productos de prueba (evita duplicados por nombre)
  INSERT INTO public.products (name, description, price, cost, category_id, is_available, is_tax_included, is_favorite, is_visible_online)
  SELECT p.name, p.description, p.price, p.cost, p.category_id, true, true, p.is_favorite, true
  FROM (
    VALUES
      ('Sinvergüenza Clásica', 'Carne artesanal 150g al carbón, queso cheddar, tocineta y salsas de la casa', 22000::numeric, 10500::numeric, v_cat_burgers, true),
      ('Doble Carne BBQ', 'Doble carne artesanal 300g, doble queso, tocineta crocante y salsa BBQ', 30000::numeric, 14800::numeric, v_cat_burgers, true),
      ('Pollo Crispy', 'Pechuga apanada crujiente, queso mozzarella, lechuga y salsa tártara', 21000::numeric, 9800::numeric, v_cat_burgers, false),
      ('Combo Clásica + Papas + Gaseosa', 'Hamburguesa Clásica con porción de papas a la francesa y gaseosa 350ml', 29000::numeric, 13900::numeric, v_cat_burgers, true),
      ('Perro Especial al Carbón', 'Salchicha americana, tocineta, queso fundido, ripio de papa y salsas', 16000::numeric, 7200::numeric, v_cat_dogs, true),
      ('Salchipapa Personal', 'Papas a la francesa, salchicha, queso rallado y salsa rosada', 15000::numeric, 6500::numeric, v_cat_dogs, false),
      ('Salchipapa Mixta para 2', 'Papas, salchicha, pollo desmechado, tocineta, maíz y queso gratinado', 32000::numeric, 15000::numeric, v_cat_dogs, true),
      ('Coca-Cola 350ml', 'Bebida gaseosa personal bien fría', 4500::numeric, 2200::numeric, v_cat_drinks, true),
      ('Limonada Natural', 'Vaso 14oz recién preparada', 6000::numeric, 1800::numeric, v_cat_drinks, false),
      ('Jugo Hit 500ml', 'Surtido mango / mora / tropical', 5000::numeric, 2600::numeric, v_cat_drinks, false),
      ('Porción Papas a la Francesa', 'Papas crocantes con sal de la casa', 7000::numeric, 2500::numeric, v_cat_extras, false),
      ('Adición Tocineta / Queso', 'Extra tocineta ahumada o doble queso cheddar', 5000::numeric, 2100::numeric, v_cat_extras, false)
  ) AS p(name, description, price, cost, category_id, is_favorite)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.products existing WHERE existing.name = p.name
  );
END $$;

-- ======================================================================================
-- 4. CLIENTES DE PRUEBA (PARA PROBAR BÚSQUEDA POR NOMBRE/TELÉFONO, CRÉDITO Y WHATSAPP)
-- ======================================================================================
INSERT INTO public.customers (name, phone, address, notes)
SELECT c.name, c.phone, c.address, c.notes
FROM (
  VALUES
    ('Carlos Andrés Pérez', '3001234567', 'Calle 15 #8-40 Barrio Centro', 'Cliente frecuente - paga quincenal'),
    ('María Fernanda Gómez', '3102345678', 'Carrera 12 #20-15 Apt 301', 'Pide domicilios de noche'),
    ('Juan David Rodríguez', '3153456789', 'Av. Santander #45-10 Local 2', 'Trabaja en el taller de la esquina'),
    ('Laura Sofía Martínez', '3204567890', 'Barrio La Floresta Mz B Casa 4', 'Prefiere pago por transferencia'),
    ('Andrés Felipe Vargas', '3115678901', 'Calle 8 #3-22', 'Cliente de crédito semanal'),
    ('Camila Torres', '3016789012', 'Conjunto Los Robles Torre 2 - 504', 'Domicilios los fines de semana'),
    ('Mateo Sánchez', '3127890123', 'Carrera 5 #11-08', 'Suele pedir Combo Clásica'),
    ('Pedro Sin Teléfono (Prueba)', NULL, 'Frente al parque principal', 'Útil para probar el botón editar teléfono antes de cobrar por WhatsApp')
) AS c(name, phone, address, notes)
WHERE NOT EXISTS (
  SELECT 1 FROM public.customers existing WHERE existing.name = c.name
);

-- ======================================================================================
-- 5. SALDOS INICIALES DE EJEMPLO (PARA PROBAR DE INMEDIATO EL MÓDULO DE CRÉDITOS)
--    Nota: Carlos queda debiendo $30.000 (fiado $50.000 - abono $20.000)
--          Juan David queda debiendo $22.000
--          Los demás clientes quedan en $0 para que hagas cobros nuevos desde el POS.
-- ======================================================================================
DO $$
DECLARE
  v_carlos_id UUID;
  v_juan_id   UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.credit_transactions) THEN
    SELECT id INTO v_carlos_id FROM public.customers WHERE name = 'Carlos Andrés Pérez' LIMIT 1;
    SELECT id INTO v_juan_id   FROM public.customers WHERE name = 'Juan David Rodríguez' LIMIT 1;

    IF v_carlos_id IS NOT NULL THEN
      INSERT INTO public.credit_transactions (customer_id, type, amount, payment_method, notes, transaction_date)
      VALUES
        (v_carlos_id, 'charge',  50000, 'Crédito',  'Saldo inicial de prueba (traído del cuaderno)', timezone('utc', now()) - INTERVAL '2 days'),
        (v_carlos_id, 'payment', 20000, 'Efectivo', 'Abono inicial de prueba',                       timezone('utc', now()) - INTERVAL '1 day');
    END IF;

    IF v_juan_id IS NOT NULL THEN
      INSERT INTO public.credit_transactions (customer_id, type, amount, payment_method, notes, transaction_date)
      VALUES
        (v_juan_id, 'charge', 22000, 'Crédito', 'Sinvergüenza Clásica fiada (prueba)', timezone('utc', now()) - INTERVAL '3 hours');
    END IF;
  END IF;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
