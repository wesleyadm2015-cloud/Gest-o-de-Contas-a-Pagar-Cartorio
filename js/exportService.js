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
      const catLabel = (options.categoryLabel || '').toUpperCase();
      const periodLabel = options.periodLabel || '';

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
          const cat = (b.categoryMeta && b.categoryMeta.label) || b.category || 'Outros';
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
      const categoryLabel = (options.categoryLabel || '').toUpperCase();
      const periodLabel = options.periodLabel || options.monthLabel || 'Período Vigente';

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
        const reportTitle = isCategoryReport
          ? `RELATÓRIO INDEPENDENTE DE DESPESAS: CATEGORIA ${categoryLabel}`
          : (options.monthLabel ? `RELATÓRIO DE DESPESAS PARA PAGAR - ${options.monthLabel.toUpperCase()}` : 'RELATÓRIO CONSOLIDADO DE DESPESAS PARA PAGAR');
        doc.text(reportTitle, margin, 36);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(75, 85, 99);
        doc.text(`Período de Referência: ${periodLabel}   |   Total de Lançamentos: ${bills.length} conta(s)`, margin, 41);

        // 3. Totais Financeiros (Cards de Resumo)
        const totalAmount = bills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const paidBills = bills.filter((b) => b.effectiveStatus === 'pago');
        const pendingBills = bills.filter((b) => b.effectiveStatus !== 'pago');
        const overdueBills = bills.filter((b) => b.effectiveStatus === 'atrasado');

        const totalPaid = paidBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const totalPending = pendingBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
        const pctPaid = totalAmount > 0 ? ((totalPaid / totalAmount) * 100).toFixed(0) : 0;

        const cardY = 44;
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

        // 4. Faixa de Totais por Unidade (LD, REC, SE)
        const unitY = cardY + cardHeight + 2.5;
        doc.setFillColor(245, 245, 245);
        doc.setDrawColor(225, 225, 225);
        doc.roundedRect(margin, unitY, pageWidth - (margin * 2), 6.5, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(50, 50, 50);

        const unitsTexts = ['LD', 'REC', 'SE'].map((loc) => {
          const locBills = bills.filter((b) => (b.location === 'CG' ? 'LD' : (b.location || 'LD')) === loc);
          const locTotal = locBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
          const locPaid = locBills.filter((b) => b.effectiveStatus === 'pago').reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
          const locPending = locTotal - locPaid;
          return `UNIDADE ${loc}: ${format(locTotal)} (Pago: ${format(locPaid)} | A Pagar: ${format(locPending)})`;
        });
        doc.text(unitsTexts.join('   •   '), margin + 3, unitY + 4.5);

        // 5. Tabela Detalhada com AutoTable
        const tableStartY = unitY + 9;
        const tableHeaders = [
          ['#', 'Local', 'Tipo', 'Descrição da Despesa', 'Categoria', 'Vencimento', 'Situação / Pgto', 'NF / Doc', 'Valor (R$)']
        ];

        const tableBody = bills.map((b, idx) => {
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
            4: { cellWidth: 26 }, // Categoria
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
  }

  window.ExportService = new ExportService();
})(window);
