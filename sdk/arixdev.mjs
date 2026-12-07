/**
 * Minimal Node.js SDK for ArixDev API v1. No third-party dependencies.
 * Keep apiKey in a trusted server environment; never bundle it into browser code.
 */
export class ArixDevError extends Error {
  constructor(message, { status = 0, code = 'ARIXDEV_ERROR', details = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ArixDevError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export class ArixDevClient {
  constructor({ baseUrl, apiKey, timeoutMs = 12000, fetchImpl = globalThis.fetch } = {}) {
    if (!baseUrl) throw new TypeError('baseUrl is required');
    if (!apiKey || !String(apiKey).startsWith('arx_dev_')) throw new TypeError('A valid ArixDev API key is required');
    if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
    this.baseUrl = String(baseUrl).replace(/\/+$/, '') + '/api/v1';
    this.apiKey = String(apiKey);
    this.timeoutMs = Math.max(1000, Math.min(30000, Number(timeoutMs) || 12000));
    this.fetch = fetchImpl;
  }

  async request(path, { method = 'GET', body, signal } = {}) {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let linkedSignal = timeout;
    if (signal) {
      if (typeof AbortSignal.any === 'function') {
        linkedSignal = AbortSignal.any([signal, timeout]);
      } else {
        const controller = new AbortController();
        const onAbort = () => controller.abort(signal.aborted ? signal.reason : timeout.reason);
        if (signal.aborted || timeout.aborted) onAbort();
        else {
          signal.addEventListener('abort', onAbort, { once: true });
          timeout.addEventListener('abort', onAbort, { once: true });
        }
        linkedSignal = controller.signal;
      }
    }
    let response;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: linkedSignal,
      });
    } catch (error) {
      throw new ArixDevError(error?.name === 'TimeoutError' ? 'ArixDev request timed out' : `ArixDev network request failed: ${error.message}`, { code: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR' });
    }
    let payload;
    try { payload = await response.json(); }
    catch { throw new ArixDevError(`ArixDev returned a non-JSON response (${response.status})`, { status: response.status, code: 'INVALID_RESPONSE' }); }
    if (!response.ok || payload.ok === false) {
      throw new ArixDevError(payload.error?.message || `ArixDev request failed (${response.status})`, {
        status: response.status,
        code: payload.error?.code || 'REQUEST_FAILED',
        details: payload.error?.details || null,
        retryAfter: Number(response.headers.get('retry-after')) || null,
      });
    }
    return payload;
  }

  health() { return this.fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(this.timeoutMs) }).then((r) => r.json()); }
  catalog() { return this.request('/catalog'); }
  usage() { return this.request('/usage'); }
  account() { return this.request('/account'); }
  keyInfo() { return this.request('/key'); }
  revokeCurrentKey() { return this.request('/key', { method: 'DELETE' }); }

  async generate(toolId, input = {}, options = {}) {
    const payload = await this.request(`/tools/${encodeURIComponent(toolId)}`, { method: 'POST', body: input, signal: options.signal });
    const bytes = Buffer.from(payload.data, 'base64');
    if (bytes.length !== payload.bytes) throw new ArixDevError('Artifact byte length does not match response metadata', { code: 'ARTIFACT_CORRUPT' });
    return { ...payload, buffer: bytes };
  }
}

export function createArixDevClient(options) {
  return new ArixDevClient(options);
}
