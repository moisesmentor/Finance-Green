import { BankAccount, MonthPeriod, Transaction } from '../types';
import { formatCurrency } from './formatters';
import { MONTH_NAMES } from './constants';
import { getSaoPauloCurrentPeriod } from './brazilDate';

export interface BankUpdateInfo {
  hasAccounts: boolean;
  accountsCount: number;
  daysSinceUpdate: number | null;
  isOutdated: boolean;
  label: string;
  actionLabel: string;
}

export interface PreviousMonthComparison {
  diff: number;
  isMore: boolean;
  prevMonthName: string;
  text: string;
}

export interface HeroProjectionCopy {
  isNegative: boolean;
  isFutureMonth: boolean;
  hasTransactions: boolean;
  prefix: string;
  highlightAmount: number;
  suffix: string;
  tooltip: string;
}

/**
 * Formata valor monetário respeitando o modo de privacidade (ocultar valores).
 */
export function formatDisplayCurrency(
  value: number,
  hideValues = false,
  options?: { showPositiveSign?: boolean; absolute?: boolean }
): string {
  if (hideValues) return 'R$ •••••';
  const target = options?.absolute ? Math.abs(value) : value;
  const formattedAbs = formatCurrency(Math.abs(target));
  if (target < 0) return `-${formattedAbs}`;
  if (options?.showPositiveSign && target > 0) return `+${formattedAbs}`;
  return formattedAbs;
}

/**
 * Calcula o status de atualização manual do saldo das contas bancárias ativas.
 * Não altera nenhuma fórmula de saldo: apenas lê o timestamp `lastUpdatedAt` já salvo.
 */
export function getBankUpdateInfo(
  bankAccounts: BankAccount[],
  nowMs: number = Date.now()
): BankUpdateInfo {
  const activeAccounts = (bankAccounts || []).filter(a => !a.isArchived);
  const accountsCount = activeAccounts.length;

  if (accountsCount === 0) {
    return {
      hasAccounts: false,
      accountsCount: 0,
      daysSinceUpdate: null,
      isOutdated: false,
      label: 'Nenhuma conta cadastrada',
      actionLabel: 'Cadastrar',
    };
  }

  const timestamps = activeAccounts
    .map(a => Number(a.lastUpdatedAt) || 0)
    .filter(ts => ts > 0);

  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const isOutdated = activeAccounts.some(
    a => a.lastUpdatedAt && a.lastUpdatedAt < nowMs - thirtyDaysMs
  );

  if (timestamps.length === 0) {
    return {
      hasAccounts: true,
      accountsCount,
      daysSinceUpdate: null,
      isOutdated: false,
      label: 'Saldo ainda não atualizado',
      actionLabel: 'Atualizar',
    };
  }

  const latestUpdate = Math.max(...timestamps);
  const diffMs = Math.max(0, nowMs - latestUpdate);
  const daysSinceUpdate = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  let label = 'Atualizado hoje';
  if (isOutdated) {
    label = 'Saldo pode estar desatualizado';
  } else if (daysSinceUpdate === 1) {
    label = 'Atualizado há 1 dia';
  } else if (daysSinceUpdate > 1) {
    label = `Atualizado há ${daysSinceUpdate} dias`;
  }

  return {
    hasAccounts: true,
    accountsCount,
    daysSinceUpdate,
    isOutdated,
    label,
    actionLabel: 'Atualizar',
  };
}

/**
 * Compara o resultado do mês atual com o mês anterior em REAIS (sem percentuais confusos).
 * Retorna null quando o mês anterior não tem dados comparáveis ou quando a diferença é zero.
 */
