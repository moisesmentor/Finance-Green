import crypto from 'crypto';
import { getAdminFirestore } from './firebaseAdmin';
import {
  WA_COLLECTIONS,
  WhatsAppLinkRecord,
  PendingCodeRecord,
  getBrazilianPhoneVariants,
  getPhoneWhatsAppLink,
  isServerUserPro,
  maskPhone,
  normalizeBrazilianPhoneE164,
} from './whatsapp';

export const RATE_LIMIT_MAX_PER_HOUR = 30;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hora

export interface IncomingWhatsAppMessage {
  wamid: string;
  fromRaw: string;
  fromE164: string;
  fromLast4: string;
  type: string;
  text: string;
  buttonReplyId: string | null;
  buttonReplyTitle: string | null;
  timestamp: number;
}

/**
 * Compara dois segredos em tempo constante (proteção contra timing attacks).
 */
export function constantTimeEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Valida a assinatura HMAC-SHA256 da Meta (header X-Hub-Signature-256)
 * sobre o corpo BRUTO da requisição em tempo constante.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): boolean {
  if (!rawBody || !signatureHeader || !appSecret) {
    return false;
  }

  const trimmedSig = signatureHeader.trim();
  if (!trimmedSig.startsWith('sha256=')) {
    return false;
  }

  const receivedHex = trimmedSig.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHex)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', appSecret.trim())
    .update(rawBody)
    .digest('hex')
    .toLowerCase();

  return constantTimeEqual(receivedHex, expectedHex);
}

/**
 * Lê o corpo bruto (Buffer) de uma requisição HTTP na Vercel com bodyParser: false.
 */
export async function readRawRequestBody(req: any): Promise<Buffer> {
  if (Buffer.isBuffer(req.rawBody)) {
    return req.rawBody;
  }
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return Buffer.from(req.body, 'utf8');
  }

  // Lê diretamente do stream Node.js (quando bodyParser: false está ativo)
  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  if (req && typeof req.on === 'function') {
    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: any) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  // Último fallback se req.body já foi parseado em objeto (ex.: ambiente de teste)
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }

  return Buffer.alloc(0);
}

/**
 * Normaliza o `from` recebido da Meta (ex.: "5511999998888") para E.164 ("+5511999998888").
 */
export function normalizeMetaSenderToE164(waFrom: string): string {
  const br = normalizeBrazilianPhoneE164(waFrom);
  if (br.ok) return br.e164;
  const digits = String(waFrom || '').replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

/**
 * Extrai um código de vínculo no formato GF-XXXX de uma mensagem de texto.
 */
export function extractLinkCodeFromText(text: string): string | null {
  if (!text || typeof text !== 'string') return null;
  const match = text.match(/\b(GF-\d{4})\b/i);
  return match ? match[1].toUpperCase() : null;
}

/**
 * Extrai todas as mensagens recebidas de um payload oficial do webhook da Meta.
 * Ignora silenciosamente eventos de status (delivered/read/sent).
 */
export function extractIncomingMessagesFromWebhook(payload: any): IncomingWhatsAppMessage[] {
  const results: IncomingWhatsAppMessage[] = [];
  if (!payload || !Array.isArray(payload.entry)) {
    return results;
  }

  for (const entry of payload.entry) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (!value || !Array.isArray(value.messages)) continue;

      for (const msg of value.messages) {
        if (!msg?.id || !msg?.from) continue;

        const fromE164 = normalizeMetaSenderToE164(msg.from);
        if (!fromE164) continue;

        const type = String(msg.type || 'unknown');
        let text = '';
        let buttonReplyId: string | null = null;
        let buttonReplyTitle: string | null = null;

        if (type === 'text' && typeof msg.text?.body === 'string') {
          text = msg.text.body.trim();
        } else if (type === 'interactive' && msg.interactive?.type === 'button_reply') {
          buttonReplyId = String(msg.interactive.button_reply?.id || '').trim() || null;
          buttonReplyTitle = String(msg.interactive.button_reply?.title || '').trim() || null;
          text = buttonReplyTitle || buttonReplyId || '';
        } else if (type === 'button' && typeof msg.button?.text === 'string') {
          buttonReplyId = String(msg.button?.payload || '').trim() || null;
          buttonReplyTitle = msg.button.text.trim();
          text = buttonReplyTitle;
        }

        const tsSeconds = parseInt(String(msg.timestamp || '0'), 10);
        results.push({
          wamid: String(msg.id),
          fromRaw: String(msg.from),
          fromE164,
          fromLast4: fromE164.replace(/\D/g, '').slice(-4),
          type,
          text,
          buttonReplyId,
          buttonReplyTitle,
          timestamp: !isNaN(tsSeconds) && tsSeconds > 0 ? tsSeconds * 1000 : Date.now(),
        });
      }
    }
  }

  return results;
}

