import crypto from 'crypto';
import { getAdminFirestore } from './firebaseAdmin';
import {
  WA_COLLECTIONS,
  WhatsAppLinkRecord,
  maskPhone,
  sendWhatsAppConfirmButtons,
  sendWhatsAppTextMessage,
  unlinkWhatsAppByUid,
} from './whatsapp';
import { IncomingWhatsAppMessage } from './whatsappWebhook';
import {
  DEFAULT_SERVER_CATEGORIES,
  ParsedTransactionDraft,
  ServerCategoryOption,
  WhatsAppInterpretationResult,
  formatTransactionPreviewMessage,
  interpretWhatsAppTextWithGemini,
} from './whatsappAI';

export const PENDING_ACTION_TTL_MS = 30 * 60 * 1000; // 30 minutos

export const WA_BUTTON_IDS = {
  CONFIRM_TX: 'wa_confirm_tx',
  CANCEL_TX: 'wa_cancel_tx',
  CONFIRM_UNDO: 'wa_confirm_undo',
  CANCEL_UNDO: 'wa_cancel_undo',
} as const;

export const MSG_OUT_OF_SCOPE =
  'Eu registro suas despesas e receitas. Exemplo: gastei 50 no mercado.';

export const MSG_HELP =
  'Eu registro suas despesas e receitas no Green Finance Pro.\n\n' +
  'Exemplos:\n' +
  '• gastei 50 no mercado\n' +
  '• recebi 1.500 do cliente GB\n' +
  '• paguei 120 de luz ontem\n\n' +
  'Comandos:\n' +
  '• desfazer — remove o último lançamento feito pelo WhatsApp\n' +
  '• ajuda — mostra esta mensagem\n' +
  '• desvincular — remove seu número da conta';

export interface SavedWhatsAppTransaction {
  id: string;
  description: string;
  amount: number;
  type: 'expense' | 'income';
  categoryId: string;
  date: string;
  paymentMethod: 'pix' | 'credit_card' | 'debit_card' | 'boleto' | 'cash' | 'transfer';
  status: 'paid' | 'pending';
  source: 'whatsapp';
  createdAt: number;
}

export type PendingWhatsAppAction =
  | {
      kind: 'create_transaction';
      uid: string;
      draft: ParsedTransactionDraft;
      createdAt: number;
      expiresAt: number;
    }
  | {
      kind: 'undo_transaction';
      uid: string;
      targetTxId: string;
      targetSummary: string;
      createdAt: number;
      expiresAt: number;
    };

/**
 * Carrega todas as categorias disponíveis para este usuário (14 padrão + personalizadas de /users/{uid}/custom_categories).
 */
export async function loadUserCategoriesForWhatsApp(uid: string): Promise<ServerCategoryOption[]> {
  const db = getAdminFirestore();
  const snap = await db.collection('users').doc(uid).collection('custom_categories').get();

  const customCats: ServerCategoryOption[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data && typeof data.name === 'string' && data.name.trim()) {
      const type =
        data.type === 'income' || data.type === 'expense' || data.type === 'both'
          ? data.type
          : 'expense';
      customCats.push({
        id: String(data.id || docSnap.id),
        name: data.name.trim(),
        type,
      });
    }
  });

  // Deduplica por id preservando personalizadas
  const byId = new Map<string, ServerCategoryOption>();
  for (const cat of DEFAULT_SERVER_CATEGORIES) {
    byId.set(cat.id, cat);
  }
  for (const cat of customCats) {
    byId.set(cat.id, cat);
  }
  return Array.from(byId.values());
}

/**
 * Lê a ação pendente do telefone em whatsapp_pending_actions/{phoneE164}.
 */
export async function getPendingWhatsAppAction(
  phoneE164: string
): Promise<PendingWhatsAppAction | null> {
  const db = getAdminFirestore();
  const snap = await db.collection(WA_COLLECTIONS.PENDING_ACTIONS).doc(phoneE164).get();
  if (!snap.exists) return null;
  return snap.data() as PendingWhatsAppAction;
}

/**
 * Salva a prévia pendente estruturada (sem histórico bruto de mensagens) válida por 30 minutos.
 */
export async function savePendingWhatsAppAction(
  phoneE164: string,
  action: PendingWhatsAppAction
): Promise<void> {
  const db = getAdminFirestore();
  await db.collection(WA_COLLECTIONS.PENDING_ACTIONS).doc(phoneE164).set(action);
}

/**
 * Remove a ação pendente do telefone.
 */
export async function deletePendingWhatsAppAction(phoneE164: string): Promise<void> {
  const db = getAdminFirestore();
  await db.collection(WA_COLLECTIONS.PENDING_ACTIONS).doc(phoneE164).delete().catch(() => {});
}

