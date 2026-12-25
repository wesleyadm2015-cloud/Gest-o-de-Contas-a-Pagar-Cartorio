/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário
 * Serviço de Exportação de Dados (CSV e Resumo em Texto Formatado)
 */

(function (window) {
  'use strict';

  class ExportService {
    /**
     * Exporta a lista de contas para um arquivo CSV formatado para Excel
     * @param {Array<Object>} bills
     * @param {string} filename
     */
    exportToCSV(bills, filename = null) {
      if (!bills || bills.length === 0) {
        alert('Não há contas para exportar.');
        return;
      }

      const headers = [
        'Local',
        'Tipo de Despesa',
        'Descrição',
        'Nota Fiscal',
        'Número do Documento',
        'Valor (R$)',
        'Data de Vencimento',
        'Data de Pagamento',
        'Status',
        'Categoria',
        'Método de Pagamento',
        'Observações'
      ];

      const rows = bills.map((b) => {
        const catLabel = (b.categoryMeta && b.categoryMeta.label) || b.category || '';
        const payLabel = (b.paymentMeta && b.paymentMeta.label) || b.paymentMethod || '';
        const statusLabel = (b.statusMeta && b.statusMeta.label) || b.status || '';
        const loc = b.location === 'CG' ? 'LD' : (b.location || 'LD');
        const expenseTypeLabel = b.expenseType === 'variavel' ? 'V (Variável)' : 'F (Fixa)';
        const nf = (b.invoiceNumber || '').replace(/"/g, '""');
        const doc = (b.documentNumber || '').replace(/"/g, '""');
        const notes = (b.notes || '').replace(/"/g, '""');
        const desc = (b.description || '').replace(/"/g, '""');

        return [
          `"${loc}"`,
          `"${expenseTypeLabel}"`,
          `"${desc}"`,
          `"${nf}"`,
          `"${doc}"`,
          `"${b.amount.toFixed(2).replace('.', ',')}"`,
          `"${window.AppConfig.utils.formatDate(b.dueDate)}"`,
          `"${b.paymentDate ? window.AppConfig.utils.formatDate(b.paymentDate) : 'Não quitada'}"`,
          `"${statusLabel}"`,
          `"${catLabel}"`,
          `"${payLabel}"`,
          `"${notes}"`
        ].join(';');
      });

      // BOM UTF-8 (\uFEFF) para garantir que caracteres acentuados funcionem perfeitamente no Excel
      const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);

      const today = window.AppConfig.utils.toISODateString();
      const exportName = filename || `relatorio_contas_${today}.csv`;

      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', exportName);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }

    /**
     * Alias de exportação de contas para CSV
     */
    exportBillsToCSV(bills, filename = null) {
      return this.exportToCSV(bills, filename);
    }

    /**
     * Alias para geração de resumo de texto formatado
     */
    generateTextSummary(kpis, bills, options = {}) {
      return this.generateFormattedSummary(bills, kpis, options);
    }

    /**
     * Copia texto genérico para o clipboard
     */
    async copyToClipboard(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        } else {
          const textArea = document.createElement('textarea');
          textArea.value = text;
          textArea.style.position = 'fixed';
          textArea.style.left = '-999999px';
          textArea.style.top = '-999999px';
          document.body.appendChild(textArea);
          textArea.focus();
          textArea.select();
          const successful = document.execCommand('copy');
          document.body.removeChild(textArea);
          return successful;
        }
      } catch (err) {
        console.error('Falha ao copiar para clipboard:', err);
        return false;
      }
    }

    /**
     * Gera um resumo em texto puro formatado para colar em WhatsApp, E-mail ou Bloco de Notas
     * Traz todas as despesas detalhadas um a um e o resumo no final com os saldos das despesas.
     * @param {Array<Object>} bills
     * @param {Object} kpis
     * @param {Object} options
     * @returns {string}
     */
    generateFormattedSummary(bills, kpis, options = {}) {
      const today = window.AppConfig.utils.toISODateString();
      const dateFormatted = window.AppConfig.utils.formatDate(today);
      const isCategoryReport = Boolean(options.isCategoryReport);
      const isPortalReport = Boolean(options.isPortalReport);
      const catLabel = (options.categoryLabel || '').toUpperCase();
      const periodLabel = options.periodLabel || '';
      const portalRubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const portalTotals =
        window.BillService && typeof window.BillService.getPortalTotalsFromBills === 'function'
          ? window.BillService.getPortalTotalsFromBills(bills || [])
          : { rows: [], totalCount: 0, totalPaid: 0, totalPending: 0, grandTotal: 0 };

      let text = `==================================================\n`;
      text += `🏛️ 2º OFICIAL DE REGISTRO DE IMÓVEIS, RTD E RCPJ DE SJC\n`;
      if (isCategoryReport) {
        text += `🏷️ RELATÓRIO INDEPENDENTE DE DESPESAS: ${catLabel}\n`;
        text += `📅 Período: ${periodLabel}\n`;
      } else {
        const monthTitle = options.monthLabel ? ` - ${options.monthLabel.toUpperCase()}` : '';
        text += `📄 RELATÓRIO DE DESPESAS PARA PAGAR${monthTitle}\n`;
      }
      text += `📅 Data de Emissão: ${dateFormatted}\n`;
      text += `==================================================\n\n`;

      // 1. Despesas Detalhadas Item a Item
      if (isCategoryReport) {
        text += `📋 DESPESAS EXCLUSIVAS DA CATEGORIA "${catLabel}" (${bills.length} CONTAS NO PERÍODO):\n`;
      } else {
        text += `📋 DESPESAS DETALHADAS (ITEM A ITEM - ${bills.length} CONTAS):\n`;
      }

      if (!bills || bills.length === 0) {
        text += `• Nenhuma despesa registrada para este período.\n`;
      } else {
        bills.forEach((b, idx) => {
          let tag = '[⏳ A PAGAR]';
          if (b.effectiveStatus === 'pago') tag = '[✅ PAGO]';
          else if (b.effectiveStatus === 'atrasado') tag = '[🚨 ATRASADO]';

          const num = String(idx + 1).padStart(2, '0');
          const loc = b.location === 'CG' ? 'LD' : (b.location || 'LD');
          const tipo = b.expenseType === 'variavel' ? 'V' : 'F';
          const cat = isPortalReport
            ? (b.portalRubricaLabel || portalRubricas.find((r) => r.id === b.portalRubrica)?.label || b.portalRubrica || (b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros')
            : ((b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros');
          const val = window.AppConfig.utils.formatBRL(b.amount);
          const venc = window.AppConfig.utils.formatDate(b.dueDate);
          const pag = b.effectiveStatus === 'pago' && b.paymentDate
            ? ` | Pago em: ${window.AppConfig.utils.formatDate(b.paymentDate)}`
            : ' | Pagamento: Pendente';
          const doc = (b.invoiceNumber || b.documentNumber)
            ? ` | NF/Doc: ${b.invoiceNumber || b.documentNumber}`
            : '';

          text += `${num}. ${tag} ${val} | ${b.description} [${loc} - ${tipo}] | Venc: ${venc}${pag} | Cat: ${cat}${doc}\n`;
        });
      }

      const totalAmount = bills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
      const paidBills = bills.filter((b) => b.effectiveStatus === 'pago');
      const pendingBills = bills.filter((b) => b.effectiveStatus !== 'pago');
      const overdueBills = bills.filter((b) => b.effectiveStatus === 'atrasado');
      const totalPaid = paidBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
      const totalPending = pendingBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
      const pctPaid = totalAmount > 0 ? ((totalPaid / totalAmount) * 100).toFixed(0) : 0;

      text += `\n==================================================\n`;
      text += `📊 RESUMO FINANCEIRO ${isCategoryReport ? `DA CATEGORIA "${catLabel}"` : 'DAS DESPESAS'}:\n`;
      text += `• ✅ Contas Pagas: ${window.AppConfig.utils.formatBRL(totalPaid)} (${paidBills.length} conta(s) - ${pctPaid}%)\n`;
      text += `• ⏳ Contas Aguardando Pagamento: ${window.AppConfig.utils.formatBRL(totalPending)} (${pendingBills.length} conta(s)${overdueBills.length > 0 ? `, sendo ${overdueBills.length} atrasada(s)` : ''})\n`;
      text += `• 💼 Total Geral: ${window.AppConfig.utils.formatBRL(totalAmount)} (${bills.length} conta(s))\n`;
      if (isPortalReport || portalTotals.rows.length > 0) {
        text += `\n🏛️ TOTAIS POR CONTA / CATEGORIA DO PORTAL TJSP:\n`;
        portalTotals.rows.forEach((r) => {
          text += `• ${r.rubricaLabel}: ${window.AppConfig.utils.formatBRL(r.total)} (${r.count} lançamento(s) | Pago: ${window.AppConfig.utils.formatBRL(r.paidTotal)} | A Pagar: ${window.AppConfig.utils.formatBRL(r.pendingTotal)})\n`;
        });
        text += `• TOTAL PORTAL TJSP: ${window.AppConfig.utils.formatBRL(portalTotals.grandTotal)} (${portalTotals.totalCount} lançamento(s) em ${portalTotals.rows.length} conta(s))\n`;
      }
      text += `\n🏢 TOTAIS ${isCategoryReport ? `DA CATEGORIA "${catLabel}" ` : ''}POR UNIDADE (LD, REC, SE):\n`;
      ['LD', 'REC', 'SE'].forEach((loc) => {
        const locBills = bills.filter((b) => (b.location === 'CG' ? 'LD' : (b.location || 'LD')) === loc);
        const locTotal = locBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const locPaid = locBills.filter((b) => b.effectiveStatus === 'pago').reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const locPending = locBills.filter((b) => b.effectiveStatus !== 'pago').reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        text += `• ${loc}: ${window.AppConfig.utils.formatBRL(locTotal)} (${locBills.length} conta(s) | Pago: ${window.AppConfig.utils.formatBRL(locPaid)} | A Pagar: ${window.AppConfig.utils.formatBRL(locPending)})\n`;
      });
      text += `--------------------------------------------------\n`;
      text += `LEGENDA: LD - LIVRO DIÁRIO | REC - RECOLHIMENTO SEMANAL | SE - SAÍDA EXTRA\n`;
      text += `==================================================\n`;
      text += `Relatório emitido pelo Sistema de Gestão Financeira.`;

      return text;
    }

    /**
     * Copia o resumo formatado diretamente para a área de transferência do usuário
     * @param {Array<Object>} bills
     * @param {Object} kpis
     * @returns {Promise<boolean>}
     */
    async copySummaryToClipboard(bills, kpis) {
      const summary = this.generateFormattedSummary(bills, kpis);
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(summary);
          return true;
        } else {
          // Fallback para navegadores legados ou ambientes sem clipboard API
          const textArea = document.createElement('textarea');
          textArea.value = summary;
          textArea.style.position = 'fixed';
          textArea.style.left = '-999999px';
          textArea.style.top = '-999999px';
          document.body.appendChild(textArea);
          textArea.focus();
          textArea.select();
          const successful = document.execCommand('copy');
          document.body.removeChild(textArea);
          return successful;
        }
      } catch (err) {
        console.error('Falha ao copiar para clipboard:', err);
        return false;
      }
    }

    /**
     * Exporta as despesas de um mês selecionado para planilha Excel (.csv formatado para Excel em português)
     * @param {Array<Object>} bills Todas as contas cadastradas
     * @param {number} year Ano
     * @param {number} monthIndex Mês (0 a 11)
     * @param {string} monthLabel Rótulo amigável (ex: 'Novembro de 2026')
     */
    exportMonthToExcel(bills, year, monthIndex, monthLabel) {
      const monthBills = window.BillService.getMonthBills(bills, year, monthIndex);
      if (!monthBills || monthBills.length === 0) {
        window.UIManager.showToast(`Não há despesas cadastradas para o mês de ${monthLabel}.`, 'info');
        return;
      }

      const cleanMonth = (monthLabel || `mes_${monthIndex + 1}_${year}`)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '_');
      const filename = `despesas_pagas_${cleanMonth}.csv`;

      this.exportToCSV(monthBills, filename);
      window.UIManager.showToast(`Planilha Excel de ${monthLabel} exportada com sucesso!`, 'success');
    }

    /**
     * Gera o documento PDF formal em formato A4 com o cabeçalho oficial do 2º Oficial de SJC,
     * resumo financeiro consolidado, totais por unidade e a tabela completa item a item.
     * Retorna a instância do jsPDF, Base64, Data URI, Blob e helper de download.
     * @param {Array<Object>} bills
     * @param {Object} kpis
     * @param {Object} options
     * @returns {Object} { doc, filename, base64, dataUri, blob, download }
     */
    generatePDF(bills = [], kpis = {}, options = {}) {
      const now = new Date();
      const dateFormatted = now.toLocaleDateString('pt-BR');
      const timeFormatted = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const format = window.AppConfig.utils.formatBRL;

      const isCategoryReport = Boolean(options.isCategoryReport);
      const isPortalReport = Boolean(options.isPortalReport);
      const categoryLabel = (options.categoryLabel || '').toUpperCase();
      const periodLabel = options.periodLabel || options.monthLabel || 'Período Vigente';
      const portalRubricas = window.AppConfig.PORTAL_TJSP_RUBRICAS || [];
      const portalTotals =
        window.BillService && typeof window.BillService.getPortalTotalsFromBills === 'function'
          ? window.BillService.getPortalTotalsFromBills(bills || [])
          : { rows: [], totalCount: 0, totalPaid: 0, totalPending: 0, grandTotal: 0 };
      const showPortalTotals = isPortalReport;

      let filename = 'relatorio_despesas.pdf';
      if (isCategoryReport && options.categoryLabel) {
        const cleanCat = options.categoryLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '_');
        filename = `relatorio_categoria_${cleanCat}_${now.getFullYear()}.pdf`;
      } else if (options.monthLabel) {
        const cleanMonth = options.monthLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '_');
        filename = `relatorio_despesas_${cleanMonth}.pdf`;
      } else {
        const todayISO = window.AppConfig.utils.toISODateString();
        filename = `relatorio_despesas_${todayISO}.pdf`;
      }

      // Se jsPDF estiver disponível no navegador
      if (window.jspdf && window.jspdf.jsPDF) {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({
          orientation: 'portrait',
          unit: 'mm',
          format: 'a4',
          compress: true
        });

        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const margin = 10;

        // 1. Cabeçalho Institucional - Faixa Verde Esmeralda Corporativa
        doc.setFillColor(6, 95, 70); // #065f46
        doc.rect(margin, 8, pageWidth - (margin * 2), 22, 'F');

        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.text('2º OFICIAL DE REGISTRO DE IMÓVEIS, RTD E RCPJ DE SÃO JOSÉ DOS CAMPOS', margin + 4, 15);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.text('Oficial: Luiza Dias Seghese Fogolin  •  Sistema de Gestão Financeira', margin + 4, 21);
        doc.text(`Emissão: ${dateFormatted} às ${timeFormatted}`, pageWidth - margin - 4, 21, { align: 'right' });

        doc.setFontSize(7.5);
        doc.setTextColor(209, 250, 229); // #d1fae5
        doc.text('Demonstrativo Oficial de Despesas e Prestação de Contas', margin + 4, 26);

        // 2. Título do Relatório
        doc.setTextColor(6, 78, 59);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        const reportTitle = isPortalReport
          ? `RELATÓRIO PORTAL EXTRAJUDICIAL TJSP: ${categoryLabel}`
          : isCategoryReport
          ? `RELATÓRIO INDEPENDENTE DE DESPESAS: CATEGORIA ${categoryLabel}`
          : 'RELATÓRIO DE DESPESAS PARA PAGAR';
        doc.text(reportTitle, margin, 36.5);
        if (periodLabel) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(71, 85, 105);
          doc.text(`Período: ${periodLabel}`, pageWidth - margin, 36.5, { align: 'right' });
        }

        // 3. Totais Financeiros (Cards de Resumo)
        const totalAmount = bills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const paidBills = bills.filter((b) => b.effectiveStatus === 'pago');
        const pendingBills = bills.filter((b) => b.effectiveStatus !== 'pago');
        const overdueBills = bills.filter((b) => b.effectiveStatus === 'atrasado');

        const totalPaid = paidBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const totalPending = pendingBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const pctPaid = totalAmount > 0 ? ((totalPaid / totalAmount) * 100).toFixed(0) : 0;

        const cardY = 40.5;
        const cardWidth = (pageWidth - (margin * 2) - 6) / 3;
        const cardHeight = 15;

        // Card 1: Contas Pagas (Verde)
        doc.setFillColor(236, 253, 245); // #ecfdf5
        doc.setDrawColor(167, 243, 208); // #a7f3d0
        doc.roundedRect(margin, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(6, 95, 70);
        doc.text('CONTAS PAGAS', margin + 3, cardY + 4.5);
        doc.setFontSize(10.5);
        doc.text(format(totalPaid), margin + 3, cardY + 10);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.text(`${paidBills.length} conta(s) (${pctPaid}%)`, margin + 3, cardY + 13.5);

        // Card 2: Aguardando Pagamento (Âmbar)
        const card2X = margin + cardWidth + 3;
        doc.setFillColor(255, 251, 235); // #fffbeb
        doc.setDrawColor(253, 230, 138); // #fde68a
        doc.roundedRect(card2X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(146, 64, 14);
        doc.text('AGUARDANDO PAGAMENTO', card2X + 3, cardY + 4.5);
        doc.setFontSize(10.5);
        doc.text(format(totalPending), card2X + 3, cardY + 10);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.text(`${pendingBills.length} conta(s)${overdueBills.length > 0 ? ` (${overdueBills.length} atrasada(s))` : ''}`, card2X + 3, cardY + 13.5);

        // Card 3: Total Geral (Cinza Escuro)
        const card3X = card2X + cardWidth + 3;
        doc.setFillColor(248, 250, 252); // #f8fafc
        doc.setDrawColor(226, 232, 240); // #e2e8f0
        doc.roundedRect(card3X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        doc.text('TOTAL GERAL', card3X + 3, cardY + 4.5);
        doc.setFontSize(10.5);
        doc.text(format(totalAmount), card3X + 3, cardY + 10);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.text(`${bills.length} despesa(s) no período`, card3X + 3, cardY + 13.5);

        // 4. Tabela Detalhada com AutoTable
        const tableStartY = cardY + cardHeight + 4;
        const tableHeaders = [
          ['#', 'Local', 'Tipo', 'Descrição da Despesa', isPortalReport ? 'Conta / Categoria TJSP' : 'Categoria', 'Vencimento', 'Situação / Pgto', 'NF / Doc', 'Valor (R$)']
        ];

        const tableBody = bills.map((b, idx) => {
          const loc = b.location === 'CG' ? 'LD' : (b.location || 'LD');
          const tipo = b.expenseType === 'variavel' ? 'V' : 'F';
          const cat = isPortalReport
            ? (b.portalRubricaLabel || portalRubricas.find((r) => r.id === b.portalRubrica)?.label || b.portalRubrica || (b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros')
            : ((b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros');
          const venc = window.AppConfig.utils.formatDate(b.dueDate);
          let situacao = 'Aguardando Pagamento';
          if (b.effectiveStatus === 'pago') {
            situacao = b.paymentDate ? `Pago em ${window.AppConfig.utils.formatDate(b.paymentDate)}` : 'Pago';
          } else if (b.effectiveStatus === 'atrasado') {
            situacao = 'ATRASADO';
          }
          const docNum = b.invoiceNumber ? `NF: ${b.invoiceNumber}` : (b.documentNumber ? `Doc: ${b.documentNumber}` : '-');
          const val = format(b.amount);

          return [
            String(idx + 1),
            loc,
            tipo,
            b.description || '',
            cat,
            venc,
            situacao,
            docNum,
            val
          ];
        });

        if (tableBody.length === 0) {
          tableBody.push(['-', '-', '-', 'Nenhuma despesa para o período selecionado.', '-', '-', '-', '-', 'R$ 0,00']);
        }

        doc.autoTable({
          head: tableHeaders,
          body: tableBody,
          startY: tableStartY,
          margin: { left: margin, right: margin, bottom: 14 },
          theme: 'striped',
          styles: {
            font: 'helvetica',
            fontSize: 7.2,
            cellPadding: 1.8,
            overflow: 'linebreak',
            valign: 'middle'
          },
          headStyles: {
            fillColor: [4, 120, 87], // #047857
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            halign: 'left'
          },
          columnStyles: {
            0: { halign: 'center', cellWidth: 7 }, // #
            1: { halign: 'center', cellWidth: 12, fontStyle: 'bold' }, // Local
            2: { halign: 'center', cellWidth: 10 }, // Tipo
            3: { cellWidth: 'auto', fontStyle: 'bold' }, // Descrição
            4: { cellWidth: isPortalReport ? 38 : 26 }, // Categoria / Conta TJSP
            5: { halign: 'center', cellWidth: 20 }, // Vencimento
            6: { halign: 'center', cellWidth: 28 }, // Situação
            7: { halign: 'center', cellWidth: 22 }, // NF / Doc
            8: { halign: 'right', cellWidth: 24, fontStyle: 'bold' } // Valor
          },
          didParseCell: function (data) {
            if (data.section === 'body' && data.column.index === 6) {
              const text = String(data.cell.raw);
              if (text.startsWith('Pago')) {
                data.cell.styles.textColor = [5, 150, 105];
                data.cell.styles.fontStyle = 'bold';
              } else if (text === 'ATRASADO') {
                data.cell.styles.textColor = [225, 29, 72];
                data.cell.styles.fontStyle = 'bold';
              } else {
                data.cell.styles.textColor = [217, 119, 6];
              }
            }
          },
          didDrawPage: function (data) {
            // Rodapé Oficial em todas as páginas com legenda
            const str = `Página ${data.pageNumber}`;
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7);
            doc.setTextColor(115, 115, 115);

            // Linha divisória
            doc.setDrawColor(220, 220, 220);
            doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);

            // Legenda no rodapé
            doc.setFont('helvetica', 'bold');
            doc.text('LEGENDA: LD - LIVRO DIÁRIO  •  REC - RECOLHIMENTO SEMANAL  •  SE - SAÍDA EXTRA', margin, pageHeight - 6.5);
            doc.setFont('helvetica', 'normal');
            doc.text(str, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
            doc.text('2º Oficial de Registro de Imóveis de São José dos Campos - SP • Documento Oficial Interno', margin, pageHeight - 3);
          }
        });

        // 5. Tabela Consolidada de Totais por Conta / Categoria do Portal TJSP
        if (showPortalTotals && portalTotals.rows.length > 0) {
          let summaryY = (doc.lastAutoTable?.finalY || tableStartY) + 7;
          if (summaryY > pageHeight - 38) {
            doc.addPage();
            summaryY = 14;
          }

          doc.setTextColor(30, 58, 138); // indigo-900
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.text('TOTAIS POR CONTA / CATEGORIA DO PORTAL TJSP', margin, summaryY);

          const portalSummaryHeaders = [
            ['Grupo', 'Conta / Categoria do Portal TJSP', 'Qtd', 'Pago (R$)', 'A Pagar (R$)', 'Total (R$)']
          ];
          const portalSummaryBody = portalTotals.rows.map((r) => [
            r.groupShortLabel || '',
            r.rubricaLabel || r.rubricaId,
            String(r.count),
            format(r.paidTotal),
            format(r.pendingTotal),
            format(r.total)
          ]);
          portalSummaryBody.push([
            'TOTAL',
            `Total Apurado no Portal TJSP (${portalTotals.rows.length} ${portalTotals.rows.length === 1 ? 'conta' : 'contas'})`,
            String(portalTotals.totalCount),
            format(portalTotals.totalPaid),
            format(portalTotals.totalPending),
            format(portalTotals.grandTotal)
          ]);

          const totalRowIdx = portalSummaryBody.length - 1;
          doc.autoTable({
            head: portalSummaryHeaders,
            body: portalSummaryBody,
            startY: summaryY + 2.5,
            margin: { left: margin, right: margin, bottom: 14 },
            theme: 'striped',
            styles: {
              font: 'helvetica',
              fontSize: 7.5,
              cellPadding: 2,
              overflow: 'linebreak',
              valign: 'middle'
            },
            headStyles: {
              fillColor: [49, 46, 129], // #312e81 (indigo-900)
              textColor: [255, 255, 255],
              fontStyle: 'bold',
              halign: 'left'
            },
            columnStyles: {
              0: { cellWidth: 26, fontStyle: 'bold' },
              1: { cellWidth: 'auto', fontStyle: 'bold' },
              2: { halign: 'center', cellWidth: 12 },
              3: { halign: 'right', cellWidth: 26 },
              4: { halign: 'right', cellWidth: 26 },
              5: { halign: 'right', cellWidth: 28, fontStyle: 'bold' }
            },
            didParseCell: function (data) {
              if (data.section === 'body' && data.row.index === totalRowIdx) {
                data.cell.styles.fillColor = [224, 231, 255]; // #e0e7ff
                data.cell.styles.textColor = [30, 27, 75]; // #1e1b4b
                data.cell.styles.fontStyle = 'bold';
              } else if (data.section === 'body' && data.column.index === 3) {
                data.cell.styles.textColor = [5, 150, 105];
              } else if (data.section === 'body' && data.column.index === 4) {
                data.cell.styles.textColor = [180, 83, 9];
              }
            },
            didDrawPage: function (data) {
              const str = `Página ${data.pageNumber}`;
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7);
              doc.setTextColor(115, 115, 115);
              doc.setDrawColor(220, 220, 220);
              doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
              doc.setFont('helvetica', 'bold');
              doc.text('LEGENDA: LD - LIVRO DIÁRIO  •  REC - RECOLHIMENTO SEMANAL  •  SE - SAÍDA EXTRA', margin, pageHeight - 6.5);
              doc.setFont('helvetica', 'normal');
              doc.text(str, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
              doc.text('2º Oficial de Registro de Imóveis de São José dos Campos - SP • Documento Oficial Interno', margin, pageHeight - 3);
            }
          });
        }

        const dataUri = doc.output('datauristring');
        const base64 = dataUri.split(',')[1] || '';
        const blob = doc.output('blob');

        return {
          doc,
          filename,
          base64,
          dataUri,
          blob,
          download: () => doc.save(filename)
        };
      } else {
        // Fallback básico caso o script jsPDF do CDN ainda não esteja disponível
        const summary = this.generateFormattedSummary(bills, kpis, options);
        const blob = new Blob([summary], { type: 'text/plain;charset=utf-8' });
        const base64 = btoa(unescape(encodeURIComponent(summary)));
        return {
          doc: null,
          filename: filename.replace('.pdf', '.txt'),
          base64,
          dataUri: 'data:text/plain;base64,' + base64,
          blob,
          download: () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = filename.replace('.pdf', '.txt');
            link.click();
          }
        };
      }
    }

    /**
     * Helper para download imediato do relatório em PDF
     */
    downloadPDF(bills = [], kpis = {}, options = {}) {
      const pdf = this.generatePDF(bills, kpis, options);
      if (pdf && pdf.download) {
        pdf.download();
        return true;
      }
      return false;
    }

    /**
     * Exportação independente em PDF (A4) contendo EXCLUSIVAMENTE os lançamentos filtrados
     * na tela atual de Contas a Pagar — sem vínculo com outros relatórios ou com o Portal TJSP.
     * @param {Array<Object>} bills Lista exata exibida na tela (`this.filteredBills`)
     * @param {Object} options { filterLabel, filename }
     * @returns {boolean}
     */
    downloadFilteredPagePDF(bills = [], options = {}) {
      const list = Array.isArray(bills) ? bills : [];
      if (list.length === 0) return false;

      const now = new Date();
      const dateFormatted = now.toLocaleDateString('pt-BR');
      const timeFormatted = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const format = window.AppConfig.utils.formatBRL;
      const filterLabel = options.filterLabel || 'Filtro atual da página';
      const filename = options.filename || `despesas_filtradas_${window.AppConfig.utils.toISODateString()}.pdf`;

      if (!(window.jspdf && window.jspdf.jsPDF)) {
        return false;
      }

      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 10;

      // 1. Cabeçalho Institucional
      doc.setFillColor(6, 95, 70);
      doc.rect(margin, 8, pageWidth - (margin * 2), 20, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text('2º OFICIAL DE REGISTRO DE IMÓVEIS, RTD E RCPJ DE SÃO JOSÉ DOS CAMPOS', margin + 4, 15);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text('Exportação Direta da Tela — Contas a Pagar (Somente Filtro Atual)', margin + 4, 21);
      doc.text(`Emissão: ${dateFormatted} às ${timeFormatted}`, pageWidth - margin - 4, 21, { align: 'right' });

      // 2. Título e Descrição do Filtro Aplicado
      doc.setTextColor(6, 78, 59);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.text('LANÇAMENTOS FILTRADOS', margin, 34.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      const splitFilter = doc.splitTextToSize(`Filtro aplicado: ${filterLabel}`, pageWidth - (margin * 2));
      doc.text(splitFilter, margin, 39.5);
      const filterBottomY = 39.5 + (splitFilter.length - 1) * 3.8;

      // 3. Totais Calculados Exclusivamente sobre os Itens Filtrados
      const totalAmount = list.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
      const paidBills = list.filter((b) => b.effectiveStatus === 'pago');
      const pendingBills = list.filter((b) => b.effectiveStatus !== 'pago');
      const totalPaid = paidBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
      const totalPending = pendingBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);

      const cardY = filterBottomY + 3.5;
      const cardWidth = (pageWidth - (margin * 2) - 6) / 3;
      const cardHeight = 14;

      // Card Pago
      doc.setFillColor(236, 253, 245);
      doc.setDrawColor(167, 243, 208);
      doc.roundedRect(margin, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(6, 95, 70);
      doc.text('PAGO (NO FILTRO)', margin + 3, cardY + 4.5);
      doc.setFontSize(10);
      doc.text(format(totalPaid), margin + 3, cardY + 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.text(`${paidBills.length} conta(s)`, margin + 3, cardY + 12.8);

      // Card Aguardando
      const card2X = margin + cardWidth + 3;
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(253, 230, 138);
      doc.roundedRect(card2X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(146, 64, 14);
      doc.text('AGUARDANDO (NO FILTRO)', card2X + 3, cardY + 4.5);
      doc.setFontSize(10);
      doc.text(format(totalPending), card2X + 3, cardY + 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.text(`${pendingBills.length} conta(s)`, card2X + 3, cardY + 12.8);

      // Card Total Filtrado
      const card3X = card2X + cardWidth + 3;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(card3X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(30, 41, 59);
      doc.text('TOTAL FILTRADO', card3X + 3, cardY + 4.5);
      doc.setFontSize(10);
      doc.text(format(totalAmount), card3X + 3, cardY + 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.text(`${list.length} conta(s) exibida(s)`, card3X + 3, cardY + 12.8);

      // 4. Tabela Exclusiva dos Lançamentos Filtrados
      const tableHeaders = [
        ['#', 'Local', 'F/V', 'Descrição da Despesa', 'Categoria', 'Vencimento', 'Situação / Pgto', 'NF / Doc', 'Valor (R$)']
      ];

      const tableBody = list.map((b, idx) => {
        const loc = b.location === 'CG' ? 'LD' : (b.location || 'LD');
        const tipo = b.expenseType === 'variavel' ? 'V' : 'F';
        const cat = (b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros';
        const venc = window.AppConfig.utils.formatDate(b.dueDate);
        let situacao = 'Aguardando Pagamento';
        if (b.effectiveStatus === 'pago') {
          situacao = b.paymentDate ? `Pago em ${window.AppConfig.utils.formatDate(b.paymentDate)}` : 'Pago';
        } else if (b.effectiveStatus === 'atrasado') {
          situacao = 'ATRASADO';
        }
        const docNum = b.invoiceNumber ? `NF: ${b.invoiceNumber}` : (b.documentNumber ? `Doc: ${b.documentNumber}` : '-');
        return [
          String(idx + 1),
          loc,
          tipo,
          b.description || '',
          cat,
          venc,
          situacao,
          docNum,
          format(b.amount)
        ];
      });

      tableBody.push([
        '',
        '',
        '',
        `TOTAL DO FILTRO (${list.length} ${list.length === 1 ? 'conta' : 'contas'})`,
        '',
        '',
        '',
        '',
        format(totalAmount)
      ]);

      const totalRowIdx = tableBody.length - 1;

      doc.autoTable({
        head: tableHeaders,
        body: tableBody,
        startY: cardY + cardHeight + 4,
        margin: { left: margin, right: margin, bottom: 14 },
        theme: 'striped',
        styles: {
          font: 'helvetica',
          fontSize: 7.2,
          cellPadding: 1.8,
          overflow: 'linebreak',
          valign: 'middle'
        },
        headStyles: {
          fillColor: [4, 120, 87],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'left'
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 7 },
          1: { halign: 'center', cellWidth: 11, fontStyle: 'bold' },
          2: { halign: 'center', cellWidth: 9 },
          3: { cellWidth: 'auto', fontStyle: 'bold' },
          4: { cellWidth: 26 },
          5: { halign: 'center', cellWidth: 20 },
          6: { halign: 'center', cellWidth: 28 },
          7: { halign: 'center', cellWidth: 22 },
          8: { halign: 'right', cellWidth: 24, fontStyle: 'bold' }
        },
        didParseCell: function (data) {
          if (data.section === 'body' && data.row.index === totalRowIdx) {
            data.cell.styles.fillColor = [209, 250, 229];
            data.cell.styles.textColor = [6, 78, 59];
            data.cell.styles.fontStyle = 'bold';
          } else if (data.section === 'body' && data.column.index === 6) {
            const text = String(data.cell.raw);
            if (text.startsWith('Pago')) {
              data.cell.styles.textColor = [5, 150, 105];
              data.cell.styles.fontStyle = 'bold';
            } else if (text === 'ATRASADO') {
              data.cell.styles.textColor = [225, 29, 72];
              data.cell.styles.fontStyle = 'bold';
            } else {
              data.cell.styles.textColor = [217, 119, 6];
            }
          }
        },
        didDrawPage: function (data) {
          const str = `Página ${data.pageNumber}`;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7);
          doc.setTextColor(115, 115, 115);
          doc.setDrawColor(220, 220, 220);
          doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
          doc.setFont('helvetica', 'bold');
          doc.text('LEGENDA: LD - LIVRO DIÁRIO  •  REC - RECOLHIMENTO SEMANAL  •  SE - SAÍDA EXTRA', margin, pageHeight - 6.5);
          doc.setFont('helvetica', 'normal');
          doc.text(str, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
          doc.text('2º Oficial de Registro de Imóveis de São José dos Campos - SP • Exportação de Filtro', margin, pageHeight - 3);
        }
      });

      doc.save(filename);
      return true;
    }

    /**
     * Exporta a consolidação mensal de "Despesas por Categoria" para CSV (Excel UTF-8 BOM)
     * @param {Object} summary Retorno de BillService.getCategoryMonthlySummary()
     * @param {Object} [options={}] { filename }
     * @returns {boolean}
     */
    exportCategorySummaryCSV(summary, options = {}) {
      const rows = Array.isArray(summary?.rows) ? summary.rows : [];
      if (rows.length === 0) return false;

      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const fmtNum = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
      const headers = [
        'Competência',
        'Categoria',
        'Qtd. Lançamentos',
        'Valor Pago (R$)',
        'Valor Aguardando (R$)',
        'Total da Categoria (R$)',
        '% do Mês'
      ];

      const csvRows = rows.map((r) => [
        esc(summary.periodKey || ''),
        esc(r.categoryLabel || ''),
        esc(r.count),
        esc(fmtNum(r.paidTotal)),
        esc(fmtNum(r.pendingTotal)),
        esc(fmtNum(r.total)),
        esc(`${(Number(r.percentage) || 0).toFixed(1).replace('.', ',')}%`)
      ].join(';'));

      const kpis = summary.kpis || {};
      csvRows.push([
        esc(summary.periodKey || ''),
        esc(`TOTAL GERAL (${rows.length} ${rows.length === 1 ? 'categoria' : 'categorias'})`),
        esc(kpis.totalCount || 0),
        esc(fmtNum(kpis.paidAmount || 0)),
        esc(fmtNum(kpis.pendingAmount || 0)),
        esc(fmtNum(kpis.totalAmount || 0)),
        esc('100,0%')
      ].join(';'));

      const csvContent = '\uFEFF' + [headers.map(esc).join(';'), ...csvRows].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = options.filename || `despesas_por_categoria_${summary.periodKey || window.AppConfig.utils.toISODateString()}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    }

    /**
     * Gera e baixa o PDF (A4) da consolidação mensal "Despesas por Categoria"
     * @param {Object} summary Retorno de BillService.getCategoryMonthlySummary()
     * @param {Object} [options={}] { periodLabel, filterLabel, filename }
     * @returns {boolean}
     */
    downloadCategorySummaryPDF(summary, options = {}) {
      const rows = Array.isArray(summary?.rows) ? summary.rows : [];
      if (rows.length === 0) return false;
      if (!(window.jspdf && window.jspdf.jsPDF)) return false;

      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 10;
      const now = new Date();
      const dateFormatted = now.toLocaleDateString('pt-BR');
      const timeFormatted = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const format = window.AppConfig.utils.formatBRL;
      const kpis = summary.kpis || {};
      const periodLabel = options.periodLabel || summary.periodKey || '';
      const filterLabel = options.filterLabel || periodLabel;
      const filename = options.filename || `despesas_por_categoria_${summary.periodKey || window.AppConfig.utils.toISODateString()}.pdf`;

      // 1. Cabeçalho Institucional
      doc.setFillColor(6, 95, 70);
      doc.rect(margin, 8, pageWidth - (margin * 2), 20, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text('2º OFICIAL DE REGISTRO DE IMÓVEIS, RTD E RCPJ DE SÃO JOSÉ DOS CAMPOS', margin + 4, 15);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text('Demonstrativo Consolidado — Despesas por Categoria', margin + 4, 21);
      doc.text(`Emissão: ${dateFormatted} às ${timeFormatted}`, pageWidth - margin - 4, 21, { align: 'right' });

      // 2. Título e Filtros
      doc.setTextColor(6, 78, 59);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.text(`DESPESAS POR CATEGORIA — ${String(periodLabel).toUpperCase()}`, margin, 34.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      const splitFilter = doc.splitTextToSize(`Filtros: ${filterLabel}`, pageWidth - (margin * 2));
      doc.text(splitFilter, margin, 39.5);
      const filterBottomY = 39.5 + (splitFilter.length - 1) * 3.8;

      // 3. Cards de Resumo (4 KPIs)
      const cardY = filterBottomY + 3.5;
      const gap = 2.5;
      const cardWidth = (pageWidth - (margin * 2) - (gap * 3)) / 4;
      const cardHeight = 14.5;

      const drawCard = (idx, title, valueText, subText, fillRGB, borderRGB, titleRGB, valueRGB) => {
        const x = margin + idx * (cardWidth + gap);
        doc.setFillColor(...fillRGB);
        doc.setDrawColor(...borderRGB);
        doc.roundedRect(x, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(...titleRGB);
        doc.text(title, x + 2.5, cardY + 4.3);
        doc.setFontSize(8.8);
        doc.setTextColor(...valueRGB);
        doc.text(String(valueText).slice(0, 22), x + 2.5, cardY + 9.4);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.3);
        doc.setTextColor(71, 85, 105);
        doc.text(String(subText).slice(0, 26), x + 2.5, cardY + 12.8);
      };

      const topCat = kpis.topCategory;
      drawCard(0, 'TOTAL NO MÊS', format(kpis.totalAmount || 0), `${kpis.totalCount || 0} lanç. em ${rows.length} cat.`, [248, 250, 252], [203, 213, 225], [51, 65, 85], [15, 23, 42]);
      drawCard(1, 'TOTAL PAGO', format(kpis.paidAmount || 0), `${kpis.paidCount || 0} despesa(s) paga(s)`, [236, 253, 245], [167, 243, 208], [6, 95, 70], [4, 120, 87]);
      drawCard(2, 'TOTAL AGUARDANDO', format(kpis.pendingAmount || 0), `${kpis.pendingCount || 0} despesa(s) em aberto`, [255, 251, 235], [253, 230, 138], [146, 64, 14], [180, 83, 9]);
      drawCard(
        3,
        'MAIOR GASTO',
        topCat ? topCat.categoryLabel : '—',
        topCat ? `${format(topCat.total)} (${topCat.percentage.toFixed(1)}%)` : 'Sem movimento',
        [240, 253, 250],
        [153, 246, 228],
        [15, 118, 110],
        [17, 94, 89]
      );

      // 4. Tabela Consolidada por Categoria
      const tableHeaders = [['Categoria', 'Qtd.', 'Valor Pago (R$)', 'Aguardando (R$)', 'Total (R$)', '% Mês']];
      const tableBody = rows.map((r) => [
        r.categoryLabel,
        String(r.count),
        format(r.paidTotal),
        format(r.pendingTotal),
        format(r.total),
        `${r.percentage.toFixed(1).replace('.', ',')}%`
      ]);
      tableBody.push([
        `TOTAL GERAL (${rows.length} ${rows.length === 1 ? 'categoria' : 'categorias'})`,
        String(kpis.totalCount || 0),
        format(kpis.paidAmount || 0),
        format(kpis.pendingAmount || 0),
        format(kpis.totalAmount || 0),
        '100,0%'
      ]);
      const totalRowIdx = tableBody.length - 1;

      doc.autoTable({
        head: tableHeaders,
        body: tableBody,
        startY: cardY + cardHeight + 4.5,
        margin: { left: margin, right: margin, bottom: 14 },
        theme: 'striped',
        styles: {
          font: 'helvetica',
          fontSize: 7.8,
          cellPadding: 2.2,
          overflow: 'linebreak',
          valign: 'middle'
        },
        headStyles: {
          fillColor: [15, 118, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'left'
        },
        columnStyles: {
          0: { cellWidth: 'auto', fontStyle: 'bold' },
          1: { halign: 'center', cellWidth: 15 },
          2: { halign: 'right', cellWidth: 28 },
          3: { halign: 'right', cellWidth: 28 },
          4: { halign: 'right', cellWidth: 30, fontStyle: 'bold' },
          5: { halign: 'right', cellWidth: 18, fontStyle: 'bold' }
        },
        didParseCell: function (data) {
          if (data.section === 'body' && data.row.index === totalRowIdx) {
            data.cell.styles.fillColor = [204, 251, 241];
            data.cell.styles.textColor = [17, 94, 89];
            data.cell.styles.fontStyle = 'bold';
          } else if (data.section === 'body' && data.column.index === 2) {
            data.cell.styles.textColor = [5, 150, 105];
          } else if (data.section === 'body' && data.column.index === 3) {
            data.cell.styles.textColor = [180, 83, 9];
          }
        },
        didDrawPage: function (data) {
          const str = `Página ${data.pageNumber}`;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7);
          doc.setTextColor(115, 115, 115);
          doc.setDrawColor(220, 220, 220);
          doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
          doc.setFont('helvetica', 'bold');
          doc.text('LEGENDA: LD - LIVRO DIÁRIO  •  REC - RECOLHIMENTO SEMANAL  •  SE - SAÍDA EXTRA', margin, pageHeight - 6.5);
          doc.setFont('helvetica', 'normal');
          doc.text(str, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
          doc.text('2º Oficial de Registro de Imóveis de São José dos Campos - SP • Despesas por Categoria', margin, pageHeight - 3);
        }
      });

      doc.save(filename);
      return true;
    }
  }

  window.ExportService = new ExportService();
})(window);
