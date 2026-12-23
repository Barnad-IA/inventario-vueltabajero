-- =====================================================================
-- INVENTARIO GRUPO VUELTABAJERO — ESQUEMA SUPABASE DESDE CERO
-- Proyecto independiente. Ejecutar completo en Supabase -> SQL Editor.
-- =====================================================================

begin;

create extension if not exists pgcrypto;

-- 1. Sedes (4 discotecas)
create table if not exists public.sites (
  id text primary key,
  name text not null,
  concept text not null,
  address text not null default '',
  color text not null,
  gradient text not null,
  logo text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. Perfiles de usuario (vinculados a auth.users cuando se active login)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null check (role in ('admin', 'owner', 'accountant', 'bar')),
  site_id text references public.sites(id),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. Catálogo de productos (3 categorías: Cervezas, Licores, Hidratación)
create table if not exists public.products (
  id text primary key,
  code text unique not null,
  name text not null,
  subcat text not null default '',
  category text not null check (category in ('Cervezas', 'Licores', 'Hidratación')),
  price integer not null check (price >= 0),
  cost integer not null default 0 check (cost >= 0),
  box_qty integer not null default 12 check (box_qty > 0),
  image text,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 4. Umbrales crítico / aviso por sede (gestionados solo desde BD)
create table if not exists public.site_thresholds (
  site_id text not null references public.sites(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  min_qty integer not null default 4 check (min_qty >= 0),
  warn_qty integer not null default 12 check (warn_qty >= 0),
  primary key (site_id, product_id)
);

-- 5. Stock actual por sede
create table if not exists public.stock (
  site_id text not null references public.sites(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  qty integer not null default 0 check (qty >= 0),
  updated_at timestamptz not null default now(),
  primary key (site_id, product_id)
);

-- 6. Entregas de inventario inicial (+) de José hacia cada sede
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  site_id text not null references public.sites(id),
  sent_by uuid references public.profiles(id),
  sent_at timestamptz not null default now(),
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'verified', 'discrepancy')),
  verified_by uuid references public.profiles(id),
  verified_at timestamptz
);

create table if not exists public.delivery_items (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries(id) on delete cascade,
  product_id text not null references public.products(id),
  qty_sent integer not null check (qty_sent > 0),
  check_status text check (check_status in ('ok', 'diff')),
  qty_received integer check (qty_received >= 0),
  note text not null default ''
);

-- 7. Jornadas y Hojas de Cierre
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  site_id text not null references public.sites(id),
  shift_date date not null,
  manager_id uuid references public.profiles(id),
  status text not null default 'open' check (status in ('open', 'closed')),
  initial_delivered boolean not null default false,
  selling boolean not null default false,
  selling_started_at timestamptz,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  voucher_amount integer not null default 0 check (voucher_amount >= 0),
  cash_counted integer not null default 0 check (cash_counted >= 0),
  cash_note text not null default ''
);

create table if not exists public.shift_lines (
  shift_id uuid not null references public.shifts(id) on delete cascade,
  product_id text not null references public.products(id),
  initial_qty integer not null default 0 check (initial_qty >= 0),
  final_qty integer check (final_qty >= 0),
  count_method text not null default 'physical' check (count_method in ('physical', 'caps')),
  unit_price integer not null check (unit_price >= 0),
  unit_cost integer not null default 0 check (unit_cost >= 0),
  -- Revisión física de José (✓ / ✕)
  audit_status text check (audit_status in ('ok', 'diff')),
  audit_actual_qty integer check (audit_actual_qty >= 0),
  audit_note text not null default '',
  audited_at timestamptz,
  primary key (shift_id, product_id)
);

