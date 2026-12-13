/** NexaLayer API client — auth, account, billing, products, sessions, stats. */

import { Session } from './session';
import { APIError, AuthError } from './errors';
import type {
  SessionConfigInput,
  TokenResponse,
  CreateSessionOptions,
} from './types';

const DEFAULT_BASE_URL = 'https://api.nexalayer.net/v1';

export interface NexaLayerClientOptions {
  apiKey?: string;
  bearerToken?: string;
  apiSecret?: string;
  baseUrl?: string;
}

export class NexaLayerClient {
  private baseUrl: string;
  private apiKey?: string;
  private bearerToken?: string;
  private apiSecret?: string;

  constructor(options: NexaLayerClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.bearerToken = options.bearerToken;
    this.apiSecret = options.apiSecret;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (this.bearerToken) {
      h['Authorization'] = `Bearer ${this.bearerToken}`;
    } else if (this.apiKey) {
      h['X-API-Key'] = this.apiKey;
    }
    return h;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: object,
    extraHeaders: Record<string, string> = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method,
      headers: { ...this.headers(), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status >= 400) {
      throw new APIError(
        `API error: ${res.status}`,
        res.status,
        await res.text()
      );
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  async getToken(apiKey?: string, apiSecret?: string): Promise<TokenResponse> {
    const key = apiKey ?? this.apiKey;
    const secret = apiSecret ?? this.apiSecret;
    if (!key || !secret) {
      throw new AuthError('api_key and api_secret required for getToken');
    }
    // TODO: real POST /auth/token
    const data = await this.request<{ data?: { access_token?: string } }>(
      'POST',
      '/auth/token',
      { api_key: key, api_secret: secret }
    );
    const token = data?.data?.access_token ?? 'mock-token';
    return { access_token: token, token_type: 'Bearer' };
  }

  async register(params: {
    name: string;
    contact_email: string;
    referral_code?: string;
    [k: string]: unknown;
  }): Promise<unknown> {
    // TODO: implement real POST /account/register
    const { referral_code, ...rest } = params;
    const body: Record<string, unknown> = { ...rest };
    if (referral_code != null) {
      body.referral_code = referral_code;
    }
    return this.request('POST', '/account/register', body);
  }

  /** POST /account/request-api-key; eligible new accounts may receive up to $1 in trial credit, subject to availability. */
  async requestApiKey(params: { email: string; referral_code?: string }): Promise<unknown> {
    return this.request('POST', '/account/request-api-key', params);
  }

  async getBalance(): Promise<unknown> {
    // TODO: GET /billing/balance
    return this.request('GET', '/billing/balance');
  }

  async recharge(params: {
    amount: number;
    currency?: string;
    idempotencyKey?: string;
    [k: string]: unknown;
  }): Promise<unknown> {
    // TODO: POST /billing/recharge
    const { amount, currency, idempotencyKey, ...rest } = params;
    return this.request(
      'POST',
      '/billing/recharge',
      { amount, currency: currency ?? 'USD', ...rest },
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}
    );
  }

  async getBudget(): Promise<unknown> {
    return this.request('GET', '/account/budget');
  }

  async setBudget(params: {
    key_limit_usd?: number | null;
    daily_limit_usd?: number | null;
    pause_on_exceed?: boolean;
    alert_thresholds?: number[];
    paused?: boolean;
    idempotencyKey: string;
  }): Promise<unknown> {
    const { idempotencyKey, ...body } = params;
    if (!idempotencyKey) throw new APIError('idempotencyKey is required');
    return this.request('PUT', '/account/budget', body, {
      'Idempotency-Key': idempotencyKey,
    });
  }

  async getUsageAlerts(): Promise<unknown> {
    return this.request('GET', '/account/usage-alerts');
  }

  async getProducts(params: {
    type?: 'all' | 'dynamic' | 'static';
    country?: string;
    in_stock?: boolean;
    limit?: number;
    cursor?: string;
  } = {}): Promise<unknown> {
    const search = new URLSearchParams();
    search.set('type', params.type ?? 'all');
    search.set('in_stock', String(params.in_stock ?? true));
    search.set('limit', String(params.limit ?? 20));
    if (params.country) search.set('country', params.country);
    if (params.cursor) search.set('cursor', params.cursor);
    return this.request('GET', `/products?${search.toString()}`);
  }

  async recommendProducts(criteria: object): Promise<unknown> {
    // TODO: POST /products/recommend
    return this.request('POST', '/products/recommend', criteria);
  }

  async createSession(options: CreateSessionOptions): Promise<Session> {
    const { type, session_type, product_no, idempotencyKey, config = {}, ...rest } = options;
    const resolvedType = session_type ?? type ?? 'dynamic';
    const resolvedProduct = product_no ?? config.product_no;
    if (!resolvedProduct) {
      throw new APIError('product_no is required');
    }
    const data = await this.request<{
      data?: {
        session_id?: string;
        status?: string;
        proxy?: Record<string, unknown>;
        proxy_config?: Record<string, unknown>;
      };
    }>(
      'POST',
      '/sessions',
      {
        session_type: resolvedType,
        product_no: resolvedProduct,
        ...config,
        ...rest,
      },
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}
    );
    const inner = data?.data ?? (data as Record<string, unknown>);
    const sessionId = inner.session_id as string;
    if (!sessionId) {
      throw new APIError('Session create response missing session_id');
    }
    const proxyConfig =
      (inner.proxy as Record<string, unknown>) ??
      (inner.proxy_config as Record<string, unknown>) ??
      {};
    return new Session(this, sessionId, proxyConfig);
  }

  async getSession(sessionId: string): Promise<unknown> {
    // TODO: GET /sessions/{session_id}
    return this.request('GET', `/sessions/${sessionId}`);
  }

  async rotateSession(sessionId: string, idempotencyKey?: string): Promise<unknown> {
    // TODO: POST /sessions/{session_id}/rotate
    return this.request('POST', `/sessions/${sessionId}/rotate`, undefined,
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {});
  }

  async terminateSession(sessionId: string): Promise<unknown> {
    return this.request('DELETE', `/sessions/${sessionId}`);
  }

  async reportEvent(sessionId: string, event: Record<string, unknown>): Promise<unknown> {
    return this.request('POST', `/sessions/${sessionId}/report-event`, event);
  }

  async getSessionHealth(sessionId: string): Promise<unknown> {
    return this.request('GET', `/sessions/${sessionId}/health`);
  }

  async getSessionUsage(sessionId: string): Promise<unknown> {
    // TODO: GET /sessions/{session_id}/usage
    return this.request('GET', `/sessions/${sessionId}/usage`);
  }

  async getStatsOverview(): Promise<unknown> {
    // TODO: GET /stats/overview
    return this.request('GET', '/stats/overview');
  }
}
