-- =============================================================================
-- SISTEMA DE GESTÃO DE CONTAS A PAGAR — 2º OFICIAL DE IMÓVEIS DE SJC
-- SCRIPT SQL CONSOLIDADO E IDEMPOTENTE (supabase/sync_all_updates.sql)
--
-- Seguro para executar quantas vezes forem necessárias no SQL Editor do Supabase:
-- - Usa CREATE TABLE IF NOT EXISTS, ALTER TABLE ... ADD COLUMN IF NOT EXISTS,
--   CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION e DROP/CREATE POLICY.
-- - Garante 100% de persistência multi-usuário/multi-dispositivo, RLS com
--   public.is_active_user() / public.is_master(), triggers e Supabase Realtime.
-- =============================================================================

-- =============================================================================
-- 1. PERFIS E CONTROLE DE ACESSO (public.profiles + funções auxiliares + RPCs)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('master', 'operator', 'operador')),
  ativo BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS nome TEXT NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'operator';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS ativo BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (role IN ('master', 'operator', 'operador'));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_master()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'master'
      AND ativo = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT COALESCE(
    (SELECT ativo FROM public.profiles WHERE id = auth.uid()),
    true
  );
$$;

DROP POLICY IF EXISTS "Permitir leitura do proprio perfil ou Master" ON public.profiles;
CREATE POLICY "Permitir leitura do proprio perfil ou Master"
ON public.profiles FOR SELECT TO authenticated
USING (auth.uid() = id OR public.is_master());

DROP POLICY IF EXISTS "Permitir insercao pelo proprio usuario ou Master" ON public.profiles;
CREATE POLICY "Permitir insercao pelo proprio usuario ou Master"
ON public.profiles FOR INSERT TO authenticated
WITH CHECK (auth.uid() = id OR public.is_master());

DROP POLICY IF EXISTS "Permitir atualizacao pelo Master ou proprio usuario" ON public.profiles;
CREATE POLICY "Permitir atualizacao pelo Master ou proprio usuario"
ON public.profiles FOR UPDATE TO authenticated
USING (auth.uid() = id OR public.is_master())
WITH CHECK (
  public.is_master()
  OR (auth.uid() = id AND role = (SELECT role FROM public.profiles WHERE id = auth.uid()))
);

