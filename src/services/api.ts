/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useAuthStore } from '@/stores/auth.store';
import { useProfileStore } from '@/stores/profile.store';

const BASE_URL = import.meta.env.VITE_API_URL ?? '';
const API_PREFIX = '/api/v1';
const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
    public status?: number,
  ) {
    super(message);
  }
}

class ApiClient {
  /** Public local installed-Vite probe; deliberately no session or profile headers. */
  async installationReadiness():Promise<{ready:boolean;phase:'ready'|'preparing'}>{
    const response=await fetch('/__micelclaw/startup',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new ApiError('INTERFACE_PREPARATION_FAILED','No se pudo preparar la interfaz',undefined,response.status);
    const result=await response.json();const data=result?.data;
    if(data?.schema_version!==1||data.revision!=='r25'||typeof data.ready!=='boolean'||data.phase!==(data.ready?'ready':'preparing'))throw new ApiError('BAD_RESPONSE','Preparación de interfaz no válida');
    return data;
  }

  private getToken(): string | null {
    return useAuthStore.getState().tokens?.accessToken ?? null;
  }

  /**
   * URL absoluta para un recurso binario ya prefijado con `/api/v1` (media proxeada,
   * descargas) usable en `<img src>` / `<a href>`, con `?token=` para autenticar sin
   * header (el navegador no manda el Bearer en un `<img>`). El backend lo acepta
   * (plugins/auth.ts §query-token). Devuelve '' si no hay path.
   */
  mediaUrl(pathWithPrefix: string | null | undefined): string {
    if (!pathWithPrefix) return '';
    const base = `${BASE_URL}${pathWithPrefix}`;
    const token = this.getToken();
    if (!token) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}token=${encodeURIComponent(token)}`;
  }

  /**
   * URL for a same-site iframe which authenticates only through the existing
   * HttpOnly `claw_session` cookie. Unlike mediaUrl this never puts a bearer
   * token in a URL, referrer or iframe document.
   */
  frameUrl(path: string): string {
    if (!path.startsWith('/')) throw new Error('Frame API path must start with /');
    return `${BASE_URL}${API_PREFIX}${path}`;
  }

  private async request<T>(
    method: string,
    path: string,
    options?: { body?: unknown; params?: Record<string, string | number | boolean | undefined>; timeout?: number; _isRetry?: boolean; signal?: AbortSignal },
  ): Promise<T> {
    const requestGeneration = useAuthStore.getState().sessionGeneration;
    if (useAuthStore.getState().logoutState === 'revoking' && path !== '/auth/logout') throw new ApiError('SESSION_CLOSING', 'Revocando la sesión');
    const useMock = import.meta.env.VITE_MOCK_API === 'true';
    if (useMock) {
      const { getMockResponse } = await import('./mock');
      // Build full path with query string for mock router
      let mockPath = path;
      if (options?.params) {
        const qs = new URLSearchParams();
        for (const [key, val] of Object.entries(options.params)) {
          if (val !== undefined) qs.set(key, String(val));
        }
        const str = qs.toString();
        if (str) mockPath += `?${str}`;
      }
      return getMockResponse(method, mockPath, options?.body) as T;
    }

    // Build URL as relative path — absolute URLs to .ts.net domains are blocked
    // by Brave Shields on mobile, while relative URLs work fine.
    let url = `${BASE_URL}${API_PREFIX}${path}`;
    if (options?.params) {
      const qs = new URLSearchParams();
      for (const [key, val] of Object.entries(options.params)) {
        if (val !== undefined) qs.set(key, String(val));
      }
      const str = qs.toString();
      if (str) url += `?${str}`;
    }

    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    // Perfil ERP activo (multi-perfil): scopea Finanzas/Inventario. El backend solo
    // lo lee bajo /finance y /inventory; inofensivo en el resto.
    const profileId = useProfileStore.getState().activeProfileId;
    if (profileId) headers['X-Claw-Profile-Id'] = profileId;
    if (options?.body) headers['Content-Type'] = 'application/json';

    const res = await fetch(url, {
      method,
      headers,
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeout ?? REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(options?.timeout ?? REQUEST_TIMEOUT_MS),
      // Authed live API — never want a cached response. Without this
      // the browser may serve stale data for repeated GETs to the same
      // URL (notably workspace/files during a build, where the user
      // expects newly-written files to appear within ~300ms).
      cache: 'no-store',
    });

    if (!path.startsWith('/auth/') && useAuthStore.getState().sessionGeneration !== requestGeneration) throw new ApiError('SESSION_CHANGED', 'La sesión cambió durante la petición');
    if (res.status === 401 && !options?._isRetry && !path.startsWith('/auth/')) {
      // Timeout de sesión por inactividad (Fase 2): NO intentar refresh (un refresh
      // re-mintaría la sesión y burlaría el cierre por inactividad) → logout directo.
      let code: string | undefined;
      try {
        const t = await res.clone().text();
        if (t) code = (JSON.parse(t) as { error?: { code?: string } })?.error?.code;
      } catch { /* cuerpo no-JSON: tratar como 401 normal */ }
      if (code === 'SESSION_IDLE_TIMEOUT') {
        useAuthStore.getState().clearSession();
        throw new ApiError('SESSION_IDLE_TIMEOUT', 'Sesión cerrada por inactividad', undefined, 401);
      }
      try {
        const refreshed = await useAuthStore.getState().refresh();
        if (refreshed.status !== 'refreshed' || useAuthStore.getState().sessionGeneration !== requestGeneration) throw new ApiError('SESSION_NOT_REFRESHED', 'No se pudo renovar esta sesión', undefined, 401);
        return this.request(method, path, { ...options, _isRetry: true });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError('UNAUTHORIZED', 'Session expired', undefined, 401);
      }
    }

    // 204 No Content — nothing to parse
    if (res.status === 204) {
      return undefined as T;
    }

    // Read the body ONCE as text. This is robust to empty bodies (e.g. a 502 from
    // the proxy while Core reloads, a dropped connection, or a 200 with no content)
    // and to non-JSON error pages — both of which would otherwise make res.json()
    // throw the cryptic "Unexpected end of JSON input" that surfaced as a useless
    // toast. We surface a clear ApiError instead.
    const text = await res.text();
    // Reading a streamed response body can outlive its authenticated session.
    if (!path.startsWith('/auth/') && useAuthStore.getState().sessionGeneration !== requestGeneration) throw new ApiError('SESSION_CHANGED', 'La sesión cambió durante la petición');
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(
          res.ok ? 'BAD_RESPONSE' : 'HTTP_ERROR',
          res.ok ? `Respuesta no válida del servidor (${res.status})` : `Error del servidor (${res.status})`,
          undefined,
          res.status,
        );
      }
    }

    if (!res.ok) {
      const err = (json as any)?.error;
      throw new ApiError(
        err?.code || 'HTTP_ERROR',
        err?.message || `Error del servidor (${res.status})`,
        err?.details,
        res.status,
      );
    }

    // The backend serializes all responses in snake_case (see
    // core/src/plugins/case-transform.ts). Mock fixtures match the
    // same contract, so we can pass the body straight through.
    return json as T;
  }

  /**
   * GET que devuelve el cuerpo como TEXTO crudo (sin parseo JSON ni envelope).
   * Para endpoints que sirven bytes/texto directamente (p.ej. `/vfs/read` de
   * un .md/.txt para el snippet de previsualización).
   */
  async getText(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<string> {
    let url = `${BASE_URL}${API_PREFIX}${path}`;
    if (params) {
      const qs = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined) qs.set(key, String(val));
      }
      const str = qs.toString();
      if (str) url += `?${str}`;
    }
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), cache: 'no-store' });
    if (!res.ok) {
      throw new ApiError('HTTP_ERROR', `Error del servidor (${res.status})`, undefined, res.status);
    }
    return res.text();
  }

  /**
   * Fetch a binary/blob response (images, files, .ics/.vcf downloads) as a Blob.
   * Returns the blob plus the server-suggested filename (from Content-Disposition)
   * and mime type. Used by the "Share externally" flow to attach a native file.
   */
  async getBlob(
    path: string,
    params?: Record<string, string | number | boolean | undefined>,
    options?: { signal?: AbortSignal; maxBytes?: number },
  ): Promise<{ blob: Blob; filename: string | null; mime: string }> {
    let url = `${BASE_URL}${API_PREFIX}${path}`;
    if (params) {
      const qs = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined) qs.set(key, String(val));
      }
      const str = qs.toString();
      if (str) url += `?${str}`;
    }
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { headers, signal: options?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS), cache: 'no-store' });
    if (!res.ok) {
      throw new ApiError('HTTP_ERROR', `Error del servidor (${res.status})`, undefined, res.status);
    }
    const blob = options?.maxBytes === undefined ? await res.blob() : await this.readBoundedBlob(res, options.maxBytes);
    const cd = res.headers.get('content-disposition') ?? '';
    const match = /filename="?([^"]+)"?/i.exec(cd);
    return { blob, filename: match?.[1] ?? null, mime: res.headers.get('content-type') ?? blob.type ?? 'application/octet-stream' };
  }

  private async readBoundedBlob(response: Response, maxBytes: number): Promise<Blob> {
    const tooLarge = () => new ApiError('BINARY_TOO_LARGE', 'El archivo supera el límite de reproducción.');
    if (Number(response.headers.get('Content-Length')) > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw tooLarge();
    }
    if (!response.body) return new Blob();
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw tooLarge();
        }
        chunks.push(new Uint8Array(chunk.value));
      }
    } finally {
      reader.releaseLock();
    }
    return new Blob(chunks, { type: response.headers.get('Content-Type') ?? '' });
  }

  /**
   * Raw POST kept as a thin alias for `post` for legacy callers
   * (notably the ONLYOFFICE config flow) that need a guaranteed
   * pass-through with no future envelope post-processing.
   */
  async rawPost<T>(path: string, body?: unknown): Promise<T> {
    const requestGeneration = useAuthStore.getState().sessionGeneration;
    if (useAuthStore.getState().logoutState === 'revoking') throw new ApiError('SESSION_CLOSING', 'Revocando la sesión');
    const url = `${BASE_URL}${API_PREFIX}${path}`;
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    // Perfil ERP activo (multi-perfil): scopea Finanzas/Inventario. El backend solo
    // lo lee bajo /finance y /inventory; inofensivo en el resto.
    const profileId = useProfileStore.getState().activeProfileId;
    if (profileId) headers['X-Claw-Profile-Id'] = profileId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const fetchOpts: RequestInit = { method: 'POST', headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    if (body !== undefined) fetchOpts.body = JSON.stringify(body);

    const res = await fetch(url, fetchOpts);
    if (requestGeneration !== useAuthStore.getState().sessionGeneration) throw new ApiError('SESSION_CHANGED', 'La sesión cambió durante la petición');

    if (res.status === 401) {
      try {
        const generation = useAuthStore.getState().sessionGeneration;
        const refreshed = await useAuthStore.getState().refresh();
        if (refreshed.status !== 'refreshed' || generation !== useAuthStore.getState().sessionGeneration) throw new ApiError('SESSION_NOT_REFRESHED', 'No se pudo renovar esta sesión', undefined, 401);
        const retryToken = this.getToken();
        if (retryToken) headers['Authorization'] = `Bearer ${retryToken}`;
        const retry = await fetch(url, { ...fetchOpts, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        if (!retry.ok) {
          const errJson = await retry.json().catch(() => ({}));
          throw new ApiError(errJson.error?.code || 'UNKNOWN', errJson.error?.message || `Request failed: ${retry.status}`, undefined, retry.status);
        }
        return (await retry.json()) as T;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        useAuthStore.getState().clearSession();
        throw new ApiError('UNAUTHORIZED', 'Session expired', undefined, 401);
      }
    }

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(json.error?.code || 'UNKNOWN', json.error?.message || `Request failed: ${res.status}`, undefined, res.status);
    }
    return json as T;
  }

  get<T>(path: string, params?: Record<string, string | number | boolean | undefined>, opts?: { timeout?: number; signal?: AbortSignal }): Promise<T> {
    return this.request<T>('GET', path, { params, ...opts });
  }

  post<T>(path: string, body?: unknown, opts?: { timeout?: number; signal?: AbortSignal }): Promise<T> {
    return this.request<T>('POST', path, { body, ...opts });
  }

  patch<T>(path: string, body?: unknown, opts?: { timeout?: number; signal?: AbortSignal }): Promise<T> {
    return this.request<T>('PATCH', path, { body, ...opts });
  }

  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, { body });
  }

  delete<T>(path: string, body?: unknown, opts?: { timeout?: number; signal?: AbortSignal }): Promise<T> {
    return this.request<T>('DELETE', path, body !== undefined ? { body, ...opts } : opts);
  }

  async upload<T>(path: string, formData: FormData, method: 'POST' | 'PUT' = 'POST', opts?: { timeout?: number; signal?: AbortSignal }): Promise<T> {
    const useMock = import.meta.env.VITE_MOCK_API === 'true';
    if (useMock) {
      const { getMockResponse } = await import('./mock');
      return getMockResponse(method, path, Object.fromEntries(formData.entries())) as T;
    }
    const url = `${BASE_URL}${API_PREFIX}${path}`;
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    // Perfil ERP activo (multi-perfil): scopea Finanzas/Inventario. El backend solo
    // lo lee bajo /finance y /inventory; inofensivo en el resto.
    const profileId = useProfileStore.getState().activeProfileId;
    if (profileId) headers['X-Claw-Profile-Id'] = profileId;
    // No Content-Type — browser sets multipart boundary
    const timeout = AbortSignal.timeout(opts?.timeout ?? REQUEST_TIMEOUT_MS);
    const signal = opts?.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const res = await fetch(url, { method, headers, body: formData, signal });
    if (!res.ok) {
      const text = await res.text();
      throw new ApiError('UPLOAD_FAILED', text, undefined, res.status);
    }
    const json = await res.json();
    return json as T;
  }
}

export const api = new ApiClient();
