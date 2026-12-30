import { describe, it, expect } from 'bun:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  buildWhatsAppDeepLink,
  computeServerEffectivePlan,
  generateLinkCode,
  getBrazilianPhoneVariants,
  maskPhone,
  normalizeBrazilianPhoneE164,
} from '../../../api/_utils/whatsapp';
import { canAccessFeature } from '../permissions';
import { WhatsAppModal } from '../../components/WhatsAppModal';

describe('Etapa 1A — Vínculo WhatsApp (Backend + UI)', () => {
  describe('Normalização de Telefone Brasileiro E.164 e Variantes', () => {
    it('normaliza formatos brasileiros comuns para +55 E.164', () => {
      const cases = [
        '(11) 99876-5432',
        '11998765432',
        '+55 11 99876-5432',
        '5511998765432',
        '011998765432',
      ];

      for (const raw of cases) {
        const res = normalizeBrazilianPhoneE164(raw);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.e164).toBe('+5511998765432');
          expect(res.waId).toBe('5511998765432');
          expect(res.last4).toBe('5432');
        }
      }
    });

    it('rejeita números inválidos (DDD inválido, tamanho incorreto, 9 dígitos sem 9 inicial)', () => {
      expect(normalizeBrazilianPhoneE164('').ok).toBe(false);
      expect(normalizeBrazilianPhoneE164('11999').ok).toBe(false);
      expect(normalizeBrazilianPhoneE164('05998765432').ok).toBe(false);
      expect(normalizeBrazilianPhoneE164('+5511898765432').ok).toBe(false);
      expect(normalizeBrazilianPhoneE164('+14155552671').ok).toBe(false);
    });

    it('gera variantes brasileiras com e sem o 9º dígito para compatibilidade com a Meta Cloud API', () => {
      const v9 = getBrazilianPhoneVariants('+5511998765432');
      expect(v9).toContain('+5511998765432');
      expect(v9).toContain('+551198765432');

      const v8 = getBrazilianPhoneVariants('+551198765432');
      expect(v8).toContain('+551198765432');
      expect(v8).toContain('+5511998765432');
    });

    it('mascara o telefone nos logs exibindo apenas os 4 últimos dígitos (LGPD)', () => {
      expect(maskPhone('+5511998765432')).toBe('****5432');
      expect(maskPhone('5511998761234')).toBe('****1234');
      expect(maskPhone('')).toBe('****');
      expect(maskPhone(null)).toBe('****');
    });
  });

  describe('Controle de Plano PRO (Grátis/Basic bloqueados)', () => {
    const now = Date.now();
    const future = now + 10 * 24 * 60 * 60 * 1000;
    const past = now - 2 * 24 * 60 * 60 * 1000;

    it('bloqueia Grátis e Basic tanto no servidor quanto no frontend', () => {
      expect(computeServerEffectivePlan(null, 'user@test.com', now)).toBe('free');
      expect(computeServerEffectivePlan({ plan: 'free', status: 'none' }, 'user@test.com', now)).toBe('free');
      expect(computeServerEffectivePlan({ plan: 'basic', status: 'active' }, 'user@test.com', now)).toBe('basic');
      expect(computeServerEffectivePlan({ plan: 'pro', status: 'canceled', currentPeriodEnd: past }, 'user@test.com', now)).toBe('free');

      expect(canAccessFeature('whatsapp_assistant', { plan: 'free', status: 'none' }, 'user@test.com')).toBe(false);
      expect(canAccessFeature('whatsapp_assistant', { plan: 'basic', status: 'active' }, 'user@test.com')).toBe(false);
    });

    it('libera PRO ativo, vitalício, em tolerância válida ou admin', () => {
      expect(computeServerEffectivePlan({ plan: 'pro', status: 'active' }, 'user@test.com', now)).toBe('pro');
      expect(computeServerEffectivePlan({ plan: 'pro', status: 'lifetime', isLifetime: true }, 'user@test.com', now)).toBe('pro');
      expect(computeServerEffectivePlan({ plan: 'pro', status: 'canceled', currentPeriodEnd: future }, 'user@test.com', now)).toBe('pro');
      expect(computeServerEffectivePlan(null, 'contatomoisesrodrigues@gmail.com', now)).toBe('pro');

      expect(canAccessFeature('whatsapp_assistant', { plan: 'pro', status: 'active' }, 'user@test.com')).toBe(true);
    });
  });

  describe('Código de Vínculo e Link wa.me', () => {
    it('gera código no formato GF-XXXX com 4 dígitos', () => {
      for (let i = 0; i < 10; i++) {
        const code = generateLinkCode();
        expect(code).toMatch(/^GF-\d{4}$/);
      }
    });

    it('monta deep link wa.me corretamente quando WHATSAPP_BOT_NUMBER está definido', () => {
      const prev = process.env.WHATSAPP_BOT_NUMBER;
      process.env.WHATSAPP_BOT_NUMBER = '+55 (11) 91234-5678';
      const link = buildWhatsAppDeepLink('GF-4821');
      expect(link.botNumberConfigured).toBe(true);
      expect(link.waMeUrl).toBe('https://wa.me/5511912345678?text=GF-4821');

      delete process.env.WHATSAPP_BOT_NUMBER;
      const missing = buildWhatsAppDeepLink('GF-4821');
      expect(missing.botNumberConfigured).toBe(false);
      expect(missing.waMeUrl).toBeNull();

      if (prev !== undefined) process.env.WHATSAPP_BOT_NUMBER = prev;
    });
  });

  describe('Renderização SSR do WhatsAppModal (Grátis/Basic vs PRO)', () => {
    it('renderiza seção bloqueada com botão de planos para usuários Grátis e Basic', () => {
      const freeHtml = renderToString(
        React.createElement(WhatsAppModal, {
          isOpen: true,
          onClose: () => {},
          effectivePlan: 'free',
          onOpenPlans: () => {},
          showToast: () => {},
        })
      );

      expect(freeHtml).toContain('Recurso exclusivo do plano PRO');
      expect(freeHtml).toContain('Ver planos PRO');
      expect(freeHtml).not.toContain('Vincular WhatsApp');

      const basicHtml = renderToString(
        React.createElement(WhatsAppModal, {
          isOpen: true,
          onClose: () => {},
          effectivePlan: 'basic',
          onOpenPlans: () => {},
          showToast: () => {},
        })
      );
      expect(basicHtml).toContain('Recurso exclusivo do plano PRO');
    });

    it('renderiza formulário +55, consentimento LGPD e botão Vincular para usuário PRO', () => {
      const proHtml = renderToString(
        React.createElement(WhatsAppModal, {
          isOpen: true,
          onClose: () => {},
          effectivePlan: 'pro',
          onOpenPlans: () => {},
          showToast: () => {},
        })
      );

      expect(proHtml).toContain('+55');
      expect(proHtml).toContain('Autorizo o Green Finance a processar minhas mensagens do WhatsApp para registrar lançamentos.');
      expect(proHtml).toContain('Vincular WhatsApp');
      expect(proHtml).not.toContain('Recurso exclusivo do plano PRO');
    });
  });
});
