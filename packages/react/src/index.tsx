import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { type ReactNode, useState } from 'react'

/** True everywhere except an explicit production build. */
export const isDevEnv =
  (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV !==
  'production'

/**
 * Retry policy for kernel queries: one retry, and only for `QueueFull`
 * (transient backpressure). Every other `KatalystError` (`InvalidParams`,
 * `TypeMismatch`, `Panicked`, ...) is deterministic, so retrying would run
 * the kernel twice and delay the error boundary for nothing.
 */
export function shouldRetryKernelQuery(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && (error as { code?: unknown } | null)?.code === 'QueueFull'
}

/** The framework's shared QueryClient conventions: 30s freshness, one retry for QueueFull only. */
export function createKatalystQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetryKernelQuery,
      },
    },
  })
}

export interface KatalystProviderProps {
  children: ReactNode
  /** Supply your own client when the app needs custom defaults. */
  client?: QueryClient
  /** Render the Query devtools panel (development builds only). */
  devtools?: boolean
}

export function KatalystProvider({ children, client, devtools = false }: KatalystProviderProps) {
  const [queryClient] = useState(() => client ?? createKatalystQueryClient())
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {devtools && isDevEnv ? <ReactQueryDevtools initialIsOpen={false} /> : null}
    </QueryClientProvider>
  )
}