-- 8. Movimientos / novedades en barra (Recompra, Daño, Cortesía, E.A., Traslados)
create table if not exists public.moves (
  id uuid primary key default gen_random_uuid(),
  site_id text not null references public.sites(id),
  shift_id uuid references public.shifts(id) on delete set null,
  product_id text not null references public.products(id),
  kind text not null check (kind in ('in', 'buy', 'damage', 'gift', 'transferIn', 'transferOut')),
  qty integer not null check (qty > 0),
  reason text not null default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- 9. Traslados directos entre barras (sin bloqueo de aprobación de admin)
create table if not exists public.transfers (
  id uuid primary key default gen_random_uuid(),
  from_site_id text not null references public.sites(id),
  to_site_id text not null references public.sites(id),
  product_id text not null references public.products(id),
  qty integer not null check (qty > 0),
  reason text not null default '',
  status text not null default 'transit' check (status in ('transit', 'received')),
  sent_by uuid references public.profiles(id),
  sent_at timestamptz not null default now(),
  received_by uuid references public.profiles(id),
  received_at timestamptz
);

-- 10. Descuentos, Nómina en turno, Cartera y Remesas a Dayana (con foto comprobante)
create table if not exists public.cash_entries (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts(id) on delete cascade,
  site_id text not null references public.sites(id),
  kind text not null check (kind in ('discount', 'payroll', 'receivable', 'transfer')),
  amount integer not null check (amount > 0),
  person_name text not null default '',
  role_or_reason text not null default '',
  method text not null default '',
  authorized_by text not null default '',
  reference text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.remittances (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid unique not null references public.shifts(id) on delete cascade,
  site_id text not null references public.sites(id),
  amount integer not null check (amount >= 0),
  reference text not null default '',
  proof_path text not null, -- ruta en bucket privado 'comprobantes'
  declared_by uuid references public.profiles(id),
  declared_at timestamptz not null default now(),
  confirmed boolean not null default false,
  confirmed_by uuid references public.profiles(id),
  confirmed_at timestamptz
);

-- 11. Bucket privado de Storage para comprobantes de transferencia
insert into storage.buckets (id, name, public)
values ('comprobantes', 'comprobantes', false)
on conflict (id) do nothing;

-- 12. Activar RLS en todas las tablas
alter table public.sites enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.site_thresholds enable row level security;
alter table public.stock enable row level security;
alter table public.deliveries enable row level security;
alter table public.delivery_items enable row level security;
alter table public.shifts enable row level security;
alter table public.shift_lines enable row level security;
alter table public.moves enable row level security;
alter table public.transfers enable row level security;
alter table public.cash_entries enable row level security;
alter table public.remittances enable row level security;

-- Helper de rol actual
create or replace function public.current_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.current_site()
returns text language sql stable security definer set search_path = public as $$
  select site_id from public.profiles where id = auth.uid() and active = true;
$$;

-- Semilla inicial de las 4 sedes
insert into public.sites (id, name, concept, address, color, gradient, logo) values
  ('las-delicias', 'Las Delicias', 'Vueltabajero', 'Transversal 54 #30-266 · 2.º piso', '#22C55E', 'linear-gradient(180deg, #0D2F1C 0%, #071910 100%)', '01_las_delicias_vueltabajero.png'),
  ('el-centro', 'El Centro', 'Vueltabajero Getsemaní', 'Getsemaní · Calle de la Media Luna', '#34D399', 'linear-gradient(180deg, #0B2C26 0%, #061614 100%)', '02_el_centro_vueltabajero.png'),
  ('mi-hermano-y-yo', 'Mi Hermano y Yo', 'Vallenato', 'Transversal 54 · Junto a Las Delicias', '#FF8A1F', 'linear-gradient(180deg, #331B0B 0%, #160C05 100%)', '03_mi_hermano_y_yo_blanco.png'),
  ('el-patiecito', 'El Patiecito Retro', 'Retro 80s · 90s', 'Transversal 54 #30-266 · 1.er piso', '#E6157E', 'linear-gradient(180deg, #271038 0%, #10071A 100%)', '04_el_patiecito_retro.png')
on conflict (id) do nothing;

commit;