/**
 * Grava uma transação confirmada em /users/{uid}/transactions/{txId}
 * exatamente no mesmo formato que o app utiliza hoje, marcando source: 'whatsapp'.
 */
export async function createWhatsAppTransactionInFirestore(
  uid: string,
  draft: ParsedTransactionDraft,
  nowMs: number = Date.now()
): Promise<SavedWhatsAppTransaction> {
  const db = getAdminFirestore();
  const rand = crypto.randomBytes(4).toString('hex');
  const txId = `tx-wa-${nowMs}-${rand}`;

  const txPayload: SavedWhatsAppTransaction = {
    id: txId,
    description: draft.description,
    amount: Math.round(draft.amount * 100) / 100,
    type: draft.type,
    categoryId: draft.categoryId,
    date: draft.date,
    paymentMethod: draft.paymentMethod,
    status: draft.status,
    source: 'whatsapp',
    createdAt: nowMs,
  };

  await db
    .collection('users')
    .doc(uid)
    .collection('transactions')
    .doc(txId)
    .set(txPayload);

  return txPayload;
}

/**
 * Encontra o lançamento mais recente criado pelo WhatsApp (source == 'whatsapp') para um UID.
 * Ordena em memória para não exigir índice composto adicional no Firestore.
 */
export async function findLatestWhatsAppTransaction(
  uid: string
): Promise<SavedWhatsAppTransaction | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('users')
    .doc(uid)
    .collection('transactions')
    .where('source', '==', 'whatsapp')
    .get();

  if (snap.empty) return null;

  let latest: SavedWhatsAppTransaction | null = null;
  snap.forEach((docSnap) => {
    const data = docSnap.data() as SavedWhatsAppTransaction;
    const item = { ...data, id: data.id || docSnap.id };
    if (!latest || (item.createdAt || 0) > (latest.createdAt || 0)) {
      latest = item;
    }
  });

  return latest;
}

/**
 * Remove uma transação do usuário somente se existir e tiver origem 'whatsapp'.
 */
export async function deleteWhatsAppTransactionById(
  uid: string,
  txId: string
): Promise<boolean> {
  const db = getAdminFirestore();
  const docRef = db.collection('users').doc(uid).collection('transactions').doc(txId);
  const snap = await docRef.get();
  if (!snap.exists) return false;
  const data = snap.data() as { source?: string };
  if (data?.source !== 'whatsapp') {
    return false;
  }
  await docRef.delete();
  return true;
}

