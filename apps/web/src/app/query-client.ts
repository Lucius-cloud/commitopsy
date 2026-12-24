import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";

import { ApiError } from "../api/client";

const MAX_RETRIES = 2;

/** Only failures that might not repeat are worth retrying. */
function shouldRetry(failures: number, error: unknown) {
  return (
    failures < MAX_RETRIES &&
    error instanceof ApiError &&
    (error.status === 0 || error.status >= 500)
  );
}

export function createQueryClient(onUnauthorized: () => void) {
  const onError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) onUnauthorized();
  };

  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 15_000 }
    }
  });
}
