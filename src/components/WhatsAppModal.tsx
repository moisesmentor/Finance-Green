import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  MessageCircle,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  Crown,
  ShieldCheck,
  RefreshCw,
  Unlink,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { PlanTier } from '../types';
import { useLockBodyScroll } from '../utils/useLockBodyScroll';
import {
  fetchWhatsAppStatus,
  requestWhatsAppLinkCode,
  unlinkWhatsAppAccount,
  WhatsAppLinkCodeResponse,
  WhatsAppStatusResponse,
} from '../utils/whatsappClient';

interface WhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  effectivePlan: PlanTier;
  onOpenPlans: () => void;
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

/**
 * Aplica máscara brasileira de telefone local (DDD + 8 ou 9 dígitos): (11) 99999-8888
 */
function formatBrazilianLocalPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length > 11) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);

  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatLinkedDate(timestamp: number | null): string {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export const WhatsAppModal: React.FC<WhatsAppModalProps> = ({
  isOpen,
  onClose,
  effectivePlan,
  onOpenPlans,
  showToast,
}) => {
  useLockBodyScroll(isOpen);

  const isPro = effectivePlan === 'pro';

  const [status, setStatus] = useState<WhatsAppStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);

  const [phoneInput, setPhoneInput] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pendingCode, setPendingCode] = useState<WhatsAppLinkCodeResponse | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!isPro) return;
    if (!silent) setIsLoadingStatus(true);
    setErrorMsg(null);
    try {
      const data = await fetchWhatsAppStatus();
      setStatus(data);
      if (data.linked) {
        setPendingCode(null);
      }
    } catch (err: any) {
      if (!silent) {
        setErrorMsg(err?.message || 'Não foi possível verificar o vínculo do WhatsApp.');
      }
    } finally {
      if (!silent) setIsLoadingStatus(false);
    }
  }, [isPro]);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setConfirmUnlink(false);
      setCopiedCode(false);
      if (isPro) {
        loadStatus();
      }
    }
  }, [isOpen, isPro, loadStatus]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const localDigits = phoneInput.replace(/\D/g, '');
  const isPhoneValid = localDigits.length === 10 || localDigits.length === 11;
  const canSubmitLink = isPhoneValid && consentChecked && !isGenerating;

  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitLink) return;

    setIsGenerating(true);
    setErrorMsg(null);

    try {
      const fullPhone = `+55${localDigits}`;
      const result = await requestWhatsAppLinkCode({
        phone: fullPhone,
        consent: true,
      });
      setPendingCode(result);
      showToast('Código gerado! Envie no WhatsApp para concluir o vínculo.', 'success');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível gerar o código de vínculo.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyCode = async () => {
    if (!pendingCode?.code) return;
    try {
      await navigator.clipboard.writeText(pendingCode.code);
      setCopiedCode(true);
      showToast('Código copiado!', 'info');
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      showToast('Selecione e copie o código manualmente.', 'info');
    }
  };

  const handleUnlink = async () => {
    setIsUnlinking(true);
    setErrorMsg(null);
    try {
      const res = await unlinkWhatsAppAccount();
      setStatus(prev => (prev ? { ...prev, linked: false, phoneLast4: null, linkedAt: null } : null));
      setConfirmUnlink(false);
      setPendingCode(null);
      setPhoneInput('');
      setConsentChecked(false);
      showToast(res.message || 'WhatsApp desvinculado com sucesso.', 'info');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível desvincular o WhatsApp.');
    } finally {
      setIsUnlinking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 dark:bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        id="modal-whatsapp"
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#161619] rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden animate-in fade-in zoom-in-95 duration-150 text-slate-900 dark:text-slate-100"
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  WhatsApp
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                  PRO
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Registre gastos e receitas enviando mensagens de texto
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conteúdo */}
        <div className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">

          {/* =============================================================== */}
          {/* ESTADO 1: USUÁRIO GRÁTIS OU BASIC (BLOQUEADO)                   */}
          {/* =============================================================== */}
          {!isPro && (
            <div className="space-y-4">
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#111113] border border-slate-200 dark:border-white/10 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 flex items-center justify-center mx-auto">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Recurso exclusivo do plano PRO
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
                    Com o plano PRO você vincula seu WhatsApp e registra despesas e receitas mandando mensagens como{' '}
                    <strong className="text-slate-800 dark:text-zinc-200">"gastei 50 no mercado"</strong> ou{' '}
                    <strong className="text-slate-800 dark:text-zinc-200">"recebi 1.500 do cliente GB"</strong>, com confirmação antes de salvar.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPlans();
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-sm transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Crown className="w-4 h-4" />
                  <span>Ver planos PRO</span>
                </button>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* ESTADO 2: USUÁRIO PRO                                           */}
          {/* =============================================================== */}
          {isPro && (
            <>
              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs font-medium flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {isLoadingStatus ? (
                <div className="py-8 flex flex-col items-center justify-center gap-3 text-xs text-slate-500 dark:text-zinc-400">
                  <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                  <span>Consultando vínculo do WhatsApp...</span>
                </div>
              ) : status?.linked ? (
                /* --------------------------------------------------------- */
                /* 2A. JÁ VINCULADO                                          */
                /* --------------------------------------------------------- */
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">
                          Vinculado ✅ (final {status.phoneLast4})
                        </div>
                        {status.linkedAt && (
                          <div className="text-xs text-emerald-700/80 dark:text-emerald-300/80">
                            Conectado desde {formatLinkedDate(status.linkedAt)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Exemplos rápidos */}
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-white/10 space-y-2.5 text-xs">
                    <div className="font-bold text-slate-800 dark:text-zinc-200">
                      Exemplos do que você pode enviar no WhatsApp:
                    </div>
                    <ul className="space-y-1.5 text-slate-600 dark:text-zinc-400">
                      <li>• <strong className="text-slate-800 dark:text-zinc-200">"gastei 50 no mercado"</strong></li>
                      <li>• <strong className="text-slate-800 dark:text-zinc-200">"recebi 1.500 do cliente GB no pix"</strong></li>
                      <li>• <strong className="text-slate-800 dark:text-zinc-200">"paguei 120 de luz ontem"</strong></li>
                      <li>• Comandos: <strong className="text-slate-800 dark:text-zinc-200">"desfazer"</strong>, <strong className="text-slate-800 dark:text-zinc-200">"ajuda"</strong> ou <strong className="text-slate-800 dark:text-zinc-200">"desvincular"</strong></li>
                    </ul>
                  </div>

                  {/* Botão Desvincular com confirmação segura */}
                  {!confirmUnlink ? (
                    <button
                      type="button"
                      onClick={() => setConfirmUnlink(true)}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/15 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Unlink className="w-4 h-4" />
                      <span>Desvincular WhatsApp</span>
                    </button>
                  ) : (
                    <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-300/70 dark:border-amber-500/30 space-y-3">
                      <p className="text-xs text-amber-900 dark:text-amber-200 font-medium">
                        Tem certeza que deseja desvincular o WhatsApp final <strong>{status.phoneLast4}</strong>? Você receberá uma confirmação no WhatsApp e poderá vincular novamente quando quiser.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmUnlink(false)}
                          disabled={isUnlinking}
                          className="flex-1 min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={handleUnlink}
                          disabled={isUnlinking}
                          className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {isUnlinking ? 'Desvinculando...' : 'Sim, desvincular'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : pendingCode ? (
                /* --------------------------------------------------------- */
                /* 2B. CÓDIGO GERADO — AGUARDANDO ENVIO NO WHATSAPP          */
                /* --------------------------------------------------------- */
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 text-center space-y-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Seu código único (válido por {pendingCode.expiresInMinutes} minutos)
                    </span>
                    <div className="flex items-center justify-center gap-2.5">
                      <span
                        id="whatsapp-link-code-display"
                        className="text-2xl sm:text-3xl font-extrabold tracking-widest font-mono text-emerald-900 dark:text-white select-all"
                      >
                        {pendingCode.code}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="min-w-[40px] min-h-[40px] rounded-xl bg-white dark:bg-zinc-900 border border-emerald-200 dark:border-white/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center hover:bg-emerald-100/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        title="Copiar código"
                      >
                        {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                      Envie a partir do seu WhatsApp final <strong>{pendingCode.phoneLast4}</strong>
                    </p>
                  </div>

                  {/* Passo a passo */}
                  <ol className="p-4 rounded-2xl bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-white/10 space-y-2 text-xs text-slate-700 dark:text-zinc-300">
                    <li className="flex gap-2">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-bold text-[11px] flex items-center justify-center shrink-0">1</span>
                      <span>Toque no botão abaixo para abrir a conversa com o contato oficial <strong>Green Finance</strong>.</span>
                    </li>
                    <li className="flex gap-2">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-bold text-[11px] flex items-center justify-center shrink-0">2</span>
                      <span>Envie a mensagem preenchida com o código <strong>{pendingCode.code}</strong>.</span>
                    </li>
                    <li className="flex gap-2">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-bold text-[11px] flex items-center justify-center shrink-0">3</span>
                      <span>Você receberá a confirmação automática no WhatsApp em segundos.</span>
                    </li>
                  </ol>

                  {/* Botão Abrir conversa no WhatsApp */}
                  {pendingCode.waMeUrl ? (
                    <a
                      href={pendingCode.waMeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-sm transition-all flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Abrir conversa no WhatsApp</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                    </a>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200">
                      Envie o código <strong>{pendingCode.code}</strong> manualmente para o número oficial do Green Finance no WhatsApp.
                    </div>
                  )}

                  {/* Ações secundárias */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPendingCode(null)}
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Trocar número
                    </button>
                    <button
                      type="button"
                      onClick={() => loadStatus()}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/15 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Já enviei — verificar vínculo</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* --------------------------------------------------------- */
                /* 2C. FORMULÁRIO PARA VINCULAR NÚMERO                       */
                /* --------------------------------------------------------- */
                <form onSubmit={handleGenerateCode} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="input-whatsapp-phone"
                      className="block text-xs font-bold text-slate-700 dark:text-zinc-200"
                    >
                      Seu número do WhatsApp (com DDD)
                    </label>
                    <div className="flex items-center rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0b0c0e] overflow-hidden focus-within:ring-2 focus-within:ring-emerald-500/30 focus-within:border-emerald-500">
                      <span className="px-3.5 py-2.5 text-sm font-bold text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-white/5 border-r border-slate-200 dark:border-white/10 select-none">
                        +55
                      </span>
                      <input
                        id="input-whatsapp-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(formatBrazilianLocalPhone(e.target.value))}
                        placeholder="(11) 99999-8888"
                        className="flex-1 px-3.5 py-2.5 text-base sm:text-sm bg-transparent text-slate-900 dark:text-white focus:outline-none border-none!"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Cada número pode ser vinculado a apenas uma conta do Green Finance Pro.
                    </p>
                  </div>

                  {/* Consentimento LGPD */}
                  <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-white/10 cursor-pointer select-none">
                    <input
                      id="checkbox-whatsapp-consent"
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-white/25 cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">
                      Autorizo o Green Finance a processar minhas mensagens do WhatsApp para registrar lançamentos.
                    </span>
                  </label>

                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Nunca salvamos sem sua confirmação. Você pode desvincular a qualquer momento.</span>
                  </div>

                  <button
                    type="submit"
                    id="btn-submit-whatsapp-link"
                    disabled={!canSubmitLink}
                    className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{isGenerating ? 'Gerando código...' : 'Vincular WhatsApp'}</span>
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
