-- =============================================================================
-- SISTEMA DE GESTÃO DE PAGAMENTO DE CONTAS - 2º OFICIAL DE IMÓVEIS SJC
-- SCRIPT SQL COMPLETO: PERFIS, CONTAS, CATEGORIAS, FERIADOS, FIXAS, PARÂMETROS,
-- RLS, GRANTS, REALTIME E FUNÇÕES DE SINCRONIZAÇÃO COM AUTH.USERS (SUPABASE)
-- =============================================================================

-- =============================================================================
-- 1. TABELA DE PERFIS (public.profiles)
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

-- Garante a coluna must_change_password caso a tabela profiles já exista
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;

-- Caso a tabela profiles já exista com constraint anterior, atualiza para aceitar 'master', 'operator' e 'operador'
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('master', 'operator', 'operador'));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Função auxiliar: verifica se o usuário autenticado é Master ativo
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

-- Função auxiliar: verifica se o usuário autenticado possui conta ativa (Master ou Operator)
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

-- Políticas de RLS para public.profiles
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

-- Trigger automática para criar perfil ao cadastrar usuário em auth.users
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
    updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =============================================================================
-- 1B. FUNÇÕES RPC ADMINISTRATIVAS (SINCRONIZAM public.profiles + auth.users)
-- =============================================================================

-- Atualiza nome, papel e status ativo em public.profiles E sincroniza metadados/bloqueio em auth.users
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

  -- Sincroniza metadados e status de bloqueio diretamente em auth.users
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

-- Exclui o usuário completamente de public.profiles E de auth.users (apenas Master)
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

-- Alias de compatibilidade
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
-- 2. TABELA DE CONTAS A PAGAR (public.bills)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'LD' CHECK (location IN ('LD', 'REC', 'SE')),
  expense_type TEXT NOT NULL DEFAULT 'variavel' CHECK (expense_type IN ('fixa', 'variavel')),
  due_day INTEGER,
  due_date DATE NOT NULL,
  invoice_number TEXT NOT NULL DEFAULT '',
  document_number TEXT NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'outros',
  portal_rubrica TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado')),
  payment_method TEXT NOT NULL DEFAULT 'pix',
  invoice_status TEXT NOT NULL DEFAULT 'aguardando',
  notes TEXT NOT NULL DEFAULT '',
  payment_date DATE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Garante todas as colunas caso a tabela bills já existisse previamente
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT 'LD';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS expense_type TEXT NOT NULL DEFAULT 'variavel';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS due_day INTEGER;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS invoice_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS document_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'outros';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS portal_rubrica TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pendente';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'pix';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS invoice_status TEXT NOT NULL DEFAULT 'aguardando';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS payment_date DATE;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

-- Índices para performance em filtros e relatórios
CREATE INDEX IF NOT EXISTS idx_bills_due_date ON public.bills (due_date);
CREATE INDEX IF NOT EXISTS idx_bills_status ON public.bills (status);
CREATE INDEX IF NOT EXISTS idx_bills_location ON public.bills (location);
CREATE INDEX IF NOT EXISTS idx_bills_category ON public.bills (category);
CREATE INDEX IF NOT EXISTS idx_bills_portal_rubrica ON public.bills (portal_rubrica);

-- Habilita Row Level Security (RLS) na tabela bills
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;

-- Remove políticas legadas conflitantes em public.bills antes de recriar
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
-- 3. TABELA DE CATEGORIAS DE DESPESAS (public.categories)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#059669'
);

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar categorias" ON public.categories;
CREATE POLICY "Usuarios ativos podem gerenciar categorias"
ON public.categories FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 4. TABELA DE FERIADOS (public.holidays)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'nacional'
);

CREATE INDEX IF NOT EXISTS idx_holidays_date ON public.holidays (holiday_date);
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar feriados" ON public.holidays;
CREATE POLICY "Usuarios ativos podem gerenciar feriados"
ON public.holidays FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 5. TABELA DE DESPESAS FIXAS RECORRENTES (public.fixed_expenses)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.fixed_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'LD' CHECK (location IN ('LD', 'REC', 'SE')),
  category_id TEXT NOT NULL DEFAULT 'outros',
  due_day INTEGER NOT NULL DEFAULT 1 CHECK (due_day BETWEEN 1 AND 31),
  base_amount NUMERIC(12, 2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_fixed_expenses_due_day ON public.fixed_expenses (due_day, description);
ALTER TABLE public.fixed_expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar despesas fixas" ON public.fixed_expenses;
CREATE POLICY "Usuarios ativos podem gerenciar despesas fixas"
ON public.fixed_expenses FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 5B. TABELA DE FECHAMENTO DE PERÍODOS MENSAIS (public.closed_periods)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.closed_periods (
  period_key TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  is_closed BOOLEAN NOT NULL DEFAULT true,
  closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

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
-- 5C. TABELAS DEDICADAS DO PORTAL EXTRAJUDICIAL (TJSP)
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

CREATE INDEX IF NOT EXISTS idx_portal_checklists_year_month ON public.portal_extrajudicial_checklists (year, month);
ALTER TABLE public.portal_extrajudicial_checklists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar portal extrajudicial checklists" ON public.portal_extrajudicial_checklists;
CREATE POLICY "Usuarios ativos podem gerenciar portal extrajudicial checklists"
ON public.portal_extrajudicial_checklists FOR ALL TO authenticated
USING (public.is_active_user())
WITH CHECK (public.is_active_user());

-- =============================================================================
-- 6. TABELA DE PARÂMETROS E CONFIGURAÇÕES GLOBAIS (public.app_settings)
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
-- 7. PERMISSÕES EXPLÍCITAS (GRANTS) PARA O PAPEL AUTHENTICATED NO POSTGRES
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
-- 8. REALTIME: HABILITA SINCRONIZAÇÃO EM TEMPO REAL ENTRE DISPOSITIVOS
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['bills', 'profiles', 'categories', 'holidays', 'fixed_expenses', 'closed_periods', 'portal_extrajudicial_entries', 'portal_extrajudicial_checklists', 'app_settings']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION WHEN duplicate_object OR others THEN
      NULL;
    END;
  END LOOP;
END $$;

-- =============================================================================
-- 9. SINCRONIZAR USUÁRIOS JÁ EXISTENTES E PROMOVER MASTER PRINCIPAL
-- =============================================================================
INSERT INTO public.profiles (id, nome, email, role, ativo)
SELECT
  id,
  CASE
    WHEN lower(email) = 'wesleyadm2015@gmail.com' THEN 'Wesley Paranhos'
    ELSE COALESCE(raw_user_meta_data->>'nome', split_part(email, '@', 1))
  END,
  email,
  CASE WHEN lower(email) = 'wesleyadm2015@gmail.com' THEN 'master' ELSE 'operator' END,
  true
FROM auth.users
ON CONFLICT (id) DO UPDATE
SET
  nome = CASE
    WHEN lower(EXCLUDED.email) = 'wesleyadm2015@gmail.com' AND (public.profiles.nome IS NULL OR lower(public.profiles.nome) IN ('', 'wesleyadm2015'))
      THEN 'Wesley Paranhos'
    ELSE public.profiles.nome
  END,
  email = EXCLUDED.email,
  role = CASE WHEN lower(EXCLUDED.email) = 'wesleyadm2015@gmail.com' THEN 'master' ELSE public.profiles.role END,
  ativo = true,
  updated_at = now();

-- Recarrega o cache do schema PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
