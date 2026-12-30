import {
  getPhoneWhatsAppLink,
  isServerUserPro,
  maskPhone,
  sendWhatsAppTextMessage,
} from '../_utils/whatsapp';
import {
  checkAndRecordRateLimit,
  claimMessageIdempotency,
  completeWhatsAppLinkByCode,
  constantTimeEqual,
  extractIncomingMessagesFromWebhook,
  extractLinkCodeFromText,
  IncomingWhatsAppMessage,
  readRawRequestBody,
  verifyMetaWebhookSignature,
} from '../_utils/whatsappWebhook';
import { handleLinkedWhatsAppMessage } from '../_utils/whatsappTransactions';

// Obrigatório na Vercel para validar X-Hub-Signature-256 sobre o corpo BRUTO exato
export const config = {
  api: {
    bodyParser: false,
  },
};

const MSG_UNKNOWN_INSTRUCTIONS =
  'Olá! Este número ainda não está vinculado ao Green Finance Pro.\n\n' +
  'Para vincular:\n' +
  '1. Abra o app (plano PRO) em greenfinancepro.com.br\n' +
  '2. Vá em Menu → WhatsApp\n' +
  '3. Gere seu código e envie aqui.';

const MSG_LINK_SUCCESS =
  'Vinculado! Agora é só me mandar seus gastos e receitas, ex.: gastei 50 no mercado';

const MSG_PRO_INACTIVE =
  'O assistente do WhatsApp é exclusivo do plano PRO do Green Finance Pro. ' +
  'Renove ou ative o plano PRO no app para continuar registrando lançamentos por aqui.';

const MSG_UNSUPPORTED_MEDIA =
  'Em breve vou entender áudios e fotos de comprovantes.';

const MSG_RATE_LIMITED =
  'Você atingiu o limite de 30 mensagens por hora. Aguarde alguns minutos e tente novamente.';

/**
 * Processa uma única mensagem recebida já validada por assinatura e idempotência.
 */
async function processIncomingMessage(msg: IncomingWhatsAppMessage): Promise<void> {
  const masked = maskPhone(msg.fromE164);

  // 1. Limite de uso: no máximo 30 mensagens/hora por número
  const rate = await checkAndRecordRateLimit(msg.fromE164);
  if (!rate.allowed) {
    console.warn(`[WhatsApp Webhook] Rate limit excedido para ${masked}.`);
    if (rate.shouldNotifyLimit) {
      await sendWhatsAppTextMessage(msg.fromRaw, MSG_RATE_LIMITED);
    }
    return;
  }

  // 2. Busca vínculo telefone -> uid (somente servidor)
  const link = await getPhoneWhatsAppLink(msg.fromE164);

  // 3. NÚMERO DESCONHECIDO
  if (!link) {
    const code = msg.type === 'text' ? extractLinkCodeFromText(msg.text) : null;
    if (code) {
      const result = await completeWhatsAppLinkByCode({
        code,
        senderPhoneE164: msg.fromE164,
      });

      if (result.ok === true) {
        console.info(
          `[WhatsApp Webhook] Vínculo concluído para uid=${result.uid.slice(0, 6)}... tel=${masked}`
        );
        await sendWhatsAppTextMessage(msg.fromRaw, MSG_LINK_SUCCESS);
        return;
      }

      if ('userMessage' in result) {
        console.info(`[WhatsApp Webhook] Tentativa de vínculo rejeitada (${result.reason}) para ${masked}.`);
        await sendWhatsAppTextMessage(msg.fromRaw, result.userMessage);
        return;
      }
    }

    // Sem código válido: responde apenas com instruções de vínculo. Nada mais.
    await sendWhatsAppTextMessage(msg.fromRaw, MSG_UNKNOWN_INSTRUCTIONS);
    return;
  }

  // 4. NÚMERO CONHECIDO — Revalida plano PRO antes de qualquer ação
  const isPro = await isServerUserPro(link.uid);
  if (!isPro) {
    console.info(`[WhatsApp Webhook] Acesso bloqueado (plano não-PRO) para ${masked}.`);
    await sendWhatsAppTextMessage(msg.fromRaw, MSG_PRO_INACTIVE);
    return;
  }

  // 5. Mídias (áudio, imagem, vídeo, documento, sticker) — não suportadas nesta etapa
  if (msg.type !== 'text' && msg.type !== 'interactive' && msg.type !== 'button') {
    await sendWhatsAppTextMessage(msg.fromRaw, MSG_UNSUPPORTED_MEDIA);
    return;
  }

  // 6. Fluxo completo de usuário PRO vinculado (interpretação Gemini, prévia com botões, confirmação, desfazer, ajuda e desvincular)
  await handleLinkedWhatsAppMessage(msg, link);
}

