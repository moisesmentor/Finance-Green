import { describe, it, expect } from 'bun:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  formatDisplayCurrency,
  getBankUpdateInfo,
  getHeroProjectionCopy,
  getPreviousMonthComparison,
  isPeriodFutureSaoPaulo,
} from '../summaryPresentation';
import { SummaryCards } from '../../components/SummaryCards';
import { BankAccount, FinancialSummary, Transaction } from '../../types';

const makeAccount = (overrides: Partial<BankAccount> = {}): BankAccount => ({
  id: 'acc-1',
  name: 'Nubank',
  type: 'checking',
  currentBalance: 5000,
  color: '#820ad1',
  lastUpdatedAt: Date.now(),
  createdAt: Date.now(),
  ...overrides,
});

const makeSummary = (overrides: Partial<FinancialSummary> = {}): FinancialSummary => ({
  totalIncome: 16000,
  paidIncome: 11200,
  pendingIncome: 4800,
  totalExpense: 11619.55,
  netBalance: 4380.45,
  realizedNetBalance: 2779.45,
  paidExpense: 8420.55,
  pendingExpense: 3199,
  savingsRate: 27.38,
  totalBudgetLimit: 13000,
  budgetPercentageUsed: 89.38,
  ...overrides,
});

describe('Summary Presentation & Hero Card Redesign', () => {
  describe('getBankUpdateInfo (Saldo Manual)', () => {
    const now = new Date('2026-12-26T15:00:00Z').getTime();
    const dayMs = 24 * 60 * 60 * 1000;

    it('identifica atualização feita hoje, há 1 dia e há 3 dias', () => {
      expect(getBankUpdateInfo([makeAccount({ lastUpdatedAt: now - 3600_000 })], now).label).toBe('Atualizado hoje');
      expect(getBankUpdateInfo([makeAccount({ lastUpdatedAt: now - 1 * dayMs })], now).label).toBe('Atualizado há 1 dia');
      expect(getBankUpdateInfo([makeAccount({ lastUpdatedAt: now - 3 * dayMs })], now).label).toBe('Atualizado há 3 dias');
    });

    it('sinaliza aviso discreto quando alguma conta ativa passa de 30 dias sem atualização', () => {
      const info = getBankUpdateInfo([makeAccount({ lastUpdatedAt: now - 35 * dayMs })], now);
      expect(info.isOutdated).toBe(true);
      expect(info.label).toBe('Saldo pode estar desatualizado');
      expect(info.actionLabel).toBe('Atualizar');
    });

    it('ignora contas arquivadas e trata ausência de contas ativas', () => {
      const info = getBankUpdateInfo([makeAccount({ isArchived: true })], now);
      expect(info.hasAccounts).toBe(false);
      expect(info.label).toBe('Nenhuma conta cadastrada');
      expect(info.actionLabel).toBe('Cadastrar');
    });
  });

  describe('getPreviousMonthComparison (Comparação em Reais)', () => {
    const prevTxs: Transaction[] = [
      {
        id: 't1',
        description: 'Salário Nov',
        amount: 10000,
        type: 'income',
        categoryId: 'salario',
        date: '2026-11-05',
        paymentMethod: 'pix',
        status: 'paid',
        createdAt: 1,
      },
      {
        id: 't2',
        description: 'Despesas Nov',
        amount: 7000,
        type: 'expense',
        categoryId: 'moradia',
        date: '2026-11-10',
        paymentMethod: 'pix',
        status: 'paid',
        createdAt: 2,
      },
    ];

    it('exibe diferença em reais quando o mês atual está melhor que o anterior', () => {
      const comp = getPreviousMonthComparison(prevTxs, { year: 2026, month: 11 }, 4500, true);
      expect(comp).not.toBeNull();
      expect(comp!.isMore).toBe(true);
      expect(comp!.text).toContain('1.500,00');
      expect(comp!.text).toContain('a mais que em novembro');
    });

    it('exibe diferença em reais quando o mês atual está abaixo do anterior', () => {
      const comp = getPreviousMonthComparison(prevTxs, { year: 2026, month: 11 }, -8003.55, true);
      expect(comp).not.toBeNull();
      expect(comp!.isMore).toBe(false);
      expect(comp!.text).toContain('11.003,55');
      expect(comp!.text).toContain('a menos que em novembro');
    });

    it('esconde a comparação quando o mês anterior não tem lançamentos', () => {
      const comp = getPreviousMonthComparison(prevTxs, { year: 2026, month: 5 }, 2000, true);
      expect(comp).toBeNull();
    });

    it('esconde a comparação quando o mês atual está sem lançamentos', () => {
      const comp = getPreviousMonthComparison(prevTxs, { year: 2026, month: 11 }, 0, false);
      expect(comp).toBeNull();
    });

    it('respeita o modo ocultar valores na frase de comparação', () => {
      const comp = getPreviousMonthComparison(prevTxs, { year: 2026, month: 11 }, 4500, true, true);
      expect(comp?.text).toBe('R$ ••••• a mais que em novembro');
    });
  });

  describe('getHeroProjectionCopy & Estados Especiais', () => {
    const refPeriod = { year: 2026, month: 11 }; // Dezembro 2026

    it('gera frase positiva quando sobra no fim do mês >= 0', () => {
      const copy = getHeroProjectionCopy({
        totalInBanks: 10000,
        pendingIncome: 2000,
        pendingExpense: 1500,
        projectedBalance: 10500,
        hasTransactions: true,
        period: refPeriod,
        referencePeriod: refPeriod,
      });
      expect(copy.isNegative).toBe(false);
      expect(copy.prefix).toBe('Se tudo for recebido e pago, termina o mês com ');
      expect(copy.highlightAmount).toBe(10500);
      expect(copy.tooltip).toContain('Quanto sobra no fim do mês = dinheiro nas contas hoje');
    });

    it('gera frase de alerta sem vermelho quando sobra no fim do mês < 0', () => {
      const copy = getHeroProjectionCopy({
        totalInBanks: 4200,
        pendingIncome: 3500,
        pendingExpense: 11503.55,
        projectedBalance: -3803.55,
        hasTransactions: true,
        period: refPeriod,
        referencePeriod: refPeriod,
      });
      expect(copy.isNegative).toBe(true);
      expect(copy.prefix).toBe('Atenção: pode faltar ');
      expect(copy.highlightAmount).toBe(3803.55);
      expect(copy.suffix).toBe(' no fim do mês');
    });

    it('adapta a frase corretamente para mês futuro e mês sem dados', () => {
      const futurePeriod = { year: 2027, month: 0 }; // Janeiro 2027
      expect(isPeriodFutureSaoPaulo(futurePeriod, refPeriod)).toBe(true);

      const futureCopy = getHeroProjectionCopy({
        totalInBanks: 8000,
        pendingIncome: 5000,
        pendingExpense: 3000,
        projectedBalance: 10000,
        hasTransactions: true,
        period: futurePeriod,
        referencePeriod: refPeriod,
      });
      expect(futureCopy.prefix).toBe('Previsão para o fim de janeiro: ');

      const emptyCopy = getHeroProjectionCopy({
        totalInBanks: 8000,
        pendingIncome: 0,
        pendingExpense: 0,
        projectedBalance: 8000,
        hasTransactions: false,
        period: refPeriod,
        referencePeriod: refPeriod,
      });
      expect(emptyCopy.prefix).toContain('Sem movimentações pendentes');
    });
  });

  describe('Renderização SSR do componente SummaryCards', () => {
    const sampleTx: Transaction = {
      id: 'tx-1',
      description: 'Salário',
      amount: 16000,
      type: 'income',
      categoryId: 'salario',
      date: '2026-12-05',
      paymentMethod: 'pix',
      status: 'paid',
      createdAt: 1,
    };

    it('renderiza estado POSITIVO com degradê verde, tabela completa e linguagem popular', () => {
      const html = renderToString(
        React.createElement(SummaryCards, {
          summary: makeSummary(),
          transactions: [sampleTx],
          allTransactions: [sampleTx],
          period: { year: 2026, month: 11 },
          bankAccounts: [makeAccount({ currentBalance: 14850 })],
          onOpenBudgets: () => {},
          onOpenBankAccounts: () => {},
        })
      );

      expect(html).toContain('Dinheiro nas contas hoje');
      expect(html).toContain('Se tudo for recebido e pago, termina o mês com');
      expect(html).toContain('Entradas e saídas do mês');
      expect(html).toContain('Já aconteceu');
      expect(html).toContain('Ainda falta');
      expect(html).toContain('Total do mês');
      expect(html).toContain('Ainda vou receber');
      expect(html).toContain('Ainda vou pagar');
      expect(html).toContain('Ver detalhes do mês');
      expect(html).toContain('Resultado do mês:');
      expect(html).toContain('Você guardou');
      expect(html).toContain('from-[#064e3b]');

      // Garante ausência de termos antigos confusos
      expect(html).not.toContain('SALDO LÍQUIDO');
      expect(html).not.toContain('0.0% poupado');
      expect(html).not.toContain('+12% vs');
      expect(html).not.toContain('Aguardando:');
      expect(html).not.toContain('Realizado:');
      expect(html).not.toContain('Previsto:');
    });

    it('renderiza estado NEGATIVO com degradê âmbar/laranja-escuro (sem vermelho) e sem "% poupado"', () => {
      const negSummary = makeSummary({
        totalIncome: 11373.61,
        paidIncome: 7873.61,
        pendingIncome: 3500,
        totalExpense: 19377.16,
        paidExpense: 7873.61,
        pendingExpense: 11503.55,
        netBalance: -8003.55,
        savingsRate: 0,
      });

      const html = renderToString(
        React.createElement(SummaryCards, {
          summary: negSummary,
          transactions: [sampleTx],
          allTransactions: [sampleTx],
          period: { year: 2026, month: 11 },
          bankAccounts: [makeAccount({ currentBalance: 4200 })],
          onOpenBudgets: () => {},
          onOpenBankAccounts: () => {},
        })
      );

      expect(html).toContain('from-[#78350f]');
      expect(html).toContain('Atenção: pode faltar');
      expect(html).not.toContain('Você guardou');
      expect(html).not.toContain('poupado');
    });

    it('respeita o modo ocultar valores (hideValues=true)', () => {
      const html = renderToString(
        React.createElement(SummaryCards, {
          summary: makeSummary(),
          transactions: [sampleTx],
          allTransactions: [sampleTx],
          period: { year: 2026, month: 11 },
          bankAccounts: [makeAccount({ currentBalance: 14850 })],
          hideValues: true,
          onOpenBudgets: () => {},
          onOpenBankAccounts: () => {},
        })
      );

      expect(html).toContain('R$ •••••');
      expect(html).not.toContain('14.850,00');
      expect(formatDisplayCurrency(14850, true)).toBe('R$ •••••');
    });
  });
});
