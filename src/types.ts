export type TransactionType = 'expense' | 'income';

export type PaymentMethod = 
  | 'credit_card' 
  | 'debit_card' 
  | 'pix' 
  | 'cash' 
  | 'boleto' 
  | 'transfer';

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string; // Tailwind color class or hex
  bgLight?: string;
  textColor?: string;
  type: TransactionType | 'both';
  isCustom?: boolean;
  createdAt?: number;
}

export interface Transaction {
  id: string;
  description: string;
  amount: number;
  type: TransactionType;
  categoryId: string;
  date: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  status: 'paid' | 'pending';
  isRecurring?: boolean;
  recurringFrequency?: 'monthly' | 'yearly';
  recurrenceGroupId?: string;
  recurrenceStatus?: 'active' | 'ended';
  recurrenceEndedAt?: string; // YYYY-MM
  recurrenceReason?: string;
  installmentGroupId?: string;
  installmentCurrent?: number;
  installmentTotal?: number;
  notes?: string;
  source?: 'app' | 'whatsapp';
  createdAt: number;
}

export interface CategoryBudget {
  categoryId: string;
  limit: number;
}

export interface MonthPeriod {
  year: number;
  month: number; // 0 for Jan, 11 for Dec
}

export interface FinancialSummary {
  totalIncome: number;
  paidIncome?: number;
  pendingIncome?: number;
  totalExpense: number;
  netBalance: number;
  realizedNetBalance?: number;
  paidExpense: number;
  pendingExpense: number;
  savingsRate: number;
  totalBudgetLimit: number;
  budgetPercentageUsed: number;
}

export interface CategorySpending {
  category: Category;
  total: number;
  percentage: number;
  transactionCount: number;
  budgetLimit?: number;
  budgetPercentage?: number;
}

export interface FilterOptions {
  search: string;
  type: 'all' | 'expense' | 'income';
  categoryId: string;
  status: 'all' | 'paid' | 'pending';
  sortBy: 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';
}

export interface ReserveLocation {
  id: string;
  name: string;
  amount: number;
  bankAccountId?: string;
  updatedAt?: number;
}

export interface GoalContribution {
  id: string;
  amount: number;
  date: string;
  type: 'deposit' | 'withdraw' | 'adjustment';
  note?: string;
  createdAt: number;
  diffAmount?: number;
  previousAmount?: number;
  newAmount?: number;
  location?: string;
  locations?: ReserveLocation[];
  bankAccountId?: string;
}

export interface FinancialGoal {
  id: string;
  title: string;
  targetAmount: number;
  currentAmount: number;
  deadline?: string; // YYYY-MM-DD
  categoryIcon: string;
  color: string;
  createdAt: number;
  history?: GoalContribution[];
  isEmergencyFund?: boolean;
  autoReservePercentage?: number; // 5, 10, 20, etc.
  autoReserveMode?: 'percentage' | 'fixed';
  autoReserveFixedAmount?: number;
  lastConfirmedMonth?: string; // e.g. "2026-10"
  location?: string;
  locations?: ReserveLocation[];
  lastBalanceUpdateAt?: number;
}

export type InvestmentCategoryType = 
  | 'investments' // Investimentos (Renda Fixa / Variável / Geral)
  | 'consorcio'   // Consórcio
  | 'previdencia' // Previdência Privada
  | 'capitalizacao'; // Título de Capitalização

export interface InvestmentEntry {
  id: string;
  amount: number;
  date: string; // YYYY-MM-DD
  type: 'deposit' | 'withdraw';
  note?: string;
  createdAt: number;
}

export interface InvestmentAsset {
  id: string;
  type: InvestmentCategoryType;
  title: string;
  balance: number;
  institution?: string;
  notes?: string;
  history?: InvestmentEntry[];
  createdAt: number;
  updatedAt: number;
}

export type ThemeMode = 'light' | 'dark' | 'system';

export interface AnnualMonthSummary {
  month: number;
  year: number;
  income: number;
  expense: number;
  net: number;
  savingsRate: number;
  transactionCount: number;
}

export interface AnnualSummary {
  year: number;
  totalIncome: number;
  totalExpense: number;
  netBalance: number;
  avgMonthlyIncome: number;
  avgMonthlyExpense: number;
  savingsRate: number;
  months: AnnualMonthSummary[];
}

export interface CloudConfig {
  enabled: boolean;
  provider: 'supabase';
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  lastSyncedAt?: string;
}

export interface FirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export type FirebaseSyncStatus = 'connected' | 'syncing' | 'offline' | 'unconfigured' | 'error';

