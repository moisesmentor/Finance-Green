import { describe, it, expect } from 'bun:test';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  evaluateSlidingWindowRateLimit,
  extractIncomingMessagesFromWebhook,
  extractLinkCodeFromText,
  verifyMetaWebhookSignature,
} from '../../../api/_utils/whatsappWebhook';
import webhookHandler from '../../../api/whatsapp/webhook';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(key: string, val: string) {
      this.headers[key] = val;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    send(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('Etapa 1B — Webhook da Meta (Segurança, Idempotência, Rate Limit e Regras)', () => {
  describe('Validação criptográfica X-Hub-Signature-256 sobre corpo bruto', () => {
    const secret = 'test_app_secret_only_for_unit_test';
    const rawJson = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const rawBuffer = Buffer.from(rawJson, 'utf8');
    const validSig =
      'sha256=' + crypto.createHmac('sha256', secret).update(rawBuffer).digest('hex');

    it('aceita assinatura HMAC-SHA256 válida sobre o corpo bruto', () => {
      expect(verifyMetaWebhookSignature(rawBuffer, validSig, secret)).toBe(true);
    });

    it('rejeita se 1 único byte do corpo bruto for alterado', () => {
      const tampered = Buffer.from(rawJson + ' ', 'utf8');
      expect(verifyMetaWebhookSignature(tampered, validSig, secret)).toBe(false);
    });

    it('rejeita se o app secret, prefixo ou header estiverem errados ou ausentes', () => {
      expect(verifyMetaWebhookSignature(rawBuffer, validSig, 'wrong_secret')).toBe(false);
      expect(verifyMetaWebhookSignature(rawBuffer, undefined, secret)).toBe(false);
      expect(verifyMetaWebhookSignature(rawBuffer, validSig.replace('sha256=', 'sha1='), secret)).toBe(false);
      expect(verifyMetaWebhookSignature(rawBuffer, 'sha256=invalido', secret)).toBe(false);
    });
  });

  describe('Handler GET e POST /api/whatsapp/webhook', () => {
    it('GET valida hub.verify_token e responde hub.challenge com 200 (ou 403 se errado)', async () => {
      const prevVerify = process.env.WHATSAPP_VERIFY_TOKEN;
      process.env.WHATSAPP_VERIFY_TOKEN = 'verify_token_unit_test';

      const okRes = createMockRes();
      await webhookHandler(
        {
          method: 'GET',
          query: {
            'hub.mode': 'subscribe',
            'hub.verify_token': 'verify_token_unit_test',
            'hub.challenge': 'challenge_12345',
          },
        },
        okRes
      );
      expect(okRes.statusCode).toBe(200);
      expect(okRes.body).toBe('challenge_12345');

      const badRes = createMockRes();
      await webhookHandler(
        {
          method: 'GET',
          query: {
            'hub.mode': 'subscribe',
            'hub.verify_token': 'token_errado',
            'hub.challenge': 'challenge_12345',
          },
        },
        badRes
      );
      expect(badRes.statusCode).toBe(403);

      if (prevVerify !== undefined) process.env.WHATSAPP_VERIFY_TOKEN = prevVerify;
      else delete process.env.WHATSAPP_VERIFY_TOKEN;
    });

    it('POST rejeita assinatura inválida com 401 e não processa nada', async () => {
      const prevSecret = process.env.WHATSAPP_APP_SECRET;
      process.env.WHATSAPP_APP_SECRET = 'secret_unit_test';

      const res = createMockRes();
      await webhookHandler(
        {
          method: 'POST',
          headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
          rawBody: Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] })),
        },
        res
      );
      expect(res.statusCode).toBe(401);

      if (prevSecret !== undefined) process.env.WHATSAPP_APP_SECRET = prevSecret;
      else delete process.env.WHATSAPP_APP_SECRET;
    });

    it('POST com assinatura válida e evento de status (sem mensagens) responde 200 imediatamente', async () => {
      const prevSecret = process.env.WHATSAPP_APP_SECRET;
      process.env.WHATSAPP_APP_SECRET = 'secret_unit_test';

      const statusPayload = Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  value: {
                    statuses: [{ id: 'wamid.1', status: 'delivered' }],
                  },
                },
              ],
            },
          ],
        })
      );
      const sig =
        'sha256=' +
        crypto.createHmac('sha256', 'secret_unit_test').update(statusPayload).digest('hex');

      const res = createMockRes();
      await webhookHandler(
        {
          method: 'POST',
          headers: { 'x-hub-signature-256': sig },
          rawBody: statusPayload,
        },
        res
      );
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ received: true, processed: 0 });

      if (prevSecret !== undefined) process.env.WHATSAPP_APP_SECRET = prevSecret;
      else delete process.env.WHATSAPP_APP_SECRET;
    });
  });

  describe('Extração de mensagens e códigos GF-XXXX', () => {
    it('extrai texto, resposta de botão interativo e mídia ignorando statuses', () => {
      const payload = {
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.text1',
                      from: '5511998765432',
                      timestamp: '1700000000',
                      type: 'text',
                      text: { body: 'gastei 50 no mercado' },
                    },
                    {
                      id: 'wamid.btn1',
                      from: '5511998765432',
                      timestamp: '1700000005',
                      type: 'interactive',
                      interactive: {
                        type: 'button_reply',
                        button_reply: { id: 'wa_confirm_tx', title: 'Confirmar' },
                      },
                    },
                    {
                      id: 'wamid.aud1',
                      from: '5511998765432',
                      timestamp: '1700000010',
                      type: 'audio',
                    },
                  ],
                },
              },
            ],
          },
        ],
      };

      const msgs = extractIncomingMessagesFromWebhook(payload);
      expect(msgs.length).toBe(3);
      expect(msgs[0].wamid).toBe('wamid.text1');
      expect(msgs[0].fromE164).toBe('+5511998765432');
      expect(msgs[0].text).toBe('gastei 50 no mercado');

      expect(msgs[1].type).toBe('interactive');
      expect(msgs[1].buttonReplyId).toBe('wa_confirm_tx');
      expect(msgs[1].buttonReplyTitle).toBe('Confirmar');

      expect(msgs[2].type).toBe('audio');
    });

    it('extrai código GF-XXXX corretamente em diferentes formatos', () => {
      expect(extractLinkCodeFromText('GF-4821')).toBe('GF-4821');
      expect(extractLinkCodeFromText('gf-1234')).toBe('GF-1234');
      expect(extractLinkCodeFromText('Olá, meu código é GF-9087!')).toBe('GF-9087');
      expect(extractLinkCodeFromText('gastei 50 no mercado')).toBeNull();
    });
  });

  describe('Rate Limit (máximo 30 mensagens/hora por número)', () => {
    it('permite 30 mensagens em 1 hora, bloqueia a 31ª com aviso único e libera após 1 hora', () => {
      const baseTime = 1_700_000_000_000;
      let timestamps: number[] = [];

      for (let i = 0; i < 30; i++) {
        const r = evaluateSlidingWindowRateLimit(timestamps, baseTime + i * 1000, 30);
        expect(r.allowed).toBe(true);
        expect(r.shouldNotifyLimit).toBe(false);
        timestamps = r.nextTimestamps;
      }

      // 31ª mensagem na mesma hora: bloqueia e avisa uma vez
      const r31 = evaluateSlidingWindowRateLimit(timestamps, baseTime + 31_000, 30);
      expect(r31.allowed).toBe(false);
      expect(r31.shouldNotifyLimit).toBe(true);
      timestamps = r31.nextTimestamps;

      // 32ª mensagem: bloqueia silenciosamente sem spam de respostas
      const r32 = evaluateSlidingWindowRateLimit(timestamps, baseTime + 32_000, 30);
      expect(r32.allowed).toBe(false);
      expect(r32.shouldNotifyLimit).toBe(false);

      // Depois de 1 hora e 1 minuto: volta a permitir normalmente
      const afterHour = evaluateSlidingWindowRateLimit(timestamps, baseTime + 61 * 60 * 1000, 30);
      expect(afterHour.allowed).toBe(true);
    });
  });

  describe('Regras do Firestore (bloqueio estrito para o cliente)', () => {
    it('bloqueia leitura e escrita do cliente em todas as 6 coleções do WhatsApp', () => {
      const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
      const rulesContent = fs.readFileSync(rulesPath, 'utf8');

      const serverOnlyCollections = [
        'whatsapp_links',
        'whatsapp_user_links',
        'whatsapp_pending_codes',
        'whatsapp_pending_actions',
        'whatsapp_processed_messages',
        'whatsapp_rate_limits',
      ];

      for (const col of serverOnlyCollections) {
        expect(rulesContent).toContain(`match /${col}/{docId}`);
      }
      expect(rulesContent).toContain('allow read, write: if false;');
    });
  });
});