DROP POLICY IF EXISTS "Apenas Master pode excluir perfis" ON public.profiles;
CREATE POLICY "Apenas Master pode excluir perfis"
ON public.profiles FOR DELETE TO authenticated
USING (public.is_master());

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  v_role := COALESCE(NEW.raw_user_meta_data->>'role', 'operator');
  IF v_role NOT IN ('master', 'operator', 'operador') THEN
    v_role := 'operator';
  END IF;

  INSERT INTO public.profiles (id, nome, email, role, ativo, must_change_password)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(trim(NEW.raw_user_meta_data->>'nome'), ''),
      NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
      NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
      split_part(NEW.email, '@', 1)
    ),
    NEW.email,
    v_role,
    true,
    COALESCE((NEW.raw_user_meta_data->>'must_change_password')::boolean, false)
  )
  ON CONFLICT (id) DO UPDATE
  SET
    nome = COALESCE(EXCLUDED.nome, public.profiles.nome),
    email = EXCLUDED.email,
    must_change_password = COALESCE(EXCLUDED.must_change_password, public.profiles.must_change_password),
    updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.admin_update_user_profile(
  p_user_id UUID,
  p_nome TEXT,
  p_role TEXT,
  p_ativo BOOLEAN
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean_role TEXT;
  v_updated public.profiles;
BEGIN
  IF NOT public.is_master() THEN
    RAISE EXCEPTION 'Acesso negado: apenas administradores Master podem editar usuários.';
  END IF;

  IF p_user_id = auth.uid() AND p_ativo = false THEN
    RAISE EXCEPTION 'Você não pode inativar seu próprio acesso Master.';
  END IF;

  v_clean_role := CASE WHEN lower(trim(COALESCE(p_role, 'operator'))) IN ('master', 'admin') THEN 'master' ELSE 'operator' END;

  UPDATE public.profiles
  SET
    nome = trim(COALESCE(p_nome, nome)),
    role = v_clean_role,
    ativo = COALESCE(p_ativo, true),
    updated_at = timezone('utc'::text, now())
  WHERE id = p_user_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não encontrado em public.profiles.';
  END IF;

  UPDATE auth.users
  SET
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
      'nome', v_updated.nome,
      'role', v_clean_role
    ),
    banned_until = CASE
      WHEN v_updated.ativo = false THEN '2999-12-31 23:59:59+00'::timestamptz
      ELSE NULL
    END,
    updated_at = timezone('utc'::text, now())
  WHERE id = p_user_id;

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_user_by_master(target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_master() THEN
    RAISE EXCEPTION 'Acesso negado: apenas administradores Master podem excluir usuários.';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Você não pode excluir seu próprio usuário Master.';
  END IF;

  DELETE FROM public.profiles WHERE id = target_user_id;
  DELETE FROM auth.users WHERE id = target_user_id;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  RETURN public.delete_user_by_master(p_user_id);
END;
$$;

-- =============================================================================
-- 2. CONTAS A PAGAR (public.bills)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'LD' CHECK (location IN ('LD', 'REC', 'SE')),
  expense_type TEXT NOT NULL DEFAULT 'variavel' CHECK (expense_type IN ('fixa', 'variavel')),
  "billType" TEXT NOT NULL DEFAULT 'V' CHECK ("billType" IN ('F', 'V')),
  due_day INTEGER,
  due_date DATE NOT NULL,
  invoice_number TEXT NOT NULL DEFAULT '',
  document_number TEXT NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'outros',
  portal_rubrica TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado')),
  payment_method TEXT NOT NULL DEFAULT 'boleto',
  invoice_status TEXT NOT NULL DEFAULT 'aguardando',
  notes TEXT NOT NULL DEFAULT '',
  payment_date DATE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT 'LD';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS expense_type TEXT NOT NULL DEFAULT 'variavel';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS "billType" TEXT NOT NULL DEFAULT 'V';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS due_day INTEGER;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS invoice_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS document_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'outros';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS portal_rubrica TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pendente';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'boleto';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS invoice_status TEXT NOT NULL DEFAULT 'aguardando';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS payment_date DATE;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

-- Mantém "billType" ('F'/'V') e expense_type ('fixa'/'variavel') coerentes em registros legados
UPDATE public.bills
SET
  "billType" = CASE
    WHEN upper(trim(COALESCE("billType", ''))) IN ('F', 'V') THEN upper(trim("billType"))
    WHEN lower(trim(COALESCE(expense_type, ''))) = 'fixa' THEN 'F'
    ELSE 'V'
  END,
  expense_type = CASE
    WHEN upper(trim(COALESCE("billType", ''))) = 'F' THEN 'fixa'
    WHEN upper(trim(COALESCE("billType", ''))) = 'V' THEN 'variavel'
    WHEN lower(trim(COALESCE(expense_type, ''))) IN ('fixa', 'variavel') THEN lower(trim(expense_type))
    ELSE 'variavel'
  END
WHERE "billType" IS NULL
   OR "billType" NOT IN ('F', 'V')
   OR expense_type IS NULL
   OR expense_type NOT IN ('fixa', 'variavel');

CREATE INDEX IF NOT EXISTS idx_bills_due_date ON public.bills (due_date);
CREATE INDEX IF NOT EXISTS idx_bills_status ON public.bills (status);
CREATE INDEX IF NOT EXISTS idx_bills_location ON public.bills (location);
CREATE INDEX IF NOT EXISTS idx_bills_category ON public.bills (category);
CREATE INDEX IF NOT EXISTS idx_bills_portal_rubrica ON public.bills (portal_rubrica);

ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bills'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.bills', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Usuarios ativos podem visualizar contas"
ON public.bills FOR SELECT TO authenticated
USING (public.is_active_user());

CREATE POLICY "Usuarios ativos podem cadastrar contas"
ON public.bills FOR INSERT TO authenticated
WITH CHECK (public.is_active_user());

CREATE POLICY "Usuarios ativos podem atualizar contas"
ON public.bills FOR UPDATE TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

CREATE POLICY "Usuarios ativos podem excluir contas"
ON public.bills FOR DELETE TO authenticated
USING (public.is_active_user());

-- =============================================================================
-- 3. CATEGORIAS DE DESPESAS (public.categories — inclui ícone e cor)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#059669',
  icon TEXT NOT NULL DEFAULT 'tag',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#059669';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT 'tag';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar categorias" ON public.categories;
CREATE POLICY "Usuarios ativos podem gerenciar categorias"
ON public.categories FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 4. CALENDÁRIO DE FERIADOS (public.holidays)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'nacional'
);

ALTER TABLE public.holidays ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'nacional';

