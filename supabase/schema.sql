-- =============================================================================
-- SISTEMA DE GESTÃO DE PAGAMENTO DE CONTAS - 2º OFICIAL DE IMÓVEIS SJC
-- SCRIPT SQL COMPLETO: PERFIS (master/operator), RLS E TABELA BILLS (SUPABASE)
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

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

  INSERT INTO public.profiles (id, nome, email, role, ativo)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'nome', split_part(NEW.email, '@', 1)),
    NEW.email,
    v_role,
    true
  )
  ON CONFLICT (id) DO UPDATE
  SET
    nome = COALESCE(EXCLUDED.nome, public.profiles.nome),
    email = EXCLUDED.email,
    updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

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

-- Políticas de RLS para public.bills (Master e Operator ativos podem ler, criar, editar e excluir)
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
-- 3. PERMISSÕES EXPLÍCITAS (GRANTS) PARA O PAPEL AUTHENTICATED NO POSTGRES
-- =============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bills TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_master() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;

-- =============================================================================
-- 4. SINCRONIZAR USUÁRIOS JÁ EXISTENTES E PROMOVER MASTER PRINCIPAL
-- =============================================================================
INSERT INTO public.profiles (id, nome, email, role, ativo)
SELECT
  id,
  COALESCE(raw_user_meta_data->>'nome', split_part(email, '@', 1)),
  email,
  CASE WHEN lower(email) = 'wesleyadm2015@gmail.com' THEN 'master' ELSE 'operator' END,
  true
FROM auth.users
ON CONFLICT (id) DO UPDATE
SET
  email = EXCLUDED.email,
  role = CASE WHEN lower(EXCLUDED.email) = 'wesleyadm2015@gmail.com' THEN 'master' ELSE public.profiles.role END,
  ativo = true,
  updated_at = now();

-- Recarrega o cache do schema PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
