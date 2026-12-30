import { verifyFirebaseUser } from '../_utils/auth';
import {
  maskPhone,
  sendWhatsAppTextMessage,
  unlinkWhatsAppByUid,
} from '../_utils/whatsapp';

/**
 * POST /api/whatsapp/unlink
 * Remove o vínculo do WhatsApp da conta do usuário autenticado e envia confirmação por WhatsApp.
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

    const result = await unlinkWhatsAppByUid(user.uid);
    if (!result.unlinked || !result.phoneE164) {
      return res.status(200).json({
        success: true,
        unlinked: false,
        whatsappNotified: false,
        message: 'Nenhum número estava vinculado à sua conta.',
      });
    }

    console.info(`[WhatsApp Unlink] Vínculo removido para uid=${user.uid.slice(0, 6)}... tel=${maskPhone(result.phoneE164)}`);

    // Tenta enviar confirmação pelo WhatsApp (sem falhar o desvínculo se fora da janela 24h)
    const notify = await sendWhatsAppTextMessage(
      result.phoneE164,
      'Seu número foi desvinculado do Green Finance Pro. A partir de agora, suas mensagens não serão mais processadas. Para voltar a usar, vincule novamente pelo aplicativo.'
    );

    return res.status(200).json({
      success: true,
      unlinked: true,
      phoneLast4: result.phoneLast4,
      whatsappNotified: notify.sent,
      message: `WhatsApp final ${result.phoneLast4} desvinculado com sucesso.`,
    });
  } catch (err) {
    console.error('[WhatsApp Unlink] Erro inesperado ao desvincular WhatsApp.');
    return res.status(500).json({ error: 'Não foi possível desvincular o WhatsApp agora. Tente novamente.' });
  }
}
