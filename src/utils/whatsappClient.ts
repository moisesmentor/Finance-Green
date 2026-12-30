import { getFirebaseInstances } from './firebase';

export interface WhatsAppStatusResponse {
  isPro: boolean;
  linked: boolean;
  phoneLast4: string | null;
  linkedAt: number | null;
  botNumberConfigured: boolean;
}

export interface WhatsAppLinkCodeResponse {
  code: string;
  expiresAt: number;
  expiresInMinutes: number;
  phoneLast4: string;
  waMeUrl: string | null;
  botNumberConfigured: boolean;
}

export interface WhatsAppUnlinkResponse {
  success: boolean;
  unlinked: boolean;
  phoneLast4?: string | null;
  whatsappNotified: boolean;
  message: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const { auth } = getFirebaseInstances();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sua sessão expirou. Faça login novamente para continuar.');
  }
  const idToken = await currentUser.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatusResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch('/api/whatsapp/status', {
    method: 'GET',
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Não foi possível verificar o status do WhatsApp.');
  }
  return data as WhatsAppStatusResponse;
}

export async function requestWhatsAppLinkCode(params: {
  phone: string;
  consent: boolean;
}): Promise<WhatsAppLinkCodeResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch('/api/whatsapp/link-code', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Não foi possível gerar o código de vínculo.');
  }
  return data as WhatsAppLinkCodeResponse;
}

export async function unlinkWhatsAppAccount(): Promise<WhatsAppUnlinkResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch('/api/whatsapp/unlink', {
    method: 'POST',
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Não foi possível desvincular o WhatsApp.');
  }
  return data as WhatsAppUnlinkResponse;
}
