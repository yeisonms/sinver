export interface Category {
  id: string;
  name: string;
  sort_order: number;
  is_visible_online: boolean;
  show_in_app: boolean;
  show_in_store: boolean;
  show_in_qr: boolean;
}

export interface Product {
  id: string;
  name: string;
  description: string | null;
  price: number;
  cost: number | null;
  category_id: string | null;
  image_url: string | null;
  is_available: boolean;
  is_tax_included: boolean;
  is_favorite: boolean;
  is_visible_online: boolean;
}

export interface Order {
  id: string;
  order_number: number;
  table_id: string | null;
  waiter_id: string | null;
  customer_id: string | null;
  client_name: string | null;
  general_notes: string | null;
  status: 'pendiente' | 'pendiente_online' | 'en_preparacion' | 'listo' | 'entregado' | 'cerrado' | 'cancelado';
  type: 'mesa' | 'domicilio' | 'recoger';
  total_amount: number;
  tip_amount: number;
  diner_count: number | null;
  created_at: string;
  closed_at: string | null;
  invoice_status: string | null;
  payment_method: string | null;
  delivery_address: string | null;
  delivery_phone: string | null;
  delivery_fee: number | null;
  delivery_person_id?: string | null;
  delivery_settled?: boolean | null;
  delivery_settled_at?: string | null;
  rejection_reason: string | null;
  estimated_time: number | null;
}

export interface SelectedModifier {
  group_id: string;
  group_name: string;
  option_id: string;
  option_name: string;
  price_extra: number;
}

export interface OrderItem {
  id?: string;
  order_id?: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  notes: string | null;
  modifiers?: SelectedModifier[];
}

export interface Table {
  id: string;
  name: string;
  area_id: string | null;
  capacity: number;
  status: 'libre' | 'ocupada' | 'reservada';
  x_position: number | null;
  y_position: number | null;
  shape: 'square' | 'round';
  size_label: 'small' | 'medium';
  current_order_id: string | null;
  current_waiter_id: string | null;
  printed_control?: boolean;
}

export interface Area {
  id: string;
  name: string;
}

export interface Printer {
  id: string;
  name: string;
  ip_address: string | null;
  port: number | null;
}

export interface CategoryPrinter {
  id: string;
  category_id: string;
  printer_id: string;
}

export interface ModifierGroup {
  id: string;
  name: string;
  public_name: string | null;
  price_logic: 'sum' | 'max' | 'average';
  min_selection: number;
  max_selection: number;
}

export interface ModifierOption {
  id: string;
  group_id: string;
  name: string;
  price_extra: number;
}

export interface ProductModifier {
  product_id: string;
  group_id: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  address?: string | null;
  notes: string | null;
  created_at?: string;
}

export interface PaymentMethod {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
}

export interface TransferReconciliation {
  id: string;
  order_id: string;
  cash_register_id: string | null;
  shift_date: string;
  status: "auto_matched" | "manual_matched" | "manual_approved";
  transferya_notification_id: string | null;
  transferya_snapshot: Record<string, unknown> | null;
  notes: string | null;
  verified_by: string | null;
  verified_at: string;
}

export interface CashRegister {
  id: string;
  opened_at: string;
  closed_at: string | null;
  opened_by: string | null;
  start_amount: number;
  end_amount: number | null;
  total_sold: number;
  total_withdrawn: number;
  difference: number | null;
  status: string;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  created_at: string;
}

export interface Expense {
  id: string;
  expense_date: string;
  amount: number;
  category_id: string;
  provider: string | null;
  payment_method: string | null;
  receipt_type: string | null;
  notes: string | null;
  cash_register_id: string | null;
  created_at: string;
  expense_categories?: ExpenseCategory;
  cash_registers?: CashRegister;
}

export type CreditTransactionType = "charge" | "payment";

export interface CreditTransaction {
  id: string;
  customer_id: string;
  order_id: string | null;
  cash_register_id: string | null;
  payment_id: string | null;
  type: CreditTransactionType;
  amount: number;
  payment_method: string | null;
  notes: string | null;
  transaction_date: string;
  created_by: string | null;
  created_at: string;
  updated_at?: string;
}
