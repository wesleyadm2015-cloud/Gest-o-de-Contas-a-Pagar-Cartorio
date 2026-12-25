/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário
 * Camada de Regras de Negócio e Serviços de Contas (BillService)
 */

(function (window) {
  'use strict';

  class BillService {
    /**
     * Retorna a data de hoje normalizada (meia-noite)
     * @returns {Date}
     */
    getTodayNormalized() {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      return today;
    }

    /**
     * Atualiza ou insere uma conta no array em memória sem precisar recarregar toda a tabela do banco
     * @param {Array<Object>} bills
     * @param {Object} savedBill
     * @returns {Array<Object>}
     */
    upsertBillInList(bills = [], savedBill) {
      if (!savedBill || !savedBill.id) return Array.isArray(bills) ? [...bills] : [];
      const list = Array.isArray(bills) ? [...bills] : [];
      const idx = list.findIndex((b) => String(b.id) === String(savedBill.id));
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...savedBill };
      } else {
        list.unshift(savedBill);
      }
      return list;
    }

    /**
     * Remove uma conta do array em memória pelo ID (para atualização otimista)
     * @param {Array<Object>} bills
     * @param {string} id
     * @returns {Array<Object>}
     */
    removeBillFromList(bills = [], id) {
      if (!id) return Array.isArray(bills) ? [...bills] : [];
      return (Array.isArray(bills) ? bills : []).filter((b) => String(b.id) !== String(id));
    }

    /**
     * Insere ou atualiza uma despesa fixa (`public.fixed_expenses`) no array em memória
     * mantendo a ordenação por `dueDay` e `description`, sem precisar recarregar toda a tabela
     * @param {Array<Object>} list
     * @param {Object} savedItem
     * @returns {Array<Object>}
     */
    upsertFixedExpenseInList(list = [], savedItem) {
      const cloned = Array.isArray(list) ? [...list] : [];
      if (!savedItem || !savedItem.id) return cloned;
      const idx = cloned.findIndex((item) => String(item.id) === String(savedItem.id));
      if (idx !== -1) {
        cloned[idx] = { ...cloned[idx], ...savedItem };
      } else {
        cloned.push(savedItem);
      }
      return cloned.sort((a, b) => {
        const dayDiff = (Number(a.dueDay ?? a.due_day) || 0) - (Number(b.dueDay ?? b.due_day) || 0);
        if (dayDiff !== 0) return dayDiff;
        return String(a.description || '').localeCompare(String(b.description || ''), 'pt-BR');
      });
    }

    /**
     * Remove uma despesa fixa do array em memória pelo ID (para atualização otimista)
     * @param {Array<Object>} list
     * @param {string} id
     * @returns {Array<Object>}
     */
    removeFixedExpenseFromList(list = [], id) {
      if (!id) return Array.isArray(list) ? [...list] : [];
      return (Array.isArray(list) ? list : []).filter((item) => String(item.id) !== String(id));
    }

    /**
     * Calcula o total mensal comprometido e a contagem das despesas fixas
     * @param {Array<Object>} list
     * @returns {{ totalMonthly: number, count: number }}
     */
    calculateFixedExpensesSummary(list = []) {
      const safeList = Array.isArray(list) ? list : [];
      const totalMonthly = safeList.reduce((sum, item) => sum + (Number(item.baseAmount ?? item.amount) || 0), 0);
      return {
        totalMonthly,
        count: safeList.length
      };
    }

    /**
     * Insere ou atualiza um feriado (`public.holidays`) no array em memória
     * mantendo ordenação crescente por `holiday_date`, sem precisar recarregar toda a tabela.
     * @param {Array<Object>} holidays
     * @param {Object} savedHoliday
     * @returns {Array<Object>}
     */
    upsertHolidayInList(holidays = [], savedHoliday) {
      const cloned = Array.isArray(holidays) ? [...holidays] : [];
      if (!savedHoliday) return cloned;
      const savedDate = String(savedHoliday.holidayDate || savedHoliday.holiday_date || savedHoliday.date || '').trim();
      const idx = cloned.findIndex(
        (h) =>
          (savedHoliday.id && String(h.id) === String(savedHoliday.id)) ||
          (savedDate && String(h.holidayDate || h.holiday_date || h.date || '').trim() === savedDate)
      );
      if (idx !== -1) {
        cloned[idx] = { ...cloned[idx], ...savedHoliday };
      } else {
        cloned.push(savedHoliday);
      }
      return cloned.sort((a, b) =>
        String(a.holidayDate || a.holiday_date || a.date || '').localeCompare(
          String(b.holidayDate || b.holiday_date || b.date || '')
        )
      );
    }

    /**
     * Remove um feriado do array em memória pelo ID (para atualização otimista)
     * @param {Array<Object>} holidays
     * @param {string} id
     * @returns {Array<Object>}
     */
    removeHolidayFromList(holidays = [], id) {
      if (!id) return Array.isArray(holidays) ? [...holidays] : [];
      return (Array.isArray(holidays) ? holidays : []).filter((h) => String(h.id) !== String(id));
    }

    /**
     * Filtra a lista em memória de feriados por ano (ou retorna todos se 'todos')
     * @param {Array<Object>} holidays
     * @param {string|number} year
     * @returns {Array<Object>}
     */
    filterHolidaysByYear(holidays = [], year = 'todos') {
      const list = Array.isArray(holidays) ? holidays : [];
      if (!year || String(year) === 'todos') return [...list];
      const yStr = String(year);
      return list.filter((h) => String(h.holidayDate || h.holiday_date || h.date || '').startsWith(yStr));
    }

    /**
     * Aplica alteração otimista de fechamento/reabertura de período no mapa em memória
     * @param {Object} closedMap
     * @param {string} periodKey 'YYYY-MM'
     * @param {boolean} isClosed
     * @param {Object} [meta={}]
     * @returns {Object}
     */
    applyPeriodLockState(closedMap = {}, periodKey, isClosed, meta = {}) {
      const next = { ...(closedMap && typeof closedMap === 'object' ? closedMap : {}) };
      if (!periodKey) return next;
      if (isClosed) {
        next[periodKey] = {
          period_key: periodKey,
          year: Number(meta.year) || parseInt(String(periodKey).split('-')[0], 10),
          month: Number(meta.month) || parseInt(String(periodKey).split('-')[1], 10),
          is_closed: true,
          closed: true,
          closed_by: meta.closed_by || null,
          closed_at: meta.closed_at || new Date().toISOString()
        };
      } else {
        delete next[periodKey];
      }
      return next;
    }

    /**
     * Retorna todas as contas vinculadas a uma categoria/rubrica do Portal Extrajudicial (TJSP)
     * @param {Array<Object>} bills
     * @returns {Array<Object>}
     */
    getPortalLinkedBills(bills = []) {
      const enriched = this.enrichBills(Array.isArray(bills) ? bills : []);
      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const groupsMeta = window.AppConfig.PORTAL_TJSP_GROUPS || {};

      return enriched
        .filter((b) => String(b.portalRubrica || '').trim() !== '')
        .map((b) => {
          const rubricaId = String(b.portalRubrica).trim();
          const rubricaMeta = rubricas.find((r) => r.id === rubricaId) || {
            id: rubricaId,
            group: 'outras',
            label: `${rubricaId} - Rubrica TJSP`
          };
          const groupMeta = groupsMeta[rubricaMeta.group] || {
            id: rubricaMeta.group,
            label: 'Despesas da Serventia',
            shortLabel: 'Geral',
            badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
          };
          return {
            ...b,
            portalRubrica: rubricaId,
            portalRubricaLabel: rubricaMeta.label,
            portalGroupId: groupMeta.id,
            portalGroupLabel: groupMeta.label,
            portalGroupShortLabel: groupMeta.shortLabel,
            portalGroupBadgeClass: groupMeta.badgeClass
          };
        });
    }

    /**
     * Apuração mensal individualizada de todas as contas/rubricas do Portal Extrajudicial TJSP
     * Lê diretamente das despesas de Contas a Pagar classificadas com rubrica do Portal
     * @param {Array<Object>} bills
     * @param {number} year
     * @param {number} monthIndex (0-11)
     * @param {Object} [options={}]
     * @returns {Object}
     */
    getPortalMonthlyApuration(bills = [], year, monthIndex, options = {}) {
      const y = Number(year);
      const m = Number(monthIndex);
      const pad = (n) => String(n).padStart(2, '0');
      const periodKey = `${y}-${pad(m + 1)}`;
      const dateBasis = options.dateBasis === 'paymentDate' ? 'paymentDate' : 'dueDate';
      const statusFilter = options.status || 'todos';
      const groupFilter = options.group || 'todos';
      const search = String(options.search || '').trim().toLowerCase();
      const onlyWithMovement = Boolean(options.onlyWithMovement);

      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const groupsMeta = window.AppConfig.PORTAL_TJSP_GROUPS || {};
      const linkedBills = this.getPortalLinkedBills(bills);

      const matchesMonth = (b) => {
        const refDate = dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate;
        return Boolean(refDate && String(refDate).startsWith(periodKey));
      };

      const monthBillsAllStatus = linkedBills.filter(matchesMonth);
      const monthBills = monthBillsAllStatus.filter((b) => {
        if (statusFilter === 'pago') return b.effectiveStatus === 'pago';
        if (statusFilter === 'pendente') return b.effectiveStatus !== 'pago';
        return true;
      });

      // Inicializa todas as rubricas oficiais do Plano de Contas TJSP
      const map = {};
      rubricas.forEach((r) => {
        const gMeta = groupsMeta[r.group] || {
          id: r.group,
          label: 'Despesas da Serventia',
          shortLabel: 'Geral',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
        };
        map[r.id] = {
          rubricaId: r.id,
          rubricaLabel: r.label,
          groupId: gMeta.id,
          groupLabel: gMeta.label,
          groupShortLabel: gMeta.shortLabel,
          groupBadgeClass: gMeta.badgeClass,
          total: 0,
          paidTotal: 0,
          pendingTotal: 0,
          count: 0,
          paidCount: 0,
          pendingCount: 0,
          bills: []
        };
      });

      monthBills.forEach((b) => {
        const rId = b.portalRubrica;
        if (!map[rId]) {
          map[rId] = {
            rubricaId: rId,
            rubricaLabel: b.portalRubricaLabel || `${rId} - Rubrica TJSP`,
            groupId: b.portalGroupId || 'outras',
            groupLabel: b.portalGroupLabel || 'Despesas da Serventia',
            groupShortLabel: b.portalGroupShortLabel || 'Geral',
            groupBadgeClass: b.portalGroupBadgeClass || 'bg-slate-100 text-slate-700 border-slate-200',
            total: 0,
            paidTotal: 0,
            pendingTotal: 0,
            count: 0,
            paidCount: 0,
            pendingCount: 0,
            bills: []
          };
        }
        const amt = Number(b.amount) || 0;
        map[rId].total += amt;
        map[rId].count += 1;
        if (b.effectiveStatus === 'pago') {
          map[rId].paidTotal += amt;
          map[rId].paidCount += 1;
        } else {
          map[rId].pendingTotal += amt;
          map[rId].pendingCount += 1;
        }
        map[rId].bills.push(b);
      });

      const allRows = Object.values(map)
        .map((row) => ({
          ...row,
          bills: row.bills.sort((a, b) =>
            String((dateBasis === 'paymentDate' ? a.paymentDate : a.dueDate) || '').localeCompare(
              String((dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate) || '')
            )
          )
        }))
        .sort((a, b) => String(a.rubricaId).localeCompare(String(b.rubricaId)));

      const rows = allRows.filter((row) => {
        if (onlyWithMovement && row.count === 0) return false;
        if (groupFilter !== 'todos' && row.groupId !== groupFilter) return false;
        if (search) {
          const hay = [
            row.rubricaId,
            row.rubricaLabel,
            row.groupLabel,
            ...row.bills.map((b) => `${b.description} ${b.invoiceNumber || ''} ${b.notes || ''}`)
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      const totalAmount = monthBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
      const paidBills = monthBills.filter((b) => b.effectiveStatus === 'pago');
      const pendingBills = monthBills.filter((b) => b.effectiveStatus !== 'pago');
      const activeRubricasCount = allRows.filter((r) => r.count > 0).length;

      return {
        periodKey,
        rows,
        allRows,
        monthBills,
        kpis: {
          totalAmount,
          totalCount: monthBills.length,
          paidAmount: paidBills.reduce((s, b) => s + (Number(b.amount) || 0), 0),
          paidCount: paidBills.length,
          pendingAmount: pendingBills.reduce((s, b) => s + (Number(b.amount) || 0), 0),
          pendingCount: pendingBills.length,
          activeRubricasCount,
          totalRubricasCount: allRows.length
        }
      };
    }

    /**
     * Matriz anual (Jan a Dez) de todas as contas/rubricas do Portal Extrajudicial TJSP
     * @param {Array<Object>} bills
     * @param {number} year
     * @param {Object} [options={}]
     * @returns {{ rows: Array<Object>, monthTotals: Array<number>, grandTotal: number }}
     */
    getPortalAnnualMatrix(bills = [], year, options = {}) {
      const yStr = String(year);
      const dateBasis = options.dateBasis === 'paymentDate' ? 'paymentDate' : 'dueDate';
      const statusFilter = options.status || 'todos';
      const groupFilter = options.group || 'todos';
      const onlyWithMovement = Boolean(options.onlyWithMovement);

      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const groupsMeta = window.AppConfig.PORTAL_TJSP_GROUPS || {};
      const linkedBills = this.getPortalLinkedBills(bills).filter((b) => {
        const refDate = dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate;
        if (!refDate || !String(refDate).startsWith(yStr + '-')) return false;
        if (statusFilter === 'pago') return b.effectiveStatus === 'pago';
        if (statusFilter === 'pendente') return b.effectiveStatus !== 'pago';
        return true;
      });

      const map = {};
      rubricas.forEach((r) => {
        const gMeta = groupsMeta[r.group] || {
          id: r.group,
          label: 'Despesas da Serventia',
          shortLabel: 'Geral',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
        };
        map[r.id] = {
          rubricaId: r.id,
          rubricaLabel: r.label,
          groupId: gMeta.id,
          groupShortLabel: gMeta.shortLabel,
          groupBadgeClass: gMeta.badgeClass,
          months: Array(12).fill(0),
          annualTotal: 0,
          count: 0
        };
      });

      const monthTotals = Array(12).fill(0);
      let grandTotal = 0;

      linkedBills.forEach((b) => {
        const refDate = dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate;
        const mIdx = parseInt(String(refDate).split('-')[1], 10) - 1;
        if (isNaN(mIdx) || mIdx < 0 || mIdx > 11) return;

        const rId = b.portalRubrica;
        if (!map[rId]) {
          map[rId] = {
            rubricaId: rId,
            rubricaLabel: b.portalRubricaLabel || `${rId} - Rubrica TJSP`,
            groupId: b.portalGroupId || 'outras',
            groupShortLabel: b.portalGroupShortLabel || 'Geral',
            groupBadgeClass: b.portalGroupBadgeClass || 'bg-slate-100 text-slate-700 border-slate-200',
            months: Array(12).fill(0),
            annualTotal: 0,
            count: 0
          };
        }

        const amt = Number(b.amount) || 0;
        map[rId].months[mIdx] += amt;
        map[rId].annualTotal += amt;
        map[rId].count += 1;
        if (groupFilter === 'todos' || map[rId].groupId === groupFilter) {
          monthTotals[mIdx] += amt;
          grandTotal += amt;
        }
      });

      const rows = Object.values(map)
        .filter((row) => {
          if (groupFilter !== 'todos' && row.groupId !== groupFilter) return false;
          if (onlyWithMovement && row.count === 0) return false;
          return true;
        })
        .sort((a, b) => String(a.rubricaId).localeCompare(String(b.rubricaId)));

      return { rows, monthTotals, grandTotal };
    }

    /**
     * Filtra lançamentos de uma conta/rubrica específica do Portal Extrajudicial (ou todas)
     * dentro de um período personalizado (startDate até endDate) para extração de relatório
     * @param {Array<Object>} bills
     * @param {Object} params { rubricaId, startDate, endDate, status, dateBasis }
     * @returns {Array<Object>}
     */
    getBillsForPortalAccountReport(bills = [], params = {}) {
      const rubricaId = String(params.rubricaId || 'todas').trim();
      const startDate = params.startDate || null;
      const endDate = params.endDate || null;
      const status = params.status || 'todos';
      const dateBasis = params.dateBasis === 'paymentDate' ? 'paymentDate' : 'dueDate';

      const linked = this.getPortalLinkedBills(bills);

      return linked
        .filter((b) => {
          if (rubricaId && rubricaId !== 'todas' && b.portalRubrica !== rubricaId) {
            return false;
          }
          if (status === 'pago' && b.effectiveStatus !== 'pago') return false;
          if (status === 'pendente' && b.effectiveStatus === 'pago') return false;

          const refDate = dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate;
          if (!refDate) return false;
          if (startDate && refDate < startDate) return false;
          if (endDate && refDate > endDate) return false;
          return true;
        })
        .sort((a, b) => {
          const da = (dateBasis === 'paymentDate' ? a.paymentDate : a.dueDate) || '';
          const db = (dateBasis === 'paymentDate' ? b.paymentDate : b.dueDate) || '';
          return String(da).localeCompare(String(db));
        });
    }

    /**
     * Consolida totais por Conta / Categoria do Portal Extrajudicial TJSP a partir de qualquer lista de contas
     * Mantém a sequência numerada oficial definida em PORTAL_TJSP_RUBRICAS
     * @param {Array<Object>} bills
     * @returns {{ rows: Array<Object>, totalCount: number, totalPaid: number, totalPending: number, grandTotal: number }}
     */
    getPortalTotalsFromBills(bills = []) {
      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const groupsMeta = window.AppConfig.PORTAL_TJSP_GROUPS || {};
      const orderIndex = {};
      rubricas.forEach((r, i) => {
        orderIndex[r.id] = i;
      });

      const linked = this.getPortalLinkedBills(bills);
      const map = {};

      linked.forEach((b) => {
        const rId = b.portalRubrica;
        if (!map[rId]) {
          const rMeta = rubricas.find((r) => r.id === rId);
          const gKey = rMeta ? rMeta.group : (b.portalGroupId || 'outras');
          const gMeta = groupsMeta[gKey] || {
            id: gKey,
            label: '2. Outras Despesas',
            shortLabel: 'Outras Despesas',
            badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200'
          };
          map[rId] = {
            rubricaId: rId,
            rubricaLabel: rMeta?.label || b.portalRubricaLabel || `${rId} - Conta Portal TJSP`,
            groupId: gMeta.id,
            groupLabel: gMeta.label,
            groupShortLabel: gMeta.shortLabel,
            groupBadgeClass: gMeta.badgeClass,
            count: 0,
            paidCount: 0,
            pendingCount: 0,
            paidTotal: 0,
            pendingTotal: 0,
            total: 0
          };
        }
        const amt = Number(b.amount) || 0;
        map[rId].count += 1;
        map[rId].total += amt;
        if (b.effectiveStatus === 'pago') {
          map[rId].paidCount += 1;
          map[rId].paidTotal += amt;
        } else {
          map[rId].pendingCount += 1;
          map[rId].pendingTotal += amt;
        }
      });

      const rows = Object.values(map).sort((a, b) => {
        const ia = a.rubricaId in orderIndex ? orderIndex[a.rubricaId] : 9999;
        const ib = b.rubricaId in orderIndex ? orderIndex[b.rubricaId] : 9999;
        if (ia !== ib) return ia - ib;
        return String(a.rubricaId).localeCompare(String(b.rubricaId));
      });

      return {
        rows,
        totalCount: rows.reduce((s, r) => s + r.count, 0),
        totalPaid: rows.reduce((s, r) => s + r.paidTotal, 0),
        totalPending: rows.reduce((s, r) => s + r.pendingTotal, 0),
        grandTotal: rows.reduce((s, r) => s + r.total, 0)
      };
    }

    /**
     * Consolidação mensal de despesas agrupadas por Categoria (a partir dos lançamentos reais do Supabase)
     * @param {Array<Object>} bills
     * @param {number} year
     * @param {number} monthIndex (0-11)
     * @param {Object} [options={}] { status, location, search }
     * @returns {Object}
     */
    getCategoryMonthlySummary(bills = [], year, monthIndex, options = {}) {
      const y = Number(year);
      const m = Number(monthIndex);
      const pad = (n) => String(n).padStart(2, '0');
      const periodKey = `${y}-${pad(m + 1)}`;
      const statusFilter = options.status || 'todos';
      const locationFilter = options.location || 'todos';
      const search = String(options.search || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

      const monthRawBills = this.getMonthBills(Array.isArray(bills) ? bills : [], y, m);
      const monthEnriched = this.enrichBills(monthRawBills, { targetYear: y, targetMonth: m });

      // Total de categorias distintas com movimento no mês (independente de busca/status, para badge da sidebar)
      const activeCatSet = new Set();
      monthEnriched.forEach((b) => {
        const key = String(b.categoryMeta?.id || b.category || 'outros').trim();
        if (key) activeCatSet.add(key);
      });

      const filteredBills = monthEnriched.filter((b) => {
        if (statusFilter === 'pago' && b.effectiveStatus !== 'pago') return false;
        if (statusFilter === 'pendente' && b.effectiveStatus === 'pago') return false;
        if (locationFilter !== 'todos') {
          const loc = b.location === 'CG' ? 'LD' : (b.location || 'LD');
          if (loc !== locationFilter) return false;
        }
        if (search) {
          const hay = [
            b.categoryMeta?.label || '',
            b.categoryMeta?.name || '',
            b.category || '',
            b.description || '',
            b.notes || '',
            b.invoiceNumber || '',
            b.documentNumber || ''
          ]
            .join(' ')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      const groupMap = {};
      filteredBills.forEach((b) => {
        const catId = String(b.categoryMeta?.id || b.category || 'outros').trim();
        if (!groupMap[catId]) {
          groupMap[catId] = {
            categoryId: catId,
            categoryLabel: b.categoryMeta?.label || b.categoryMeta?.name || b.category || 'Outros',
            color: b.categoryMeta?.color || '#059669',
            icon: b.categoryMeta?.icon || 'tag',
            count: 0,
            paidCount: 0,
            pendingCount: 0,
            paidTotal: 0,
            pendingTotal: 0,
            total: 0,
            percentage: 0,
            bills: []
          };
        }
        const amt = Number(b.amount) || 0;
        groupMap[catId].count += 1;
        groupMap[catId].total += amt;
        if (b.effectiveStatus === 'pago') {
          groupMap[catId].paidCount += 1;
          groupMap[catId].paidTotal += amt;
        } else {
          groupMap[catId].pendingCount += 1;
          groupMap[catId].pendingTotal += amt;
        }
        groupMap[catId].bills.push(b);
      });

      const totalAmount = filteredBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
      const paidBills = filteredBills.filter((b) => b.effectiveStatus === 'pago');
      const pendingBills = filteredBills.filter((b) => b.effectiveStatus !== 'pago');
      const paidAmount = paidBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
      const pendingAmount = pendingBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);

      const rows = Object.values(groupMap)
        .map((row) => ({
          ...row,
          percentage: totalAmount > 0 ? (row.total / totalAmount) * 100 : 0,
          bills: row.bills.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
        }))
        .sort((a, b) => b.total - a.total || a.categoryLabel.localeCompare(b.categoryLabel, 'pt-BR'));

      const topCategory = rows.length > 0 ? rows[0] : null;

      return {
        periodKey,
        year: y,
        monthIndex: m,
        rows,
        filteredBills,
        kpis: {
          totalAmount,
          totalCount: filteredBills.length,
          paidAmount,
          paidCount: paidBills.length,
          pendingAmount,
          pendingCount: pendingBills.length,
          filteredCategoriesCount: rows.length,
          activeCategoriesCount: activeCatSet.size,
          topCategory
        }
      };
    }

    /**
     * Filtra lançamentos do Portal Extrajudicial TJSP por competência (YYYY-MM), status, grupo e busca
     * @param {Array<Object>} entries
     * @param {Object} filters
     * @returns {Array<Object>}
     */
    filterPortalExpenses(entries = [], filters = {}) {
      const list = Array.isArray(entries) ? entries : [];
      const periodKey = filters.periodKey || '';
      const status = filters.status || 'todos';
      const group = filters.group || 'todos';
      const search = String(filters.search || '').trim().toLowerCase();
      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];

      return list
        .filter((item) => {
          if (periodKey && item.competence !== periodKey) return false;
          if (status !== 'todos' && (item.portalStatus || 'pendente') !== status) return false;

          const rubricaMeta = rubricas.find((r) => r.id === item.rubricaId) || null;
          const itemGroup = rubricaMeta ? rubricaMeta.group : (item.group || 'outras');
          if (group !== 'todos' && itemGroup !== group) return false;

          if (search) {
            const hay = [
              item.description,
              item.supplier,
              item.invoiceNumber,
              item.protocolNumber,
              item.rubricaId,
              rubricaMeta?.label,
              item.notes
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        })
        .sort((a, b) => String(a.expenseDate || '').localeCompare(String(b.expenseDate || '')));
    }

    /**
     * Calcula indicadores (KPIs) da competência do Portal Extrajudicial TJSP
     * @param {Array<Object>} periodEntries
     * @returns {Object}
     */
    calculatePortalKPIs(periodEntries = []) {
      const list = Array.isArray(periodEntries) ? periodEntries : [];
      let totalAmount = 0;
      let pendingAmount = 0;
      let pendingCount = 0;
      let launchedAmount = 0;
      let launchedCount = 0;
      let withInvoiceCount = 0;
      let withoutInvoiceCount = 0;

      list.forEach((item) => {
        const amt = Number(item.amount) || 0;
        totalAmount += amt;
        const st = item.portalStatus || 'pendente';
        if (st === 'lancado' || st === 'conferido') {
          launchedAmount += amt;
          launchedCount++;
        } else {
          pendingAmount += amt;
          pendingCount++;
        }
        if (String(item.invoiceNumber || '').trim()) {
          withInvoiceCount++;
        } else {
          withoutInvoiceCount++;
        }
      });

      const completionPct = list.length > 0 ? Math.round((launchedCount / list.length) * 100) : 0;

      return {
        totalCount: list.length,
        totalAmount,
        pendingAmount,
        pendingCount,
        launchedAmount,
        launchedCount,
        completionPct,
        withInvoiceCount,
        withoutInvoiceCount
      };
    }

    /**
     * Agrupa as despesas da competência pelas rubricas do Plano de Contas TJSP
     * @param {Array<Object>} periodEntries
     * @returns {Array<Object>}
     */
    groupPortalExpensesByRubrica(periodEntries = []) {
      const list = Array.isArray(periodEntries) ? periodEntries : [];
      const rubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const groupsMeta = window.AppConfig.PORTAL_TJSP_GROUPS || {};
      const map = {};

      list.forEach((item) => {
        const rubricaId = item.rubricaId || '2.05';
        const rubricaMeta = rubricas.find((r) => r.id === rubricaId) || {
          id: rubricaId,
          group: 'custeio',
          label: `${rubricaId} - Rubrica TJSP`
        };
        const groupMeta = groupsMeta[rubricaMeta.group] || {
          id: rubricaMeta.group,
          label: 'Despesas da Serventia',
          shortLabel: 'Geral',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
        };

        if (!map[rubricaId]) {
          map[rubricaId] = {
            rubricaId,
            rubricaLabel: rubricaMeta.label,
            groupId: groupMeta.id,
            groupLabel: groupMeta.label,
            groupShortLabel: groupMeta.shortLabel,
            groupBadgeClass: groupMeta.badgeClass,
            total: 0,
            count: 0,
            launchedCount: 0,
            pendingCount: 0
          };
        }

        const amt = Number(item.amount) || 0;
        map[rubricaId].total += amt;
        map[rubricaId].count += 1;
        if (item.portalStatus === 'lancado' || item.portalStatus === 'conferido') {
          map[rubricaId].launchedCount += 1;
        } else {
          map[rubricaId].pendingCount += 1;
        }
      });

      return Object.values(map).sort((a, b) => String(a.rubricaId).localeCompare(String(b.rubricaId)));
    }

    /**
     * Calcula o status efetivo da conta com base na data de vencimento efetivo e pagamento
     * Considera feriados e fins de semana para não marcar como atrasadas contas cujo vencimento prorrogou
     * @param {Object} bill
     * @returns {'pago' | 'atrasado' | 'pendente'}
     */
    computeStatus(bill) {
      if (bill.status === 'pago') {
        return 'pago';
      }

      if (!bill.dueDate) {
        return 'pendente';
      }

      const today = this.getTodayNormalized();
      const effectiveDue = window.AppConfig.utils.getEffectiveBusinessDueDate(bill.dueDate);
      effectiveDue.setHours(0, 0, 0, 0);

      if (effectiveDue.getTime() < today.getTime()) {
        return 'atrasado';
      }

      return 'pendente';
    }

    /**
     * Enriquece uma lista de contas com status computado e metadados visuais
     * Sem replicação ou projeção para meses seguintes: cada conta pertence estritamente ao seu próprio vencimento
     * @param {Array<Object>} bills
     * @param {Object} context { targetYear, targetMonth }
     * @returns {Array<Object>}
     */
    enrichBills(bills, context = {}) {
      return bills.map((b) => {
        const rawBillType = String(b.billType || '').trim().toUpperCase();
        const expenseType =
          b.expenseType === 'fixa' || b.expenseType === 'variavel'
            ? b.expenseType
            : rawBillType === 'F'
            ? 'fixa'
            : rawBillType === 'V'
            ? 'variavel'
            : (b.category === 'fixas' ? 'fixa' : 'variavel');
        const billType = expenseType === 'fixa' ? 'F' : 'V';
        const dueDate = b.dueDate || '';
        const amount = Number(b.amount) || 0;
        const description = b.description || '';
        const status = b.status || 'pendente';
        const paymentDate = b.paymentDate || null;
        const invoiceNumber = b.invoiceNumber || '';
        const documentNumber = b.documentNumber || '';
        const locationVal = b.location === 'CG' ? 'LD' : (b.location || 'LD');
        const category = b.category || 'outros';
        const paymentMethod = b.paymentMethod || 'pix';
        const notes = b.notes || '';

        const effectiveDueDate = window.AppConfig.utils.getEffectiveBusinessDueDate(dueDate);
        const effectiveISO = window.AppConfig.utils.toISODateString(effectiveDueDate);
        const isProrogated = Boolean(dueDate && effectiveISO !== dueDate);
        const holidayMatch = dueDate ? window.AppConfig.utils.isHoliday(dueDate) : null;

        const effectiveStatus = this.computeStatus({ dueDate, status, paymentDate });
        const relativeDate = window.AppConfig.utils.getRelativeDateInfo(dueDate, effectiveStatus);
        const catDict = window.AppConfig.CATEGORIES || {};
        const catValues = Object.values(catDict);
        const catLower = String(category || '').trim().toLowerCase();
        const catClean = catLower.replace(/^cat_/, '');
        const rawCatMeta =
          catDict[category] ||
          catValues.find((c) => String(c.id || '').toLowerCase() === catLower) ||
          catValues.find((c) => String(c.id || '').toLowerCase().replace(/^cat_/, '') === catClean) ||
          catValues.find((c) => String(c.name || c.label || '').trim().toLowerCase() === catLower) ||
          catValues[0];
        const categoryMeta = rawCatMeta
          ? {
              ...rawCatMeta,
              name: rawCatMeta.name || rawCatMeta.label || category || 'Geral',
              label: rawCatMeta.label || rawCatMeta.name || category || 'Geral',
              icon: rawCatMeta.icon || 'tag',
              color: rawCatMeta.color || '#059669'
            }
          : {
              id: category || 'geral',
              name: category || 'Geral',
              label: category || 'Geral',
              icon: 'tag',
              color: '#059669',
              badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200'
            };
        const paymentMeta = window.AppConfig.PAYMENT_METHODS[paymentMethod] || window.AppConfig.PAYMENT_METHODS.boleto;
        const statusMeta = window.AppConfig.STATUSES[effectiveStatus] || window.AppConfig.STATUSES.pendente;
        const invoiceStatus = (invoiceNumber || documentNumber) ? 'recebida' : (b.invoiceStatus || 'aguardando');
        const invoiceMeta = (window.AppConfig.INVOICE_STATUSES && window.AppConfig.INVOICE_STATUSES[invoiceStatus]) || { id: 'aguardando', label: 'Aguardando' };
        const expenseTypeMeta = (window.AppConfig.EXPENSE_TYPES && window.AppConfig.EXPENSE_TYPES[expenseType]) || {
          id: expenseType,
          code: expenseType === 'fixa' ? 'F' : 'V',
          label: expenseType === 'fixa' ? 'Fixa' : 'Variável',
          shortLabel: expenseType === 'fixa' ? 'F' : 'V',
          icon: expenseType === 'fixa' ? 'pin' : 'trending-up',
          badgeClass: expenseType === 'fixa'
            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
            : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
        };

        return {
          ...b,
          amount,
          description,
          dueDate,
          effectiveDueDate,
          effectiveISO,
          isProrogated,
          holidayMatch,
          status,
          paymentDate,
          invoiceNumber,
          documentNumber,
          location: locationVal,
          category,
          paymentMethod,
          notes,
          expenseType,
          billType,
          expenseTypeMeta,
          effectiveStatus,
          relativeDate,
          categoryMeta,
          paymentMeta,
          statusMeta,
          invoiceStatus,
          invoiceMeta
        };
      });
    }

    /**
     * Verifica se uma data pertence a um determinado período
     * @param {string} dateStr YYYY-MM-DD
     * @param {string} period 'hoje' | 'semana' | 'mes' | 'todos' | 'personalizado'
     * @param {string} customStart YYYY-MM-DD
     * @param {string} customEnd YYYY-MM-DD
     * @param {number|null} targetYear Ano específico (opcional)
     * @param {number|null} targetMonth Mês específico 0-11 (opcional)
     * @returns {boolean}
     */
    isDateInPeriod(dateStr, period, customStart = null, customEnd = null, targetYear = null, targetMonth = null) {
      if (!dateStr || period === 'todos') return true;

      const today = this.getTodayNormalized();
      const parts = dateStr.split('-');
      const targetDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      targetDate.setHours(0, 0, 0, 0);

      if (period === 'hoje') {
        return targetDate.getTime() === today.getTime();
      }

      if (period === 'semana') {
        // Início da semana (Segunda-feira) e Fim da semana (Domingo)
        const currentDay = today.getDay(); // 0 é Domingo, 1 é Segunda
        const distanceToMonday = currentDay === 0 ? -6 : 1 - currentDay;
        
        const startOfWeek = new Date(today);
        startOfWeek.setDate(today.getDate() + distanceToMonday);
        startOfWeek.setHours(0, 0, 0, 0);

        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);

        return targetDate.getTime() >= startOfWeek.getTime() && targetDate.getTime() <= endOfWeek.getTime();
      }

      if (period === 'mes') {
        const y = targetYear !== null && targetYear !== undefined ? Number(targetYear) : today.getFullYear();
        const m = targetMonth !== null && targetMonth !== undefined ? Number(targetMonth) : today.getMonth();
        return (
          targetDate.getFullYear() === y &&
          targetDate.getMonth() === m
        );
      }

      if (period === 'personalizado' && customStart && customEnd) {
        const start = new Date(customStart + 'T00:00:00');
        const end = new Date(customEnd + 'T23:59:59');
        return targetDate.getTime() >= start.getTime() && targetDate.getTime() <= end.getTime();
      }

      return true;
    }

    /**
     * Aplica filtros e busca sobre a lista de contas
     * @param {Array<Object>} bills
     * @param {Object} filters
     * @returns {Array<Object>}
     */
    filterBills(bills, filters = {}) {
      const targetYear = filters.selectedYear !== undefined && filters.selectedYear !== null
        ? Number(filters.selectedYear)
        : new Date().getFullYear();
      const targetMonth = filters.selectedMonth !== undefined && filters.selectedMonth !== null
        ? Number(filters.selectedMonth)
        : new Date().getMonth();

      const enriched = this.enrichBills(bills, { targetYear, targetMonth });
      const query = (filters.search || '').toLowerCase().trim();
      const period = filters.period || 'todos';
      const statusFilter = filters.status || 'todos';
      const locationFilter = filters.location || 'todos';
      const expenseTypeFilter = filters.expenseType || 'todos';
      const categoryFilter = filters.category || 'todos';
      const paymentFilter = filters.paymentMethod || 'todos';
      const invoiceFilter = filters.invoiceStatus || 'todos';

      return enriched.filter((bill) => {
        // 1. Filtro por Data Específica Digitada (Data do Pagamento ou Vencimento)
        if (filters.specificDate) {
          if (bill.paymentDate !== filters.specificDate && bill.dueDate !== filters.specificDate) {
            return false;
          }
        } else {
          // Filtro de Período normal: compara bill.dueDate com o período selecionado
          // Se a filtragem/ordenação ativa for por Data de Pagamento e a conta possuir paymentDate, avalia a paymentDate
          const dateToCheck = (filters.sortBy && filters.sortBy.startsWith('paymentDate') && bill.paymentDate)
            ? bill.paymentDate
            : bill.dueDate;

          if (!this.isDateInPeriod(dateToCheck, period, filters.customStart, filters.customEnd, targetYear, targetMonth)) {
            return false;
          }
        }

        // Filtro de Status
        if (statusFilter !== 'todos' && bill.effectiveStatus !== statusFilter) {
          return false;
        }

        // Filtro de Local (LD, REC, SE)
        if (locationFilter !== 'todos') {
          const loc = bill.location === 'CG' ? 'LD' : (bill.location || 'LD');
          if (loc !== locationFilter) {
            return false;
          }
        }

        // Filtro de Tipo de Despesa (Fixa ou Variável)
        if (expenseTypeFilter !== 'todos' && bill.expenseType !== expenseTypeFilter) {
          return false;
        }

        // Filtro de Categoria
        if (categoryFilter !== 'todos') {
          const tCat = String(categoryFilter).toLowerCase().trim();
          const tClean = tCat.replace(/^cat_/, '');
          const bCat = String(bill.category || '').toLowerCase().trim();
          const bCatClean = bCat.replace(/^cat_/, '');
          const bId = String(bill.categoryMeta?.id || '').toLowerCase().trim();
          const bIdClean = bId.replace(/^cat_/, '');
          const bLabel = String(bill.categoryMeta?.label || '').toLowerCase().trim();

          const matchesCat = (bCat === tCat) ||
            (bCatClean === tClean) ||
            (bId === tCat) ||
            (bIdClean === tClean) ||
            (bLabel === tCat);

          if (!matchesCat) return false;
        }

        // Filtro de Método de Pagamento
        if (paymentFilter !== 'todos' && bill.paymentMethod !== paymentFilter) {
          return false;
        }

        // Filtro de Nota Fiscal
        if (invoiceFilter !== 'todos' && bill.invoiceStatus !== invoiceFilter) {
          return false;
        }

        // Filtro de Busca textual
        if (query) {
          const matchDesc = bill.description.toLowerCase().includes(query);
          const matchNotes = (bill.notes || '').toLowerCase().includes(query);
          const matchCat = bill.categoryMeta.label.toLowerCase().includes(query);
          const matchPay = bill.paymentMeta.label.toLowerCase().includes(query);
          const matchInvoice = bill.invoiceMeta.label.toLowerCase().includes(query);
          const matchLoc = (bill.location || 'CG').toLowerCase().includes(query);
          const matchNF = (bill.invoiceNumber || '').toLowerCase().includes(query);
          const matchDoc = (bill.documentNumber || '').toLowerCase().includes(query);
          const matchVal = String(bill.amount).includes(query);
          const matchAguardandoNF = query.includes('aguard') && (!bill.invoiceNumber && !bill.documentNumber);

          if (!matchDesc && !matchLoc && !matchNotes && !matchCat && !matchPay && !matchInvoice && !matchNF && !matchDoc && !matchVal && !matchAguardandoNF) {
            return false;
          }
        }

        return true;
      });
    }

    /**
     * Retorna contas filtradas EXCLUSIVAMENTE por categoria, data inicial e data final para extração de relatório independente
     * @param {Array<Object>} bills
     * @param {Object} params { category, categoryLabel, startDate, endDate, status }
     * @returns {Array<Object>}
     */
    getBillsForCategoryReport(bills, params = {}) {
      const category = (params.category || '').trim();
      const startDate = params.startDate || null;
      const endDate = params.endDate || null;
      const status = params.status || 'todos';

      // Se não houver categoria selecionada ou for 'todas', não traz lançamentos indiscriminados
      if (!category || category === 'todas') {
        return [];
      }

      let targetYear = null;
      let targetMonth = null;
      if (startDate) {
        const parts = startDate.split('-');
        targetYear = parseInt(parts[0], 10);
        targetMonth = parseInt(parts[1], 10) - 1;
      }

      const enriched = this.enrichBills(bills, { targetYear, targetMonth });

      const targetCat = category.toLowerCase().trim();
      const targetLabel = (params.categoryLabel || '').toLowerCase().trim();
      const targetClean = targetCat.replace(/^cat_/, '');

      return enriched.filter((bill) => {
        // 1. FILTRO ESTRITO DA CATEGORIA SELECIONADA
        const bCat = (bill.category || '').toLowerCase().trim();
        const bCatClean = bCat.replace(/^cat_/, '');
        const bLabel = (bill.categoryMeta?.label || '').toLowerCase().trim();
        const bId = (bill.categoryMeta?.id || '').toLowerCase().trim();
        const bIdClean = bId.replace(/^cat_/, '');

        const matchesCat = Boolean(
          (targetCat && bCat === targetCat) ||
          (targetClean && bCatClean === targetClean) ||
          (targetCat && bId === targetCat) ||
          (targetClean && bIdClean === targetClean) ||
          (targetLabel && bLabel && (bLabel === targetLabel || bLabel.includes(targetLabel) || targetLabel.includes(bLabel)))
        );

        if (!matchesCat) {
          return false;
        }

        // 2. FILTRO DE STATUS (se especificado)
        if (status !== 'todos' && bill.effectiveStatus !== status) {
          return false;
        }

        // 3. FILTRO ESTRITO DO PERÍODO SELECIONADO (DATA INICIAL E DATA FINAL)
        // A data de referência relevante da despesa deve estar dentro do intervalo
        const refPaymentDate = bill.paymentDate || null;
        const refDueDate = bill.dueDate || null;
        const mainRefDate = (bill.effectiveStatus === 'pago' && refPaymentDate) ? refPaymentDate : refDueDate;

        if (!mainRefDate && !refDueDate && !refPaymentDate) {
          return false;
        }

        const isMainInPeriod = Boolean(mainRefDate && (!startDate || mainRefDate >= startDate) && (!endDate || mainRefDate <= endDate));
        const isDueInPeriod = Boolean(refDueDate && (!startDate || refDueDate >= startDate) && (!endDate || refDueDate <= endDate));
        const isPaymentInPeriod = Boolean(refPaymentDate && (!startDate || refPaymentDate >= startDate) && (!endDate || refPaymentDate <= endDate));

        if (!isMainInPeriod && !isDueInPeriod && !isPaymentInPeriod) {
          return false;
        }

        return true;
      });
    }

    /**
     * Ordena a lista de contas
     * @param {Array<Object>} bills
     * @param {string} sortBy
     * @returns {Array<Object>}
     */
    sortBills(bills, sortBy = 'paymentDate_desc') {
      const cloned = [...bills];
      if (!sortBy || sortBy.startsWith('date_') || sortBy.startsWith('select_')) {
        sortBy = 'paymentDate_desc';
      }

      return cloned.sort((a, b) => {
        switch (sortBy) {
          case 'paymentDate_desc': {
            const hasPayA = !!a.paymentDate;
            const hasPayB = !!b.paymentDate;
            if (hasPayA && !hasPayB) return -1;
            if (!hasPayA && hasPayB) return 1;
            const dateA = a.paymentDate || a.dueDate;
            const dateB = b.paymentDate || b.dueDate;
            return new Date(dateB).getTime() - new Date(dateA).getTime();
          }
          case 'paymentDate_asc': {
            const hasPayA = !!a.paymentDate;
            const hasPayB = !!b.paymentDate;
            if (hasPayA && !hasPayB) return -1;
            if (!hasPayA && hasPayB) return 1;
            const dateA = a.paymentDate || a.dueDate;
            const dateB = b.paymentDate || b.dueDate;
            return new Date(dateA).getTime() - new Date(dateB).getTime();
          }
          case 'dueDate_asc':
            return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
          case 'dueDate_desc':
            return new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime();
          case 'amount_desc':
            return (Number(b.amount) || 0) - (Number(a.amount) || 0);
          case 'amount_asc':
            return (Number(a.amount) || 0) - (Number(b.amount) || 0);
          case 'description_asc':
            return a.description.localeCompare(b.description, 'pt-BR');
          default:
            return 0;
        }
      });
    }

    /**
     * Calcula indicadores financeiros e KPIs para o período selecionado
     * @param {Array<Object>} bills Todas as contas cadastradas
     * @param {string} period 'hoje' | 'semana' | 'mes' | 'todos'
     * @param {number} monthlyBudget
     * @param {number|null} targetYear
     * @param {number|null} targetMonth
     * @returns {Object}
     */
    calculateKPIs(bills, period = 'mes', monthlyBudget = 8000, targetYear = null, targetMonth = null) {
      const today = this.getTodayNormalized();
      const curYear = targetYear !== null && targetYear !== undefined ? Number(targetYear) : today.getFullYear();
      const curMonth = targetMonth !== null && targetMonth !== undefined ? Number(targetMonth) : today.getMonth();
      const enriched = this.enrichBills(bills, { targetYear: curYear, targetMonth: curMonth });
      const todayISO = window.AppConfig.utils.toISODateString(today);

      // Métricas globais de urgência (verificadas para o mês corrente em relação a hoje)
      const currentMonthEnriched = (curYear === today.getFullYear() && curMonth === today.getMonth())
        ? enriched
        : this.enrichBills(bills, { targetYear: today.getFullYear(), targetMonth: today.getMonth() });

      let overdueCount = 0;
      let overdueTotal = 0;
      let dueTodayPendingCount = 0;
      let dueTodayTotal = 0;

      currentMonthEnriched.forEach((b) => {
        if (b.effectiveStatus === 'atrasado') {
          overdueCount++;
          overdueTotal += b.amount;
        }
        const effectiveISO = b.effectiveISO || (b.effectiveDueDate ? window.AppConfig.utils.toISODateString(b.effectiveDueDate) : b.dueDate);
        if (effectiveISO === todayISO) {
          dueTodayTotal += b.amount;
          if (b.effectiveStatus !== 'pago') {
            dueTodayPendingCount++;
          }
        }
      });

      // Métricas filtradas para o período selecionado
      const periodBills = enriched.filter((b) => {
        return this.isDateInPeriod(b.dueDate, period, null, null, curYear, curMonth);
      });

      let totalAmount = 0;
      let totalPaid = 0;
      let paidCount = 0;
      let totalPending = 0;
      let pendingCount = 0;
      let totalFixed = 0;
      let totalVariable = 0;
      let fixedCount = 0;
      let variableCount = 0;

      periodBills.forEach((b) => {
        totalAmount += b.amount;
        if (b.expenseType === 'fixa') {
          totalFixed += b.amount;
          fixedCount++;
        } else {
          totalVariable += b.amount;
          variableCount++;
        }
        if (b.effectiveStatus === 'pago') {
          totalPaid += b.amount;
          paidCount++;
        } else {
          totalPending += b.amount;
          pendingCount++;
        }
      });

      const paidPercentage = totalAmount > 0 ? (totalPaid / totalAmount) * 100 : 0;
      const budgetRemaining = Math.max(0, monthlyBudget - totalAmount);

      return {
        period,
        totalBillsCount: periodBills.length,
        totalAmount,
        totalPaid,
        paidCount,
        totalPending,
        pendingCount,
        totalFixed,
        totalVariable,
        fixedCount,
        variableCount,
        paidPercentage: Number(paidPercentage.toFixed(1)),
        budgetRemaining,
        monthlyBudget,
        // Alertas globais
        overdueCount,
        overdueTotal,
        dueTodayPendingCount,
        dueTodayTotal
      };
    }

    /**
     * Calcula indicadores financeiros e KPIs a partir de uma lista pré-filtrada de contas
     * Garante que relatórios e exportações reflitam estritamente as contas filtradas
     * @param {Array<Object>} bills Lista de contas (já filtradas)
     * @returns {Object}
     */
    calculateKPIsFromList(bills = []) {
      let totalAmount = 0;
      let totalPaid = 0;
      let paidCount = 0;
      let totalPending = 0;
      let pendingCount = 0;
      let totalFixed = 0;
      let totalVariable = 0;
      let fixedCount = 0;
      let variableCount = 0;
      let overdueCount = 0;
      let overdueTotal = 0;

      bills.forEach((b) => {
        const amt = Number(b.amount) || 0;
        totalAmount += amt;

        if (b.expenseType === 'fixa') {
          totalFixed += amt;
          fixedCount++;
        } else {
          totalVariable += amt;
          variableCount++;
        }

        if (b.effectiveStatus === 'pago') {
          totalPaid += amt;
          paidCount++;
        } else {
          totalPending += amt;
          pendingCount++;
          if (b.effectiveStatus === 'atrasado') {
            overdueCount++;
            overdueTotal += amt;
          }
        }
      });

      const paidPercentage = totalAmount > 0 ? (totalPaid / totalAmount) * 100 : 0;

      return {
        totalBillsCount: bills.length,
        totalAmount,
        totalPaid,
        paidCount,
        totalPending,
        pendingCount,
        totalFixed,
        totalVariable,
        fixedCount,
        variableCount,
        paidPercentage: Number(paidPercentage.toFixed(1)),
        overdueCount,
        overdueTotal
      };
    }

    /**
     * Retorna o agrupamento de despesas por categoria
     * @param {Array<Object>} bills
     * @returns {Array<Object>}
     */
    getCategoryBreakdown(bills) {
      const enriched = this.enrichBills(bills);
      const totalOverall = enriched.reduce((sum, b) => sum + b.amount, 0);
      const groups = {};

      // Inicializa com as categorias padrão
      Object.keys(window.AppConfig.CATEGORIES).forEach((catId) => {
        groups[catId] = {
          id: catId,
          meta: window.AppConfig.CATEGORIES[catId],
          total: 0,
          paidTotal: 0,
          pendingTotal: 0,
          count: 0
        };
      });

      enriched.forEach((b) => {
        let cat = groups[b.category];
        if (!cat) {
          const firstKey = Object.keys(groups)[0];
          cat = firstKey ? groups[firstKey] : null;
        }
        if (cat) {
          cat.total += b.amount;
          cat.count += 1;
          if (b.effectiveStatus === 'pago') {
            cat.paidTotal += b.amount;
          } else {
            cat.pendingTotal += b.amount;
          }
        }
      });

      // Converte para array e calcula porcentagens
      const result = Object.values(groups)
        .filter((g) => g.count > 0)
        .map((g) => ({
          ...g,
          percentage: totalOverall > 0 ? ((g.total / totalOverall) * 100).toFixed(1) : 0
        }))
        .sort((a, b) => b.total - a.total);

      return result;
    }

    /**
     * Retorna contas urgentes (atrasadas ou vencendo hoje não pagas)
     * @param {Array<Object>} bills
     * @returns {Array<Object>}
     */
    getUrgentBills(bills) {
      const today = this.getTodayNormalized();
      const enriched = this.enrichBills(bills);
      const todayISO = window.AppConfig.utils.toISODateString(today);

      return enriched.filter((b) => {
        if (b.effectiveStatus === 'atrasado') return true;
        if (b.dueDate === todayISO && b.effectiveStatus !== 'pago') return true;
        return false;
      });
    }

    /**
     * Retorna agrupamento mensal de contas (Cronograma Mensal de Vencimentos)
     * @param {Array<Object>} bills
     * @param {number|null} targetYear Ano de referência (padrão: ano vigente)
     * @returns {Array<Object>}
     */
    getMonthlyBreakdown(bills, targetYear = null) {
      const today = this.getTodayNormalized();
      const currentYear = targetYear !== null && !isNaN(targetYear) ? Number(targetYear) : today.getFullYear();
      const months = {};
      const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

      for (let m = 0; m < 12; m++) {
        const padM = String(m + 1).padStart(2, '0');
        const key = `${currentYear}-${padM}`;
        months[key] = {
          key,
          label: `${monthNames[m]} de ${currentYear}`,
          shortLabel: `${monthNames[m].substring(0, 3)}/${String(currentYear).substring(2)}`,
          shortName: monthNames[m].substring(0, 3),
          monthName: monthNames[m],
          year: currentYear,
          month: m + 1,
          monthIndex: m,
          total: 0,
          paid: 0,
          pending: 0,
          count: 0,
          paidCount: 0,
          pendingCount: 0
        };

        const monthBills = this.getMonthBills(bills, currentYear, m);
        monthBills.forEach((b) => {
          months[key].total += b.amount;
          months[key].count++;
          if (b.effectiveStatus === 'pago') {
            months[key].paid += b.amount;
            months[key].paidCount++;
          } else {
            months[key].pending += b.amount;
            months[key].pendingCount++;
          }
        });
      }

      return Object.values(months).sort((a, b) => a.key.localeCompare(b.key));
    }

    /**
     * Retorna todas as contas que vencem no mês e ano especificados
     * @param {Array<Object>} bills
     * @param {number} year
     * @param {number} month (0-11)
     * @returns {Array<Object>}
     */
    getMonthBills(bills, year, month) {
      const enriched = this.enrichBills(bills, { targetYear: year, targetMonth: month });
      return enriched.filter((b) => this.isDateInPeriod(b.dueDate, 'mes', null, null, year, month));
    }

    /**
     * Retorna contas pendentes com vencimento em até N dias úteis de antecedência (ex: 2 dias úteis)
     * Regra Cartorária Oficial: O Cadastro de Feriados e Calendário Cartorário define os dias úteis.
     * Feriados cadastrados NÃO são considerados dias úteis, tanto na prorrogação do vencimento
     * efetivo quanto na contagem regressiva dos 2 dias úteis de antecedência do lembrete.
     * @param {Array<Object>} bills
     * @param {number|null} maxBusinessDays Se nulo, utiliza a parametrização do sistema (padrão: 2)
     * @returns {Array<Object>}
     */
    getBillsDueInBusinessDays(bills, maxBusinessDays = null) {
      const advanceDays = maxBusinessDays !== null && maxBusinessDays !== undefined
        ? Number(maxBusinessDays)
        : (window.AppConfig.HOLIDAY_PARAMS?.alertAdvanceBusinessDays || 2);

      const today = this.getTodayNormalized();
      const todayISO = window.AppConfig.utils.toISODateString(today);
      const enriched = this.enrichBills(bills);

      return enriched
        .filter((bill) => {
          if (bill.effectiveStatus === 'pago') return false;
          if (!bill.dueDate) return false;

          const effectiveDueDate = bill.effectiveDueDate || window.AppConfig.utils.getEffectiveBusinessDueDate(bill.dueDate);
          const effectiveISO = bill.effectiveISO || window.AppConfig.utils.toISODateString(effectiveDueDate);

          // Não inclui contas já vencidas (já ultrapassaram o vencimento efetivo)
          if (effectiveISO < todayISO) return false;

          // Calcula a distância em dias úteis entre hoje e o vencimento efetivo (descontando feriados cadastrados e fins de semana)
          const bDays = window.AppConfig.utils.getBusinessDaysDiff(todayISO, effectiveISO);

          // Contas com vencimento em até N dias úteis de antecedência (ex: 2 dias úteis, 1 dia útil ou hoje)
          return bDays >= 0 && bDays <= advanceDays;
        })
        .map((bill) => {
          const effectiveDueDate = bill.effectiveDueDate || window.AppConfig.utils.getEffectiveBusinessDueDate(bill.dueDate);
          const effectiveISO = bill.effectiveISO || window.AppConfig.utils.toISODateString(effectiveDueDate);
          const bDays = window.AppConfig.utils.getBusinessDaysDiff(todayISO, effectiveISO);
          return {
            ...bill,
            effectiveDueDate,
            effectiveISO,
            businessDaysDiff: Math.max(0, bDays)
          };
        })
        .sort((a, b) => new Date(a.effectiveDueDate || a.dueDate).getTime() - new Date(b.effectiveDueDate || b.dueDate).getTime());
    }

    /**
     * Retorna contas que já estão vencidas e não pagas
     * @param {Array<Object>} bills
     * @returns {Array<Object>}
     */
    getOverdueBills(bills) {
      const enriched = this.enrichBills(bills);
      return enriched.filter((b) => b.effectiveStatus === 'atrasado');
    }

    /**
     * Retorna as maiores despesas (Ranking Top N)
     * @param {Array<Object>} bills
     * @param {number} limit
     * @returns {Array<Object>}
     */
    getTopBills(bills, limit = 5) {
      const enriched = this.enrichBills(bills);
      return [...enriched].sort((a, b) => b.amount - a.amount).slice(0, limit);
    }
  }

  window.BillService = new BillService();
})(window);
