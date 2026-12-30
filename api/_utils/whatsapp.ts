import crypto from 'crypto';
import { getAdminFirestore, getServerUserSubscription, AdminSubscriptionPayload } from './firebaseAdmin';

// Coleções exclusivas do servidor (bloqueadas para leitura/escrita do cliente no Firestore)
export const WA_COLLECTIONS = {
  LINKS: 'whatsapp_links',                     // docId: phoneE164 -> { uid, phoneE164, phoneLast4, linkedAt, consentAt }
  USER_LINKS: 'whatsapp_user_links',           // docId: uid -> { uid, phoneE164, phoneLast4, linkedAt, consentAt }
  PENDING_CODES: 'whatsapp_pending_codes',     // docId: code (GF-XXXX) -> { code, uid, expectedPhoneE164, consentAt, createdAt, expiresAt, used }
  PENDING_ACTIONS: 'whatsapp_pending_actions', // docId: phoneE164 -> prévia de lançamento ou desfazer (30 min)
  PROCESSED_MESSAGES: 'whatsapp_processed_messages', // docId: wamid -> idempotência
  RATE_LIMITS: 'whatsapp_rate_limits',         // docId: phoneE164 -> até 30 msg/hora
} as const;

export const ADMIN_EMAILS = ['contatomoisesrodrigues@gmail.com'];
export const LINK_CODE_TTL_MS = 15 * 60 * 1000; // 15 minutos
export const META_GRAPH_API_VERSION = 'v21.0';

export interface NormalizedPhoneResult {
  ok: true;
  e164: string;   // ex: +5511999998888
  waId: string;   // ex: 5511999998888 (formato usado pela Meta Cloud API)
  last4: string;  // ex: 8888
}

export interface NormalizedPhoneError {
  ok: false;
  error: string;
}

/**
 * Mascara o telefone para logs seguros (LGPD): exibe apenas os 4 últimos dígitos.
 */
export function maskPhone(phone?: string | null): string {
  if (!phone) return '****';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `****${digits.slice(-4)}`;
}

// Lista oficial de DDDs ativos no Brasil (ANATEL)
const VALID_BR_DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19,
  21, 22, 24, 27, 28,
  31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48, 49,
  51, 53, 54, 55,
  61, 62, 63, 64, 65, 66, 67, 68, 69,
  71, 73, 74, 75, 77, 79,
  81, 82, 83, 84, 85, 86, 87, 88, 89,
  91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

/**
 * Normaliza telefone brasileiro para E.164 (+55 + DDD + número com 8 ou 9 dígitos).
 * Aceita entradas como "(11) 99999-8888", "11999998888", "+55 11 99999-8888" ou "5511999998888".
 */
export function normalizeBrazilianPhoneE164(raw: string): NormalizedPhoneResult | NormalizedPhoneError {
  if (!raw || typeof raw !== 'string') {
    return { ok: false, error: 'Informe seu número de WhatsApp com DDD.' };
  }

  let digits = raw.replace(/\D/g, '');

  // Remove zero à esquerda do DDD caso o usuário digite 011999998888
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }

  // Se veio sem código do país (10 ou 11 dígitos: DDD + número)
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }

  // Valida código do Brasil (+55) e tamanho total (12 ou 13 dígitos)
  if (!digits.startsWith('55') || (digits.length !== 12 && digits.length !== 13)) {
    return {
      ok: false,
      error: 'Informe um número brasileiro válido com DDD (ex.: +55 11 99999-8888).',
    };
  }

  const ddd = parseInt(digits.slice(2, 4), 10);
  if (isNaN(ddd) || !VALID_BR_DDDS.has(ddd)) {
    return {
      ok: false,
      error: 'DDD brasileiro inválido. Verifique os dois dígitos do DDD.',
    };
  }

  const subscriber = digits.slice(4);
  // Se tiver 9 dígitos locais, celular brasileiro começa com 9
  if (subscriber.length === 9 && !subscriber.startsWith('9')) {
    return {
      ok: false,
      error: 'Número de celular inválido. Para 9 dígitos após o DDD, o número deve começar com 9.',
    };
  }

  const e164 = `+${digits}`;
  return {
    ok: true,
    e164,
    waId: digits,
    last4: digits.slice(-4),
  };
}

/**
 * Gera variantes brasileiras com/sem o 9º dígito após o DDD para lidar com a
 * divergência conhecida da Meta Cloud API em números antigos do Brasil.
 */
