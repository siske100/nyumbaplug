import { QueryCache, QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

// Retrying a refusal makes it worse (429 and 428 mean slow down or complete the check), so only network and server faults are retried.
const NEVER_RETRY = new Set([400, 401, 403, 404, 409, 422, 428, 429]);
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      // A 401 anywhere means the session is gone: wipe every cached private result.
      if (error instanceof ApiError && error.status === 401) onUnauthorized();
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000, // private data does not linger in memory
      refetchInterval: 60_000,
      retry: (count, error) =>
        !(error instanceof ApiError && NEVER_RETRY.has(error.status)) && count < 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000) * (0.75 + Math.random() * 0.5),   // spread retries out so a brief outage is not hammered by every phone at once
      refetchOnWindowFocus: true,
    },
    // Never repeat a write automatically, and never leave one waiting silently for a signal to come back:
    // a payment prompt that fires minutes later is worse than an honest "could not reach the server".
    mutations: { retry: false, networkMode: "always" },
  },
});
