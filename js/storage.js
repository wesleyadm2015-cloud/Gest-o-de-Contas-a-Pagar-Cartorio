/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário
 * Camada de Acesso a Dados (Storage Service / Repository Pattern)
 * Integrado diretamente à tabela `bills` do Supabase (PostgreSQL)
 */

(function (window) {
  'use strict';

  class StorageService {
    constructor() {
      this.storageKey = window.AppConfig.STORAGE_KEY;
      this.settingsKey = window.AppConfig.SETTINGS_KEY;
      this.usersKey = 'contadiaria_users_v1';
      this.holidaysKey = 'contadiaria_holidays_v1';
      this.categoriesKey = 'contadiaria_categories_v1';
      this.holidayParamsKey = 'contadiaria_holiday_params_v1';
      this.budgetKey = 'contadiaria_budget_settings_v1';
      this.recurringKey = 'contadiaria_recurring_expenses_v1';
      this.closedPeriodsKey = 'contadiaria_closed_periods_v1';
      this.portalExpensesKey = 'contadiaria_portal_tjsp_expenses_v1';
      this.portalMetaKey = 'contadiaria_portal_tjsp_meta_v1';
      this.billExtraFieldsKey = 'contadiaria_bill_extra_fields_v1';
      this.billsTable = 'bills';
      this.categoriesTable = 'categories';
      this.holidaysTable = 'holidays';
      this.fixedExpensesTable = 'fixed_expenses';
      this.recurringTable = 'fixed_expenses';
      this.closedPeriodsTable = 'closed_periods';
      this.portalEntriesTable = 'portal_extrajudicial_entries';
      this.portalChecklistsTable = 'portal_extrajudicial_checklists';
      this.settingsTable = 'app_settings';
      this._closedPeriodsCache = {};
      this._fixedExpensesCache = [];
      this._holidaysCache = [];
      this._portalExpensesCache = null;
      this._portalMetaCache = null;
      this._billExtraFieldsCache = null;
      this._realtimeChannel = null;
      this._init();
    }

    /**
     * Retorna o cliente Supabase configurado em js/supabaseConfig.js
     * @private
     */
    _getSupabase() {
      const client = window.supabaseClient || (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.getClient());
      if (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.isConfigured() && client) {
        return client;
      }
      return null;
    }

    /**
     * Interceptor centralizado de consultas ao Supabase com auto-refresh de JWT expirado (PGRST301 / 401)
     * @private
     * @param {Function} operationFn (supabaseClient) => Promise<{ data, error }>
     */
    async _query(operationFn) {
      if (window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.executeWithAuthRetry === 'function') {
        return window.SUPABASE_CONFIG.executeWithAuthRetry(operationFn);
      }
      const supabase = this._getSupabase();
      if (!supabase) {
        return { data: null, error: { message: 'Cliente Supabase indisponível.' } };
      }
      return operationFn(supabase);
    }

    /**
     * Normaliza datas ISO (YYYY-MM-DD) vindas do PostgreSQL
     * @private
     */
    _normalizeDateValue(val) {
      if (!val) return null;
      const str = String(val).trim();
      if (!str) return null;
      return str.length >= 10 ? str.substring(0, 10) : str;
    }

    /**
     * Normaliza o tipo de despesa (Fixa = 'fixa' | Variável = 'variavel') aceitando múltiplas variações
     * @private
     */
    _normalizeExpenseType(rawVal) {
      if (rawVal === undefined || rawVal === null || rawVal === '') return null;
      if (typeof rawVal === 'boolean') return rawVal ? 'fixa' : 'variavel';
      const clean = String(rawVal)
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (['fixa', 'f', 'fixed', 'true', '1'].includes(clean)) return 'fixa';
      if (['variavel', 'v', 'variable', 'false', '0'].includes(clean)) return 'variavel';
      return null;
    }

    /**
     * Converte o tipo de despesa para o código curto do banco ('F' ou 'V')
     * @private
     */
    _toBillTypeCode(rawVal) {
      return this._normalizeExpenseType(rawVal) === 'fixa' ? 'F' : 'V';
    }

    /**
     * Lê o mapa auxiliar universal de campos editados (usado caso alguma coluna opcional não exista em `public.bills`)
     * @private
     */
    _readBillExtraFieldsMap() {
      if (this._billExtraFieldsCache && typeof this._billExtraFieldsCache === 'object') {
        return this._billExtraFieldsCache;
      }
      try {
        const raw = localStorage.getItem(this.billExtraFieldsKey);
        const parsed = raw ? JSON.parse(raw) : {};
        this._billExtraFieldsCache = parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        this._billExtraFieldsCache = {};
      }
      return this._billExtraFieldsCache;
    }

    /**
     * Carrega o mapa auxiliar de campos extras do Supabase (`app_settings`)
     */
    async loadBillExpenseTypesFallback() {
      const localExtra = this._readBillExtraFieldsMap();
      const remoteExtra = await this._getRemoteSetting('bill_extra_fields_fallback');

      if (remoteExtra.available && remoteExtra.value && typeof remoteExtra.value === 'object') {
        const mergedExtra = { ...localExtra, ...remoteExtra.value };
        this._billExtraFieldsCache = mergedExtra;
        try {
          localStorage.setItem(this.billExtraFieldsKey, JSON.stringify(mergedExtra));
        } catch {}
      }

      return this._billExtraFieldsCache || localExtra;
    }

    /**
     * Salva campos cujas colunas ainda não existam em `public.bills` no espelho auxiliar (local + `app_settings`)
     * garantindo que 100% das alterações feitas no modal Editar reflitam na tabela e persistam entre sessões
     * @private
     */
    async _saveBillExtraFieldsFallback(billId, extraPatch = {}) {
      if (!billId || !extraPatch || Object.keys(extraPatch).length === 0) return;
      const allMap = { ...this._readBillExtraFieldsMap() };
      allMap[String(billId)] = {
        ...(allMap[String(billId)] || {}),
        ...extraPatch
      };
      this._billExtraFieldsCache = allMap;
      try {
        localStorage.setItem(this.billExtraFieldsKey, JSON.stringify(allMap));
      } catch {}
      try {
        await this._saveRemoteSetting('bill_extra_fields_fallback', allMap);
      } catch {}
    }

    /**
     * Remove a entrada auxiliar de uma conta excluída para manter `app_settings` e cache limpos
     * @private
     */
    async _removeBillExtraFieldsFallback(billId) {
      if (!billId) return;
      const allMap = { ...this._readBillExtraFieldsMap() };
      if (!(String(billId) in allMap)) return;
      delete allMap[String(billId)];
      this._billExtraFieldsCache = allMap;
      try {
        localStorage.setItem(this.billExtraFieldsKey, JSON.stringify(allMap));
      } catch {}
      try {
        await this._saveRemoteSetting('bill_extra_fields_fallback', allMap);
      } catch {}
    }

    /**
     * Verifica se a linha retornada pelo Supabase contém qualquer uma das colunas candidatas
     * @private
     */
    _rowHasAnyColumn(row, colNames = []) {
      if (!row || typeof row !== 'object') return false;
      return colNames.some((c) => c in row);
    }

    /**
     * Garante que todos os campos editados no formulário sejam preservados no objeto salvo
     * mesmo se alguma coluna opcional não existir ainda na tabela `public.bills`
     * @private
     */
    async _applyMissingColumnsFallback(savedBill, dbRow, submittedData) {
      if (!savedBill || !savedBill.id || !submittedData) return savedBill;

      const fieldSpecs = [
        { key: 'location', cols: ['location', 'unit', 'unidade', 'local'], normalize: (v) => (v === 'CG' ? 'LD' : (['LD', 'REC', 'SE'].includes(v) ? v : 'LD')) },
        { key: 'expenseType', cols: ['billType', 'bill_type', 'expense_type', 'expenseType', 'type', 'tipo', 'is_fixed'], normalize: (v) => this._normalizeExpenseType(v) || 'variavel' },
        { key: 'category', cols: ['category', 'category_id', 'categoryId'], normalize: (v) => String(v || 'outros').trim() || 'outros' },
        { key: 'invoiceNumber', cols: ['invoice_number', 'invoiceNumber', 'nf_number', 'nf'], normalize: (v) => String(v || '').trim() },
        { key: 'documentNumber', cols: ['document_number', 'documentNumber', 'doc_number', 'doc'], normalize: (v) => String(v || '').trim() },
        { key: 'paymentMethod', cols: ['payment_method', 'paymentMethod'], normalize: (v) => String(v || 'boleto').trim() || 'boleto' },
        { key: 'notes', cols: ['notes', 'observacoes', 'obs'], normalize: (v) => String(v || '').trim() },
        { key: 'paymentDate', cols: ['payment_date', 'paymentDate', 'paid_at'], normalize: (v) => this._normalizeDateValue(v) },
        { key: 'status', cols: ['status'], normalize: (v) => String(v || 'pendente').trim() },
        { key: 'portalRubrica', cols: ['portal_rubrica', 'portalRubrica'], normalize: (v) => String(v || '').trim() }
      ];

      const missingPatch = {};
      fieldSpecs.forEach(({ key, cols, normalize }) => {
        const submittedVal =
          key === 'expenseType'
            ? (submittedData.expenseType !== undefined ? submittedData.expenseType : submittedData.billType)
            : submittedData[key];
        if (submittedVal !== undefined && !this._rowHasAnyColumn(dbRow, cols)) {
          const val = normalize(submittedVal);
          savedBill[key] = val;
          missingPatch[key] = val;
          if (key === 'expenseType') {
            savedBill.billType = val === 'fixa' ? 'F' : 'V';
            missingPatch.billType = savedBill.billType;
          }
        }
      });

      if (missingPatch.status === 'pendente' || savedBill.status !== 'pago') {
        if (!this._rowHasAnyColumn(dbRow, ['payment_date', 'paymentDate', 'paid_at'])) {
          savedBill.paymentDate = null;
          missingPatch.paymentDate = null;
        }
      }

      if (missingPatch.invoiceNumber !== undefined || missingPatch.documentNumber !== undefined) {
        savedBill.invoiceStatus = (savedBill.invoiceNumber || savedBill.documentNumber) ? 'recebida' : 'aguardando';
      }

      if (Object.keys(missingPatch).length > 0) {
        await this._saveBillExtraFieldsFallback(savedBill.id, missingPatch);
      }

      return savedBill;
    }

    /**
     * Converte uma linha da tabela `bills` do Supabase para o modelo da aplicação
     * @private
     * @param {Object} row
     * @returns {Object}
     */
    _mapRowToBill(row) {
      if (!row) return null;
      const extraMap = this._readBillExtraFieldsMap();
      const extra = (row.id && extraMap[String(row.id)]) || {};

      const dueDate = this._normalizeDateValue(row.due_date ?? row.dueDate ?? extra.dueDate) || '';
      const rawLocation = row.location ?? row.unit ?? row.unidade ?? row.local ?? extra.location ?? 'LD';
      const location = rawLocation === 'CG' ? 'LD' : (['LD', 'REC', 'SE'].includes(rawLocation) ? rawLocation : 'LD');

      const rawExpenseType =
        row.billType ??
        row.bill_type ??
        row.expense_type ??
        row.expenseType ??
        row.type ??
        row.tipo ??
        (typeof row.is_fixed === 'boolean' ? row.is_fixed : undefined);
      const mappedFromRow = this._normalizeExpenseType(rawExpenseType);
      const mappedFromExtra = this._normalizeExpenseType(extra.billType ?? extra.expenseType);
      const category = row.category ?? row.category_id ?? row.categoryId ?? extra.category ?? 'outros';
      const expenseType =
        mappedFromRow ||
        mappedFromExtra ||
        (category === 'fixas' ? 'fixa' : 'variavel');
      const billType = expenseType === 'fixa' ? 'F' : 'V';

      const dueDay = Number(row.due_day ?? row.dueDay) || (dueDate && dueDate.includes('-') ? parseInt(dueDate.split('-')[2], 10) : 1);
      const invoiceNumber = String(row.invoice_number ?? row.invoiceNumber ?? row.nf_number ?? row.nf ?? extra.invoiceNumber ?? '').trim();
      const documentNumber = String(row.document_number ?? row.documentNumber ?? row.doc_number ?? row.doc ?? extra.documentNumber ?? '').trim();
      const status = row.status ?? extra.status ?? 'pendente';
      const rawPaymentDate = row.payment_date ?? row.paymentDate ?? row.paid_at ?? extra.paymentDate;
      const paymentDate = this._normalizeDateValue(rawPaymentDate);
      const paymentMethod = row.payment_method ?? row.paymentMethod ?? extra.paymentMethod ?? 'boleto';
      const notes = String(row.notes ?? row.observacoes ?? row.obs ?? extra.notes ?? '').trim();
      const portalRubrica = String(row.portal_rubrica ?? row.portalRubrica ?? extra.portalRubrica ?? '').trim();

      return {
        id: String(row.id),
        description: String(row.description || '').trim(),
        location,
        expenseType,
        billType,
        dueDay,
        dueDate,
        invoiceNumber,
        documentNumber,
        amount: Number(row.amount) || 0,
        category,
        portalRubrica,
        status,
        paymentMethod,
        invoiceStatus: row.invoice_status ?? row.invoiceStatus ?? ((invoiceNumber || documentNumber) ? 'recebida' : 'aguardando'),
        notes,
        paymentDate: status === 'pago' ? paymentDate : null,
        createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
        updatedAt: row.updated_at ?? row.updatedAt ?? new Date().toISOString()
      };
    }

    /**
     * Converte um objeto bill da aplicação para payload da tabela `bills` no Supabase
     * Envia diretamente o campo `billType` ('F' ou 'V')
     * @private
     * @param {Object} billData
     * @param {boolean} isPartial
     * @returns {Object}
     */
    _mapBillToRow(billData, isPartial = false) {
      const nowISO = new Date().toISOString();

      if (!isPartial) {
        const dueDate = this._normalizeDateValue(billData.dueDate);
        const dueDay =
          Number(billData.dueDay) ||
          (dueDate && dueDate.includes('-') ? parseInt(dueDate.split('-')[2], 10) : 1);
        const resolvedType =
          this._normalizeExpenseType(billData.billType ?? billData.expenseType) ||
          (billData.category === 'fixas' ? 'fixa' : 'variavel');
        const billTypeCode = resolvedType === 'fixa' ? 'F' : 'V';
        const finalStatus = billData.status || 'pendente';
        const finalPaymentDate =
          finalStatus === 'pago'
            ? (this._normalizeDateValue(billData.paymentDate) || window.AppConfig.utils.toISODateString())
            : null;
        const invoiceNumber = String(billData.invoiceNumber || '').trim();
        const documentNumber = String(billData.documentNumber || '').trim();

        return {
          description: String(billData.description || '').trim(),
          location: ['LD', 'REC', 'SE'].includes(billData.location) ? billData.location : 'LD',
          billType: billTypeCode,
          due_day: dueDay,
          due_date: dueDate,
          invoice_number: invoiceNumber,
          document_number: documentNumber,
          amount: Number(billData.amount) || 0,
          category: billData.category || 'outros',
          portal_rubrica: String(billData.portalRubrica || '').trim(),
          status: finalStatus,
          payment_method: billData.paymentMethod || 'boleto',
          invoice_status: billData.invoiceStatus || ((invoiceNumber || documentNumber) ? 'recebida' : 'aguardando'),
          notes: String(billData.notes || '').trim(),
          payment_date: finalPaymentDate,
          created_at: nowISO,
          updated_at: nowISO
        };
      }

      // Atualização parcial (somente os campos modificados)
      const payload = { updated_at: nowISO };

      if (billData.description !== undefined) payload.description = String(billData.description || '').trim();
      if (billData.location !== undefined) {
        payload.location = billData.location === 'CG' ? 'LD' : (['LD', 'REC', 'SE'].includes(billData.location) ? billData.location : 'LD');
      }
      if (billData.billType !== undefined || billData.expenseType !== undefined) {
        payload.billType = this._toBillTypeCode(billData.billType ?? billData.expenseType);
      }
      if (billData.dueDate !== undefined) {
        const cleanDue = this._normalizeDateValue(billData.dueDate);
        payload.due_date = cleanDue;
        if (cleanDue && cleanDue.includes('-')) {
          payload.due_day = parseInt(cleanDue.split('-')[2], 10) || 1;
        }
      }
      if (billData.dueDay !== undefined) payload.due_day = Number(billData.dueDay) || 1;
      if (billData.invoiceNumber !== undefined) payload.invoice_number = String(billData.invoiceNumber || '').trim();
      if (billData.documentNumber !== undefined) payload.document_number = String(billData.documentNumber || '').trim();
      if (billData.amount !== undefined) payload.amount = Number(billData.amount) || 0;
      if (billData.category !== undefined) payload.category = billData.category || 'outros';
      if (billData.paymentMethod !== undefined) payload.payment_method = billData.paymentMethod || 'boleto';
      if (billData.invoiceStatus !== undefined) payload.invoice_status = billData.invoiceStatus;
      if (billData.notes !== undefined) payload.notes = String(billData.notes || '').trim();
      if (billData.portalRubrica !== undefined) payload.portal_rubrica = String(billData.portalRubrica || '').trim();

      if (billData.status !== undefined) {
        payload.status = billData.status;
        if (billData.status === 'pago') {
          payload.payment_date = this._normalizeDateValue(billData.paymentDate) || window.AppConfig.utils.toISODateString();
        } else {
          payload.payment_date = null;
        }
      } else if (billData.paymentDate !== undefined) {
        payload.payment_date = this._normalizeDateValue(billData.paymentDate);
      }

      if (
        (billData.invoiceNumber !== undefined || billData.documentNumber !== undefined) &&
        billData.invoiceStatus === undefined
      ) {
        const hasDoc = Boolean(
          String(billData.invoiceNumber || '').trim() || String(billData.documentNumber || '').trim()
        );
        payload.invoice_status = hasDoc ? 'recebida' : 'aguardando';
      }

      return payload;
    }

    /**
     * Inicializa configurações locais padrão
     * @private
     */
    _init() {
      try {
        const existingSettings = localStorage.getItem(this.settingsKey);
        if (!existingSettings) {
          const defaultSettings = {
            theme: 'system', // 'light', 'dark', 'system'
            monthlyBudget: 8000.00,
            autoMarkOverdue: true
          };
          localStorage.setItem(this.settingsKey, JSON.stringify(defaultSettings));
        }
      } catch (err) {
        console.error('Erro ao inicializar configurações locais:', err);
      }
    }

    /**
     * Lê o cache local de contas (usado apenas em fallback offline se Supabase estiver indisponível)
     * @private
     * @returns {Array<Object>}
     */
    _getStoredBills() {
      try {
        const raw = localStorage.getItem(this.storageKey);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (err) {
        console.error('Erro ao ler cache local de bills:', err);
        return [];
      }
    }

    /**
     * Atualiza espelho local em cache após leitura do Supabase
     * @private
     */
    _syncLocalCache(bills) {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(bills || []));
      } catch {
        // Ignora erro de quota do localStorage
      }
    }

    /**
     * Identifica se o erro do Supabase indica tabela inexistente no banco/schema cache
     * @private
     */
    _isMissingTableError(error) {
      if (!error) return false;
      const code = String(error.code || '');
      const msg = String(error.message || '').toLowerCase();
      return (
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.includes('could not find the table') ||
        (msg.includes('relation') && msg.includes('does not exist'))
      );
    }

    /**
     * Extrai o nome de uma coluna inexistente retornada pelo PostgREST/Postgres
     * @private
     */
    _extractMissingColumn(error) {
      if (!error) return null;
      const msg = String(error.message || '');
      // PostgREST PGRST204: Could not find the 'xyz' column of 'bills' in the schema cache
      const m1 = msg.match(/Could not find the '([^']+)' column/i);
      if (m1 && m1[1]) return m1[1];
      // Postgres 42703: column "xyz" of relation "bills" does not exist
      const m2 = msg.match(/column "([^"]+)" of relation/i);
      if (m2 && m2[1]) return m2[1];
      return null;
    }

    /**
     * Converte snake_case para camelCase para compatibilidade caso a tabela no Supabase use camelCase
     * @private
     */
    _snakeToCamel(str) {
      return String(str || '').replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
    }

    /**
     * Executa insert/update no Supabase adaptando-se automaticamente caso alguma coluna opcional
     * não exista ou use camelCase na tabela `bills`
     * @private
     */
    async _executeWriteWithColumnFallback(execFn, initialPayload) {
      const payload = { ...initialPayload };
      const triedRemaps = new Set();
      const aliasChains = {
        billType: ['bill_type', 'expense_type', 'expenseType', 'type', 'tipo', 'is_fixed'],
        bill_type: ['expense_type', 'expenseType', 'type', 'tipo', 'is_fixed'],
        expense_type: ['expenseType', 'type', 'tipo', 'is_fixed'],
        expenseType: ['type', 'tipo', 'is_fixed'],
        type: ['tipo', 'is_fixed'],
        tipo: ['is_fixed'],
        category: ['category_id', 'categoryId'],
        category_id: ['categoryId'],
        invoice_number: ['invoiceNumber', 'nf_number', 'nf'],
        document_number: ['documentNumber', 'doc_number', 'doc'],
        payment_date: ['paymentDate', 'paid_at'],
        notes: ['observacoes', 'obs'],
        location: ['unit', 'unidade', 'local']
      };

      for (let attempt = 0; attempt < 16; attempt++) {
        const result = await this._query(() => execFn(payload));
        if (!result.error) {
          return result;
        }

        const missingCol = this._extractMissingColumn(result.error);
        if (!missingCol || !(missingCol in payload)) {
          return result;
        }

        const val = payload[missingCol];
        delete payload[missingCol];

        // Tenta aliases conhecidos (ex: billType -> bill_type -> expense_type -> expenseType -> type -> is_fixed)
        const candidates = [];
        if (aliasChains[missingCol]) {
          candidates.push(...aliasChains[missingCol]);
        }
        const camelKey = this._snakeToCamel(missingCol);
        if (camelKey !== missingCol && !candidates.includes(camelKey)) {
          candidates.unshift(camelKey);
        }

        for (const nextKey of candidates) {
          if (!triedRemaps.has(nextKey) && !(nextKey in payload)) {
            triedRemaps.add(nextKey);
            if (nextKey === 'is_fixed') {
              payload[nextKey] = this._normalizeExpenseType(val) === 'fixa';
            } else if (nextKey === 'billType' || nextKey === 'bill_type') {
              payload[nextKey] = this._toBillTypeCode(val);
            } else if (['expense_type', 'expenseType', 'type', 'tipo'].includes(nextKey)) {
              payload[nextKey] = this._normalizeExpenseType(val) || 'variavel';
            } else {
              payload[nextKey] = val;
            }
            break;
          }
        }
      }

      return execFn(payload);
    }

    /**
     * Retorna todas as contas cadastradas diretamente da tabela `bills` do Supabase
     * @returns {Promise<Array<Object>>}
     */
    async getAll() {
      const supabase = this._getSupabase();

      if (supabase) {
        // Consulta sem .order('due_date') no servidor para não falhar caso a tabela use outro nome de coluna
        const { data, error } = await this._query((client) =>
          client.from(this.billsTable).select('*')
        );

        if (error) {
          console.error('[StorageService] Erro ao consultar tabela bills no Supabase:', error);

          if (this._isMissingTableError(error)) {
            this.lastSupabaseError = 'Tabela "bills" ainda não criada no Supabase. Execute o script supabase/schema.sql no SQL Editor.';
            return this._getStoredBills();
          }

          const errCode = String(error.code || '');
          const errMsg = String(error.message || '');
          if (errCode === '42501' || errMsg.toLowerCase().includes('permission denied') || errMsg.toLowerCase().includes('row-level security')) {
            throw new Error(`Sem permissão no Supabase (${errMsg || '42501'}). Execute o SQL de permissões (GRANT + RLS) no SQL Editor.`);
          }

          throw new Error(errMsg || 'Erro ao carregar despesas do Supabase.');
        }

        this.lastSupabaseError = null;
        const bills = (data || [])
          .map((row) => this._mapRowToBill(row))
          .filter(Boolean)
          .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));

        this._syncLocalCache(bills);
        return bills;
      }

      // Fallback local caso SDK Supabase não esteja carregado
      return this._getStoredBills();
    }

    /**
     * Retorna uma conta específica pelo ID diretamente do Supabase
     * @param {string} id
     * @returns {Promise<Object|null>}
     */
    async getById(id) {
      if (!id) return null;
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.billsTable)
            .select('*')
            .eq('id', id)
            .maybeSingle()
        );

        if (error) {
          console.error('[StorageService] Erro ao buscar conta por ID no Supabase:', error);
          if (this._isMissingTableError(error)) {
            const local = this._getStoredBills();
            return local.find((b) => String(b.id) === String(id)) || null;
          }
          throw new Error(error.message || 'Erro ao buscar despesa no Supabase.');
        }

        return data ? this._mapRowToBill(data) : null;
      }

      const bills = this._getStoredBills();
      return bills.find((b) => String(b.id) === String(id)) || null;
    }

    /**
     * Grava uma nova conta diretamente na tabela `bills` do Supabase
     * @param {Object} billData
     * @returns {Promise<Object>}
     */
    async create(billData) {
      if (window.AuthService && window.AuthService.isLiveConfigured && !window.AuthService.hasPermission('create_bill')) {
        throw new Error('Permissão negada para cadastrar novas despesas.');
      }

      this._assertPeriodOpen(billData?.dueDate, 'cadastrar novas despesas');

      const supabase = this._getSupabase();

      if (supabase) {
        const initialPayload = this._mapBillToRow(billData, false);
        const { data, error } = await this._executeWriteWithColumnFallback(
          (payload) => supabase.from(this.billsTable).insert([payload]).select().single(),
          initialPayload
        );

        if (error) {
          console.error('[StorageService] Erro ao inserir conta no Supabase:', error);
          if (this._isMissingTableError(error)) {
            throw new Error('Tabela "bills" não encontrada no Supabase. Execute o arquivo supabase/schema.sql no SQL Editor.');
          }
          throw new Error(error.message || 'Erro ao gravar despesa no Supabase.');
        }

        const savedBill = await this._applyMissingColumnsFallback(this._mapRowToBill(data), data, billData);
        await this._syncBillToPortalTable(savedBill);
        const cached = this._getStoredBills();
        const idx = cached.findIndex((b) => String(b.id) === String(savedBill.id));
        if (idx !== -1) cached[idx] = savedBill;
        else cached.unshift(savedBill);
        this._syncLocalCache(cached);
        return savedBill;
      }

      // Fallback local caso SDK Supabase não esteja carregado
      const bills = this._getStoredBills();
      const row = this._mapBillToRow(billData, false);
      const localBill = this._mapRowToBill({
        ...row,
        id: billData.id || window.AppConfig.utils.generateId()
      });
      bills.unshift(localBill);
      this._syncLocalCache(bills);
      return localBill;
    }

    /**
     * Atualiza uma conta existente diretamente na tabela `bills` do Supabase
     * @param {string} id
     * @param {Object} updates
     * @returns {Promise<Object>}
     */
    async update(id, updates) {
      if (window.AuthService && window.AuthService.isLiveConfigured && !window.AuthService.hasPermission('update_bill')) {
        throw new Error('Permissão negada para atualizar despesas.');
      }

      const existingBill = this._getStoredBills().find((b) => String(b.id) === String(id)) || (await this.getById(id));
      if (existingBill && existingBill.dueDate) {
        this._assertPeriodOpen(existingBill.dueDate, 'alterar despesas');
      }
      if (updates && updates.dueDate) {
        this._assertPeriodOpen(updates.dueDate, 'mover ou alterar despesas');
      }

      const supabase = this._getSupabase();

      if (supabase) {
        const initialPayload = this._mapBillToRow(updates, true);
        const { data, error } = await this._executeWriteWithColumnFallback(
          (payload) => supabase.from(this.billsTable).update(payload).eq('id', id).select().single(),
          initialPayload
        );

        if (error) {
          console.error('[StorageService] Erro ao atualizar conta no Supabase:', error);
          if (this._isMissingTableError(error)) {
            throw new Error('Tabela "bills" não encontrada no Supabase. Execute o arquivo supabase/schema.sql no SQL Editor.');
          }
          throw new Error(error.message || 'Erro ao atualizar despesa no Supabase.');
        }

        const savedBill = await this._applyMissingColumnsFallback(this._mapRowToBill(data), data, updates);
        await this._syncBillToPortalTable(savedBill);
        const cached = this._getStoredBills();
        const idx = cached.findIndex((b) => String(b.id) === String(savedBill.id));
        if (idx !== -1) cached[idx] = savedBill;
        else cached.unshift(savedBill);
        this._syncLocalCache(cached);
        return savedBill;
      }

      // Fallback local caso SDK Supabase não esteja carregado
      const bills = this._getStoredBills();
      const index = bills.findIndex((b) => String(b.id) === String(id));
      if (index === -1) {
        throw new Error(`Conta com id "${id}" não encontrada.`);
      }
      const updated = { ...bills[index], ...updates, updatedAt: new Date().toISOString() };
      if (updated.status === 'pago' && !updated.paymentDate) {
        updated.paymentDate = window.AppConfig.utils.toISODateString();
      } else if (updated.status !== 'pago') {
        updated.paymentDate = null;
      }
      bills[index] = updated;
      this._syncLocalCache(bills);
      return updated;
    }

    /**
     * Elimina uma conta pelo ID diretamente da tabela `bills` do Supabase
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async delete(id) {
      if (window.AuthService && window.AuthService.isLiveConfigured && !window.AuthService.hasPermission('delete_bill')) {
        throw new Error('Permissão negada para excluir despesas.');
      }

      const existingBill = this._getStoredBills().find((b) => String(b.id) === String(id)) || (await this.getById(id));
      if (existingBill && existingBill.dueDate) {
        this._assertPeriodOpen(existingBill.dueDate, 'excluir despesas');
      }

      const supabase = this._getSupabase();

      if (supabase) {
        const { error } = await this._query((client) =>
          client
            .from(this.billsTable)
            .delete()
            .eq('id', id)
        );

        if (error) {
          console.error('[StorageService] Erro ao excluir conta no Supabase:', error);
          throw new Error(error.message || 'Erro ao excluir despesa no Supabase.');
        }

        await this._deleteBillFromPortalTable(id);
        await this._removeBillExtraFieldsFallback(id);
        const remaining = this._getStoredBills().filter((b) => String(b.id) !== String(id));
        this._syncLocalCache(remaining);
        return true;
      }

      // Fallback local caso SDK Supabase não esteja carregado
      const bills = this._getStoredBills().filter((b) => String(b.id) !== String(id));
      this._syncLocalCache(bills);
      return true;
    }

    /**
     * Exclui despesa diretamente pelo id
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async excludeFixedFromMonth(id) {
      return this.delete(id);
    }

    /**
     * Restaura os dados de exemplo dinâmicos
     * @returns {Promise<Array<Object>>}
     */
    async resetWithMock() {
      const mock = window.MockData.generate();
      const supabase = this._getSupabase();

      if (supabase) {
        await this.clearAll();
        const rows = mock.map((b) => this._mapBillToRow(b, false));
        const { data, error } = await supabase
          .from(this.billsTable)
          .insert(rows)
          .select();

        if (error) {
          console.error('[StorageService] Erro ao restaurar mock no Supabase:', error);
          throw new Error(error.message || 'Erro ao restaurar dados de demonstração.');
        }

        const mapped = (data || []).map((row) => this._mapRowToBill(row));
        this._syncLocalCache(mapped);
        return mapped;
      }

      this._syncLocalCache(mock);
      return mock;
    }

    /**
     * Limpa todas as contas (Restrito ao Master quando autenticado no Supabase)
     * @returns {Promise<void>}
     */
    async clearAll() {
      if (window.AuthService && window.AuthService.isLiveConfigured && !window.AuthService.hasPermission('clear_all_bills')) {
        throw new Error('Apenas o administrador Master pode limpar todos os lançamentos.');
      }

      const supabase = this._getSupabase();

      if (supabase) {
        const { error } = await this._query((client) =>
          client
            .from(this.billsTable)
            .delete()
            .not('id', 'is', null)
        );

        if (error) {
          console.error('[StorageService] Erro ao limpar tabela bills no Supabase:', error);
          throw new Error(error.message || 'Erro ao limpar despesas no Supabase.');
        }

        this._syncLocalCache([]);
        return;
      }

      this._syncLocalCache([]);
    }

    /**
     * Helper genérico para ler uma chave JSONB da tabela `app_settings` no Supabase
     * @private
     */
    async _getRemoteSetting(key) {
      const supabase = this._getSupabase();
      if (!supabase) return { available: false, value: null };

      const { data, error } = await this._query((client) =>
        client
          .from(this.settingsTable)
          .select('value')
          .eq('key', key)
          .maybeSingle()
      );

      if (error) {
        if (this._isMissingTableError(error)) {
          return { available: false, value: null };
        }
        console.warn(`[StorageService] Aviso ao ler app_settings(${key}) no Supabase:`, error.message);
        return { available: false, value: null };
      }

      return { available: true, value: data ? data.value : null };
    }

    /**
     * Helper genérico para gravar uma chave JSONB na tabela `app_settings` do Supabase
     * @private
     */
    async _saveRemoteSetting(key, value) {
      const supabase = this._getSupabase();
      if (!supabase) return false;

      const { error } = await this._query((client) =>
        client
          .from(this.settingsTable)
          .upsert(
            {
              key,
              value,
              updated_at: new Date().toISOString()
            },
            { onConflict: 'key' }
          )
      );

      if (error) {
        if (this._isMissingTableError(error)) {
          console.warn(`[StorageService] Tabela "app_settings" ainda não criada no Supabase. Execute supabase/schema.sql.`);
          return false;
        }
        console.error(`[StorageService] Erro ao salvar app_settings(${key}) no Supabase:`, error);
        throw new Error(error.message || 'Erro ao sincronizar configuração com o Supabase.');
      }

      return true;
    }

    /**
     * Lê as configurações gerais (sincronizado com `app_settings` no Supabase)
     * @returns {Promise<Object>}
     */
    async getSettings() {
      const fallback = (() => {
        try {
          const raw = localStorage.getItem(this.settingsKey);
          return raw ? JSON.parse(raw) : { theme: 'system', monthlyBudget: 8000.00, autoMarkOverdue: true };
        } catch {
          return { theme: 'system', monthlyBudget: 8000.00, autoMarkOverdue: true };
        }
      })();

      const remote = await this._getRemoteSetting('general_settings');
      if (remote.available) {
        if (remote.value && typeof remote.value === 'object') {
          localStorage.setItem(this.settingsKey, JSON.stringify(remote.value));
          return remote.value;
        }
        try {
          await this._saveRemoteSetting('general_settings', fallback);
        } catch {}
      }

      return fallback;
    }

    /**
     * Salva as configurações gerais (Supabase + espelho local)
     * @param {Object} settings
     * @returns {Promise<Object>}
     */
    async saveSettings(settings) {
      localStorage.setItem(this.settingsKey, JSON.stringify(settings));
      await this._saveRemoteSetting('general_settings', settings);
      return settings;
    }

    // =========================================================================
    // CONTROLE DE FECHAMENTO / REABERTURA DE PERÍODOS MENSAIS (`public.closed_periods`)
    // Colunas: period_key text ('YYYY-MM'), year int, month int, is_closed boolean,
    //          closed_by uuid, closed_at timestamptz
    // =========================================================================

    /**
     * Converte (year, monthIndex 0-11) ou data ISO (YYYY-MM-DD) para chave 'YYYY-MM'
     * @param {number|string} yearOrDateStr
     * @param {number|null} [monthIndex=null]
     * @returns {string|null}
     */
    getPeriodKey(yearOrDateStr, monthIndex = null) {
      if (yearOrDateStr === null || yearOrDateStr === undefined || yearOrDateStr === '') {
        return null;
      }

      if (monthIndex !== null && monthIndex !== undefined) {
        const y = Number(yearOrDateStr);
        const m = Number(monthIndex);
        if (isNaN(y) || isNaN(m) || m < 0 || m > 11) return null;
        return `${y}-${String(m + 1).padStart(2, '0')}`;
      }

      const str = String(yearOrDateStr).trim();
      const match = str.match(/^(\d{4})-(\d{2})/);
      if (match) {
        return `${match[1]}-${match[2]}`;
      }
      return null;
    }

    /**
     * Formata chave 'YYYY-MM' para rótulo legível (ex: 'Novembro/2026')
     * @param {string} periodKey
     * @returns {string}
     */
    formatPeriodLabel(periodKey) {
      if (!periodKey || !String(periodKey).includes('-')) return String(periodKey || '');
      const [yStr, mStr] = String(periodKey).split('-');
      const mIdx = parseInt(mStr, 10) - 1;
      const monthNames = (window.AppConfig && window.AppConfig.MONTH_NAMES) || [
        'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
        'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
      ];
      const mName = monthNames[mIdx] || mStr;
      return `${mName}/${yStr}`;
    }

    /**
     * Retorna cópia síncrona do mapa de períodos fechados em memória
     * @returns {Object}
     */
    getClosedPeriodsSync() {
      if (!this._closedPeriodsCache || typeof this._closedPeriodsCache !== 'object') {
        this._closedPeriodsCache = {};
      }
      return { ...this._closedPeriodsCache };
    }

    /**
     * Atualiza diretamente o cache em memória de períodos fechados (para atualização otimista e rollback)
     * @param {Object} map
     */
    setClosedPeriodsCache(map = {}) {
      this._closedPeriodsCache = map && typeof map === 'object' ? { ...map } : {};
      return this._closedPeriodsCache;
    }

    /**
     * Busca todos os registros com `is_closed = true` da tabela `public.closed_periods` no Supabase
     * @returns {Promise<Object>} Mapa indexado por `period_key` ('YYYY-MM')
     */
    async getClosedPeriods() {
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.closedPeriodsTable)
            .select('*')
            .eq('is_closed', true)
        );

        if (error) {
          console.error('[StorageService] Erro ao carregar public.closed_periods no Supabase:', error);
          if (this._isMissingTableError(error)) {
            throw new Error('Tabela "closed_periods" não encontrada no Supabase.');
          }
          throw new Error(error.message || 'Erro ao carregar períodos fechados do Supabase.');
        }

        const map = {};
        (Array.isArray(data) ? data : []).forEach((row) => {
          if (row && row.period_key && row.is_closed === true) {
            map[row.period_key] = {
              period_key: String(row.period_key),
              year: Number(row.year),
              month: Number(row.month),
              is_closed: true,
              closed: true,
              closed_by: row.closed_by || null,
              closed_at: row.closed_at || null
            };
          }
        });

        this._closedPeriodsCache = map;
        try {
          localStorage.setItem(this.closedPeriodsKey, JSON.stringify(map));
        } catch {}
        return map;
      }

      // Fallback offline apenas se o cliente Supabase estiver indisponível
      try {
        const raw = localStorage.getItem(this.closedPeriodsKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this._closedPeriodsCache = parsed;
            return { ...parsed };
          }
        }
      } catch {}
      return this.getClosedPeriodsSync();
    }

    /**
     * Verifica sincronamente se um período (YYYY-MM, data ISO ou year + monthIndex) está fechado
     * @param {number|string} yearOrDateStr
     * @param {number|null} [monthIndex=null]
     * @returns {boolean}
     */
    isPeriodClosed(yearOrDateStr, monthIndex = null) {
      const key = this.getPeriodKey(yearOrDateStr, monthIndex);
      if (!key) return false;
      const map = this._closedPeriodsCache || {};
      const entry = map[key];
      return Boolean(entry === true || (entry && (entry.is_closed === true || entry.closed === true)));
    }

    /**
     * Lança erro amigável se o período estiver fechado
     * @private
     */
    _assertPeriodOpen(yearOrDateStr, actionLabel = 'fazer alterações') {
      const key = this.getPeriodKey(yearOrDateStr);
      if (key && this.isPeriodClosed(key)) {
        const label = this.formatPeriodLabel(key);
        throw new Error(
          `O período de ${label} está FECHADO. Reabra o período no Painel de Relatórios para ${actionLabel}.`
        );
      }
    }

    /**
     * Faz upsert na tabela `public.closed_periods` (onConflict: 'period_key') para fechar ou reabrir um mês.
     * Restrito ao perfil Master.
     * @param {number} year
     * @param {number} monthIndex (0-11)
     * @param {boolean} isClosed
     * @returns {Promise<Object>}
     */
    async setPeriodClosed(year, monthIndex, isClosed) {
      if (window.AuthService && window.AuthService.isLiveConfigured && !window.AuthService.isMaster()) {
        throw new Error('Acesso restrito: apenas administradores Master podem fechar ou reabrir períodos mensais.');
      }

      const key = this.getPeriodKey(year, monthIndex);
      if (!key) throw new Error('Período inválido para atualização.');

      const y = Number(year);
      const m = Number(monthIndex) + 1;
      const userId = window.AuthService?.getCurrentUser?.()?.id || null;
      const nowISO = new Date().toISOString();

      const payload = {
        period_key: key,
        year: y,
        month: m,
        is_closed: Boolean(isClosed),
        closed_by: userId,
        closed_at: nowISO
      };

      const supabase = this._getSupabase();
      let savedRow = payload;

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.closedPeriodsTable)
            .upsert([payload], { onConflict: 'period_key' })
            .select()
            .single()
        );

        if (error) {
          console.error('[StorageService] Erro ao atualizar public.closed_periods no Supabase:', error);
          throw new Error(error.message || 'Erro ao atualizar status do período no Supabase.');
        }

        if (data) savedRow = data;
      }

      const nextMap = { ...(this._closedPeriodsCache || {}) };
      if (savedRow.is_closed === true) {
        nextMap[key] = {
          period_key: key,
          year: Number(savedRow.year),
          month: Number(savedRow.month),
          is_closed: true,
          closed: true,
          closed_by: savedRow.closed_by || null,
          closed_at: savedRow.closed_at || nowISO
        };
      } else {
        delete nextMap[key];
      }
      this._closedPeriodsCache = nextMap;
      try {
        localStorage.setItem(this.closedPeriodsKey, JSON.stringify(nextMap));
      } catch {}
      return savedRow;
    }

    /**
     * Fecha um período mensal (impede alterações até ser reaberto) em `public.closed_periods`
     * @param {number} year
     * @param {number} monthIndex (0-11)
     */
    async closePeriod(year, monthIndex) {
      return this.setPeriodClosed(year, monthIndex, true);
    }

    /**
     * Reabre um período mensal previamente fechado em `public.closed_periods`
     * @param {number} year
     * @param {number} monthIndex (0-11)
     */
    async reopenPeriod(year, monthIndex) {
      return this.setPeriodClosed(year, monthIndex, false);
    }

    // =========================================================================
    // 1. GESTÃO DE USUÁRIOS (CADASTRO, EDIÇÃO E EXCLUSÃO)
    // =========================================================================

    /**
     * Retorna a lista de usuários cadastrados diretamente de `public.profiles` no Supabase
     * (mantendo fallback local apenas quando o Supabase estiver indisponível)
     * @returns {Promise<Array<Object>>}
     */
    async getUsers() {
      const supabase = this._getSupabase();
      if (supabase) {
        try {
          const { data, error } = await this._query((client) =>
            client
              .from('profiles')
              .select('*')
              .order('created_at', { ascending: false })
          );
          if (!error && Array.isArray(data)) {
            return data.map((row) => ({
              ...row,
              name: row.nome || row.name || row.email || 'Usuário',
              nome: row.nome || row.name || row.email || 'Usuário',
              status: row.ativo === false ? 'inativo' : 'ativo'
            }));
          }
        } catch (err) {
          console.warn('[StorageService] Aviso ao ler public.profiles no Supabase:', err?.message || err);
        }
      }

      try {
        const raw = localStorage.getItem(this.usersKey);
        const users = raw ? JSON.parse(raw) : [];
        return Array.isArray(users) ? users : [];
      } catch (err) {
        console.error('Erro ao ler cache local de usuários:', err);
        return [];
      }
    }

    /**
     * Salva (cria ou atualiza) um usuário
     * @param {Object} userData
     * @returns {Promise<Object>}
     */
    async saveUser(userData) {
      const users = await this.getUsers();
      let savedUser = null;
      if (userData.id) {
        const index = users.findIndex((u) => u.id === userData.id);
        if (index !== -1) {
          users[index] = { ...users[index], ...userData, updatedAt: new Date().toISOString() };
          savedUser = users[index];
        } else {
          userData.id = 'usr_' + Date.now().toString(36);
          userData.createdAt = new Date().toISOString();
          users.push(userData);
          savedUser = userData;
        }
      } else {
        userData.id = 'usr_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6);
        userData.createdAt = new Date().toISOString();
        users.push(userData);
        savedUser = userData;
      }
      localStorage.setItem(this.usersKey, JSON.stringify(users));
      return savedUser;
    }

    /**
     * Remove um usuário pelo ID
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async deleteUser(id) {
      const users = await this.getUsers();
      const filtered = users.filter((u) => u.id !== id);
      localStorage.setItem(this.usersKey, JSON.stringify(filtered));
      return true;
    }

    // =========================================================================
    // 2. GESTÃO DE FERIADOS (`public.holidays` NO SUPABASE)
    // Colunas: id uuid, holiday_date date (YYYY-MM-DD), name text, scope text
    // =========================================================================

    _mapRowToHoliday(row) {
      if (!row) return null;
      const holidayDate = this._normalizeDateValue(row.holiday_date ?? row.holidayDate ?? row.date) || '';
      const scope = String(row.scope ?? row.type ?? 'nacional').trim() || 'nacional';
      return {
        id: String(row.id),
        holiday_date: holidayDate,
        holidayDate,
        date: holidayDate,
        name: String(row.name || '').trim(),
        scope,
        type: scope
      };
    }

    _mapHolidayToRow(hol) {
      return {
        holiday_date: this._normalizeDateValue(hol.holiday_date ?? hol.holidayDate ?? hol.date),
        name: String(hol.name || '').trim(),
        scope: String(hol.scope ?? hol.type ?? 'nacional').trim() || 'nacional'
      };
    }

    _sortHolidays(list = []) {
      return [...list].sort((a, b) =>
        String(a.holidayDate || a.date || '').localeCompare(String(b.holidayDate || b.date || ''))
      );
    }

    /**
     * Busca todos os feriados diretamente de `public.holidays` no Supabase, ordenados por `holiday_date`,
     * atualizando o cache em memória usado pelo cálculo de dias úteis e vencimentos.
     * @param {number|string|null} year
     * @returns {Promise<Array<Object>>}
     */
    async getHolidays(year = null) {
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.holidaysTable)
            .select('*')
            .order('holiday_date', { ascending: true })
        );

        if (error) {
          console.error('[StorageService] Erro ao carregar feriados de public.holidays:', error);
          if (this._isMissingTableError(error)) {
            throw new Error('Tabela "holidays" não encontrada no Supabase.');
          }
          throw new Error(error.message || 'Erro ao carregar feriados do Supabase.');
        }

        const mapped = this._sortHolidays(
          (Array.isArray(data) ? data : []).map((r) => this._mapRowToHoliday(r)).filter(Boolean)
        );
        this._holidaysCache = mapped;
        try {
          localStorage.setItem(this.holidaysKey, JSON.stringify(mapped));
        } catch {}
        if (window.AppConfig?.utils?.setHolidaysCache) {
          window.AppConfig.utils.setHolidaysCache(mapped);
        } else if (window.AppConfig) {
          window.AppConfig._holidaysCache = mapped;
        }

        if (year !== null && year !== undefined && String(year) !== 'todos') {
          const yStr = String(year);
          return mapped.filter((h) => (h.holidayDate || h.date || '').startsWith(yStr));
        }
        return mapped;
      }

      let fallback = this._holidaysCache || [];
      if (fallback.length === 0) {
        try {
          const raw = localStorage.getItem(this.holidaysKey);
          const parsed = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed)) fallback = parsed;
        } catch {}
      }
      fallback = this._sortHolidays(fallback);
      if (year !== null && year !== undefined && String(year) !== 'todos') {
        const yStr = String(year);
        return fallback.filter((h) => (h.holidayDate || h.date || '').startsWith(yStr));
      }
      return fallback;
    }

    /**
     * Leitura síncrona dos feriados em memória (carregados de `public.holidays` no Supabase)
     * @returns {Array<Object>}
     */
    getHolidaysSync() {
      if (Array.isArray(this._holidaysCache)) {
        return this._holidaysCache;
      }
      return Array.isArray(window.AppConfig?._holidaysCache) ? window.AppConfig._holidaysCache : [];
    }

    /**
     * Insere ou atualiza (upsert com onConflict: 'holiday_date') um feriado em `public.holidays`
     * usando `.select().single()` e atualiza o cache em memória imediatamente sem recarregar tudo.
     * @param {Object} holiday
     * @returns {Promise<Object>}
     */
    async saveHoliday(holiday) {
      const rowPayload = this._mapHolidayToRow(holiday);
      const supabase = this._getSupabase();
      let saved = null;

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.holidaysTable)
            .upsert([rowPayload], { onConflict: 'holiday_date' })
            .select()
            .single()
        );

        if (error) {
          console.error('[StorageService] Erro ao salvar feriado em public.holidays:', error);
          throw new Error(error.message || 'Erro ao gravar feriado no Supabase.');
        }

        saved = this._mapRowToHoliday(data);
      } else {
        saved = this._mapRowToHoliday({
          ...rowPayload,
          id: holiday.id || (window.crypto?.randomUUID ? window.crypto.randomUUID() : window.AppConfig.utils.generateId())
        });
      }

      const current = Array.isArray(this._holidaysCache) ? [...this._holidaysCache] : [];
      const idx = current.findIndex(
        (h) => String(h.id) === String(saved.id) || (h.holidayDate || h.date) === saved.holidayDate
      );
      if (idx !== -1) {
        current[idx] = saved;
      } else {
        current.push(saved);
      }
      const sorted = this._sortHolidays(current);
      this._holidaysCache = sorted;
      if (window.AppConfig?.utils?.setHolidaysCache) {
        window.AppConfig.utils.setHolidaysCache(sorted);
      } else if (window.AppConfig) {
        window.AppConfig._holidaysCache = sorted;
      }
      return saved;
    }

    /**
     * Exclui um feriado pelo ID diretamente da tabela `public.holidays` no Supabase
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async deleteHoliday(id) {
      if (!id) return false;
      const supabase = this._getSupabase();

      if (supabase) {
        const { error } = await this._query((client) =>
          client
            .from(this.holidaysTable)
            .delete()
            .eq('id', id)
        );

        if (error) {
          console.error('[StorageService] Erro ao remover feriado de public.holidays:', error);
          throw new Error(error.message || 'Erro ao excluir feriado no Supabase.');
        }
      }

      const filtered = (this._holidaysCache || []).filter((h) => String(h.id) !== String(id));
      this._holidaysCache = filtered;
      if (window.AppConfig?.utils?.setHolidaysCache) {
        window.AppConfig.utils.setHolidaysCache(filtered);
      } else if (window.AppConfig) {
        window.AppConfig._holidaysCache = filtered;
      }
      return true;
    }

    /**
     * Faz upsert da lista padrão de feriados de SJC/Brasil do ano selecionado (ou todos)
     * diretamente na tabela `public.holidays` (onConflict: 'holiday_date') para todos os usuários.
     * @param {number|string|null} year
     * @returns {Promise<Array<Object>>} Todos os feriados atualizados em memória
     */
    async resetDefaultHolidays(year = null) {
      const allDefaults = (window.AppConfig.DEFAULT_HOLIDAYS || []).map((h) =>
        this._mapHolidayToRow({
          holiday_date: h.date,
          name: h.name,
          scope: h.type || 'nacional'
        })
      );

      const isSpecificYear = Boolean(year && String(year) !== 'todos');
      const yStr = isSpecificYear ? String(year) : '';
      const targetRows = isSpecificYear
        ? allDefaults.filter((r) => r.holiday_date && r.holiday_date.startsWith(yStr))
        : allDefaults;

      if (targetRows.length === 0) {
        throw new Error(`Não há feriados padrão cadastrados para o ano ${yStr || 'selecionado'}.`);
      }

      const supabase = this._getSupabase();
      let upserted = [];

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.holidaysTable)
            .upsert(targetRows, { onConflict: 'holiday_date' })
            .select()
        );

        if (error) {
          console.error('[StorageService] Erro ao restaurar feriados padrão em public.holidays:', error);
          throw new Error(error.message || 'Erro ao restaurar feriados padrão no Supabase.');
        }

        upserted = (Array.isArray(data) ? data : []).map((r) => this._mapRowToHoliday(r)).filter(Boolean);
      } else {
        upserted = targetRows.map((r, idx) =>
          this._mapRowToHoliday({
            ...r,
            id: `hol_def_${idx}_${r.holiday_date}`
          })
        );
      }

      // Mescla os registros retornados pelo upsert no cache em memória sem precisar de SELECT * completo
      const mergedMap = new Map();
      (this._holidaysCache || []).forEach((h) => {
        const key = h.holidayDate || h.date || h.id;
        if (key) mergedMap.set(key, h);
      });
      upserted.forEach((h) => {
        const key = h.holidayDate || h.date || h.id;
        if (key) mergedMap.set(key, h);
      });

      const merged = this._sortHolidays(Array.from(mergedMap.values()));
      this._holidaysCache = merged;
      if (window.AppConfig?.utils?.setHolidaysCache) {
        window.AppConfig.utils.setHolidaysCache(merged);
      } else if (window.AppConfig) {
        window.AppConfig._holidaysCache = merged;
      }

      return merged;
    }

    /**
     * Retorna os parâmetros de feriados e aviso prévio (sincronizado com `app_settings`)
     * @returns {Promise<Object>}
     */
    async getHolidayParams() {
      const defaults = {
        alertAdvanceBusinessDays: 2,
        autoProrogateNonBusinessDays: true,
        consideredTypes: ['municipal_sjc', 'estadual_sp', 'nacional', 'bancario_cartorio', 'facultativo'],
        autoShowDailyPopup: true
      };

      let localParams = defaults;
      try {
        const raw = localStorage.getItem(this.holidayParamsKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            localParams = parsed;
          }
        }
      } catch {}

      const remote = await this._getRemoteSetting('holiday_params');
      if (remote.available) {
        if (remote.value && typeof remote.value === 'object') {
          localStorage.setItem(this.holidayParamsKey, JSON.stringify(remote.value));
          window.AppConfig.HOLIDAY_PARAMS = remote.value;
          return remote.value;
        }
        try {
          await this._saveRemoteSetting('holiday_params', localParams);
        } catch {}
      }

      localStorage.setItem(this.holidayParamsKey, JSON.stringify(localParams));
      window.AppConfig.HOLIDAY_PARAMS = localParams;
      return localParams;
    }

    /**
     * Salva os parâmetros de feriados e aviso prévio (Supabase + cache local)
     * @param {Object} params
     * @returns {Promise<Object>}
     */
    async saveHolidayParams(params) {
      const clean = {
        alertAdvanceBusinessDays: Math.max(1, Math.min(10, parseInt(params.alertAdvanceBusinessDays, 10) || 2)),
        autoProrogateNonBusinessDays: params.autoProrogateNonBusinessDays !== false,
        consideredTypes: Array.isArray(params.consideredTypes) && params.consideredTypes.length > 0
          ? params.consideredTypes
          : ['municipal_sjc', 'estadual_sp', 'nacional', 'bancario_cartorio', 'facultativo'],
        autoShowDailyPopup: params.autoShowDailyPopup !== false
      };
      await this._saveRemoteSetting('holiday_params', clean);
      localStorage.setItem(this.holidayParamsKey, JSON.stringify(clean));
      window.AppConfig.HOLIDAY_PARAMS = clean;
      return clean;
    }

    /**
     * Restaura os parâmetros de feriados e aviso prévio para o padrão institucional (2 dias úteis)
     * @returns {Promise<Object>}
     */
    async resetHolidayParams() {
      const defaults = {
        alertAdvanceBusinessDays: 2,
        autoProrogateNonBusinessDays: true,
        consideredTypes: ['municipal_sjc', 'estadual_sp', 'nacional', 'bancario_cartorio', 'facultativo'],
        autoShowDailyPopup: true
      };
      await this._saveRemoteSetting('holiday_params', defaults);
      localStorage.setItem(this.holidayParamsKey, JSON.stringify(defaults));
      window.AppConfig.HOLIDAY_PARAMS = defaults;
      return defaults;
    }

    // =========================================================================
    // 3. GERENCIADOR DE DESPESAS (CATEGORIAS, ORÇAMENTO E FIXAS NO SUPABASE)
    // =========================================================================

    _mapRowToCategory(row) {
      if (!row || !row.id) return null;
      const displayName = String(row.name || row.label || row.id).trim();
      const hexColor = String(row.color || '#059669').trim();
      return {
        id: String(row.id),
        name: displayName,
        label: displayName,
        icon: row.icon || 'tag',
        color: hexColor,
        badgeClass:
          row.badge_class ||
          row.badgeClass ||
          'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800',
        isCustom: true
      };
    }

    _mapCategoryToRow(cat) {
      return {
        id: String(cat.id),
        name: String(cat.name || cat.label || cat.id).trim(),
        color: String(cat.color || '#059669').trim(),
        icon: String(cat.icon || 'tag').trim() || 'tag'
      };
    }

    _slugifyCategoryId(name) {
      const slug = String(name || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      return 'cat_' + (slug || Date.now().toString(36));
    }

    /**
     * Retorna todas as categorias de despesas ordenadas por `name` direto de `public.categories` no Supabase
     * @returns {Promise<Object>}
     */
    async getCategories() {
      let categoriesMap = null;
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.categoriesTable)
            .select('*')
            .order('name', { ascending: true })
        );

        if (!error) {
          categoriesMap = {};
          (data || []).forEach((row) => {
            const cat = this._mapRowToCategory(row);
            if (cat) categoriesMap[cat.id] = cat;
          });
        } else if (!this._isMissingTableError(error)) {
          console.warn('[StorageService] Aviso ao carregar categorias do Supabase (usando fallback local):', error.message);
        }
      }

      if (!categoriesMap) {
        try {
          const raw = localStorage.getItem(this.categoriesKey);
          if (raw !== null) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              categoriesMap = parsed;
            }
          }
        } catch {}
        if (!categoriesMap) {
          categoriesMap = window.AppConfig.CATEGORIES || {};
        }
      }

      window.AppConfig.CATEGORIES = categoriesMap;
      localStorage.setItem(this.categoriesKey, JSON.stringify(categoriesMap));
      return categoriesMap;
    }

    /**
     * Cria ou atualiza uma categoria direto em `public.categories` no Supabase (upsert id, name, color)
     * @param {Object} catData
     * @returns {Promise<Object>}
     */
    async saveCategory(catData) {
      const displayName = String(catData.name || catData.label || '').trim();
      if (!displayName) {
        throw new Error('Informe o nome da categoria.');
      }

      const catId = String(catData.id || '').trim() || this._slugifyCategoryId(displayName);
      const color = String(catData.color || '#059669').trim();
      const icon = String(catData.icon || 'tag').trim() || 'tag';
      const rowPayload = this._mapCategoryToRow({ id: catId, name: displayName, color, icon });

      const supabase = this._getSupabase();
      let savedCat = this._mapRowToCategory(rowPayload);

      if (supabase) {
        const { data, error } = await this._executeWriteWithColumnFallback(
          (payload) =>
            supabase
              .from(this.categoriesTable)
              .upsert([payload], { onConflict: 'id' })
              .select()
              .single(),
          rowPayload
        );

        if (error) {
          console.error('[StorageService] Erro ao salvar categoria no Supabase:', error);
          throw new Error(error.message || 'Erro ao gravar categoria no Supabase.');
        }

        if (data) {
          savedCat = this._mapRowToCategory({ icon, ...data });
        }
      }

      // Atualiza o mapa em memória local (ordenado por name) sem precisar de um novo SELECT *
      const merged = { ...(window.AppConfig.CATEGORIES || {}), [savedCat.id]: savedCat };
      const sortedMap = {};
      Object.values(merged)
        .sort((a, b) => String(a.name || a.label || '').localeCompare(String(b.name || b.label || ''), 'pt-BR'))
        .forEach((c) => {
          sortedMap[c.id] = c;
        });

      window.AppConfig.CATEGORIES = sortedMap;
      localStorage.setItem(this.categoriesKey, JSON.stringify(sortedMap));
      return savedCat;
    }

    /**
     * Remove uma categoria de `public.categories` no Supabase e atualiza referências vinculadas
     * @param {string} catId
     * @returns {Promise<boolean>}
     */
    async deleteCategory(catId) {
      if (!catId) return false;

      const supabase = this._getSupabase();
      if (supabase) {
        const { error } = await this._query((client) =>
          client
            .from(this.categoriesTable)
            .delete()
            .eq('id', catId)
        );

        if (error) {
          console.error('[StorageService] Erro ao excluir categoria no Supabase:', error);
          throw new Error(error.message || 'Erro ao excluir categoria no Supabase.');
        }
      }

      const categories = { ...(window.AppConfig.CATEGORIES || {}) };
      delete categories[catId];
      window.AppConfig.CATEGORIES = categories;
      localStorage.setItem(this.categoriesKey, JSON.stringify(categories));

      const remainingKeys = Object.keys(categories);
      const fallbackCat = remainingKeys.length > 0 ? remainingKeys[0] : 'geral';

      // Reatribui contas e despesas fixas vinculadas a essa categoria no Supabase
      if (supabase) {
        const nowISO = new Date().toISOString();
        const { error: catErr } = await this._query((client) =>
          client
            .from(this.billsTable)
            .update({ category: fallbackCat, updated_at: nowISO })
            .eq('category', catId)
        );
        if (catErr) {
          console.warn('[StorageService] Aviso ao reatribuir categoria em bills no Supabase:', catErr.message);
        }

        const { error: recCatErr } = await this._query((client) =>
          client
            .from(this.fixedExpensesTable)
            .update({ category_id: fallbackCat })
            .eq('category_id', catId)
        );
        if (recCatErr && !this._isMissingTableError(recCatErr)) {
          console.warn('[StorageService] Aviso ao reatribuir categoria em fixed_expenses:', recCatErr.message);
        }
      }

      const bills = this._getStoredBills();
      let billsChanged = false;
      bills.forEach((b) => {
        if (b.category === catId) {
          b.category = fallbackCat;
          billsChanged = true;
        }
      });
      if (billsChanged) {
        localStorage.setItem(this.storageKey, JSON.stringify(bills));
      }

      if (Array.isArray(this._fixedExpensesCache)) {
        this._fixedExpensesCache = this._fixedExpensesCache.map((r) =>
          (r.category === catId || r.categoryId === catId)
            ? { ...r, category: fallbackCat, categoryId: fallbackCat }
            : r
        );
      }

      // Atualiza apenas o estado em memória sem novo SELECT * no Supabase
      return true;
    }

    /**
     * Restaura as categorias padrão iniciais (Supabase + cache local)
     * @returns {Promise<Object>}
     */
    async resetDefaultCategories() {
      const defaults = {
        moradia: {
          id: 'moradia',
          label: 'Moradia / Instalações',
          icon: 'building-2',
          color: '#3b82f6',
          badgeClass: 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
        },
        tecnologia: {
          id: 'tecnologia',
          label: 'Softwares & TI',
          icon: 'cpu',
          color: '#10b981',
          badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
        },
        manutencao: {
          id: 'manutencao',
          label: 'Manutenção & Serviços',
          icon: 'wrench',
          color: '#6366f1',
          badgeClass: 'bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
        },
        alimentacao: {
          id: 'alimentacao',
          label: 'Alimentação & Copa',
          icon: 'utensils',
          color: '#f59e0b',
          badgeClass: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
        },
        suprimentos: {
          id: 'suprimentos',
          label: 'Suprimentos & Cartório',
          icon: 'file-badge',
          color: '#8b5cf6',
          badgeClass: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
        },
        telefonia: {
          id: 'telefonia',
          label: 'Telefonia & Internet',
          icon: 'phone',
          color: '#06b6d4',
          badgeClass: 'bg-cyan-100 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
        },
        servicos_pj: {
          id: 'servicos_pj',
          label: 'Honorários & Terceiros',
          icon: 'briefcase',
          color: '#ec4899',
          badgeClass: 'bg-pink-100 text-pink-700 border-pink-200 dark:bg-pink-950/60 dark:text-pink-300 dark:border-pink-800'
        },
        outros: {
          id: 'outros',
          label: 'Outras Despesas',
          icon: 'tag',
          color: '#64748b',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
        }
      };

      const supabase = this._getSupabase();
      if (supabase) {
        const rows = Object.values(defaults).map((c) => this._mapCategoryToRow(c));
        let { error } = await this._query((client) =>
          client
            .from(this.categoriesTable)
            .upsert(rows, { onConflict: 'id' })
        );
        if (error && this._extractMissingColumn(error) === 'icon') {
          const rowsNoIcon = rows.map(({ icon, ...rest }) => rest);
          const retryRes = await this._query((client) =>
            client
              .from(this.categoriesTable)
              .upsert(rowsNoIcon, { onConflict: 'id' })
          );
          error = retryRes.error;
        }
        if (error && !this._isMissingTableError(error)) {
          throw new Error(error.message || 'Erro ao restaurar categorias no Supabase.');
        }
      }

      localStorage.setItem(this.categoriesKey, JSON.stringify(defaults));
      window.AppConfig.CATEGORIES = defaults;
      return defaults;
    }

    /**
     * Retorna configurações orçamentárias do cartório (sincronizado com `app_settings`)
     * @returns {Promise<Object>}
     */
    async getBudgetSettings() {
      const localFallback = (() => {
        try {
          const raw = localStorage.getItem(this.budgetKey);
          return raw ? JSON.parse(raw) : { monthlyBudget: 8000.00, alertThreshold: 80, notes: '' };
        } catch {
          return { monthlyBudget: 8000.00, alertThreshold: 80, notes: '' };
        }
      })();

      const remote = await this._getRemoteSetting('budget_settings');
      if (remote.available) {
        if (remote.value && typeof remote.value === 'object') {
          localStorage.setItem(this.budgetKey, JSON.stringify(remote.value));
          return remote.value;
        }
        try {
          await this._saveRemoteSetting('budget_settings', localFallback);
        } catch {}
      }

      return localFallback;
    }

    /**
     * Salva as configurações orçamentárias (Supabase + espelho local)
     * @param {Object} settings
     * @returns {Promise<Object>}
     */
    async saveBudgetSettings(settings) {
      await this._saveRemoteSetting('budget_settings', settings);
      localStorage.setItem(this.budgetKey, JSON.stringify(settings));
      return settings;
    }

    // =========================================================================
    // GERENCIADOR DE DESPESAS FIXAS (public.fixed_expenses no Supabase)
    // Colunas: id uuid, description text, location text, category_id text,
    //          due_day integer, base_amount numeric
    // =========================================================================

    _mapRowToFixedExpense(row) {
      if (!row || !row.id) return null;
      const categoryId = String(row.category_id ?? row.category ?? 'outros').trim() || 'outros';
      const baseAmount = Number(row.base_amount ?? row.baseAmount ?? row.amount) || 0;
      const dueDay = Math.min(31, Math.max(1, parseInt(row.due_day ?? row.dueDay, 10) || 1));
      const rawLoc = row.location === 'CG' ? 'LD' : (row.location || 'LD');
      const location = ['LD', 'REC', 'SE'].includes(rawLoc) ? rawLoc : 'LD';

      return {
        id: String(row.id),
        description: String(row.description || '').trim(),
        location,
        categoryId,
        category: categoryId,
        dueDay,
        baseAmount,
        amount: baseAmount,
        paymentMethod: row.payment_method ?? row.paymentMethod ?? 'boleto',
        notes: String(row.notes || '').trim()
      };
    }

    _mapFixedExpenseToRow(item) {
      const rawLoc = item.location === 'CG' ? 'LD' : (item.location || 'LD');
      const location = ['LD', 'REC', 'SE'].includes(rawLoc) ? rawLoc : 'LD';
      const categoryId = String(item.categoryId ?? item.category_id ?? item.category ?? 'outros').trim() || 'outros';
      const dueDay = Math.min(31, Math.max(1, parseInt(item.dueDay ?? item.due_day, 10) || 1));
      const baseAmount = Number(item.baseAmount ?? item.base_amount ?? item.amount) || 0;
      const paymentMethod = String(item.paymentMethod ?? item.payment_method ?? 'boleto').trim() || 'boleto';
      const notes = String(item.notes ?? '').trim();

      return {
        description: String(item.description || '').trim(),
        location,
        category_id: categoryId,
        due_day: dueDay,
        base_amount: baseAmount,
        payment_method: paymentMethod,
        notes
      };
    }

    _sortFixedExpenses(items = []) {
      return [...items].sort((a, b) => {
        const dayDiff = (Number(a.dueDay) || 0) - (Number(b.dueDay) || 0);
        if (dayDiff !== 0) return dayDiff;
        return String(a.description || '').localeCompare(String(b.description || ''), 'pt-BR');
      });
    }

    /**
     * Busca todas as despesas fixas diretamente da tabela `public.fixed_expenses` no Supabase,
     * ordenadas por `due_day` e `description`.
     * @returns {Promise<Array<Object>>}
     */
    async getFixedExpenses() {
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client
            .from(this.fixedExpensesTable)
            .select('*')
            .order('due_day', { ascending: true })
            .order('description', { ascending: true })
        );

        if (error) {
          console.error('[StorageService] Erro ao consultar tabela fixed_expenses no Supabase:', error);
          if (this._isMissingTableError(error)) {
            throw new Error('Tabela "fixed_expenses" não encontrada no Supabase.');
          }
          throw new Error(error.message || 'Erro ao carregar despesas fixas do Supabase.');
        }

        const mapped = this._sortFixedExpenses(
          (Array.isArray(data) ? data : []).map((row) => this._mapRowToFixedExpense(row)).filter(Boolean)
        );
        this._fixedExpensesCache = mapped;
        try {
          localStorage.setItem(this.recurringKey, JSON.stringify(mapped));
        } catch {}
        return mapped;
      }

      let fallback = this._fixedExpensesCache || [];
      if (fallback.length === 0) {
        try {
          const raw = localStorage.getItem(this.recurringKey);
          const parsed = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed)) fallback = parsed;
        } catch {}
      }
      return this._sortFixedExpenses(fallback);
    }

    /**
     * Alias de compatibilidade para `getFixedExpenses()`
     */
    async getRecurringBills() {
      return this.getFixedExpenses();
    }

    /**
     * Salva (insere ou atualiza) uma despesa fixa diretamente em `public.fixed_expenses`
     * usando `.select().single()` para retornar o registro salvo sem recarregar toda a tabela.
     * @param {Object} fixedData
     * @returns {Promise<Object>}
     */
    async saveFixedExpense(fixedData) {
      const rowPayload = this._mapFixedExpenseToRow(fixedData);
      const existingId = fixedData && fixedData.id ? String(fixedData.id).trim() : '';
      const supabase = this._getSupabase();

      if (supabase) {
        let result;
        if (existingId) {
          result = await this._executeWriteWithColumnFallback(
            (payload) =>
              supabase
                .from(this.fixedExpensesTable)
                .update(payload)
                .eq('id', existingId)
                .select()
                .single(),
            rowPayload
          );
        } else {
          result = await this._executeWriteWithColumnFallback(
            (payload) =>
              supabase
                .from(this.fixedExpensesTable)
                .insert([payload])
                .select()
                .single(),
            rowPayload
          );
        }

        const { data, error } = result;
        if (error) {
          console.error('[StorageService] Erro ao salvar despesa fixa em fixed_expenses:', error);
          throw new Error(error.message || 'Erro ao gravar despesa fixa no Supabase.');
        }

        const saved = this._mapRowToFixedExpense({
          payment_method: rowPayload.payment_method,
          notes: rowPayload.notes,
          ...data
        });
        const list = Array.isArray(this._fixedExpensesCache) ? [...this._fixedExpensesCache] : [];
        const idx = list.findIndex((i) => String(i.id) === String(saved.id));
        if (idx !== -1) list[idx] = saved;
        else list.push(saved);
        this._fixedExpensesCache = this._sortFixedExpenses(list);
        try {
          localStorage.setItem(this.recurringKey, JSON.stringify(this._fixedExpensesCache));
        } catch {}
        return saved;
      }

      // Fallback apenas caso o cliente Supabase não esteja carregado
      const fallbackSaved = this._mapRowToFixedExpense({
        ...rowPayload,
        id: existingId || (window.crypto?.randomUUID ? window.crypto.randomUUID() : window.AppConfig.utils.generateId())
      });
      const list = Array.isArray(this._fixedExpensesCache) ? [...this._fixedExpensesCache] : [];
      const idx = list.findIndex((i) => String(i.id) === String(fallbackSaved.id));
      if (idx !== -1) list[idx] = fallbackSaved;
      else list.push(fallbackSaved);
      this._fixedExpensesCache = this._sortFixedExpenses(list);
      return fallbackSaved;
    }

    /**
     * Alias de compatibilidade para `saveFixedExpense()`
     */
    async saveRecurringBill(recurringData) {
      return this.saveFixedExpense(recurringData);
    }

    /**
     * Exclui uma despesa fixa diretamente da tabela `public.fixed_expenses` no Supabase
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async deleteFixedExpense(id) {
      if (!id) return false;
      const supabase = this._getSupabase();

      if (supabase) {
        const { error } = await this._query((client) =>
          client
            .from(this.fixedExpensesTable)
            .delete()
            .eq('id', id)
        );

        if (error) {
          console.error('[StorageService] Erro ao remover despesa fixa em fixed_expenses:', error);
          throw new Error(error.message || 'Erro ao excluir despesa fixa no Supabase.');
        }
      }

      this._fixedExpensesCache = (this._fixedExpensesCache || []).filter(
        (i) => String(i.id) !== String(id)
      );
      return true;
    }

    /**
     * Alias de compatibilidade para `deleteFixedExpense()`
     */
    async deleteRecurringBill(id) {
      return this.deleteFixedExpense(id);
    }

    // =========================================================================
    // PORTAL EXTRAJUDICIAL (TJSP) — PERSISTÊNCIA EM SUPABASE (`app_settings`)
    // =========================================================================

    _readLocalPortalExpenses() {
      if (Array.isArray(this._portalExpensesCache)) {
        return this._portalExpensesCache;
      }
      try {
        const raw = localStorage.getItem(this.portalExpensesKey);
        const parsed = raw ? JSON.parse(raw) : [];
        this._portalExpensesCache = Array.isArray(parsed) ? parsed : [];
      } catch {
        this._portalExpensesCache = [];
      }
      return this._portalExpensesCache;
    }

    async getPortalExpenses() {
      const localFallback = this._readLocalPortalExpenses();
      const remote = await this._getRemoteSetting('portal_extrajudicial_expenses');

      if (remote.available) {
        if (Array.isArray(remote.value)) {
          this._portalExpensesCache = remote.value;
          try {
            localStorage.setItem(this.portalExpensesKey, JSON.stringify(remote.value));
          } catch {}
          return remote.value;
        }
        if (localFallback.length > 0) {
          try {
            await this._saveRemoteSetting('portal_extrajudicial_expenses', localFallback);
          } catch {}
        }
      }

      return localFallback;
    }

    async _persistPortalExpenses(list) {
      const safeList = Array.isArray(list) ? list : [];
      this._portalExpensesCache = safeList;
      try {
        localStorage.setItem(this.portalExpensesKey, JSON.stringify(safeList));
      } catch {}
      await this._saveRemoteSetting('portal_extrajudicial_expenses', safeList);
      return safeList;
    }

    async savePortalExpense(entryData) {
      const list = [...(await this.getPortalExpenses())];
      const nowISO = new Date().toISOString();
      const existingId = entryData && entryData.id ? String(entryData.id).trim() : '';
      const expenseDate = this._normalizeDateValue(entryData.expenseDate) || window.AppConfig.utils.toISODateString();
      const competence = entryData.competence || this.getPeriodKey(expenseDate) || this.getPeriodKey(new Date().getFullYear(), new Date().getMonth());

      const normalized = {
        id: existingId || ('ptjsp_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6)),
        competence,
        expenseDate,
        description: String(entryData.description || '').trim(),
        supplier: String(entryData.supplier || '').trim(),
        rubricaId: String(entryData.rubricaId || '2.05').trim(),
        amount: Number(entryData.amount) || 0,
        invoiceNumber: String(entryData.invoiceNumber || '').trim(),
        documentType: String(entryData.documentType || 'NF-e').trim(),
        portalStatus: ['pendente', 'lancado', 'conferido'].includes(entryData.portalStatus) ? entryData.portalStatus : 'pendente',
        launchedAt: entryData.launchedAt || ((entryData.portalStatus === 'lancado' || entryData.portalStatus === 'conferido') ? window.AppConfig.utils.toISODateString() : null),
        protocolNumber: String(entryData.protocolNumber || '').trim(),
        sourceBillId: entryData.sourceBillId ? String(entryData.sourceBillId) : null,
        location: entryData.location || 'LD',
        notes: String(entryData.notes || '').trim(),
        createdAt: entryData.createdAt || nowISO,
        updatedAt: nowISO
      };

      const idx = list.findIndex((i) => String(i.id) === String(normalized.id));
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...normalized, createdAt: list[idx].createdAt || nowISO };
      } else {
        list.unshift(normalized);
      }

      await this._persistPortalExpenses(list);
      return normalized;
    }

    async updatePortalExpense(id, patch = {}) {
      const list = [...(await this.getPortalExpenses())];
      const idx = list.findIndex((i) => String(i.id) === String(id));
      if (idx === -1) {
        throw new Error('Lançamento do Portal Extrajudicial não encontrado.');
      }
      const next = {
        ...list[idx],
        ...patch,
        updatedAt: new Date().toISOString()
      };
      if (patch.portalStatus === 'lancado' || patch.portalStatus === 'conferido') {
        if (!next.launchedAt) next.launchedAt = window.AppConfig.utils.toISODateString();
      } else if (patch.portalStatus === 'pendente') {
        next.launchedAt = null;
      }
      list[idx] = next;
      await this._persistPortalExpenses(list);
      return next;
    }

    async deletePortalExpense(id) {
      const list = [...(await this.getPortalExpenses())];
      const remaining = list.filter((i) => String(i.id) !== String(id));
      await this._persistPortalExpenses(remaining);
      return true;
    }

    async bulkAddPortalExpenses(newItems = []) {
      const list = [...(await this.getPortalExpenses())];
      const nowISO = new Date().toISOString();
      const added = [];

      newItems.forEach((entryData, idx) => {
        const expenseDate = this._normalizeDateValue(entryData.expenseDate) || window.AppConfig.utils.toISODateString();
        const competence = entryData.competence || this.getPeriodKey(expenseDate);
        const normalized = {
          id: 'ptjsp_' + Date.now().toString(36) + '_' + idx + '_' + Math.random().toString(36).substring(2, 5),
          competence,
          expenseDate,
          description: String(entryData.description || '').trim(),
          supplier: String(entryData.supplier || '').trim(),
          rubricaId: String(entryData.rubricaId || '2.05').trim(),
          amount: Number(entryData.amount) || 0,
          invoiceNumber: String(entryData.invoiceNumber || '').trim(),
          documentType: String(entryData.documentType || 'NF-e').trim(),
          portalStatus: 'pendente',
          launchedAt: null,
          protocolNumber: '',
          sourceBillId: entryData.sourceBillId ? String(entryData.sourceBillId) : null,
          location: entryData.location || 'LD',
          notes: String(entryData.notes || '').trim(),
          createdAt: nowISO,
          updatedAt: nowISO
        };
        list.unshift(normalized);
        added.push(normalized);
      });

      if (added.length > 0) {
        await this._persistPortalExpenses(list);
      }
      return { added, all: list };
    }

    /**
     * Sincroniza automaticamente uma conta cadastrada/editada com o módulo Portal Extrajudicial (TJSP)
     * quando uma rubrica TJSP (`portalRubrica`) for selecionada no formulário de despesa
     * @param {Object} bill
     * @returns {Promise<{ action: 'upserted'|'removed'|'noop', entry: Object|null, all: Array<Object> }>}
     */
    async syncBillToPortalExtrajudicial(bill) {
      if (!bill || !bill.id) {
        return { action: 'noop', entry: null, all: await this.getPortalExpenses() };
      }

      const list = [...(await this.getPortalExpenses())];
      const rubricaId = String(bill.portalRubrica || '').trim();
      const idx = list.findIndex((i) => i.sourceBillId && String(i.sourceBillId) === String(bill.id));

      if (!rubricaId) {
        // Se o usuário removeu a rubrica e o lançamento ainda estava pendente, remove do controle do Portal
        if (idx !== -1 && (list[idx].portalStatus || 'pendente') === 'pendente') {
          list.splice(idx, 1);
          await this._persistPortalExpenses(list);
          return { action: 'removed', entry: null, all: list };
        }
        return { action: 'noop', entry: null, all: list };
      }

      const nowISO = new Date().toISOString();
      const expenseDate = this._normalizeDateValue(bill.paymentDate || bill.dueDate) || window.AppConfig.utils.toISODateString();
      const competence = this.getPeriodKey(bill.dueDate || expenseDate) || this.getPeriodKey(new Date().getFullYear(), new Date().getMonth());
      const invoiceNumber = String(bill.invoiceNumber || bill.documentNumber || '').trim();
      const documentType = bill.invoiceNumber ? 'NF-e' : (bill.documentNumber ? 'Fatura' : 'NF-e');

      let savedEntry;
      if (idx !== -1) {
        savedEntry = {
          ...list[idx],
          competence,
          expenseDate,
          description: String(bill.description || '').trim(),
          rubricaId,
          amount: Number(bill.amount) || 0,
          invoiceNumber,
          documentType: list[idx].documentType || documentType,
          location: bill.location === 'CG' ? 'LD' : (bill.location || 'LD'),
          notes: String(bill.notes || '').trim(),
          updatedAt: nowISO
        };
        list[idx] = savedEntry;
      } else {
        savedEntry = {
          id: 'ptjsp_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6),
          competence,
          expenseDate,
          description: String(bill.description || '').trim(),
          supplier: '',
          rubricaId,
          amount: Number(bill.amount) || 0,
          invoiceNumber,
          documentType,
          portalStatus: 'pendente',
          launchedAt: null,
          protocolNumber: '',
          sourceBillId: String(bill.id),
          location: bill.location === 'CG' ? 'LD' : (bill.location || 'LD'),
          notes: String(bill.notes || '').trim(),
          createdAt: nowISO,
          updatedAt: nowISO
        };
        list.unshift(savedEntry);
      }

      await this._persistPortalExpenses(list);
      return { action: 'upserted', entry: savedEntry, all: list };
    }

    /**
     * Sincroniza automaticamente a conta criada/editada na tabela dedicada `public.portal_extrajudicial_entries`
     * - Com rubrica selecionada: faz upsert por `bill_id`
     * - Sem rubrica selecionada: remove o registro correspondente em `portal_extrajudicial_entries`
     * @private
     */
    async _syncBillToPortalTable(bill) {
      const supabase = this._getSupabase();
      if (!supabase || !bill || !bill.id) return;

      const rubricaId = String(bill.portalRubrica || '').trim();
      try {
        if (!rubricaId) {
          const { error } = await this._query((client) =>
            client.from(this.portalEntriesTable).delete().eq('bill_id', bill.id)
          );
          if (error && !this._isMissingTableError(error)) {
            console.warn('[StorageService] Aviso ao remover vínculo do Portal Extrajudicial:', error.message);
          }
          return;
        }

        const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
        const rMeta = rubricas.find((r) => r.id === rubricaId);
        const groupId = rMeta?.group || (rubricaId.startsWith('1.') ? 'trabalhistas' : 'outras');
        const rubricaLabel = rMeta?.label || `${rubricaId} - Conta Portal TJSP`;
        const dueDate = this._normalizeDateValue(bill.dueDate);
        const paymentDate = bill.status === 'pago' ? this._normalizeDateValue(bill.paymentDate) : null;
        const now = new Date();
        const competence = this.getPeriodKey(dueDate) || this.getPeriodKey(now.getFullYear(), now.getMonth());
        const userId = window.AuthService?.getCurrentUser?.()?.id || null;

        const payload = {
          bill_id: bill.id,
          competence,
          rubrica_id: rubricaId,
          rubrica_label: rubricaLabel,
          group_id: groupId,
          description: String(bill.description || '').trim(),
          location: bill.location === 'CG' ? 'LD' : (bill.location || 'LD'),
          amount: Number(bill.amount) || 0,
          due_date: dueDate,
          payment_date: paymentDate,
          status: bill.status || 'pendente',
          invoice_number: String(bill.invoiceNumber || '').trim(),
          document_number: String(bill.documentNumber || '').trim(),
          notes: String(bill.notes || '').trim(),
          updated_by: userId,
          updated_at: new Date().toISOString()
        };

        const { error } = await this._query((client) =>
          client
            .from(this.portalEntriesTable)
            .upsert(payload, { onConflict: 'bill_id' })
            .select()
            .single()
        );

        if (error && !this._isMissingTableError(error)) {
          console.warn('[StorageService] Aviso ao sincronizar portal_extrajudicial_entries:', error.message);
        }
      } catch (err) {
        console.warn('[StorageService] Aviso ao sincronizar portal_extrajudicial_entries:', err?.message || err);
      }
    }

    /**
     * Remove o lançamento correspondente da tabela dedicada `public.portal_extrajudicial_entries` ao excluir a conta
     * @private
     */
    async _deleteBillFromPortalTable(billId) {
      const supabase = this._getSupabase();
      if (!supabase || !billId) return;
      try {
        const { error } = await this._query((client) =>
          client.from(this.portalEntriesTable).delete().eq('bill_id', billId)
        );
        if (error && !this._isMissingTableError(error)) {
          console.warn('[StorageService] Aviso ao excluir de portal_extrajudicial_entries:', error.message);
        }
      } catch (err) {
        console.warn('[StorageService] Aviso ao excluir de portal_extrajudicial_entries:', err?.message || err);
      }
    }

    _readLocalPortalMeta() {
      if (this._portalMetaCache && typeof this._portalMetaCache === 'object') {
        return this._portalMetaCache;
      }
      try {
        const raw = localStorage.getItem(this.portalMetaKey);
        const parsed = raw ? JSON.parse(raw) : {};
        this._portalMetaCache = parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        this._portalMetaCache = {};
      }
      return this._portalMetaCache;
    }

    _mapChecklistRowToMeta(row) {
      if (!row || !row.period_key) return null;
      return {
        chkLivroDiario: Boolean(row.chk_livro_diario),
        chkComprovantes: Boolean(row.chk_comprovantes),
        chkRubricas: Boolean(row.chk_rubricas),
        chkTransmitido: Boolean(row.chk_transmitido),
        protocolNumber: String(row.protocol_number || '').trim(),
        sentDate: this._normalizeDateValue(row.sent_date) || '',
        updatedAt: row.updated_at || new Date().toISOString()
      };
    }

    async getPortalMeta() {
      const localFallback = this._readLocalPortalMeta();
      const supabase = this._getSupabase();

      if (supabase) {
        const { data, error } = await this._query((client) =>
          client.from(this.portalChecklistsTable).select('*').order('period_key', { ascending: false })
        );

        if (!error && Array.isArray(data)) {
          const map = {};
          data.forEach((row) => {
            const mapped = this._mapChecklistRowToMeta(row);
            if (mapped) map[row.period_key] = mapped;
          });
          this._portalMetaCache = map;
          try {
            localStorage.setItem(this.portalMetaKey, JSON.stringify(map));
          } catch {}
          return map;
        }

        if (error && !this._isMissingTableError(error)) {
          console.warn('[StorageService] Aviso ao ler portal_extrajudicial_checklists:', error.message);
        }
      }

      // Fallback legado em app_settings caso a tabela dedicada ainda não tenha sido criada no Supabase
      const remote = await this._getRemoteSetting('portal_extrajudicial_meta');
      if (remote.available && remote.value && typeof remote.value === 'object') {
        this._portalMetaCache = remote.value;
        try {
          localStorage.setItem(this.portalMetaKey, JSON.stringify(remote.value));
        } catch {}
        return remote.value;
      }
      return localFallback;
    }

    async savePortalPeriodMeta(periodKey, periodMeta) {
      const parts = String(periodKey || '').split('-');
      const year = parseInt(parts[0], 10) || new Date().getFullYear();
      const month = parseInt(parts[1], 10) || (new Date().getMonth() + 1);
      const userId = window.AuthService?.getCurrentUser?.()?.id || null;
      const nowISO = new Date().toISOString();

      const normalized = {
        chkLivroDiario: Boolean(periodMeta?.chkLivroDiario),
        chkComprovantes: Boolean(periodMeta?.chkComprovantes),
        chkRubricas: Boolean(periodMeta?.chkRubricas),
        chkTransmitido: Boolean(periodMeta?.chkTransmitido),
        protocolNumber: String(periodMeta?.protocolNumber || '').trim(),
        sentDate: this._normalizeDateValue(periodMeta?.sentDate) || '',
        updatedAt: nowISO
      };

      const supabase = this._getSupabase();
      let savedToDedicatedTable = false;

      if (supabase) {
        const rowPayload = {
          period_key: periodKey,
          year,
          month,
          chk_livro_diario: normalized.chkLivroDiario,
          chk_comprovantes: normalized.chkComprovantes,
          chk_rubricas: normalized.chkRubricas,
          chk_transmitido: normalized.chkTransmitido,
          protocol_number: normalized.protocolNumber,
          sent_date: normalized.sentDate || null,
          updated_by: userId,
          updated_at: nowISO
        };

        const { data, error } = await this._query((client) =>
          client
            .from(this.portalChecklistsTable)
            .upsert(rowPayload, { onConflict: 'period_key' })
            .select()
            .single()
        );

        if (!error && data) {
          savedToDedicatedTable = true;
          Object.assign(normalized, this._mapChecklistRowToMeta(data));
        } else if (error && !this._isMissingTableError(error)) {
          throw new Error(error.message || 'Erro ao salvar conferência do Portal Extrajudicial no Supabase.');
        }
      }

      const allMeta = { ...this._readLocalPortalMeta(), [periodKey]: normalized };
      this._portalMetaCache = allMeta;
      try {
        localStorage.setItem(this.portalMetaKey, JSON.stringify(allMeta));
      } catch {}

      if (!savedToDedicatedTable) {
        await this._saveRemoteSetting('portal_extrajudicial_meta', allMeta);
      }
      return normalized;
    }

    /**
     * Inscreve o aplicativo no Supabase Realtime para sincronizar alterações feitas
     * por outros usuários ou em outras abas automaticamente
     * @param {Function} onTableChange callback(tableName, payload)
     */
    subscribeRealtime(onTableChange) {
      const supabase = this._getSupabase();
      if (!supabase || typeof supabase.channel !== 'function') return;

      this.unsubscribeRealtime();

      const watchedTables = [
        'bills',
        'profiles',
        'categories',
        'holidays',
        'fixed_expenses',
        'closed_periods',
        'portal_extrajudicial_entries',
        'portal_extrajudicial_checklists',
        'app_settings'
      ];
      let channel = supabase.channel('contadiaria-db-sync');

      watchedTables.forEach((table) => {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          (payload) => {
            if (typeof onTableChange === 'function') {
              onTableChange(table, payload);
            }
          }
        );
      });

      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          this._realtimeRetryCount = 0;
          console.log('[StorageService] Sincronização em tempo real ativa com o Supabase.');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[StorageService] Realtime desconectado (${status}). Tentando reconectar...`);
          this._scheduleRealtimeReconnect(onTableChange);
        }
      });

      this._realtimeChannel = channel;
      this._realtimeCallback = onTableChange;
    }

    /**
     * Reagenda reconexão automática do canal Realtime em caso de queda temporária de rede
     * @private
     */
    _scheduleRealtimeReconnect(onTableChange) {
      if (this._realtimeRetryTimer) clearTimeout(this._realtimeRetryTimer);
      const attempt = (this._realtimeRetryCount || 0) + 1;
      if (attempt > 5) return;
      this._realtimeRetryCount = attempt;
      const delayMs = Math.min(30000, attempt * 4000);
      this._realtimeRetryTimer = setTimeout(() => {
        if (window.AuthService && !window.AuthService.isAuthenticated()) return;
        this.subscribeRealtime(onTableChange || this._realtimeCallback);
      }, delayMs);
    }

    /**
     * Encerra assinatura Realtime (usado no logout)
     */
    unsubscribeRealtime() {
      if (this._realtimeRetryTimer) {
        clearTimeout(this._realtimeRetryTimer);
        this._realtimeRetryTimer = null;
      }
      this._realtimeRetryCount = 0;
      const supabase = this._getSupabase();
      if (this._realtimeChannel && supabase && typeof supabase.removeChannel === 'function') {
        try {
          supabase.removeChannel(this._realtimeChannel);
        } catch {}
      }
      this._realtimeChannel = null;
    }

    /**
     * Lança uma despesa fixa de `public.fixed_expenses` como conta na tabela `bills` no mês especificado
     * @param {string} recurringId
     * @param {number} year
     * @param {number} monthIndex (0 a 11)
     * @param {Array<Object>|null} [sourceList=null]
     * @returns {Promise<Object>}
     */
    async launchRecurringBillToMonth(recurringId, year, monthIndex, sourceList = null) {
      this._assertPeriodOpen(this.getPeriodKey(year, monthIndex), 'lançar despesas fixas');
      const items = Array.isArray(sourceList) && sourceList.length > 0
        ? sourceList
        : (this._fixedExpensesCache?.length > 0 ? this._fixedExpensesCache : await this.getFixedExpenses());
      const rec = items.find((i) => String(i.id) === String(recurringId));
      if (!rec) {
        throw new Error('Despesa fixa não encontrada no repositório.');
      }

      const pad = (n) => String(n).padStart(2, '0');
      const maxDaysInMonth = new Date(year, monthIndex + 1, 0).getDate();
      const actualDay = Math.min(Number(rec.dueDay) || 1, maxDaysInMonth);
      const dueDate = `${year}-${pad(monthIndex + 1)}-${pad(actualDay)}`;

      const newBill = await this.create({
        description: rec.description,
        amount: Number(rec.baseAmount ?? rec.amount) || 0,
        dueDate,
        dueDay: actualDay,
        location: rec.location || 'LD',
        category: rec.categoryId || rec.category || 'outros',
        paymentMethod: rec.paymentMethod || 'boleto',
        expenseType: 'fixa',
        status: 'pendente',
        notes: rec.notes || ''
      });

      return newBill;
    }

    /**
     * Lança as despesas fixas selecionadas de `public.fixed_expenses` na tabela `bills` no mês especificado
     * (sem duplicar já existentes no mês)
     * @param {Array<string>} selectedIds
     * @param {number} year
     * @param {number} monthIndex (0 a 11)
     * @param {Array<Object>|null} [sourceList=null]
     * @param {Array<Object>|null} [existingBills=null]
     * @returns {Promise<{ created: Array<Object>, skipped: Array<Object> }>}
     */
    async launchSelectedRecurringToMonth(selectedIds, year, monthIndex, sourceList = null, existingBills = null) {
      this._assertPeriodOpen(this.getPeriodKey(year, monthIndex), 'lançar despesas fixas');
      const items = Array.isArray(sourceList) && sourceList.length > 0
        ? sourceList
        : await this.getFixedExpenses();
      const targetItems = Array.isArray(selectedIds) && selectedIds.length > 0
        ? items.filter((i) => selectedIds.map(String).includes(String(i.id)))
        : items;
      const stored = Array.isArray(existingBills) ? existingBills : await this.getAll();
      const pad = (n) => String(n).padStart(2, '0');
      const monthPrefix = `${year}-${pad(monthIndex + 1)}`;
      const currentMonthBills = stored.filter((b) => b.dueDate && b.dueDate.startsWith(monthPrefix));

      const created = [];
      const skipped = [];

      for (const rec of targetItems) {
        const exists = currentMonthBills.some((b) =>
          b.description.trim().toLowerCase() === rec.description.trim().toLowerCase()
        );

        if (exists) {
          skipped.push(rec);
        } else {
          const maxDaysInMonth = new Date(year, monthIndex + 1, 0).getDate();
          const actualDay = Math.min(Number(rec.dueDay) || 1, maxDaysInMonth);
          const dueDate = `${year}-${pad(monthIndex + 1)}-${pad(actualDay)}`;

          const b = await this.create({
            description: rec.description,
            amount: Number(rec.baseAmount ?? rec.amount) || 0,
            dueDate,
            dueDay: actualDay,
            location: rec.location || 'LD',
            category: rec.categoryId || rec.category || 'outros',
            paymentMethod: rec.paymentMethod || 'boleto',
            expenseType: 'fixa',
            status: 'pendente',
            notes: rec.notes || ''
          });
          created.push(b);
          currentMonthBills.push(b);
        }
      }

      return { created, skipped };
    }

    /**
     * Lança todas as despesas fixas de `public.fixed_expenses` na tabela `bills` no mês especificado
     * (sem duplicar já existentes no mês)
     * @param {number} year
     * @param {number} monthIndex (0 a 11)
     * @param {Array<Object>|null} [sourceList=null]
     * @param {Array<Object>|null} [existingBills=null]
     * @returns {Promise<{ created: Array<Object>, skipped: Array<Object> }>}
     */
    async launchAllRecurringToMonth(year, monthIndex, sourceList = null, existingBills = null) {
      return this.launchSelectedRecurringToMonth([], year, monthIndex, sourceList, existingBills);
    }
  }

  window.StorageService = new StorageService();
})(window);