export function getBrazilianPhoneVariants(e164: string): string[] {
  const digits = e164.replace(/\D/g, '');
  const variants = new Set<string>([`+${digits}`]);

  if (digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    const local = digits.slice(4);

    if (local.length === 9 && local.startsWith('9')) {
      variants.add(`+55${ddd}${local.slice(1)}`);
    } else if (local.length === 8 && /^[6-9]/.test(local)) {
      variants.add(`+55${ddd}9${local}`);
    }
  }

  return Array.from(variants);
}

/**
 * Reutiliza exatamente a mesma regra de `getEffectivePlan` de src/utils/permissions.ts
 * para avaliar o plano efetivo do usuário no servidor.
 */
export function computeServerEffectivePlan(
  subscription?: AdminSubscriptionPayload | null,
  userEmail?: string | null,
  nowMs: number = Date.now()
): 'free' | 'basic' | 'pro' {
  if (userEmail && ADMIN_EMAILS.includes(userEmail.trim().toLowerCase())) {
    return 'pro';
  }

  if (!subscription) {
    return 'free';
  }

  if (subscription.isLifetime || subscription.status === 'lifetime') {
    return subscription.plan === 'basic' ? 'basic' : 'pro';
  }

  const rawPlan =
    subscription.plan === 'pro'
      ? 'pro'
      : subscription.plan === 'basic'
      ? 'basic'
      : 'free';

  if (rawPlan === 'free') {
    return 'free';
  }

  if (subscription.status === 'active' || subscription.status === 'trialing') {
    if (
      rawPlan === 'pro' &&
      subscription.pendingPlan === 'basic' &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd <= nowMs
    ) {
      return 'basic';
    }
    return rawPlan;
  }

  if (
    (subscription.status === 'past_due' || subscription.status === 'canceled') &&
    subscription.currentPeriodEnd &&
    subscription.currentPeriodEnd > nowMs
  ) {
    return rawPlan;
  }

  return 'free';
}

/**
 * Lê /users/{uid}/subscription/current no Firestore e verifica se o usuário tem acesso PRO ativo.
 */
export async function isServerUserPro(uid: string, userEmail?: string | null): Promise<boolean> {
  if (userEmail && ADMIN_EMAILS.includes(userEmail.trim().toLowerCase())) {
    return true;
  }
  const sub = await getServerUserSubscription(uid);
  return computeServerEffectivePlan(sub, userEmail) === 'pro';
}

/**
 * Gera um código de vínculo de uso único no formato GF-XXXX (ex.: GF-4821).
 */
export function generateLinkCode(): string {
  const num = crypto.randomInt(1000, 10000);
  return `GF-${num}`;
}

/**
 * Monta o link oficial wa.me com o código preenchido a partir de WHATSAPP_BOT_NUMBER.
 */
export function buildWhatsAppDeepLink(code: string): {
  waMeUrl: string | null;
  botNumberConfigured: boolean;
} {
  const rawBotNumber = process.env.WHATSAPP_BOT_NUMBER || '';
  const botDigits = rawBotNumber.replace(/\D/g, '');
  if (!botDigits || botDigits.length < 10) {
    return { waMeUrl: null, botNumberConfigured: false };
  }
  return {
    waMeUrl: `https://wa.me/${botDigits}?text=${encodeURIComponent(code)}`,
    botNumberConfigured: true,
  };
}

export interface WhatsAppLinkRecord {
  uid: string;
  phoneE164: string;
  phoneLast4: string;
  linkedAt: number;
  consentAt: number;
}

