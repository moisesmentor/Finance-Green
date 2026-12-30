import { verifyFirebaseUser } from '../_utils/auth';
import {
  buildWhatsAppDeepLink,
  getUserWhatsAppLink,
  isServerUserPro,
} from '../_utils/whatsapp';

/**
 * GET /api/whatsapp/status
 * Retorna se o usuário autenticado é PRO e o status do vínculo do WhatsApp
 * (expondo apenas os 4 últimos dígitos do telefone, nunca o número completo).
 */
export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido. Use GET.' });
  }

  try {
    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Não autorizado. Faça login novamente.' });
    }

    const isPro = await isServerUserPro(user.uid, user.email);
    const { botNumberConfigured } = buildWhatsAppDeepLink('GF-0000');

    if (!isPro) {
      return res.status(200).json({
        isPro: false,
        linked: false,
        phoneLast4: null,
        linkedAt: null,
        botNumberConfigured,
      });
    }

    const link = await getUserWhatsAppLink(user.uid);
    if (!link) {
      return res.status(200).json({
        isPro: true,
        linked: false,
        phoneLast4: null,
        linkedAt: null,
        botNumberConfigured,
      });
    }

    return res.status(200).json({
      isPro: true,
      linked: true,
      phoneLast4: link.phoneLast4,
      linkedAt: link.linkedAt,
      botNumberConfigured,
    });
  } catch (err) {
    console.error('[WhatsApp Status] Erro ao consultar status do vínculo.');
    return res.status(500).json({ error: 'Não foi possível verificar o status do WhatsApp.' });
  }
}
