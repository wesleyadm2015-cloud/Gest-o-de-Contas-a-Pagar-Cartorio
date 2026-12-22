-- =============================================================================
-- PORTAL EXTRAJUDICIAL — TJSP (BANCO DE DADOS DEDICADO NO SUPABASE)
-- Execute este script uma única vez no SQL Editor do Supabase.
-- Seguro para reexecução (idempotente: usa IF NOT EXISTS / CREATE OR REPLACE).
-- =============================================================================

-- 1. Garante a coluna `portal_rubrica` diretamente na tabela `public.bills`
ALTER TABLE public.bills
  ADD COLUMN IF NOT EXISTS portal_rubrica TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_bills_portal_rubrica
  ON public.bills (portal_rubrica);

-- 2. Tabela dedicada de lançamentos apurados no Portal Extrajudicial (TJSP)
-- Sincronizada automaticamente com `public.bills` (inserção, edição e exclusão)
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

CREATE INDEX IF NOT EXISTS idx_portal_entries_competence
  ON public.portal_extrajudicial_entries (competence);
CREATE INDEX IF NOT EXISTS idx_portal_entries_rubrica
  ON public.portal_extrajudicial_entries (rubrica_id);
CREATE INDEX IF NOT EXISTS idx_portal_entries_due_date
  ON public.portal_extrajudicial_entries (due_date);

-- 3. Tabela dedicada de conferência mensal e protocolo do Portal Extrajudicial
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

CREATE INDEX IF NOT EXISTS idx_portal_checklists_year_month
  ON public.portal_extrajudicial_checklists (year, month);

-- 4. Row Level Security (RLS) e Permissões (GRANTS)
ALTER TABLE public.portal_extrajudicial_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_extrajudicial_checklists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar portal extrajudicial entries"
  ON public.portal_extrajudicial_entries;
CREATE POLICY "Usuarios ativos podem gerenciar portal extrajudicial entries"
  ON public.portal_extrajudicial_entries
  FOR ALL TO authenticated
  USING (public.is_active_user())
  WITH CHECK (public.is_active_user());

DROP POLICY IF EXISTS "Usuarios ativos podem gerenciar portal extrajudicial checklists"
  ON public.portal_extrajudicial_checklists;
CREATE POLICY "Usuarios ativos podem gerenciar portal extrajudicial checklists"
  ON public.portal_extrajudicial_checklists
  FOR ALL TO authenticated
  USING (public.is_active_user())
  WITH CHECK (public.is_active_user());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_extrajudicial_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_extrajudicial_checklists TO authenticated;

-- 5. Trigger automática em `public.bills` para manter `public.portal_extrajudicial_entries`
--    sempre sincronizada em qualquer INSERT, UPDATE ou DELETE (inclusive direto no banco)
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

-- 6. Habilita sincronização em tempo real (Realtime) para as duas novas tabelas
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['portal_extrajudicial_entries', 'portal_extrajudicial_checklists']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION WHEN duplicate_object OR others THEN
      NULL;
    END;
  END LOOP;
END $$;

-- 7. Carga inicial (backfill): sincroniza quaisquer contas já cadastradas em `public.bills`
--    que já possuam `portal_rubrica` preenchida
UPDATE public.bills
SET portal_rubrica = trim(portal_rubrica)
WHERE trim(COALESCE(portal_rubrica, '')) <> '';