/**
 * Idempotência atômica: tenta reservar o `wamid` usando `create()` do Firestore.
 * Retorna `true` se é a primeira vez que processamos esta mensagem; `false` se for duplicada.
 */
export async function claimMessageIdempotency(
  wamid: string,
  phoneE164: string
): Promise<boolean> {
  const db = getAdminFirestore();
  const safeId = wamid.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 180);
  const docRef = db.collection(WA_COLLECTIONS.PROCESSED_MESSAGES).doc(safeId);

  try {
    await docRef.create({
      wamid: safeId,
      phoneMasked: maskPhone(phoneE164),
      processedAt: Date.now(),
    });
    return true;
  } catch (err: any) {
    // Código 6 no gRPC do Firestore = ALREADY_EXISTS
    const msg = String(err?.message || '');
    if (err?.code === 6 || err?.code === 'already-exists' || msg.includes('ALREADY_EXISTS')) {
      return false;
    }
    throw err;
  }
}

/**
 * Avalia uma janela deslizante de rate limit em memória (função pura para testes e uso na transação).
 */
export function evaluateSlidingWindowRateLimit(
  existingTimestamps: number[],
  nowMs: number,
  maxPerWindow: number = RATE_LIMIT_MAX_PER_HOUR,
  windowMs: number = RATE_LIMIT_WINDOW_MS
): {
  allowed: boolean;
  shouldNotifyLimit: boolean;
  nextTimestamps: number[];
  remaining: number;
} {
  const cutoff = nowMs - windowMs;
  const recent = (existingTimestamps || []).filter((ts) => typeof ts === 'number' && ts > cutoff);

  if (recent.length >= maxPerWindow) {
    return {
      allowed: false,
      // Avisa apenas na primeira vez que estoura (evita loop de respostas se houver spam)
      shouldNotifyLimit: recent.length === maxPerWindow,
      nextTimestamps: [...recent, nowMs].slice(-maxPerWindow - 5),
      remaining: 0,
    };
  }

  const next = [...recent, nowMs];
  return {
    allowed: true,
    shouldNotifyLimit: false,
    nextTimestamps: next,
    remaining: Math.max(0, maxPerWindow - next.length),
  };
}

/**
 * Controle persistente de rate limit (máximo 30 mensagens/hora por número) em whatsapp_rate_limits.
 */
export async function checkAndRecordRateLimit(
  phoneE164: string,
  nowMs: number = Date.now()
): Promise<{
  allowed: boolean;
  shouldNotifyLimit: boolean;
  remaining: number;
}> {
  const db = getAdminFirestore();
  const docRef = db.collection(WA_COLLECTIONS.RATE_LIMITS).doc(phoneE164);

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const data = snap.exists ? (snap.data() as { timestamps?: number[] }) : {};
    const evalResult = evaluateSlidingWindowRateLimit(data.timestamps || [], nowMs);

    tx.set(docRef, {
      phoneMasked: maskPhone(phoneE164),
      timestamps: evalResult.nextTimestamps,
      updatedAt: nowMs,
    });

    return {
      allowed: evalResult.allowed,
      shouldNotifyLimit: evalResult.shouldNotifyLimit,
      remaining: evalResult.remaining,
    };
  });
}

export type CompleteLinkResult =
  | { ok: true; uid: string; phoneE164: string; phoneLast4: string }
  | {
      ok: false;
      reason:
        | 'invalid_or_expired'
        | 'phone_mismatch'
        | 'pro_required'
        | 'phone_already_linked'
        | 'user_already_linked';
      userMessage: string;
    };

/**
 * Conclui o vínculo de um número desconhecido ao receber um código válido GF-XXXX.
 * Garante atomicamente: uso único, validade de 15 min, correspondência do número,
 * plano PRO ativo e unicidade 1:1 (1 telefone = 1 conta, 1 conta = 1 telefone).
 */
