import { GoogleGenAI, Type } from '@google/genai';

export type ServerPaymentMethod =
  | 'pix'
  | 'credit_card'
  | 'debit_card'
  | 'boleto'
  | 'cash'
  | 'transfer';

export interface ServerCategoryOption {
  id: string;
  name: string;
  type: 'expense' | 'income' | 'both';
}

// Espelho fiel das 14 categorias padrão de src/utils/constants.ts
export const DEFAULT_SERVER_CATEGORIES: ServerCategoryOption[] = [
  // Despesas
  { id: 'moradia', name: 'Moradia & Contas', type: 'expense' },
  { id: 'alimentacao', name: 'Alimentação & Mercado', type: 'expense' },
  { id: 'transporte', name: 'Transporte & Combustível', type: 'expense' },
  { id: 'saude', name: 'Saúde & Farmácia', type: 'expense' },
  { id: 'lazer', name: 'Lazer & Restaurantes', type: 'expense' },
  { id: 'educacao', name: 'Educação & Cursos', type: 'expense' },
  { id: 'compras', name: 'Compras & Vestuário', type: 'expense' },
  { id: 'servicos', name: 'Serviços & Assinaturas', type: 'expense' },
  { id: 'pets', name: 'Pets', type: 'expense' },
  { id: 'outros_gastos', name: 'Outros Gastos', type: 'expense' },
  // Receitas
  { id: 'salario', name: 'Salário Principal', type: 'income' },
  { id: 'freelance', name: 'Freelance & Extras', type: 'income' },
  { id: 'investimentos', name: 'Rendimentos & Dividendos', type: 'income' },
  { id: 'outras_receitas', name: 'Outras Entradas', type: 'income' },
];

export const PAYMENT_METHOD_LABELS: Record<ServerPaymentMethod, string> = {
  pix: 'Pix',
  credit_card: 'Cartão de Crédito',
  debit_card: 'Cartão de Débito',
  boleto: 'Boleto',
  cash: 'Dinheiro',
  transfer: 'Transferência',
};

const VALID_PAYMENT_METHODS = new Set<ServerPaymentMethod>([
  'pix',
  'credit_card',
  'debit_card',
  'boleto',
  'cash',
  'transfer',
]);

export interface ParsedTransactionDraft {
  type: 'expense' | 'income';
  amount: number;
  description: string;
  categoryId: string;
  categoryName: string;
  date: string; // YYYY-MM-DD (America/Sao_Paulo)
  paymentMethod: ServerPaymentMethod;
  paymentMethodMentioned: boolean;
  status: 'paid' | 'pending';
  confidence: number;
  usedFallbackCategory: boolean;
}

export type WhatsAppInterpretationResult =
  | { intent: 'transaction'; draft: ParsedTransactionDraft }
  | { intent: 'undo' }
  | { intent: 'help' }
  | { intent: 'unlink' }
  | { intent: 'out_of_scope' };

export interface SaoPauloTodayInfo {
  year: number;
  month: number; // 1-12
  day: number;
  todayStr: string;     // YYYY-MM-DD
  yesterdayStr: string; // YYYY-MM-DD
}

/**
 * Calcula a data de hoje e ontem rigorosamente no fuso oficial do Brasil (America/Sao_Paulo).
 */
export function getSaoPauloTodayInfo(inputDate: Date = new Date()): SaoPauloTodayInfo {
  const validDate = isNaN(inputDate.getTime()) ? new Date() : inputDate;

  let year: number;
  let month: number;
  let day: number;

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(validDate);
    const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
    year = get('year');
    month = get('month');
    day = get('day');
  } catch {
    const brt = new Date(validDate.getTime() - 3 * 60 * 60 * 1000);
    year = brt.getUTCFullYear();
    month = brt.getUTCMonth() + 1;
    day = brt.getUTCDate();
  }

  const todayStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const yesterdayUtc = new Date(Date.UTC(year, month - 1, day - 1));
  const yesterdayStr = `${yesterdayUtc.getUTCFullYear()}-${String(
    yesterdayUtc.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(yesterdayUtc.getUTCDate()).padStart(2, '0')}`;

  return { year, month, day, todayStr, yesterdayStr };
}

/**
 * Parser determinístico de valores monetários em português do Brasil.
 * Suporta "1.500,50", "50 reais", "R$ 50", "49,90", "1.200", "2500.50".
 */