export interface PendingCodeRecord {
  code: string;
  uid: string;
  expectedPhoneE164: string;
  expectedPhoneLast4: string;
  consentAt: number;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

/**
 * Busca o vínculo atual de um usuário pelo UID.
 */
export async function getUserWhatsAppLink(uid: string): Promise<WhatsAppLinkRecord | null> {
  const db = getAdminFirestore();
  const snap = await db.collection(WA_COLLECTIONS.USER_LINKS).doc(uid).get();
  if (!snap.exists) return null;
  return snap.data() as WhatsAppLinkRecord;
}

/**
 * Busca vínculo pelo telefone (testando variantes BR com/sem 9º dígito).
 */
export async function getPhoneWhatsAppLink(phoneE164: string): Promise<WhatsAppLinkRecord | null> {
  const db = getAdminFirestore();
  const variants = getBrazilianPhoneVariants(phoneE164);

  for (const variant of variants) {
    const snap = await db.collection(WA_COLLECTIONS.LINKS).doc(variant).get();
    if (snap.exists) {
      return snap.data() as WhatsAppLinkRecord;
    }
  }
  return null;
}

/**
 * Cria um código pendente de vínculo (uso único, 15 min) garantindo unicidade 1:1.
 */
export async function createPendingWhatsAppLinkCode(params: {
  uid: string;
  expectedPhoneE164: string;
  expectedPhoneLast4: string;
  consentAt: number;
}): Promise<{
  ok: true;
  record: PendingCodeRecord;
} | {
  ok: false;
  statusCode: number;
  error: string;
}> {
  const db = getAdminFirestore();

  // 1. Verifica se o usuário já possui um WhatsApp vinculado
  const existingUserLink = await getUserWhatsAppLink(params.uid);
  if (existingUserLink) {
    return {
      ok: false,
      statusCode: 409,
      error: `Sua conta já está vinculada ao WhatsApp final ${existingUserLink.phoneLast4}. Desvincule antes de vincular outro número.`,
    };
  }

  // 2. Verifica se o número (ou variante BR) já está vinculado a outra conta
  const existingPhoneLink = await getPhoneWhatsAppLink(params.expectedPhoneE164);
  if (existingPhoneLink && existingPhoneLink.uid !== params.uid) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Este número de WhatsApp já está vinculado a outra conta do Green Finance Pro.',
    };
  }

  // 3. Invalida códigos antigos ainda não usados do mesmo usuário
  const oldCodesSnap = await db
    .collection(WA_COLLECTIONS.PENDING_CODES)
    .where('uid', '==', params.uid)
    .where('used', '==', false)
    .get();

  if (!oldCodesSnap.empty) {
    const batch = db.batch();
    oldCodesSnap.docs.forEach((docSnap) => {
      batch.update(docSnap.ref, { used: true, invalidatedAt: Date.now() });
    });
    await batch.commit();
  }

  // 4. Gera código único sem colisão
  const now = Date.now();
  const expiresAt = now + LINK_CODE_TTL_MS;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateLinkCode();
    const docRef = db.collection(WA_COLLECTIONS.PENDING_CODES).doc(code);
    const existing = await docRef.get();

    // Evita sobrescrever código ainda ativo de outro usuário
    if (existing.exists) {
      const existingData = existing.data() as PendingCodeRecord;
      if (!existingData.used && existingData.expiresAt > now) {
        continue;
      }
    }

    const record: PendingCodeRecord = {
      code,
      uid: params.uid,
      expectedPhoneE164: params.expectedPhoneE164,
      expectedPhoneLast4: params.expectedPhoneLast4,
      consentAt: params.consentAt,
      createdAt: now,
      expiresAt,
      used: false,
    };

    await docRef.set(record);
    return { ok: true, record };
  }

  return {
    ok: false,
    statusCode: 500,
    error: 'Não foi possível gerar o código de vínculo. Tente novamente em instantes.',
  };
}

/**
 * Remove o vínculo do WhatsApp de um usuário de forma atômica (1:1).
 * Limpa whatsapp_user_links, whatsapp_links e whatsapp_pending_actions.
 */
export async function unlinkWhatsAppByUid(uid: string): Promise<{
  unlinked: boolean;
  phoneE164: string | null;
  phoneLast4: string | null;
}> {
  const db = getAdminFirestore();
  const userLinkRef = db.collection(WA_COLLECTIONS.USER_LINKS).doc(uid);

  const result = await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userLinkRef);
    if (!userSnap.exists) {
      return { unlinked: false, phoneE164: null, phoneLast4: null };
    }

    const linkData = userSnap.data() as WhatsAppLinkRecord;
    const phoneRef = db.collection(WA_COLLECTIONS.LINKS).doc(linkData.phoneE164);
    const pendingActionRef = db.collection(WA_COLLECTIONS.PENDING_ACTIONS).doc(linkData.phoneE164);

    tx.delete(userLinkRef);
    tx.delete(phoneRef);
    tx.delete(pendingActionRef);

    return {
      unlinked: true,
      phoneE164: linkData.phoneE164,
      phoneLast4: linkData.phoneLast4,
    };
  });

  // Invalida códigos pendentes não usados desse usuário, se existirem
  const oldCodesSnap = await db
    .collection(WA_COLLECTIONS.PENDING_CODES)
    .where('uid', '==', uid)
    .where('used', '==', false)
    .get();

  if (!oldCodesSnap.empty) {
    const batch = db.batch();
    oldCodesSnap.docs.forEach((docSnap) => {
      batch.update(docSnap.ref, { used: true, invalidatedAt: Date.now() });
    });
    await batch.commit();
  }

  return result;
}