export async function completeWhatsAppLinkByCode(params: {
  code: string;
  senderPhoneE164: string;
  nowMs?: number;
}): Promise<CompleteLinkResult> {
  const db = getAdminFirestore();
  const now = params.nowMs ?? Date.now();
  const normalizedCode = params.code.trim().toUpperCase();

  const codeRef = db.collection(WA_COLLECTIONS.PENDING_CODES).doc(normalizedCode);
  const codeSnap = await codeRef.get();

  if (!codeSnap.exists) {
    return {
      ok: false,
      reason: 'invalid_or_expired',
      userMessage:
        'Código inválido ou expirado. Abra o Green Finance Pro (Menu → WhatsApp) e gere um novo código.',
    };
  }

  const codeData = codeSnap.data() as PendingCodeRecord;
  if (codeData.used || codeData.expiresAt <= now) {
    return {
      ok: false,
      reason: 'invalid_or_expired',
      userMessage:
        'Esse código já expirou ou foi utilizado. Gere um novo código no app (Menu → WhatsApp).',
    };
  }

  // Valida se o remetente corresponde ao telefone informado no app (aceitando variante 9º dígito BR)
  const expectedVariants = getBrazilianPhoneVariants(codeData.expectedPhoneE164);
  const senderVariants = getBrazilianPhoneVariants(params.senderPhoneE164);
  const phoneMatches = senderVariants.some((v) => expectedVariants.includes(v));

  if (!phoneMatches) {
    return {
      ok: false,
      reason: 'phone_mismatch',
      userMessage:
        'Este código foi gerado para outro número de telefone. Confira o número informado no app (Menu → WhatsApp) e gere um novo código.',
    };
  }

  // Revalida plano PRO no servidor antes de efetivar o vínculo
  const isPro = await isServerUserPro(codeData.uid);
  if (!isPro) {
    return {
      ok: false,
      reason: 'pro_required',
      userMessage:
        'O assistente do WhatsApp é exclusivo do plano PRO do Green Finance Pro. Verifique sua assinatura no aplicativo.',
    };
  }

  // Verifica se qualquer variante do número já está vinculada a outra conta
  const existingByPhone = await getPhoneWhatsAppLink(params.senderPhoneE164);
  if (existingByPhone && existingByPhone.uid !== codeData.uid) {
    return {
      ok: false,
      reason: 'phone_already_linked',
      userMessage:
        'Este número já está vinculado a outra conta do Green Finance Pro. Desvincule primeiro pela conta anterior.',
    };
  }

  // Efetiva o vínculo 1:1 de forma atômica via transação
  const txResult = await db.runTransaction<CompleteLinkResult>(async (tx) => {
    const freshCodeSnap = await tx.get(codeRef);
    if (!freshCodeSnap.exists) {
      return {
        ok: false,
        reason: 'invalid_or_expired',
        userMessage: 'Código inválido ou expirado. Gere um novo código no app.',
      };
    }

    const freshCode = freshCodeSnap.data() as PendingCodeRecord;
    if (freshCode.used || freshCode.expiresAt <= now) {
      return {
        ok: false,
        reason: 'invalid_or_expired',
        userMessage: 'Esse código já expirou ou foi utilizado. Gere um novo código no app.',
      };
    }

    const userLinkRef = db.collection(WA_COLLECTIONS.USER_LINKS).doc(freshCode.uid);
    const phoneLinkRef = db.collection(WA_COLLECTIONS.LINKS).doc(params.senderPhoneE164);

    const [userLinkSnap, phoneLinkSnap] = await Promise.all([
      tx.get(userLinkRef),
      tx.get(phoneLinkRef),
    ]);

    if (userLinkSnap.exists) {
      return {
        ok: false,
        reason: 'user_already_linked',
        userMessage:
          'Sua conta já possui um número de WhatsApp vinculado. Desvincule pelo app antes de trocar.',
      };
    }

    if (phoneLinkSnap.exists) {
      return {
        ok: false,
        reason: 'phone_already_linked',
        userMessage: 'Este número já está vinculado a outra conta do Green Finance Pro.',
      };
    }

    const phoneLast4 = params.senderPhoneE164.replace(/\D/g, '').slice(-4);
    const linkRecord: WhatsAppLinkRecord = {
      uid: freshCode.uid,
      phoneE164: params.senderPhoneE164,
      phoneLast4,
      linkedAt: now,
      consentAt: freshCode.consentAt || now,
    };

    tx.update(codeRef, { used: true, usedAt: now });
    tx.set(phoneLinkRef, linkRecord);
    tx.set(userLinkRef, linkRecord);

    return {
      ok: true,
      uid: freshCode.uid,
      phoneE164: params.senderPhoneE164,
      phoneLast4,
    };
  });

  return txResult;
}