export function getPreviousMonthComparison(
  allTransactions: Transaction[] | undefined,
  currentPeriod: MonthPeriod,
  currentNetBalance: number,
  hasCurrentTransactions: boolean,
  hideValues = false
): PreviousMonthComparison | null {
  if (!hasCurrentTransactions || !allTransactions || allTransactions.length === 0) {
    return null;
  }

  const prevPeriod =
    currentPeriod.month === 0
      ? { year: currentPeriod.year - 1, month: 11 }
      : { year: currentPeriod.year, month: currentPeriod.month - 1 };

  const targetPrefix = `${prevPeriod.year}-${String(prevPeriod.month + 1).padStart(2, '0')}`;
  const prevTxs = allTransactions.filter(t => t.date && t.date.startsWith(targetPrefix));

  if (prevTxs.length === 0) return null;

  let prevIncome = 0;
  let prevExpense = 0;
  for (const t of prevTxs) {
    if (t.type === 'income') prevIncome += t.amount;
    else if (t.type === 'expense') prevExpense += t.amount;
  }

  const prevNet = prevIncome - prevExpense;
  const diff = Math.round((currentNetBalance - prevNet) * 100) / 100;

  if (diff === 0) return null;

  const prevMonthName = MONTH_NAMES[prevPeriod.month]?.toLowerCase() || 'mês anterior';
  const isMore = diff > 0;
  const formattedDiff = formatDisplayCurrency(diff, hideValues, { absolute: true });

  return {
    diff,
    isMore,
    prevMonthName,
    text: `${formattedDiff} ${isMore ? 'a mais' : 'a menos'} que em ${prevMonthName}`,
  };
}

/**
 * Verifica se o período selecionado é um mês estritamente futuro em relação ao calendário de Brasília.
 */
export function isPeriodFutureSaoPaulo(
  period: MonthPeriod,
  referencePeriod: MonthPeriod = getSaoPauloCurrentPeriod()
): boolean {
  if (period.year > referencePeriod.year) return true;
  if (period.year === referencePeriod.year && period.month > referencePeriod.month) return true;
  return false;
}

/**
 * Gera os textos em linguagem popular para a linha de projeção de fim de mês.
 */
export function getHeroProjectionCopy(params: {
  totalInBanks: number;
  pendingIncome: number;
  pendingExpense: number;
  projectedBalance: number;
  hasTransactions: boolean;
  period: MonthPeriod;
  referencePeriod?: MonthPeriod;
  hideValues?: boolean;
}): HeroProjectionCopy {
  const {
    totalInBanks,
    pendingIncome,
    pendingExpense,
    projectedBalance,
    hasTransactions,
    period,
    referencePeriod,
    hideValues = false,
  } = params;

  const isNegative = projectedBalance < 0;
  const isFutureMonth = isPeriodFutureSaoPaulo(period, referencePeriod);
  const monthName = MONTH_NAMES[period.month]?.toLowerCase() || 'mês';

  const tooltip = `Quanto sobra no fim do mês = dinheiro nas contas hoje (${formatDisplayCurrency(totalInBanks, hideValues)}) + o que ainda vou receber (${formatDisplayCurrency(pendingIncome, hideValues)}) - o que ainda vou pagar (${formatDisplayCurrency(pendingExpense, hideValues)}).`;

  if (!hasTransactions) {
    return {
      isNegative,
      isFutureMonth,
      hasTransactions,
      prefix: isFutureMonth
        ? `Sem lançamentos previstos para ${monthName} — previsão de `
        : 'Sem movimentações pendentes — termina o mês com ',
      highlightAmount: projectedBalance,
      suffix: '',
      tooltip,
    };
  }

  if (isNegative) {
    return {
      isNegative: true,
      isFutureMonth,
      hasTransactions,
      prefix: 'Atenção: pode faltar ',
      highlightAmount: Math.abs(projectedBalance),
      suffix: isFutureMonth ? ` no fim de ${monthName}` : ' no fim do mês',
      tooltip,
    };
  }

  return {
    isNegative: false,
    isFutureMonth,
    hasTransactions,
    prefix: isFutureMonth
      ? `Previsão para o fim de ${monthName}: `
      : 'Se tudo for recebido e pago, termina o mês com ',
    highlightAmount: projectedBalance,
    suffix: '',
    tooltip,
  };
}
