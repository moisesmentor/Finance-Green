import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  TrendingDown,
  Check,
  AlertTriangle,
  Wallet
} from 'lucide-react';
import { FinancialSummary, Transaction, MonthPeriod, BankAccount, BankBalanceDisplayMode } from '../types';
import { getDueDateStatus } from '../utils/formatters';
import { MONTH_NAMES } from '../utils/constants';
import { getSaoPauloCurrentPeriod } from '../utils/brazilDate';
import {
  formatDisplayCurrency,
  getBankUpdateInfo,
  getHeroProjectionCopy,
  getPreviousMonthComparison,
} from '../utils/summaryPresentation';
import { AnimatedCounter } from './AnimatedCounter';

export interface SummaryCardsProps {
  summary: FinancialSummary;
  transactions?: Transaction[];
  allTransactions?: Transaction[];
  period?: MonthPeriod;
  bankAccounts?: BankAccount[];
  bankDisplayMode?: BankBalanceDisplayMode;
  hideValues?: boolean;
  onOpenBudgets: () => void;
  onOpenBankAccounts?: () => void;
  onMarkAsPaid?: (id: string) => void;
  children?: React.ReactNode;
}

interface HelpTooltipProps {
  text: string;
  align?: 'left' | 'right';
  label?: string;
}

const HelpTooltip: React.FC<HelpTooltipProps> = ({ text, align = 'left', label = 'Ajuda' }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center align-middle ml-1.5 group/help"
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(prev => !prev);
        }}
        className="w-5 h-5 sm:w-4 sm:h-4 rounded-full bg-white/20 hover:bg-white/30 focus:outline-none focus:ring-2 focus:ring-white/60 text-white text-[10px] font-extrabold inline-flex items-center justify-center cursor-pointer select-none transition-colors"
      >
        ?
      </button>
      <span
        role="tooltip"
        className={`absolute bottom-full ${
          align === 'right' ? 'right-0' : 'left-0'
        } mb-2 w-64 max-w-[82vw] p-2.5 rounded-xl bg-zinc-950 text-white text-[11px] leading-relaxed font-normal shadow-xl border border-white/15 z-50 text-left ${
          open ? 'block' : 'hidden group-hover/help:block'
        }`}
      >
        {text}
      </span>
    </span>
  );
};