/**
 * Envia uma mensagem de texto livre pela WhatsApp Cloud API (Meta).
 * Nunca expõe tokens em logs e mascara o telefone.
 */
export async function sendWhatsAppTextMessage(
  toE164OrWaId: string,
  textBody: string
): Promise<{ sent: boolean; reason?: string }> {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    console.warn(`[WhatsApp] Envio ignorado para ${maskPhone(toE164OrWaId)}: credenciais da Cloud API não configuradas.`);
    return { sent: false, reason: 'missing_credentials' };
  }

  const toDigits = toE164OrWaId.replace(/\D/g, '');
  if (!toDigits) {
    return { sent: false, reason: 'invalid_phone' };
  }

  try {
    const url = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toDigits,
        type: 'text',
        text: {
          preview_url: false,
          body: textBody,
        },
      }),
    });

    if (!response.ok) {
      const errStatus = response.status;
      console.warn(`[WhatsApp] Falha ao enviar texto para ${maskPhone(toDigits)} (HTTP ${errStatus}).`);
      return { sent: false, reason: `http_${errStatus}` };
    }

    return { sent: true };
  } catch (err) {
    console.error(`[WhatsApp] Erro de rede ao enviar texto para ${maskPhone(toDigits)}.`);
    return { sent: false, reason: 'network_error' };
  }
}

/**
 * Envia mensagem interativa com botões "Confirmar" e "Cancelar" pela WhatsApp Cloud API.
 * Se o envio interativo falhar, faz fallback automático para mensagem de texto aceitando "sim"/"não".
 */
export async function sendWhatsAppConfirmButtons(params: {
  toE164OrWaId: string;
  bodyText: string;
  confirmId: string;
  cancelId: string;
  confirmTitle?: string;
  cancelTitle?: string;
}): Promise<{ sent: boolean; mode: 'interactive' | 'text_fallback' | 'failed'; reason?: string }> {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const toDigits = params.toE164OrWaId.replace(/\D/g, '');

  if (!accessToken || !phoneNumberId) {
    console.warn(
      `[WhatsApp] Envio interativo ignorado para ${maskPhone(toDigits)}: credenciais não configuradas.`
    );
    return { sent: false, mode: 'failed', reason: 'missing_credentials' };
  }

  if (!toDigits) {
    return { sent: false, mode: 'failed', reason: 'invalid_phone' };
  }

  const confirmTitle = (params.confirmTitle || 'Confirmar').slice(0, 20);
  const cancelTitle = (params.cancelTitle || 'Cancelar').slice(0, 20);

  try {
    const url = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toDigits,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: {
            text: params.bodyText.slice(0, 1024),
          },
          action: {
            buttons: [
              {
                type: 'reply',
                reply: {
                  id: params.confirmId,
                  title: confirmTitle,
                },
              },
              {
                type: 'reply',
                reply: {
                  id: params.cancelId,
                  title: cancelTitle,
                },
              },
            ],
          },
        },
      }),
    });

    if (response.ok) {
      return { sent: true, mode: 'interactive' };
    }

    console.warn(
      `[WhatsApp] Botões interativos falharam para ${maskPhone(toDigits)} (HTTP ${response.status}). Usando fallback em texto.`
    );
  } catch {
    console.warn(
      `[WhatsApp] Erro de rede em botões interativos para ${maskPhone(toDigits)}. Usando fallback em texto.`
    );
  }

  // Fallback seguro para texto livre dentro da janela de 24h
  const fallbackBody = `${params.bodyText}\n\nResponda *sim* para confirmar ou *não* para cancelar.`;
  const fallbackRes = await sendWhatsAppTextMessage(toDigits, fallbackBody);
  return {
    sent: fallbackRes.sent,
    mode: fallbackRes.sent ? 'text_fallback' : 'failed',
    reason: fallbackRes.reason,
  };
}
