-- =============================================================================
-- SISTEMA DE GESTÃO DE PAGAMENTO DE CONTAS - 2º OFICIAL DE IMÓVEIS SJC
-- SCRIPT SQL DE CONFIGURAÇÃO DE AUTENTICAÇÃO E PERFIS (SUPABASE POSTGRES)
-- =============================================================================

-- 1. Criação da Tabela public.profiles vinculada a auth.users(id)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'operador' CHECK (role IN ('master', 'operador')),
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. Habilitação obrigatória de Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 3. Função Auxiliar de Verificação de Papel Master (SECURITY DEFINER)
-- Evita loop recursivo nas políticas de RLS ao consultar public.profiles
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

-- 4. Políticas de Segurança (Row Level Security - RLS)

-- Política SELECT (Leitura): Usuário autenticado lê o próprio perfil; Master lê todos
DROP POLICY IF EXISTS "Permitir leitura do proprio perfil ou Master" ON public.profiles;
CREATE POLICY "Permitir leitura do proprio perfil ou Master"
ON public.profiles
FOR SELECT
TO authenticated
USING (
  auth.uid() = id
  OR public.is_master()
);

-- Política INSERT (Inserção): Próprio usuário durante cadastro ou Master criando novo acesso
DROP POLICY IF EXISTS "Permitir insercao pelo proprio usuario ou Master" ON public.profiles;
CREATE POLICY "Permitir insercao pelo proprio usuario ou Master"
ON public.profiles
FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() = id
  OR public.is_master()
);

-- Política UPDATE (Atualização): Master pode atualizar tudo; Operador pode alterar apenas seu próprio nome
DROP POLICY IF EXISTS "Permitir atualizacao pelo Master ou proprio usuario" ON public.profiles;
CREATE POLICY "Permitir atualizacao pelo Master ou proprio usuario"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
  auth.uid() = id
  OR public.is_master()
)
WITH CHECK (
  public.is_master()
  OR (auth.uid() = id AND role = (SELECT role FROM public.profiles WHERE id = auth.uid()))
);

-- Política DELETE (Exclusão): Somente o Master pode remover registros
DROP POLICY IF EXISTS "Apenas Master pode excluir perfis" ON public.profiles;
CREATE POLICY "Apenas Master pode excluir perfis"
ON public.profiles
FOR DELETE
TO authenticated
USING (
  public.is_master()
);

-- 5. Trigger Automática para sincronizar auth.users com public.profiles
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, nome, email, role, ativo)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'nome', split_part(NEW.email, '@', 1)),
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'role', 'operador'),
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
-- COMANDO PARA PROMOVER O SEU E-MAIL PRINCIPAL A 'MASTER' (PRIMEIRO ACESSO):
-- =============================================================================
-- Substitua 'seu_email@2oficialsjc.com.br' pelo seu e-mail cadastrado:
/*
UPDATE public.profiles
SET role = 'master', ativo = true
WHERE email = 'seu_email@2oficialsjc.com.br';
*/