export const SummaryCards: React.FC<SummaryCardsProps> = ({
  summary,
  transactions = [],
  allTransactions,
  period,
  bankAccounts = [],
  hideValues = false,
  onOpenBudgets,
  onOpenBankAccounts,
  onMarkAsPaid,
  children,
}) => {
  const [isMobileDetailsOpen, setIsMobileDetailsOpen] = useState(false);

  const isBudgetExceeded = summary.budgetPercentageUsed > 100;
  const remainingBudget = Math.max(0, summary.totalBudgetLimit - summary.totalExpense);

  // 1. Período atual no fuso oficial do Brasil
  const currentPeriod = useMemo(() => {
    if (period) return period;
    return getSaoPauloCurrentPeriod();
  }, [period]);

  const currentMonthName = useMemo(() => {
    return MONTH_NAMES[currentPeriod.month]?.toLowerCase() || 'mês';
  }, [currentPeriod]);

  const hasTransactions = transactions.length > 0;

  // 2. Valores existentes de entradas e saídas (fórmulas intactas)
  const paidIncome = summary.paidIncome ?? (summary.totalIncome > 0 ? summary.totalIncome : 0);
  const pendingIncome = summary.pendingIncome ?? 0;

  // 3. Saldo em contas e projeção para o fim do mês (fórmulas intactas)
  const totalInBanks = useMemo(() => {
    if (!bankAccounts || bankAccounts.length === 0) return 0;
    return bankAccounts
      .filter(a => !a.isArchived)
      .reduce((acc, a) => acc + (a.currentBalance || 0), 0);
  }, [bankAccounts]);

  const bankUpdateInfo = useMemo(() => {
    return getBankUpdateInfo(bankAccounts);
  }, [bankAccounts]);

  const projectedBalance = useMemo(() => {
    return totalInBanks + pendingIncome - summary.pendingExpense;
  }, [totalInBanks, pendingIncome, summary.pendingExpense]);

  const projectionCopy = useMemo(() => {
    return getHeroProjectionCopy({
      totalInBanks,
      pendingIncome,
      pendingExpense: summary.pendingExpense,
      projectedBalance,
      hasTransactions,
      period: currentPeriod,
      hideValues,
    });
  }, [
    totalInBanks,
    pendingIncome,
    summary.pendingExpense,
    projectedBalance,
    hasTransactions,
    currentPeriod,
    hideValues,
  ]);

  // 4. Comparação em reais com o mês anterior (somente se houver dados comparáveis)
  const previousComparison = useMemo(() => {
    return getPreviousMonthComparison(
      allTransactions,
      currentPeriod,
      summary.netBalance,
      hasTransactions,
      hideValues
    );
  }, [allTransactions, currentPeriod, summary.netBalance, hasTransactions, hideValues]);

  // Exibir "% guardado" apenas quando o resultado do mês for estritamente positivo
  const showSavingsRate = summary.netBalance > 0 && summary.savingsRate > 0;

  // 5. Mini-gráfico (sparkline) do fluxo acumulado diário do mês
  const sparkline = useMemo(() => {
    const daysInMonth = new Date(currentPeriod.year, currentPeriod.month + 1, 0).getDate();
    const dailyNet = Array(daysInMonth).fill(0);

    for (const t of transactions) {
      if (t.date) {
        const parts = t.date.split('-');
        if (parts.length === 3) {
          const d = parseInt(parts[2], 10);
          if (d >= 1 && d <= daysInMonth) {
            if (t.type === 'income') dailyNet[d - 1] += t.amount;
            else if (t.type === 'expense') dailyNet[d - 1] -= t.amount;
          }
        }
      }
    }

    let running = 0;
    const cumulative = dailyNet.map(val => {
      running += val;
      return running;
    });

    const min = Math.min(...cumulative, 0);
    const max = Math.max(...cumulative, 100);
    const range = max - min || 1;

    const pts = cumulative.map((val, idx) => {
      const x = (idx / (daysInMonth - 1 || 1)) * 320;
      const y = 46 - ((val - min) / range) * 36;
      return { x, y };
    });

    if (pts.length < 2) {
      return {
        path: 'M 0,44 L 320,44',
        area: 'M 0,44 L 320,44 L 320,56 L 0,56 Z',
        lastPt: { x: 320, y: 44 },
      };
    }

    let path = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const cx = (prev.x + curr.x) / 2;
      path += ` Q ${prev.x.toFixed(1)},${prev.y.toFixed(1)} ${cx.toFixed(1)},${((prev.y + curr.y) / 2).toFixed(1)}`;
    }
    const last = pts[pts.length - 1];
    path += ` T ${last.x.toFixed(1)},${last.y.toFixed(1)}`;
    const area = `${path} L ${last.x.toFixed(1)},56 L ${pts[0].x.toFixed(1)},56 Z`;

    return { path, area, lastPt: last };
  }, [transactions, currentPeriod]);

  // 6. "Vence em breve" — contas dos próximos 7 dias ou em atraso
  const upcomingBills = useMemo(() => {
    const source = allTransactions && allTransactions.length > 0 ? allTransactions : transactions;
    const pendingExpenses = source.filter(
      t => t.type === 'expense' && t.status === 'pending' && t.date
    );

    const items = pendingExpenses
      .map(t => {
        const status = getDueDateStatus(t.date);
        return {
          ...t,
          dueStatus: status,
        };
      })
      .filter(t => {
        return (
          t.dueStatus.urgency === 'overdue' ||
          t.dueStatus.urgency === 'today' ||
          (t.dueStatus.diffDays >= 0 && t.dueStatus.diffDays <= 7)
        );
      });

    items.sort((a, b) => a.dueStatus.diffDays - b.dueStatus.diffDays);
    return items.slice(0, 5);
  }, [allTransactions, transactions]);

  const scrollToAlerts = () => {
    const el = document.getElementById('due-alerts-banner') || document.getElementById('transaction-list');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const formatShortDayMonth = (dateStr: string) => {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const day = parseInt(parts[2], 10);
      const mIdx = parseInt(parts[1], 10) - 1;
      const mShort = MONTH_NAMES[mIdx]?.slice(0, 3) || '';
      return `${day} ${mShort}`;
    }
    return dateStr;
  };

  const isNegativeProjection = projectionCopy.isNegative;

  // Degradê verde (positivo >= 0) vs âmbar/laranja-escuro (negativo < 0 — sem vermelho)
  // Todos os pares texto/fundo respeitam contraste WCAG AA >= 4.5:1
  const heroGradientClass = isNegativeProjection
    ? 'bg-gradient-to-br from-[#78350f] via-[#92400e] to-[#b45309] shadow-amber-950/20'
    : 'bg-gradient-to-br from-[#064e3b] via-[#065f46] to-[#047857] shadow-emerald-950/20';

  const bankHelpText =
    'Soma de todo o dinheiro que você tem hoje nas suas contas bancárias e carteira cadastradas.';
  const resultHelpText =
    'Resultado do mês é a diferença entre todas as entradas e saídas lançadas neste mês, sem somar o dinheiro que já estava nas contas.';

  return (
    <section id="section-summary-cards" className="flex flex-col gap-5">

      {/* =================================================================== */}
      {/* LINHA 1: CARD HERÓI LARGURA TOTAL — DINHEIRO NAS CONTAS HOJE        */}
      {/* =================================================================== */}
      <div
        id="card-summary-balance"
        className={`${heroGradientClass} text-white rounded-[28px] p-4 sm:p-6 shadow-xl relative overflow-hidden transition-colors duration-300`}
      >
        {/* Brilho sutil ambiente */}
        <div className="absolute -top-20 -right-20 w-64 h-64 rounded-full bg-white/10 blur-3xl pointer-events-none" />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-center relative z-10">

          {/* ZONA ESQUERDA (Desktop 6 cols | Mobile coluna única) */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-3 sm:gap-3.5 min-w-0">

            {/* Cabeçalho: Título + Atualização manual do saldo */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center">
                <span className="text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-white/95">
                  Dinheiro nas contas hoje
                </span>
                <HelpTooltip text={bankHelpText} label="O que é dinheiro nas contas hoje" />
              </div>

              {/* Desktop: pílula completa com data e link Atualizar */}
              <div
                className={`hidden sm:inline-flex items-center gap-2 text-xs px-3 py-1 rounded-full ${
                  bankUpdateInfo.isOutdated
                    ? 'bg-black/40 border border-amber-200/45 text-amber-100'
                    : 'bg-black/25 border border-white/15 text-white/95'
                }`}
              >
                {bankUpdateInfo.isOutdated && (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                )}
                <span className="font-medium">{bankUpdateInfo.label}</span>
                {onOpenBankAccounts && (
                  <>
                    <span className="opacity-50">·</span>
                    <button
                      type="button"
                      onClick={onOpenBankAccounts}
                      className="font-bold underline hover:text-white cursor-pointer"
                    >
                      {bankUpdateInfo.actionLabel}
                    </button>
                  </>
                )}
              </div>

              {/* Mobile: botão tocável >= 44px para abrir Bancos */}
              {onOpenBankAccounts && (
                <button
                  type="button"
                  onClick={onOpenBankAccounts}
                  className="sm:hidden min-h-[44px] -my-2.5 px-2 text-xs font-bold underline text-white/95 flex items-center cursor-pointer"
                >
                  {bankUpdateInfo.actionLabel}
                </button>
              )}
            </div>

            {/* Valor Herói com clamp() — nunca quebra de linha nem encosta nas bordas */}
            <div className="min-w-0">
              <div
                className="font-extrabold tracking-tight tabular-nums text-white whitespace-nowrap leading-[1.08]"
                style={{ fontSize: 'clamp(1.65rem, 4.2vw, 2.65rem)' }}
              >
                <AnimatedCounter value={totalInBanks} hideValues={hideValues} />
              </div>
              {totalInBanks === 0 && onOpenBankAccounts && !hideValues && (
                <button
                  type="button"
                  onClick={onOpenBankAccounts}
                  className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-white/90 underline hover:text-white cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Informar saldo das suas contas</span>
                </button>
              )}
            </div>

            {/* Frase de projeção para o fim do mês (não depende só de cor: ícone + texto) */}
            <div>
              <div
                className={`inline-flex items-start sm:items-center gap-2 text-xs sm:text-sm font-semibold text-white px-3.5 py-2.5 rounded-2xl border max-w-full ${
                  isNegativeProjection
                    ? 'bg-black/30 border-amber-200/35'
                    : 'bg-black/20 border-white/15'
                }`}
              >
                {isNegativeProjection ? (
                  <AlertTriangle className="w-4 h-4 text-amber-200 shrink-0 mt-0.5 sm:mt-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#86efac] shrink-0 mt-0.5 sm:mt-0" />
                )}
                <span className="leading-snug">
                  {projectionCopy.prefix}
                  <strong
                    className={`tabular-nums font-extrabold whitespace-nowrap ${
                      isNegativeProjection ? 'text-amber-100' : 'text-white'
                    }`}
                  >
                    {formatDisplayCurrency(projectionCopy.highlightAmount, hideValues)}
                  </strong>
                  {projectionCopy.suffix}
                  <HelpTooltip
                    text={projectionCopy.tooltip}
                    label="Como é calculado quanto sobra no fim do mês"
                  />
                </span>
              </div>
            </div>

            {/* Mobile: texto discreto de última atualização */}
            <div
              className={`sm:hidden text-[11px] flex items-center gap-1.5 ${
                bankUpdateInfo.isOutdated ? 'text-amber-100 font-semibold' : 'text-white/85'
              }`}
            >
              {bankUpdateInfo.isOutdated && <AlertTriangle className="w-3.5 h-3.5 text-amber-200 shrink-0" />}
              <span>{bankUpdateInfo.label}</span>
            </div>

            {/* Desktop: Resultado do mês + contexto (% guardado e diferença em reais vs mês anterior) */}
            <div className="hidden sm:block space-y-1.5 pt-0.5">
              {hasTransactions ? (
                <div className="text-xs sm:text-[13px] text-white/95 font-medium flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="font-bold text-white">Resultado do mês:</span>
                  <span>
                    Entrou <strong className="tabular-nums text-white">{formatDisplayCurrency(summary.totalIncome, hideValues)}</strong>
                  </span>
                  <span className="opacity-60">·</span>
                  <span>
                    saiu <strong className="tabular-nums text-white">{formatDisplayCurrency(summary.totalExpense, hideValues)}</strong>
                  </span>
                  <span className="opacity-60">·</span>
                  <span>
                    diferença{' '}
                    <strong className="tabular-nums text-white">
                      {formatDisplayCurrency(summary.netBalance, hideValues, { showPositiveSign: true })}
                    </strong>
                  </span>
                  <HelpTooltip text={resultHelpText} label="O que é resultado do mês" />
                </div>
              ) : (
                <div className="text-xs text-white/85 font-medium">
                  Nenhum lançamento registrado neste mês.
                </div>
              )}

              {(showSavingsRate || previousComparison) && (
                <div className="text-xs text-white/95 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {showSavingsRate && (
                    <span className="font-semibold">
                      Você guardou <strong>{summary.savingsRate.toFixed(0)}%</strong> do que recebeu
                    </span>
                  )}
                  {showSavingsRate && previousComparison && <span className="opacity-50">·</span>}
                  {previousComparison && (
                    <span className="inline-flex items-center gap-1 font-semibold">
                      {previousComparison.isMore ? (
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#86efac]" />
                      ) : (
                        <ArrowDownRight className="w-3.5 h-3.5 text-amber-200" />
                      )}
                      <span>{previousComparison.text}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Desktop: Mini-gráfico (sparkline) compacto */}
            <div className="hidden sm:block pt-0.5 w-full">
              <svg
                className="w-full h-10 overflow-visible"
                viewBox="0 0 320 56"
                fill="none"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="heroSparkGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={sparkline.area} fill="url(#heroSparkGradient)" />
                <path
                  d={sparkline.path}
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  style={{ filter: 'drop-shadow(0 2px 5px rgba(255, 255, 255, 0.35))' }}
                />
                <circle
                  cx={sparkline.lastPt.x}
                  cy={sparkline.lastPt.y}
                  r="4"
                  fill="#ffffff"
                  className="motion-safe:animate-ping"
                  opacity="0.45"
                />
                <circle cx={sparkline.lastPt.x} cy={sparkline.lastPt.y} r="4" fill="#ffffff" />
              </svg>
            </div>

          </div>

          {/* =============================================================== */}
          {/* ZONA DIREITA (Desktop 6 cols): Tabela "Entradas e saídas do mês" */}
          {/* =============================================================== */}
          <div className="hidden sm:block lg:col-span-6 min-w-0">
            <div className="bg-black/30 backdrop-blur-xs rounded-2xl p-4 sm:p-5 border border-white/15">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  Entradas e saídas do mês
                </h3>
                <span className="text-[11px] font-semibold text-white/85 capitalize">
                  {currentMonthName}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/15 text-[11px] font-semibold text-white/90">
                      <th className="pb-2.5 pr-2 font-semibold" aria-label="Tipo" />
                      <th className="pb-2.5 px-2 text-right font-semibold whitespace-nowrap">
                        Já aconteceu
                      </th>
                      <th className="pb-2.5 px-2 text-right font-semibold whitespace-nowrap">
                        Ainda falta
                      </th>
                      <th className="pb-2.5 pl-2 text-right font-semibold whitespace-nowrap">
                        Total do mês
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10 text-xs sm:text-sm tabular-nums">
                    {/* Linha 1: Entradas (em verde claro alto contraste) */}
                    <tr>
                      <td className="py-3.5 pr-2 font-bold text-[#86efac] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#86efac]" />
                          Entradas
                        </span>
                      </td>
                      <td className="py-3.5 px-2 text-right font-semibold text-[#bbf7d0] whitespace-nowrap">
                        {formatDisplayCurrency(paidIncome, hideValues)}
                      </td>
                      <td className="py-3.5 px-2 text-right font-semibold text-[#86efac] whitespace-nowrap">
                        {formatDisplayCurrency(pendingIncome, hideValues)}
                      </td>
                      <td className="py-3.5 pl-2 text-right font-extrabold text-[#bbf7d0] whitespace-nowrap">
                        {formatDisplayCurrency(summary.totalIncome, hideValues)}
                      </td>
                    </tr>

                    {/* Linha 2: Saídas (em tom neutro claro — sem vermelho) */}
                    <tr>
                      <td className="py-3.5 pr-2 font-bold text-white whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-white/85" />
                          Saídas
                        </span>
                      </td>
                      <td className="py-3.5 px-2 text-right font-semibold text-white/90 whitespace-nowrap">
                        {formatDisplayCurrency(summary.paidExpense, hideValues)}
                      </td>
                      <td className="py-3.5 px-2 text-right font-semibold text-white whitespace-nowrap">
                        {formatDisplayCurrency(summary.pendingExpense, hideValues)}
                      </td>
                      <td className="py-3.5 pl-2 text-right font-extrabold text-white whitespace-nowrap">
                        {formatDisplayCurrency(summary.totalExpense, hideValues)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Rodapé da tabela: Quanto sobra no fim do mês */}
              <div className="mt-3 pt-3 border-t border-white/15 flex items-center justify-between gap-2 text-xs text-white/95">
                <span className="flex items-center font-medium">
                  Quanto sobra no fim {projectionCopy.isFutureMonth ? `de ${currentMonthName}` : 'do mês'}
                  <HelpTooltip
                    text={projectionCopy.tooltip}
                    align="right"
                    label="Fórmula de quanto sobra no fim do mês"
                  />
                </span>
                <span
                  className={`font-extrabold text-sm tabular-nums whitespace-nowrap ${
                    isNegativeProjection ? 'text-amber-100' : 'text-[#bbf7d0]'
                  }`}
                >
                  {formatDisplayCurrency(projectedBalance, hideValues)}
                </span>
              </div>
            </div>
          </div>

          {/* =============================================================== */}
          {/* MOBILE (< sm): Dois blocos rápidos + Painel "Ver detalhes do mês" */}
          {/* =============================================================== */}
          <div className="sm:hidden space-y-3">
            {/* Dois blocos lado a lado: Ainda vou receber | Ainda vou pagar */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-black/25 rounded-2xl p-3 border border-white/15 min-w-0">
                <span className="block text-[11px] font-semibold text-white/90 mb-1">
                  Ainda vou receber
                </span>
                <span
                  className="block font-extrabold tabular-nums text-[#86efac] whitespace-nowrap"
                  style={{ fontSize: 'clamp(0.85rem, 3.8vw, 1.05rem)' }}
                >
                  {formatDisplayCurrency(pendingIncome, hideValues)}
                </span>
              </div>
              <div className="bg-black/25 rounded-2xl p-3 border border-white/15 min-w-0">
                <span className="block text-[11px] font-semibold text-white/90 mb-1">
                  Ainda vou pagar
                </span>
                <span
                  className="block font-extrabold tabular-nums text-white whitespace-nowrap"
                  style={{ fontSize: 'clamp(0.85rem, 3.8vw, 1.05rem)' }}
                >
                  {formatDisplayCurrency(summary.pendingExpense, hideValues)}
                </span>
              </div>
            </div>

            {/* Botão expansível "Ver detalhes do mês" (área tocável >= 44px) */}
            <div>
              <button
                type="button"
                id="btn-mobile-month-details"
                aria-expanded={isMobileDetailsOpen}
                onClick={() => setIsMobileDetailsOpen(prev => !prev)}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-black/25 hover:bg-black/35 border border-white/15 flex items-center justify-between text-xs font-bold text-white cursor-pointer transition-colors"
              >
                <span>{isMobileDetailsOpen ? 'Ocultar detalhes do mês' : 'Ver detalhes do mês'}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    isMobileDetailsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isMobileDetailsOpen && (
                <div className="mt-2.5 space-y-2.5">
                  {/* Card Entradas */}
                  <div className="bg-black/30 rounded-2xl p-3 border border-white/15 space-y-1.5 text-xs">
                    <div className="font-extrabold text-[#86efac] flex items-center justify-between">
                      <span>Entradas</span>
                      <span className="tabular-nums">{formatDisplayCurrency(summary.totalIncome, hideValues)}</span>
                    </div>
                    <div className="flex justify-between text-white/90">
                      <span>Já aconteceu</span>
                      <span className="font-semibold tabular-nums text-[#bbf7d0]">
                        {formatDisplayCurrency(paidIncome, hideValues)}
                      </span>
                    </div>
                    <div className="flex justify-between text-white/90">
                      <span>Ainda falta</span>
                      <span className="font-semibold tabular-nums text-[#86efac]">
                        {formatDisplayCurrency(pendingIncome, hideValues)}
                      </span>
                    </div>
                  </div>

                  {/* Card Saídas (neutro claro, sem vermelho) */}
                  <div className="bg-black/30 rounded-2xl p-3 border border-white/15 space-y-1.5 text-xs">
                    <div className="font-extrabold text-white flex items-center justify-between">
                      <span>Saídas</span>
                      <span className="tabular-nums">{formatDisplayCurrency(summary.totalExpense, hideValues)}</span>
                    </div>
                    <div className="flex justify-between text-white/90">
                      <span>Já aconteceu</span>
                      <span className="font-semibold tabular-nums text-white">
                        {formatDisplayCurrency(summary.paidExpense, hideValues)}
                      </span>
                    </div>
                    <div className="flex justify-between text-white/90">
                      <span>Ainda falta</span>
                      <span className="font-semibold tabular-nums text-white">
                        {formatDisplayCurrency(summary.pendingExpense, hideValues)}
                      </span>
                    </div>
                  </div>

                  {/* Resultado do mês e contexto */}
                  <div className="bg-black/25 rounded-2xl p-3 border border-white/10 text-[11px] text-white/95 space-y-1 leading-relaxed">
                    {hasTransactions ? (
                      <>
                        <div>
                          <strong>Resultado do mês:</strong> entrou{' '}
                          <span className="tabular-nums font-semibold">
                            {formatDisplayCurrency(summary.totalIncome, hideValues)}
                          </span>{' '}
                          · saiu{' '}
                          <span className="tabular-nums font-semibold">
                            {formatDisplayCurrency(summary.totalExpense, hideValues)}
                          </span>{' '}
                          · diferença{' '}
                          <span className="tabular-nums font-bold">
                            {formatDisplayCurrency(summary.netBalance, hideValues, { showPositiveSign: true })}
                          </span>
                        </div>
                        {showSavingsRate && (
                          <div>
                            Você guardou <strong>{summary.savingsRate.toFixed(0)}%</strong> do que recebeu.
                          </div>
                        )}
                        {previousComparison && <div>{previousComparison.text}.</div>}
                      </>
                    ) : (
                      <div>Nenhum lançamento registrado neste mês.</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Mini-gráfico reduzido no mobile (oculto em telas muito pequenas < 360px) */}
            <div className="hidden min-[360px]:block pt-0.5 w-full">
              <svg
                className="w-full h-7 overflow-visible"
                viewBox="0 0 320 56"
                fill="none"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d={sparkline.area} fill="rgba(255,255,255,0.16)" />
                <path d={sparkline.path} stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" />
                <circle cx={sparkline.lastPt.x} cy={sparkline.lastPt.y} r="4" fill="#ffffff" />
              </svg>
            </div>
          </div>

        </div>
      </div>

      {/* =================================================================== */}
      {/* LINHA 2: RECEITAS E GASTOS LADO A LADO (ABAIXO DO CARD HERÓI)       */}
      {/* =================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">

        {/* CARD 2: RECEITAS */}
        <div
          id="card-summary-income"
          className="bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-white/10 rounded-[28px] p-5 sm:p-6 shadow-xs flex flex-col justify-between transition-all hover:shadow-md"
        >
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                RECEITAS
              </span>
              <span className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <TrendingUp className="w-4 h-4 stroke-[2.5]" />
              </span>
            </div>

            <div
              className="font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-white whitespace-nowrap"
              style={{ fontSize: 'clamp(1.4rem, 2.6vw, 1.875rem)' }}
            >
              <AnimatedCounter value={summary.totalIncome} hideValues={hideValues} />
            </div>

            <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-2 flex items-center gap-1">
              <span>{pendingIncome > 0 ? 'Ainda vou receber' : summary.totalIncome > 0 ? 'Tudo recebido' : 'Sem lançamentos'}</span>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-white/10 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400 flex-wrap">
            <span>
              Já recebi:{' '}
              <strong className="text-slate-800 dark:text-zinc-100 tabular-nums">
                {formatDisplayCurrency(paidIncome, hideValues)}
              </strong>
            </span>
            <span>
              Ainda vou receber:{' '}
              <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatDisplayCurrency(pendingIncome, hideValues)}
              </strong>
            </span>
          </div>
        </div>

        {/* CARD 3: GASTOS (vermelho reservado para estouro de teto) */}
        <div
          id="card-summary-expenses"
          className="bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-white/10 rounded-[28px] p-5 sm:p-6 shadow-xs flex flex-col justify-between transition-all hover:shadow-md"
        >
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                GASTOS
              </span>
              <span className="w-8 h-8 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <TrendingDown className="w-4 h-4 stroke-[2.5]" />
              </span>
            </div>

            <div
              className="font-extrabold tracking-tight tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap"
              style={{ fontSize: 'clamp(1.4rem, 2.6vw, 1.875rem)' }}
            >
              <AnimatedCounter value={summary.totalExpense} hideValues={hideValues} />
            </div>

            {/* Budget Progress Bar */}
            <div className="w-full bg-slate-100 dark:bg-zinc-800 rounded-full h-2 mt-3 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  isBudgetExceeded ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.min(100, summary.budgetPercentageUsed || 0)}%` }}
              />
            </div>

            <div
              className={`text-xs font-bold mt-2.5 ${
                isBudgetExceeded
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {summary.totalBudgetLimit > 0 ? (
                isBudgetExceeded
                  ? `${summary.budgetPercentageUsed.toFixed(0)}% do teto · excedeu ${formatDisplayCurrency(summary.totalExpense - summary.totalBudgetLimit, hideValues)}`
                  : `${summary.budgetPercentageUsed.toFixed(0)}% do teto · ${formatDisplayCurrency(remainingBudget, hideValues)} disponível`
              ) : (
                <button
                  onClick={onOpenBudgets}
                  className="hover:underline text-slate-500 dark:text-zinc-400 font-semibold cursor-pointer"
                >
                  Sem teto definido · Configurar
                </button>
              )}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-white/10 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400 flex-wrap">
            <span>
              Já paguei:{' '}
              <strong className="text-slate-800 dark:text-zinc-100 tabular-nums">
                {formatDisplayCurrency(summary.paidExpense, hideValues)}
              </strong>
            </span>
            <span>
              Ainda vou pagar:{' '}
              <strong className="text-rose-600 dark:text-rose-400 tabular-nums">
                {formatDisplayCurrency(summary.pendingExpense, hideValues)}
              </strong>
            </span>
          </div>
        </div>

      </div>

      {/* =================================================================== */}
      {/* LINHA 3: VENCE EM BREVE (5 cols) + GRÁFICOS DO MÊS (7 cols)         */}
      {/* =================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">

        {/* CARD 4: VENCE EM BREVE (PRÓXIMOS 7 DIAS) */}
        <div
          id="card-summary-due-soon"
          className="lg:col-span-5 bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-white/10 rounded-[28px] p-5 sm:p-6 shadow-xs flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-500" />
                Vence em breve
              </h3>
              <span className="text-xs font-semibold text-slate-400 dark:text-zinc-500">
                Próximos 7 dias
              </span>
            </div>

            {upcomingBills.length > 0 ? (
              <div className="space-y-2.5">
                {upcomingBills.map(bill => (
                  <div
                    key={bill.id}
                    className="flex items-center justify-between p-3.5 rounded-2xl bg-[#FFF8F2] dark:bg-amber-950/20 border border-amber-200/40 dark:border-amber-500/20 transition-all hover:border-amber-300 group/bill"
                  >
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          bill.dueStatus.urgency === 'overdue'
                            ? 'bg-rose-500 animate-pulse'
                            : 'bg-amber-500'
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                        {bill.description}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-zinc-500 shrink-0">
                        · {formatShortDayMonth(bill.date)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs sm:text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatDisplayCurrency(bill.amount, hideValues)}
                      </span>
                      {onMarkAsPaid && (
                        <button
                          onClick={() => onMarkAsPaid(bill.id)}
                          className="opacity-100 sm:opacity-0 sm:group-hover/bill:opacity-100 p-1.5 sm:p-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-all cursor-pointer"
                          title="Marcar como paga"
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-400 dark:text-zinc-500 font-medium flex flex-col items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <span>Tudo em dia para os próximos 7 dias!</span>
              </div>
            )}
          </div>

          <div className="pt-4 mt-2 text-right">
            <button
              onClick={scrollToAlerts}
              className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline font-bold inline-flex items-center gap-1 cursor-pointer min-h-[36px]"
            >
              Ver todas as pendências
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* GRÁFICOS DO MÊS (CHILDREN) OU FALLBACK DE TETO ORÇAMENTÁRIO */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {children ? (
            children
          ) : (
            <div className="bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-white/10 rounded-[28px] p-6 sm:p-7 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between mb-4">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  TETO ORÇAMENTÁRIO
                </span>
                <button
                  onClick={onOpenBudgets}
                  className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline font-bold cursor-pointer"
                >
                  Gerenciar
                </button>
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                {formatDisplayCurrency(summary.totalBudgetLimit, hideValues)}
              </div>
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-xs text-slate-500">
                <span>Consumido: {summary.budgetPercentageUsed.toFixed(0)}%</span>
                <span>Restante: {formatDisplayCurrency(remainingBudget, hideValues)}</span>
              </div>
            </div>
          )}
        </div>

      </div>

    </section>
  );
};