CREATE INDEX IF NOT EXISTS idx_holidays_date ON public.holidays (holiday_date);
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar feriados" ON public.holidays;
CREATE POLICY "Usuarios ativos podem gerenciar feriados"
ON public.holidays FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 5. REPOSITÓRIO DE DESPESAS FIXAS (public.fixed_expenses)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.fixed_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'LD' CHECK (location IN ('LD', 'REC', 'SE')),
  category_id TEXT NOT NULL DEFAULT 'outros',
  due_day INTEGER NOT NULL DEFAULT 1 CHECK (due_day BETWEEN 1 AND 31),
  base_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'boleto',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT 'LD';
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS category_id TEXT NOT NULL DEFAULT 'outros';
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS due_day INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS base_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'boleto';
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
ALTER TABLE public.fixed_expenses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_fixed_expenses_due_day ON public.fixed_expenses (due_day, description);
ALTER TABLE public.fixed_expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar despesas fixas" ON public.fixed_expenses;
CREATE POLICY "Usuarios ativos podem gerenciar despesas fixas"
ON public.fixed_expenses FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 6. FECHAMENTO DE PERÍODOS MENSAIS (public.closed_periods)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.closed_periods (
  period_key TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  is_closed BOOLEAN NOT NULL DEFAULT true,
  closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.closed_periods ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.closed_periods ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.closed_periods ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_closed_periods_is_closed ON public.closed_periods (is_closed);
ALTER TABLE public.closed_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem visualizar periodos fechados" ON public.closed_periods;
CREATE POLICY "Usuarios ativos podem visualizar periodos fechados"
ON public.closed_periods FOR SELECT TO authenticated
USING (public.is_active_user());

DROP POLICY IF EXISTS "Apenas Master pode fechar ou reabrir periodos" ON public.closed_periods;
CREATE POLICY "Apenas Master pode fechar ou reabrir periodos"
ON public.closed_periods FOR ALL TO authenticated
USING (public.is_master())
WITH CHECK (public.is_master());

-- =============================================================================
-- 7. PORTAL EXTRAJUDICIAL TJSP (entries + checklists + trigger em public.bills)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.portal_extrajudicial_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL UNIQUE REFERENCES public.bills(id) ON DELETE CASCADE,
  competence TEXT NOT NULL,
  rubrica_id TEXT NOT NULL,
  rubrica_label TEXT NOT NULL DEFAULT '',
  group_id TEXT NOT NULL DEFAULT 'outras' CHECK (group_id IN ('trabalhistas', 'outras')),
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'LD',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  due_date DATE,
  payment_date DATE,
  status TEXT NOT NULL DEFAULT 'pendente',
  invoice_number TEXT NOT NULL DEFAULT '',
  document_number TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS rubrica_label TEXT NOT NULL DEFAULT '';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS group_id TEXT NOT NULL DEFAULT 'outras';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT 'LD';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS invoice_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS document_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.portal_extrajudicial_entries ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_portal_entries_competence ON public.portal_extrajudicial_entries (competence);
CREATE INDEX IF NOT EXISTS idx_portal_entries_rubrica ON public.portal_extrajudicial_entries (rubrica_id);
CREATE INDEX IF NOT EXISTS idx_portal_entries_due_date ON public.portal_extrajudicial_entries (due_date);

ALTER TABLE public.portal_extrajudicial_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar portal extrajudicial entries" ON public.portal_extrajudicial_entries;
CREATE POLICY "Usuarios ativos podem gerenciar portal extrajudicial entries"
ON public.portal_extrajudicial_entries FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

CREATE TABLE IF NOT EXISTS public.portal_extrajudicial_checklists (
  period_key TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  chk_livro_diario BOOLEAN NOT NULL DEFAULT false,
  chk_comprovantes BOOLEAN NOT NULL DEFAULT false,
  chk_rubricas BOOLEAN NOT NULL DEFAULT false,
  chk_transmitido BOOLEAN NOT NULL DEFAULT false,
  protocol_number TEXT NOT NULL DEFAULT '',
  sent_date DATE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS chk_livro_diario BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS chk_comprovantes BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS chk_rubricas BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS chk_transmitido BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS protocol_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS sent_date DATE;
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.portal_extrajudicial_checklists ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_portal_checklists_year_month ON public.portal_extrajudicial_checklists (year, month);
ALTER TABLE public.portal_extrajudicial_checklists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar portal extrajudicial checklists" ON public.portal_extrajudicial_checklists;
CREATE POLICY "Usuarios ativos podem gerenciar portal extrajudicial checklists"
ON public.portal_extrajudicial_checklists FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

CREATE OR REPLACE FUNCTION public.sync_bill_to_portal_extrajudicial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row JSONB;
  v_rubrica TEXT;
  v_group TEXT;
  v_due_text TEXT;
  v_pay_text TEXT;
  v_comp TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.portal_extrajudicial_entries WHERE bill_id = OLD.id;
    RETURN OLD;
  END IF;

  v_row := to_jsonb(NEW);
  v_rubrica := trim(COALESCE(v_row->>'portal_rubrica', v_row->>'portalRubrica', ''));

  IF v_rubrica = '' THEN
    DELETE FROM public.portal_extrajudicial_entries WHERE bill_id = NEW.id;
    RETURN NEW;
  END IF;

  v_group := CASE WHEN left(v_rubrica, 2) = '1.' THEN 'trabalhistas' ELSE 'outras' END;
  v_due_text := NULLIF(left(COALESCE(v_row->>'due_date', v_row->>'dueDate', ''), 10), '');
  v_pay_text := NULLIF(left(COALESCE(v_row->>'payment_date', v_row->>'paymentDate', ''), 10), '');
  v_comp := COALESCE(left(v_due_text, 7), to_char(now(), 'YYYY-MM'));

  INSERT INTO public.portal_extrajudicial_entries (
    bill_id,
    competence,
    rubrica_id,
    group_id,
    description,
    location,
    amount,
    due_date,
    payment_date,
    status,
    invoice_number,
    document_number,
    notes,
    updated_by,
    updated_at
  )
  VALUES (
    NEW.id,
    v_comp,
    v_rubrica,
    v_group,
    COALESCE(v_row->>'description', ''),
    COALESCE(v_row->>'location', 'LD'),
    COALESCE((v_row->>'amount')::numeric, 0),
    v_due_text::date,
    v_pay_text::date,
    COALESCE(v_row->>'status', 'pendente'),
    COALESCE(v_row->>'invoice_number', v_row->>'invoiceNumber', ''),
    COALESCE(v_row->>'document_number', v_row->>'documentNumber', ''),
    COALESCE(v_row->>'notes', ''),
    auth.uid(),
    timezone('utc'::text, now())
  )
  ON CONFLICT (bill_id) DO UPDATE SET
    competence = EXCLUDED.competence,
    rubrica_id = EXCLUDED.rubrica_id,
    group_id = EXCLUDED.group_id,
    description = EXCLUDED.description,
    location = EXCLUDED.location,
    amount = EXCLUDED.amount,
    due_date = EXCLUDED.due_date,
    payment_date = EXCLUDED.payment_date,
    status = EXCLUDED.status,
    invoice_number = EXCLUDED.invoice_number,
    document_number = EXCLUDED.document_number,
    notes = EXCLUDED.notes,
    updated_by = auth.uid(),
    updated_at = timezone('utc'::text, now());

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_bill_to_portal_extrajudicial ON public.bills;
CREATE TRIGGER trg_sync_bill_to_portal_extrajudicial
  AFTER INSERT OR UPDATE OR DELETE ON public.bills
  FOR EACH ROW EXECUTE FUNCTION public.sync_bill_to_portal_extrajudicial();

-- Backfill: sincroniza contas já cadastradas que possuam portal_rubrica preenchida
UPDATE public.bills
SET portal_rubrica = trim(portal_rubrica)
WHERE trim(COALESCE(portal_rubrica, '')) <> '';

-- =============================================================================
-- 8. PARÂMETROS E CONFIGURAÇÕES GLOBAIS (public.app_settings)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar configuracoes" ON public.app_settings;
CREATE POLICY "Usuarios ativos podem gerenciar configuracoes"
ON public.app_settings FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 9. GRANTS EXPLÍCITOS PARA AUTHENTICATED
-- =============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bills TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.categories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.holidays TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fixed_expenses TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.closed_periods TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_extrajudicial_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_extrajudicial_checklists TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_settings TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_master() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_profile(UUID, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_by_master(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(UUID) TO authenticated;

-- =============================================================================
-- 10. REALTIME (PUBLICAÇÃO + REPLICA IDENTITY FULL PARA UPDATE/DELETE EM TEMPO REAL)
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'bills',
    'profiles',
    'categories',
    'holidays',
    'fixed_expenses',
    'closed_periods',
    'portal_extrajudicial_entries',
    'portal_extrajudicial_checklists',
    'app_settings'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', tbl);
    EXCEPTION WHEN others THEN
      NULL;
    END;
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION WHEN duplicate_object OR others THEN
      NULL;
    END;
  END LOOP;
END $$;

-- Recarrega imediatamente o cache de schema do PostgREST
NOTIFY pgrst, 'reload schema';