export interface FirebaseSyncSettings {
  enabled: boolean;
  syncKey: string;
  config: FirebaseConfig | null;
  lastSyncedAt?: string;
}

export interface WorkspaceRemoteData {
  transactions: Transaction[];
  budgets: CategoryBudget[];
  goals: FinancialGoal[];
  updatedAt: number;
  updatedByDeviceId?: string;
}

export interface UserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL?: string | null;
}

export type BankConnectionStatus = 
  | 'UPDATED' 
  | 'UPDATING' 
  | 'WAITING_USER_INPUT' 
  | 'LOGIN_ERROR' 
  | 'OUTDATED' 
  | 'DISCONNECTED'
  | string;

export interface BankConnection {
  id: string; // Document ID (geralmente itemId ou id único)
  itemId: string; // ID da conexão na Pluggy
  institutionName: string; // ex: 'Nubank', 'Santander'
  connectorId?: number; // ex: 201 (Nubank), etc.
  connectorColor?: string; // Cor primária da instituição
  connectorImageUrl?: string; // Logo/ícone da instituição
  status: BankConnectionStatus;
  createdAt: number;
  updatedAt: number;
  lastSyncAt?: number;
  error?: string | null;
}

export interface ParsedBankTransaction {
  id: string;
  rawId?: string;
  date: string;
  description: string;
  originalDescription: string;
  amount: number;
  type: TransactionType;
  paymentMethod: PaymentMethod;
  categoryId: string;
  selected: boolean;
  isDuplicate?: boolean;
  isInvoicePayment?: boolean;
  bankName?: string;
  notes?: string;
}

export interface BankParseResult {
  transactions: ParsedBankTransaction[];
  bankName?: string;
  format: 'ofx' | 'csv' | 'unknown';
  totalFound: number;
  duplicateCount: number;
  invoicePaymentCount: number;
  totalIncome: number;
  totalExpense: number;
}

export type PlanTier = 'free' | 'basic' | 'pro';

export type SubscriptionStatus = 
  | 'none' 
  | 'pending'
  | 'trialing' 
  | 'active' 
  | 'past_due' 
  | 'canceled' 
  | 'lifetime';

export interface UserSubscription {
  plan: PlanTier;
  pendingPlan?: PlanTier | null;
  status: SubscriptionStatus;
  asaasCustomerId?: string | null;
  asaasSubscriptionId?: string | null;
  asaasCheckoutUrl?: string | null;
  asaasLastPaymentId?: string | null;
  billingCycle?: 'MONTHLY' | 'YEARLY' | null;
  currentPeriodEnd?: number | null; // Timestamp ms do vencimento atual / fim do período pago
  nextDueDate?: string | null;      // 'YYYY-MM-DD'
  subscribedAt?: number | null;     // Timestamp ms da primeira assinatura ativa
  firstPaymentConfirmedAt?: number | null; // Timestamp ms do 1º pagamento (para garantia de 7 dias)
  canceledAt?: number | null;
  refundRequestedAt?: number | null;
  refundStatus?: 'none' | 'refunded' | 'pending_manual' | null;
  updatedAt?: number;
  paymentMethod?: 'CREDIT_CARD' | 'PIX' | 'BOLETO' | 'UNDEFINED' | 'MANUAL' | null;
  isLifetime?: boolean;
  trialEndsAt?: number | null;
  customerEmail?: string | null;
}

export type BankAccountType = 
  | 'checking'    // Conta Corrente
  | 'savings'     // Poupança
  | 'digital'     // Conta Digital
  | 'cash'        // Dinheiro Físico / Carteira
  | 'investment'  // Conta de Investimentos / Corretora
  | 'other';      // Outro

export interface BankAccount {
  id: string;
  name: string;
  type: BankAccountType;
  currentBalance: number;
  color: string;
  icon?: string;
  isArchived?: boolean;
  linkToReserve?: boolean; // Se true, vinculado à Reserva de Emergência (evita duplicar no Patrimônio)
  lastUpdatedAt: number;   // Timestamp ms
  createdAt: number;       // Timestamp ms
}

export interface BankBalanceHistoryEntry {
  id: string;
  accountId: string;
  accountName: string;
  date: string;            // 'YYYY-MM-DD'
  timestamp: number;       // Timestamp ms
  balance: number;         // Novo saldo
  previousBalance: number; // Saldo anterior
  difference: number;      // Diferença (+ ou -)
  changeType: 'adjustment' | 'deposit' | 'withdraw';
  note?: string;
}

export type BankBalanceDisplayMode = 'separate' | 'combined';