export function parseBrazilianCurrencyValue(input: string | number): number | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    return Math.round(input * 100) / 100;
  }
  if (!input || typeof input !== 'string') return null;

  const match = input.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);
  if (!match) return null;

  let raw = match[1].trim();
  if (raw.includes(',') && raw.includes('.')) {
    // Ex.: 1.500,50 -> 1500.50
    raw = raw.replace(/\./g, '').replace(',', '.');
  } else if (raw.includes(',')) {
    // Ex.: 50,90 -> 50.90
    raw = raw.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    // Ex.: 1.500 -> 1500 (separador de milhar pt-BR)
    raw = raw.replace(/\./g, '');
  }

  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100) / 100;
}

/**
 * Resolve expressões relativas de data em pt-BR ("hoje", "ontem", "anteontem", "dia 10")
 * no fuso oficial America/Sao_Paulo.
 */
export function resolveRelativeDateSaoPaulo(
  text: string,
  referenceDate: Date = new Date()
): string | null {
  if (!text || typeof text !== 'string') return null;
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const info = getSaoPauloTodayInfo(referenceDate);

  if (/\banteontem\b/.test(normalized)) {
    const d = new Date(Date.UTC(info.year, info.month - 1, info.day - 2));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  }

  if (/\bontem\b/.test(normalized)) {
    return info.yesterdayStr;
  }

  if (/\bhoje\b/.test(normalized)) {
    return info.todayStr;
  }

  // Formato DD/MM ou DD/MM/YYYY
  const dmyMatch = normalized.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dmyMatch) {
    const dayNum = parseInt(dmyMatch[1], 10);
    const monthNum = parseInt(dmyMatch[2], 10);
    let yearNum = info.year;
    if (dmyMatch[3]) {
      yearNum = dmyMatch[3].length === 2 ? 2000 + parseInt(dmyMatch[3], 10) : parseInt(dmyMatch[3], 10);
    }
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      const daysInMonth = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
      const clampedDay = Math.min(dayNum, daysInMonth);
      return `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    }
  }

  // Formato "dia 10"
  const dayMatch = normalized.match(/\bdia\s+(\d{1,2})\b/);
  if (dayMatch) {
    const targetDay = parseInt(dayMatch[1], 10);
    if (targetDay >= 1 && targetDay <= 31) {
      const daysInMonth = new Date(Date.UTC(info.year, info.month, 0)).getUTCDate();
      const clampedDay = Math.min(targetDay, daysInMonth);
      return `${info.year}-${String(info.month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Valida se uma string é uma data civil válida YYYY-MM-DD.
 */
function isValidIsoDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= daysInMonth;
}

/**
 * Valida e sanitiza rigorosamente o JSON devolvido pela IA.
 * Garante que apenas categorias existentes do usuário sejam usadas (fallback: Outros).
 */
export function validateAndNormalizeAIOutput(
  raw: any,
  userCategories: ServerCategoryOption[],
  referenceDate: Date = new Date()
): WhatsAppInterpretationResult {
  if (!raw || typeof raw !== 'object') {
    return { intent: 'out_of_scope' };
  }

  const intent = String(raw.intent || '').trim().toLowerCase();
  if (intent === 'undo') return { intent: 'undo' };
  if (intent === 'help') return { intent: 'help' };
  if (intent === 'unlink') return { intent: 'unlink' };
  if (intent !== 'transaction') {
    return { intent: 'out_of_scope' };
  }

  const confidence = typeof raw.confidence === 'number' ? raw.confidence : 0;
  if (confidence < 0.45) {
    return { intent: 'out_of_scope' };
  }

  const type = raw.type === 'income' ? 'income' : raw.type === 'expense' ? 'expense' : null;
  if (!type) {
    return { intent: 'out_of_scope' };
  }

  const amount = parseBrazilianCurrencyValue(raw.amount);
  if (!amount || amount <= 0 || amount > 1_000_000_000) {
    return { intent: 'out_of_scope' };
  }

  const description = String(raw.description || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
  if (!description) {
    return { intent: 'out_of_scope' };
  }

  const todayInfo = getSaoPauloTodayInfo(referenceDate);
  const date = isValidIsoDate(raw.date) ? raw.date : todayInfo.todayStr;

  const allowedCats = userCategories.filter((c) => c.type === type || c.type === 'both');
  const fallbackId = type === 'income' ? 'outras_receitas' : 'outros_gastos';
  const fallbackCat =
    allowedCats.find((c) => c.id === fallbackId) || {
      id: fallbackId,
      name: type === 'income' ? 'Outras Entradas' : 'Outros Gastos',
      type,
    };

  const requestedCatId = String(raw.categoryId || '').trim();
  const matchedCat = allowedCats.find((c) => c.id === requestedCatId);

  const chosenCat = matchedCat || fallbackCat;
  const usedFallbackCategory =
    !matchedCat || Boolean(raw.usedFallbackCategory) || chosenCat.id === fallbackId;

  const rawPayment = String(raw.paymentMethod || '').trim() as ServerPaymentMethod;
  const paymentMethod: ServerPaymentMethod = VALID_PAYMENT_METHODS.has(rawPayment)
    ? rawPayment
    : 'pix';

  const paymentMethodMentioned = Boolean(raw.paymentMethodMentioned && VALID_PAYMENT_METHODS.has(rawPayment));
  const status: 'paid' | 'pending' = raw.status === 'pending' ? 'pending' : 'paid';

  return {
    intent: 'transaction',
    draft: {
      type,
      amount,
      description,
      categoryId: chosenCat.id,
      categoryName: chosenCat.name,
      date,
      paymentMethod,
      paymentMethodMentioned,
      status,
      confidence,
      usedFallbackCategory,
    },
  };
}

/**
 * Formata a prévia curta e clara enviada no WhatsApp antes da confirmação.
 * Ex.: "Despesa · R$ 50,00 · Mercado (Alimentação & Mercado) · hoje"
 */
export function formatTransactionPreviewMessage(
  draft: ParsedTransactionDraft,
  referenceDate: Date = new Date()
): string {
  const todayInfo = getSaoPauloTodayInfo(referenceDate);
  const typeLabel = draft.type === 'income' ? 'Receita' : 'Despesa';

  const amountFormatted = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(draft.amount);

  let dateLabel: string;
  if (draft.date === todayInfo.todayStr) {
    dateLabel = 'hoje';
  } else if (draft.date === todayInfo.yesterdayStr) {
    dateLabel = 'ontem';
  } else {
    const [y, m, d] = draft.date.split('-');
    dateLabel = `${d}/${m}/${y}`;
  }

  const parts = [
    `${typeLabel} · ${amountFormatted}`,
    `${draft.description} (${draft.categoryName})`,
    dateLabel,
  ];

  if (draft.paymentMethodMentioned) {
    parts.push(PAYMENT_METHOD_LABELS[draft.paymentMethod]);
  }
  if (draft.status === 'pending') {
    parts.push(draft.type === 'income' ? 'a receber' : 'a pagar');
  }

  let message = `${parts.join(' · ')}`;

  if (draft.usedFallbackCategory) {
    message += `\n\nObs.: coloquei na categoria "${draft.categoryName}" por segurança (você pode editar no app depois).`;
  }

  return message;
}

const AI_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      enum: ['transaction', 'undo', 'help', 'unlink', 'out_of_scope'],
      description: 'Intenção do usuário. Use out_of_scope para qualquer conversa fora de registro financeiro.',
    },
    type: {
      type: Type.STRING,
      enum: ['expense', 'income'],
      description: 'expense para gastos/pagamentos, income para receitas/entradas/recebimentos.',
    },
    amount: {
      type: Type.NUMBER,
      description: 'Valor numérico positivo em reais (ex: 1500.50 para "1.500,50" ou 50 para "50 reais").',
    },
    description: {
      type: Type.STRING,
      description: 'Descrição curta e clara do lançamento (ex: "Mercado", "Cliente GB", "Conta de luz").',
    },
    categoryId: {
      type: Type.STRING,
      description: 'EXATAMENTE um dos categoryId fornecidos na lista permitida para o tipo.',
    },
    date: {
      type: Type.STRING,
      description: 'Data no formato YYYY-MM-DD (fuso America/Sao_Paulo). Se não mencionada, use hoje.',
    },
    paymentMethod: {
      type: Type.STRING,
      enum: ['pix', 'credit_card', 'debit_card', 'boleto', 'cash', 'transfer'],
      description: 'Forma de pagamento. Use pix se não informada.',
    },
    paymentMethodMentioned: {
      type: Type.BOOLEAN,
      description: 'true somente se o usuário mencionou explicitamente a forma de pagamento.',
    },
    status: {
      type: Type.STRING,
      enum: ['paid', 'pending'],
      description: 'paid se já ocorreu ("gastei", "paguei", "recebi"), pending se for futuro/a pagar/a receber.',
    },
    confidence: {
      type: Type.NUMBER,
      description: 'Confiança de 0.0 a 1.0 na interpretação.',
    },
    usedFallbackCategory: {
      type: Type.BOOLEAN,
      description: 'true se a categoria ficou incerta e precisou usar Outros.',
    },
  },
  required: ['intent', 'confidence'],
};