function normalizeCommandText(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isConfirmResponse(msg: IncomingWhatsAppMessage, expectedButtonId: string): boolean {
  if (msg.buttonReplyId === expectedButtonId) return true;
  const norm = normalizeCommandText(msg.text);
  return norm === 'sim' || norm === 's' || norm === 'confirmar' || norm === 'confirmo' || norm === 'ok';
}

function isCancelResponse(msg: IncomingWhatsAppMessage, expectedButtonId: string): boolean {
  if (msg.buttonReplyId === expectedButtonId) return true;
  const norm = normalizeCommandText(msg.text);
  return norm === 'nao' || norm === 'n' || norm === 'cancelar' || norm === 'cancela';
}

function formatShortTransactionSummary(
  tx: SavedWhatsAppTransaction,
  categories: ServerCategoryOption[]
): string {
  const typeLabel = tx.type === 'income' ? 'Receita' : 'Despesa';
  const amountStr = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(tx.amount);
  const catName = categories.find((c) => c.id === tx.categoryId)?.name || tx.categoryId;
  const [y, m, d] = (tx.date || '').split('-');
  const dateLabel = y && m && d ? `${d}/${m}/${y}` : tx.date;
  return `${typeLabel} · ${amountStr} · ${tx.description} (${catName}) · ${dateLabel}`;
}

export interface LinkedMessageHandlerDeps {
  nowMs?: () => number;
  loadUserCategories?: (uid: string) => Promise<ServerCategoryOption[]>;
  getPendingAction?: (phoneE164: string) => Promise<PendingWhatsAppAction | null>;
  savePendingAction?: (phoneE164: string, action: PendingWhatsAppAction) => Promise<void>;
  deletePendingAction?: (phoneE164: string) => Promise<void>;
  createTransaction?: (
    uid: string,
    draft: ParsedTransactionDraft,
    nowMs: number
  ) => Promise<SavedWhatsAppTransaction>;
  findLatestWhatsAppTx?: (uid: string) => Promise<SavedWhatsAppTransaction | null>;
  deleteWhatsAppTx?: (uid: string, txId: string) => Promise<boolean>;
  unlinkByUid?: (uid: string) => Promise<{ unlinked: boolean }>;
  interpretText?: (params: {
    text: string;
    userCategories: ServerCategoryOption[];
    referenceDate?: Date;
  }) => Promise<WhatsAppInterpretationResult>;
  sendText?: (to: string, body: string) => Promise<any>;
  sendConfirmButtons?: (params: {
    toE164OrWaId: string;
    bodyText: string;
    confirmId: string;
    cancelId: string;
  }) => Promise<any>;
}

/**
 * Fluxo completo para mensagens recebidas de um usuário PRO vinculado.
 * Suporta injeção de dependências para testes determinísticos de isolamento entre contas.
 */
export async function handleLinkedWhatsAppMessage(
  msg: IncomingWhatsAppMessage,
  link: WhatsAppLinkRecord,
  deps: LinkedMessageHandlerDeps = {}
): Promise<void> {
  const now = (deps.nowMs || Date.now)();
  const loadCats = deps.loadUserCategories || loadUserCategoriesForWhatsApp;
  const getPending = deps.getPendingAction || getPendingWhatsAppAction;
  const savePending = deps.savePendingAction || savePendingWhatsAppAction;
  const deletePending = deps.deletePendingAction || deletePendingWhatsAppAction;
  const createTx = deps.createTransaction || createWhatsAppTransactionInFirestore;
  const findLatestTx = deps.findLatestWhatsAppTx || findLatestWhatsAppTransaction;
  const deleteTx = deps.deleteWhatsAppTx || deleteWhatsAppTransactionById;
  const unlink = deps.unlinkByUid || unlinkWhatsAppByUid;
  const interpret = deps.interpretText || interpretWhatsAppTextWithGemini;
  const sendText = deps.sendText || sendWhatsAppTextMessage;
  const sendButtons = deps.sendConfirmButtons || sendWhatsAppConfirmButtons;

  const masked = maskPhone(link.phoneE164);
  const normText = normalizeCommandText(msg.text);

  // 1. Comandos explícitos diretos: desvincular e ajuda
  if (normText === 'desvincular') {
    await unlink(link.uid);
    console.info(`[WhatsApp] Usuário desvinculou via WhatsApp tel=${masked}.`);
    await sendText(
      msg.fromRaw,
      'Seu número foi desvinculado do Green Finance Pro. Para voltar a usar, vincule novamente pelo app.'
    );
    return;
  }

  if (normText === 'ajuda' || normText === 'help' || normText === '?') {
    await sendText(msg.fromRaw, MSG_HELP);
    return;
  }

  // 2. Verifica se existe prévia pendente para este telefone (expira em 30 min)
  const pending = await getPending(link.phoneE164);
  if (pending) {
    const isExpired = pending.expiresAt <= now;
    const belongsToSameUser = pending.uid === link.uid;

    if (isExpired || !belongsToSameUser) {
      await deletePending(link.phoneE164);
      // Se clicou num botão antigo de prévia já expirada, avisa claramente
      if (
        msg.buttonReplyId === WA_BUTTON_IDS.CONFIRM_TX ||
        msg.buttonReplyId === WA_BUTTON_IDS.CANCEL_TX ||
        msg.buttonReplyId === WA_BUTTON_IDS.CONFIRM_UNDO ||
        msg.buttonReplyId === WA_BUTTON_IDS.CANCEL_UNDO ||
        normText === 'sim' ||
        normText === 'nao'
      ) {
        await sendText(
          msg.fromRaw,
          'Essa confirmação expirou (limite de 30 minutos). Envie a mensagem novamente se quiser registrar.'
        );
        return;
      }
      // Caso contrário, segue para interpretar a nova mensagem normalmente
    } else if (pending.kind === 'create_transaction') {
      if (isConfirmResponse(msg, WA_BUTTON_IDS.CONFIRM_TX)) {
        const saved = await createTx(link.uid, pending.draft, now);
        await deletePending(link.phoneE164);
        console.info(
          `[WhatsApp] Transação ${saved.id} gravada para uid=${link.uid.slice(0, 6)}... tel=${masked}`
        );
        const preview = formatTransactionPreviewMessage(pending.draft, new Date(now));
        await sendText(
          msg.fromRaw,
          `Lançamento registrado! ✅\n${preview}\n\nSe precisar remover, envie "desfazer".`
        );
        return;
      }

      if (isCancelResponse(msg, WA_BUTTON_IDS.CANCEL_TX)) {
        await deletePending(link.phoneE164);
        await sendText(msg.fromRaw, 'Cancelado! Nada foi registrado.');
        return;
      }
    } else if (pending.kind === 'undo_transaction') {
      if (isConfirmResponse(msg, WA_BUTTON_IDS.CONFIRM_UNDO)) {
        const deleted = await deleteTx(link.uid, pending.targetTxId);
        await deletePending(link.phoneE164);
        if (deleted) {
          console.info(
            `[WhatsApp] Último lançamento removido via desfazer uid=${link.uid.slice(0, 6)}... tel=${masked}`
          );
          await sendText(msg.fromRaw, `Lançamento removido! 🗑️\n${pending.targetSummary}`);
        } else {
          await sendText(msg.fromRaw, 'Esse lançamento já havia sido removido.');
        }
        return;
      }

      if (isCancelResponse(msg, WA_BUTTON_IDS.CANCEL_UNDO)) {
        await deletePending(link.phoneE164);
        await sendText(msg.fromRaw, 'Tudo bem, mantive o lançamento como estava.');
        return;
      }
    }
  }

  // 3. Comando "desfazer" (pede confirmação antes de remover)
  if (normText === 'desfazer' || normText === 'apagar ultimo' || normText === 'remover ultimo') {
    await startUndoConfirmationFlow({
      msg,
      link,
      now,
      loadCats,
      findLatestTx,
      savePending,
      sendText,
      sendButtons,
    });
    return;
  }

  // 4. Interpreta o texto com Gemini usando SOMENTE as categorias deste usuário
  const userCategories = await loadCats(link.uid);
  const aiResult = await interpret({
    text: msg.text,
    userCategories,
    referenceDate: new Date(now),
  });

  if (aiResult.intent === 'undo') {
    await startUndoConfirmationFlow({
      msg,
      link,
      now,
      loadCats,
      findLatestTx,
      savePending,
      sendText,
      sendButtons,
    });
    return;
  }

  if (aiResult.intent === 'help') {
    await sendText(msg.fromRaw, MSG_HELP);
    return;
  }

  if (aiResult.intent === 'unlink') {
    await unlink(link.uid);
    await sendText(
      msg.fromRaw,
      'Seu número foi desvinculado do Green Finance Pro. Para voltar a usar, vincule novamente pelo app.'
    );
    return;
  }

  if (aiResult.intent !== 'transaction') {
    await sendText(msg.fromRaw, MSG_OUT_OF_SCOPE);
    return;
  }

  // 5. Salva prévia pendente (30 min) e envia com botões "Confirmar" e "Cancelar" (nunca grava sem confirmar!)
  const draft = aiResult.draft;
  await savePending(link.phoneE164, {
    kind: 'create_transaction',
    uid: link.uid,
    draft,
    createdAt: now,
    expiresAt: now + PENDING_ACTION_TTL_MS,
  });

  const previewLine = formatTransactionPreviewMessage(draft, new Date(now));
  await sendButtons({
    toE164OrWaId: msg.fromRaw,
    bodyText: `Confirma este lançamento?\n\n${previewLine}`,
    confirmId: WA_BUTTON_IDS.CONFIRM_TX,
    cancelId: WA_BUTTON_IDS.CANCEL_TX,
  });
}

async function startUndoConfirmationFlow(params: {
  msg: IncomingWhatsAppMessage;
  link: WhatsAppLinkRecord;
  now: number;
  loadCats: (uid: string) => Promise<ServerCategoryOption[]>;
  findLatestTx: (uid: string) => Promise<SavedWhatsAppTransaction | null>;
  savePending: (phoneE164: string, action: PendingWhatsAppAction) => Promise<void>;
  sendText: (to: string, body: string) => Promise<any>;
  sendButtons: (params: {
    toE164OrWaId: string;
    bodyText: string;
    confirmId: string;
    cancelId: string;
  }) => Promise<any>;
}): Promise<void> {
  const { msg, link, now, loadCats, findLatestTx, savePending, sendText, sendButtons } = params;
  const latest = await findLatestTx(link.uid);

  if (!latest) {
    await sendText(
      msg.fromRaw,
      'Não encontrei nenhum lançamento recente feito pelo WhatsApp para desfazer.'
    );
    return;
  }

  const cats = await loadCats(link.uid);
  const summaryText = formatShortTransactionSummary(latest, cats);

  await savePending(link.phoneE164, {
    kind: 'undo_transaction',
    uid: link.uid,
    targetTxId: latest.id,
    targetSummary: summaryText,
    createdAt: now,
    expiresAt: now + PENDING_ACTION_TTL_MS,
  });

  await sendButtons({
    toE164OrWaId: msg.fromRaw,
    bodyText: `Deseja remover o último lançamento feito pelo WhatsApp?\n\n${summaryText}`,
    confirmId: WA_BUTTON_IDS.CONFIRM_UNDO,
    cancelId: WA_BUTTON_IDS.CANCEL_UNDO,
  });
}
