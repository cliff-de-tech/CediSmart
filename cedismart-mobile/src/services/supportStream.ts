import { fetch } from 'expo/fetch';
import { AxiosError, type AxiosAdapter } from 'axios';
import apiClient from '../api/client';
import { ReplyStream } from './liveSupport';

// Use the application's token/refresh interceptors with Expo's incremental response body.
// A broken stream must never silently resubmit a message that may have changed a wallet.
export async function streamReply(payload: object, signal: AbortSignal, onText: (text: string) => void) {
  const adapter: AxiosAdapter = async config => {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener('abort', stop);
    if (signal.aborted) stop();
    const timer = setTimeout(stop, 45000);
    try {
      const response = await fetch(apiClient.getUri(config), {
        method: 'POST', signal: controller.signal,
        headers: { ...config.headers.toJSON(true) as Record<string, string>, Accept: 'application/x-ndjson' },
        body: config.data,
      });
      const result = { status: response.status, statusText: response.statusText, config, headers: {}, data: '' };
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new AxiosError('Unable to start reply', undefined, config, undefined, result);
      }
      const stream = new ReplyStream(onText);
      const reader = response.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          // Server emits ASCII JSON (including escaped Unicode) with newline framing.
          stream.append(decoder.decode(chunk.value));
        }
      } else stream.append(await response.text());
      result.data = stream.finish();
      return result;
    } finally {
      signal.removeEventListener('abort', stop);
      clearTimeout(timer);
    }
  };
  const { data } = await apiClient.post<string>('/support/respond', payload, {
    adapter, signal, responseType: 'text', transformResponse: value => value,
  });
  return data;
}