/**
 * Interpreta uma mensagem de texto do usuário via Google Gemini (@google/genai)
 * com saída em JSON estrito validado.
 */
export async function interpretWhatsAppTextWithGemini(params: {
  text: string;
  userCategories: ServerCategoryOption[];
  referenceDate?: Date;
}): Promise<WhatsAppInterpretationResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('[WhatsApp AI] GEMINI_API_KEY não configurada no servidor.');
    return { intent: 'out_of_scope' };
  }

  const referenceDate = params.referenceDate || new Date();
  const todayInfo = getSaoPauloTodayInfo(referenceDate);
  const relativeDateHint = resolveRelativeDateSaoPaulo(params.text, referenceDate);

  const categoriesSummary = params.userCategories
    .map((c) => `- id: "${c.id}" | nome: "${c.name}" | tipo: "${c.type}"`)
    .join('\n');

  const systemInstruction = [
    'Você é o motor estruturado do Green Finance Pro no WhatsApp.',
    'Você NÃO é um assistente de conversa aberta.',
    'Classifique a mensagem em: "transaction" (registrar despesa ou receita), "undo" (desfazer último lançamento), "help" (ajuda), "unlink" (desvincular número) ou "out_of_scope" (qualquer outro assunto, saudações soltas, perguntas gerais, conselhos, piadas).',
    'Regras para "transaction":',
    `1. Data de hoje no Brasil (America/Sao_Paulo): ${todayInfo.todayStr}. Ontem: ${todayInfo.yesterdayStr}.`,
    '2. Se não houver data na mensagem, use a data de hoje.',
    '3. Entenda valores em pt-BR: "1.500,50" = 1500.5, "50 reais" = 50, "R$ 50" = 50, "1.500" = 1500.',
    '4. Escolha SOMENTE um categoryId da lista abaixo compatível com o tipo (expense/income/both). Se tiver dúvida, use "outros_gastos" (para expense) ou "outras_receitas" (para income) e marque usedFallbackCategory = true.',
    '5. Use "paid" quando já aconteceu ("gastei", "paguei", "comprei", "recebi") e "pending" apenas quando indicar futuro ou pendente ("vou pagar", "a pagar", "vence dia X", "a receber").',
    '6. Nunca invente valor se a mensagem não tiver um valor monetário claro — nesse caso, devolva intent="out_of_scope".',
    '',
    'Categorias disponíveis deste usuário:',
    categoriesSummary,
  ].join('\n');

  const userPrompt = relativeDateHint
    ? `Mensagem do usuário: "${params.text}"\n(Dica de data detectada no texto em America/Sao_Paulo: ${relativeDateHint})`
    : `Mensagem do usuário: "${params.text}"`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: userPrompt,
      config: {
        systemInstruction,
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: AI_RESPONSE_SCHEMA,
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return { intent: 'out_of_scope' };
    }

    const parsedJson = JSON.parse(rawText);
    const result = validateAndNormalizeAIOutput(parsedJson, params.userCategories, referenceDate);

    // Se a mensagem tinha data relativa explícita ("ontem", "dia 10") e a IA devolveu hoje por engano, prioriza a data relativa exata
    if (result.intent === 'transaction' && relativeDateHint && result.draft.date === todayInfo.todayStr && relativeDateHint !== todayInfo.todayStr) {
      result.draft.date = relativeDateHint;
    }

    return result;
  } catch (err) {
    console.error('[WhatsApp AI] Erro ao interpretar mensagem com Gemini.');
    return { intent: 'out_of_scope' };
  }
}
