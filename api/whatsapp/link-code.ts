import { verifyFirebaseUser } from '../_utils/auth';
import {
  buildWhatsAppDeepLink,
  createPendingWhatsAppLinkCode,
  isServerUserPro,
  maskPhone,
  normalizeBrazilianPhoneE164,
} from '../_utils/whatsapp';

/**
 * POST /api/whatsapp/link-code
 * Valida Firebase ID Token, confirma plano PRO no servidor, exige consentimento LGPD,
 * valida telefone BR (+55) e gera um código de uso único (GF-XXXX) válido por 15 minutos.
 */
export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  try {
    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Não autorizado. Faça login novamente.' });
    }

    // 1. Confere rigorosamente no servidor se o usuário possui plano PRO ativo
    const isPro = await isServerUserPro(user.uid, user.email);
    if (!isPro) {
      return res.status(403).json({
        error: 'O assistente do WhatsApp é um recurso exclusivo do plano PRO.',
        code: 'PRO_REQUIRED',
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const { phone, consent } = body;

    // 2. Exige consentimento explícito LGPD
    if (consent !== true) {
      return res.status(400).json({
        error: 'Você precisa autorizar o processamento das mensagens do WhatsApp para continuar.',
      });
    }

    // 3. Normaliza e valida telefone brasileiro (E.164 +55)
    const normalized = normalizeBrazilianPhoneE164(phone);
    if ('error' in normalized) {
      return res.status(400).json({ error: normalized.error });
    }

    // 4. Gera e grava o código temporário (15 min) em coleção só-servidor
    const created = await createPendingWhatsAppLinkCode({
      uid: user.uid,
      expectedPhoneE164: normalized.e164,
      expectedPhoneLast4: normalized.last4,
      consentAt: Date.now(),
    });

    if ('error' in created) {
      return res.status(created.statusCode).json({ error: created.error });
    }

    const { waMeUrl, botNumberConfigured } = buildWhatsAppDeepLink(created.record.code);
    console.info(`[WhatsApp Link] Código gerado para uid=${user.uid.slice(0, 6)}... tel=${maskPhone(normalized.e164)}`);

    return res.status(200).json({
      code: created.record.code,
      expiresAt: created.record.expiresAt,
      expiresInMinutes: 15,
      phoneLast4: normalized.last4,
      waMeUrl,
      botNumberConfigured,
    });
  } catch (err) {
    console.error('[WhatsApp Link] Erro inesperado ao gerar código de vínculo.');
    return res.status(500).json({ error: 'Não foi possível gerar o código de vínculo agora. Tente novamente.' });
  }
}
