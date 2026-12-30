import { describe, it, expect } from 'bun:test';
import {
  DEFAULT_SERVER_CATEGORIES,
  formatTransactionPreviewMessage,
  getSaoPauloTodayInfo,
  parseBrazilianCurrencyValue,
  resolveRelativeDateSaoPaulo,
  ServerCategoryOption,
  validateAndNormalizeAIOutput,
} from '../../../api/_utils/whatsappAI';
import {
  handleLinkedWhatsAppMessage,
  LinkedMessageHandlerDeps,
  MSG_HELP,
  MSG_OUT_OF_SCOPE,
  PENDING_ACTION_TTL_MS,
  PendingWhatsAppAction,
  SavedWhatsAppTransaction,
  WA_BUTTON_IDS,
} from '../../../api/_utils/whatsappTransactions';
import { IncomingWhatsAppMessage } from '../../../api/_utils/whatsappWebhook';
import { WhatsAppLinkRecord } from '../../../api/_utils/whatsapp';

function makeMsg(overrides: Partial<IncomingWhatsAppMessage> = {}): IncomingWhatsAppMessage {
  return {
    wamid: `wamid.${Math.random().toString(36).slice(2)}`,
    fromRaw: '5511998765432',
    fromE164: '+5511998765432',
    fromLast4: '5432',
    type: 'text',
    text: 'gastei 50 no mercado',
    buttonReplyId: null,
    buttonReplyTitle: null,
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('Etapa 1C — Interpretação pt-BR, Confirmação Interativa, Desfazer e Isolamento entre 2 Contas', () => {
  describe('Parser de valores pt-BR e datas relativas em America/Sao_Paulo', () => {
    it('interpreta valores monetários em formatos pt-BR variados', () => {
      expect(parseBrazilianCurrencyValue('1.500,50')).toBe(1500.5);
      expect(parseBrazilianCurrencyValue('50 reais')).toBe(50);
      expect(parseBrazilianCurrencyValue('R$ 50')).toBe(50);
      expect(parseBrazilianCurrencyValue('R$ 1.250')).toBe(1250);
      expect(parseBrazilianCurrencyValue('49,90')).toBe(49.9);
      expect(parseBrazilianCurrencyValue('sem numero')).toBeNull();
      expect(parseBrazilianCurrencyValue(-10)).toBeNull();
    });

    it('resolve datas relativas ("hoje", "ontem", "dia 10") rigorosamente no fuso America/Sao_Paulo', () => {
      // 2026-11-01 01:30 UTC = 2026-10-31 22:30 BRT (ainda 31 de Outubro no Brasil!)
      const lateNightBrazil = new Date('2026-11-01T01:30:00Z');
      const info = getSaoPauloTodayInfo(lateNightBrazil);
      expect(info.todayStr).toBe('2026-10-31');
      expect(info.yesterdayStr).toBe('2026-10-30');

      expect(resolveRelativeDateSaoPaulo('gastei 50 hoje', lateNightBrazil)).toBe('2026-10-31');
      expect(resolveRelativeDateSaoPaulo('paguei 120 ontem', lateNightBrazil)).toBe('2026-10-30');
      expect(resolveRelativeDateSaoPaulo('recebi dia 10', lateNightBrazil)).toBe('2026-10-10');
    });
  });

  describe('Validação estrita do JSON da IA e fallback de categorias', () => {
    const refDate = new Date('2026-12-30T15:00:00Z');

    it('aceita saída válida da IA com categoria do usuário e gera prévia no padrão exato', () => {
      const res = validateAndNormalizeAIOutput(
        {
          intent: 'transaction',
          type: 'expense',
          amount: 50,
          description: 'Mercado',
          categoryId: 'alimentacao',
          date: '2026-12-30',
          paymentMethod: 'pix',
          paymentMethodMentioned: false,
          status: 'paid',
          confidence: 0.96,
          usedFallbackCategory: false,
        },
        DEFAULT_SERVER_CATEGORIES,
        refDate
      );

      expect(res.intent).toBe('transaction');
      if (res.intent === 'transaction') {
        expect(res.draft.amount).toBe(50);
        expect(res.draft.categoryId).toBe('alimentacao');
        expect(res.draft.usedFallbackCategory).toBe(false);

        const preview = formatTransactionPreviewMessage(res.draft, refDate);
        expect(preview).toContain('Despesa · R$');
        expect(preview).toContain('50,00');
        expect(preview).toContain('Mercado (Alimentação & Mercado)');
        expect(preview).toContain('hoje');
      }
    });

    it('força fallback para Outros e avisa se a IA retornar uma categoria inexistente', () => {
      const res = validateAndNormalizeAIOutput(
        {
          intent: 'transaction',
          type: 'expense',
          amount: 80,
          description: 'Item misterioso',
          categoryId: 'categoria_inventada_pela_ia',
          date: '2026-12-30',
          paymentMethod: 'pix',
          status: 'paid',
          confidence: 0.8,
        },
        DEFAULT_SERVER_CATEGORIES,
        refDate
      );

      expect(res.intent).toBe('transaction');
      if (res.intent === 'transaction') {
        expect(res.draft.categoryId).toBe('outros_gastos');
        expect(res.draft.usedFallbackCategory).toBe(true);
        const preview = formatTransactionPreviewMessage(res.draft, refDate);
        expect(preview).toContain('Outros Gastos');
        expect(preview).toContain('Obs.:');
      }
    });

    it('classifica conversa fora de escopo ou baixa confiança como out_of_scope', () => {
      const lowConf = validateAndNormalizeAIOutput(
        { intent: 'transaction', type: 'expense', amount: 50, description: 'X', confidence: 0.2 },
        DEFAULT_SERVER_CATEGORIES,
        refDate
      );
      expect(lowConf.intent).toBe('out_of_scope');

      const chat = validateAndNormalizeAIOutput(
        { intent: 'out_of_scope', confidence: 0.99 },
        DEFAULT_SERVER_CATEGORIES,
        refDate
      );
      expect(chat.intent).toBe('out_of_scope');
    });
  });

  describe('Fluxo ponta a ponta com isolamento rigoroso entre 2 contas diferentes (Conta A e Conta B)', () => {
    function createInMemoryEnv() {
      let currentNow = new Date('2026-12-30T15:00:00Z').getTime();

      const customCategoriesByUid: Record<string, ServerCategoryOption[]> = {
        uid_alice: [
          ...DEFAULT_SERVER_CATEGORIES,
          { id: 'cat_clientes_alice', name: 'Clientes Alice', type: 'income' },
        ],
        uid_bob: [
          ...DEFAULT_SERVER_CATEGORIES,
          { id: 'cat_oficina_bob', name: 'Oficina Bob', type: 'expense' },
        ],
      };

      // Transações já existentes por conta (inclui lançamento manual que NÃO pode ser apagado pelo "desfazer")
      const transactionsByUid: Record<string, Array<SavedWhatsAppTransaction | { id: string; source?: string; description: string; amount: number; createdAt: number }>> = {
        uid_alice: [
          { id: 'tx-manual-alice', source: 'app', description: 'Aluguel Manual', amount: 2000, createdAt: 1000 },
        ],
        uid_bob: [
          { id: 'tx-manual-bob', source: 'app', description: 'Internet Manual', amount: 150, createdAt: 1000 },
        ],
      };

      const pendingByPhone = new Map<string, PendingWhatsAppAction>();
      const sentMessages: Array<{ to: string; kind: 'text' | 'buttons'; body: string; confirmId?: string; cancelId?: string }> = [];
      const unlinkedUids: string[] = [];

      const deps: LinkedMessageHandlerDeps = {
        nowMs: () => currentNow,
        loadUserCategories: async (uid) => customCategoriesByUid[uid] || DEFAULT_SERVER_CATEGORIES,
        getPendingAction: async (phone) => pendingByPhone.get(phone) || null,
        savePendingAction: async (phone, action) => {
          pendingByPhone.set(phone, action);
        },
        deletePendingAction: async (phone) => {
          pendingByPhone.delete(phone);
        },
        createTransaction: async (uid, draft, nowMs) => {
          const saved: SavedWhatsAppTransaction = {
            id: `tx-wa-${uid}-${nowMs}`,
            description: draft.description,
            amount: draft.amount,
            type: draft.type,
            categoryId: draft.categoryId,
            date: draft.date,
            paymentMethod: draft.paymentMethod,
            status: draft.status,
            source: 'whatsapp',
            createdAt: nowMs,
          };
          transactionsByUid[uid] = [...(transactionsByUid[uid] || []), saved];
          return saved;
        },
        findLatestWhatsAppTx: async (uid) => {
          const waTxs = (transactionsByUid[uid] || []).filter(
            (t): t is SavedWhatsAppTransaction => t.source === 'whatsapp'
          );
          if (waTxs.length === 0) return null;
          waTxs.sort((a, b) => b.createdAt - a.createdAt);
          return waTxs[0];
        },
        deleteWhatsAppTx: async (uid, txId) => {
          const list = transactionsByUid[uid] || [];
          const idx = list.findIndex((t) => t.id === txId && t.source === 'whatsapp');
          if (idx === -1) return false;
          list.splice(idx, 1);
          return true;
        },
        unlinkByUid: async (uid) => {
          unlinkedUids.push(uid);
          return { unlinked: true };
        },
        interpretText: async ({ text, userCategories, referenceDate }) => {
          const lower = text.toLowerCase();
          if (lower.includes('gastei 50 no mercado')) {
            return validateAndNormalizeAIOutput(
              {
                intent: 'transaction',
                type: 'expense',
                amount: 50,
                description: 'Mercado',
                categoryId: 'alimentacao',
                date: '2026-12-30',
                paymentMethod: 'pix',
                status: 'paid',
                confidence: 0.98,
              },
              userCategories,
              referenceDate
            );
          }
          if (lower.includes('recebi 1.500 do cliente gb')) {
            const hasAliceCat = userCategories.some((c) => c.id === 'cat_clientes_alice');
            return validateAndNormalizeAIOutput(
              {
                intent: 'transaction',
                type: 'income',
                amount: 1500,
                description: 'Cliente GB',
                categoryId: hasAliceCat ? 'cat_clientes_alice' : 'freelance',
                date: '2026-12-30',
                paymentMethod: 'pix',
                status: 'paid',
                confidence: 0.97,
              },
              userCategories,
              referenceDate
            );
          }
          if (lower.includes('paguei 320 na oficina')) {
            return validateAndNormalizeAIOutput(
              {
                intent: 'transaction',
                type: 'expense',
                amount: 320,
                description: 'Oficina',
                categoryId: 'cat_oficina_bob',
                date: '2026-12-30',
                paymentMethod: 'credit_card',
                paymentMethodMentioned: true,
                status: 'paid',
                confidence: 0.95,
              },
              userCategories,
              referenceDate
            );
          }
          return { intent: 'out_of_scope' };
        },
        sendText: async (to, body) => {
          sentMessages.push({ to, kind: 'text', body });
        },
        sendConfirmButtons: async ({ toE164OrWaId, bodyText, confirmId, cancelId }) => {
          sentMessages.push({
            to: toE164OrWaId,
            kind: 'buttons',
            body: bodyText,
            confirmId,
            cancelId,
          });
        },
      };

      return {
        deps,
        transactionsByUid,
        pendingByPhone,
        sentMessages,
        unlinkedUids,
        advanceMs: (ms: number) => {
          currentNow += ms;
        },
      };
    }

    const aliceLink: WhatsAppLinkRecord = {
      uid: 'uid_alice',
      phoneE164: '+5511911111111',
      phoneLast4: '1111',
      linkedAt: 100,
      consentAt: 100,
    };

    const bobLink: WhatsAppLinkRecord = {
      uid: 'uid_bob',
      phoneE164: '+5521922222222',
      phoneLast4: '2222',
      linkedAt: 100,
      consentAt: 100,
    };

    it('nunca grava sem confirmação, isola totalmente Conta A e Conta B, usa categorias personalizadas e executa "desfazer" só na conta certa', async () => {
      const env = createInMemoryEnv();

      // 1. Alice envia "gastei 50 no mercado" -> gera prévia com botões, NÃO grava ainda!
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'gastei 50 no mercado' }),
        aliceLink,
        env.deps
      );
      expect(env.transactionsByUid.uid_alice.length).toBe(1); // só o manual
      expect(env.transactionsByUid.uid_bob.length).toBe(1);   // intocado
      expect(env.sentMessages.at(-1)?.kind).toBe('buttons');
      expect(env.sentMessages.at(-1)?.confirmId).toBe(WA_BUTTON_IDS.CONFIRM_TX);
      expect(env.sentMessages.at(-1)?.body).toContain('Mercado');

      // 2. Bob envia "paguei 320 na oficina" ao mesmo tempo -> usa categoria personalizada DO BOB
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5521922222222', fromE164: bobLink.phoneE164, text: 'paguei 320 na oficina' }),
        bobLink,
        env.deps
      );
      expect(env.pendingByPhone.has(aliceLink.phoneE164)).toBe(true);
      expect(env.pendingByPhone.has(bobLink.phoneE164)).toBe(true);
      expect(env.sentMessages.at(-1)?.body).toContain('Oficina Bob');

      // 3. Alice confirma clicando no botão Confirmar -> grava APENAS em uid_alice com source: 'whatsapp'
      env.advanceMs(5000);
      await handleLinkedWhatsAppMessage(
        makeMsg({
          fromRaw: '5511911111111',
          fromE164: aliceLink.phoneE164,
          type: 'interactive',
          text: 'Confirmar',
          buttonReplyId: WA_BUTTON_IDS.CONFIRM_TX,
        }),
        aliceLink,
        env.deps
      );
      expect(env.transactionsByUid.uid_alice.length).toBe(2);
      expect(env.transactionsByUid.uid_bob.length).toBe(1); // Bob ainda não confirmou!
      const aliceSaved = env.transactionsByUid.uid_alice[1] as SavedWhatsAppTransaction;
      expect(aliceSaved.source).toBe('whatsapp');
      expect(aliceSaved.amount).toBe(50);
      expect(aliceSaved.categoryId).toBe('alimentacao');

      // 4. Bob confirma respondendo "sim" por texto (fallback) -> grava APENAS em uid_bob
      env.advanceMs(5000);
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5521922222222', fromE164: bobLink.phoneE164, text: 'sim' }),
        bobLink,
        env.deps
      );
      expect(env.transactionsByUid.uid_bob.length).toBe(2);
      expect(env.transactionsByUid.uid_alice.length).toBe(2);
      const bobSaved = env.transactionsByUid.uid_bob[1] as SavedWhatsAppTransaction;
      expect(bobSaved.source).toBe('whatsapp');
      expect(bobSaved.categoryId).toBe('cat_oficina_bob');
      expect(bobSaved.amount).toBe(320);

      // 5. Alice envia "desfazer" -> pede confirmação e, ao confirmar, remove SOMENTE o lançamento WhatsApp da Alice
      env.advanceMs(5000);
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'desfazer' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.kind).toBe('buttons');
      expect(env.sentMessages.at(-1)?.confirmId).toBe(WA_BUTTON_IDS.CONFIRM_UNDO);

      await handleLinkedWhatsAppMessage(
        makeMsg({
          fromRaw: '5511911111111',
          fromE164: aliceLink.phoneE164,
          type: 'interactive',
          text: 'Confirmar',
          buttonReplyId: WA_BUTTON_IDS.CONFIRM_UNDO,
        }),
        aliceLink,
        env.deps
      );

      // Alice voltou a ter só o lançamento manual; Bob manteve tudo intacto!
      expect(env.transactionsByUid.uid_alice.length).toBe(1);
      expect(env.transactionsByUid.uid_alice[0].id).toBe('tx-manual-alice');
      expect(env.transactionsByUid.uid_bob.length).toBe(2);

      // 6. Se Alice enviar "desfazer" de novo, NÃO apaga o lançamento manual do app!
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'desfazer' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.body).toContain('Não encontrei nenhum lançamento recente feito pelo WhatsApp');
      expect(env.transactionsByUid.uid_alice.length).toBe(1);
    });

    it('expira prévia após 30 minutos e responde corretamente a cancelamento, ajuda e fora de escopo', async () => {
      const env = createInMemoryEnv();

      // Fora de escopo -> resposta curta padrão
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'qual a capital da franca?' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.body).toBe(MSG_OUT_OF_SCOPE);

      // Ajuda
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'ajuda' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.body).toBe(MSG_HELP);

      // Cria prévia e cancela com "não"
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'gastei 50 no mercado' }),
        aliceLink,
        env.deps
      );
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'não' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.body).toContain('Cancelado');
      expect(env.transactionsByUid.uid_alice.length).toBe(1);

      // Cria prévia e deixa expirar (> 30 minutos)
      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'recebi 1.500 do cliente GB' }),
        aliceLink,
        env.deps
      );
      env.advanceMs(PENDING_ACTION_TTL_MS + 1000);

      await handleLinkedWhatsAppMessage(
        makeMsg({ fromRaw: '5511911111111', fromE164: aliceLink.phoneE164, text: 'sim' }),
        aliceLink,
        env.deps
      );
      expect(env.sentMessages.at(-1)?.body).toContain('expirou');
      expect(env.transactionsByUid.uid_alice.length).toBe(1);
    });
  });
});