/**
 * Webhook Oficial da WhatsApp Cloud API (Meta)
 * - GET: Verificação de assinatura inicial via WHATSAPP_VERIFY_TOKEN
 * - POST: Validação HMAC-SHA256 (X-Hub-Signature-256) sobre o corpo bruto + processamento seguro
 */
export default async function handler(req: any, res: any) {
  // -------------------------------------------------------------------------
  // GET: Verificação do webhook no painel da Meta
  // -------------------------------------------------------------------------
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN;

    if (
      mode === 'subscribe' &&
      typeof challenge === 'string' &&
      constantTimeEqual(typeof token === 'string' ? token : undefined, expectedToken)
    ) {
      console.info('[WhatsApp Webhook] Verificação GET da Meta aprovada.');
      res.status(200).setHeader('Content-Type', 'text/plain');
      return res.send(challenge);
    }

    console.warn('[WhatsApp Webhook] Falha na verificação GET da Meta.');
    return res.status(403).json({ error: 'Verificação de webhook inválida.' });
  }

  // -------------------------------------------------------------------------
  // POST: Recebimento de eventos da Meta Cloud API
  // -------------------------------------------------------------------------
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  try {
    // 1. Lê o corpo BRUTO exato para validação criptográfica
    const rawBody = await readRawRequestBody(req);
    const signatureHeader =
      req.headers?.['x-hub-signature-256'] || req.headers?.['X-Hub-Signature-256'];
    const appSecret = process.env.WHATSAPP_APP_SECRET;

    // 2. Valida assinatura X-Hub-Signature-256 em tempo constante
    const isValidSig = verifyMetaWebhookSignature(
      rawBody,
      typeof signatureHeader === 'string' ? signatureHeader : undefined,
      appSecret
    );

    if (!isValidSig) {
      console.warn('[WhatsApp Webhook] Assinatura X-Hub-Signature-256 inválida ou ausente. Requisição rejeitada (401).');
      return res.status(401).json({ error: 'Assinatura inválida.' });
    }

    // 3. Parse seguro do JSON após assinatura validada
    let payload: any;
    try {
      payload = JSON.parse(rawBody.toString('utf8') || '{}');
    } catch {
      return res.status(400).json({ error: 'Payload JSON inválido.' });
    }

    const messages = extractIncomingMessagesFromWebhook(payload);

    // Eventos que não são mensagens do usuário (ex.: delivered/read) retornam 200 imediatamente
    if (messages.length === 0) {
      return res.status(200).json({ received: true, processed: 0 });
    }

    // 4. Processa cada mensagem com idempotência atômica (wamid)
    let processedCount = 0;
    for (const msg of messages) {
      const isFirstDelivery = await claimMessageIdempotency(msg.wamid, msg.fromE164);
      if (!isFirstDelivery) {
        console.info(`[WhatsApp Webhook] Mensagem duplicada ignorada (idempotência) para ${maskPhone(msg.fromE164)}.`);
        continue;
      }

      try {
        await processIncomingMessage(msg);
        processedCount += 1;
      } catch (err) {
        console.error(
          `[WhatsApp Webhook] Erro ao processar mensagem para ${maskPhone(msg.fromE164)}.`
        );
      }
    }

    return res.status(200).json({ received: true, processed: processedCount });
  } catch (err) {
    console.error('[WhatsApp Webhook] Erro inesperado no handler POST.');
    return res.status(500).json({ error: 'Erro interno no webhook.' });
  }
}
