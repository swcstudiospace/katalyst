import { generateText, type LanguageModel, streamText } from 'ai'

/**
 * Katalyst's provider-agnostic facade over the Vercel AI SDK.
 *
 * The framework pins the AI SDK v7 line (see docs/DECISIONS.md): v7 is
 * the current maintained major, and the facade keeps app code off the
 * SDK's surface so a future major bump lands in this package alone.
 * Callers pass any LanguageModel — a real provider model in apps, a
 * mock model in tests. Nothing here reads API keys or the network by
 * itself; the model instance owns that.
 */
export type AiModel = LanguageModel

export interface GenerateOptions {
  model: AiModel
  prompt: string
  system?: string
  /** Cancels the in-flight generation (e.g. the HTTP client disconnected). */
  abortSignal?: AbortSignal
}

export interface StreamOptions extends GenerateOptions {
  /** Called with a stream error before the returned stream errors with it. */
  onError?: (error: unknown) => void
}

type GenerateTextResult = Awaited<ReturnType<typeof generateText>>

export interface GenerateResult {
  text: string
  /** Why generation stopped (e.g. a length truncation). */
  finishReason: GenerateTextResult['finishReason']
  usage: GenerateTextResult['usage']
}

export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  const { text, finishReason, usage } = await generateText({
    model: options.model,
    prompt: options.prompt,
    system: options.system,
    abortSignal: options.abortSignal,
  })
  return { text, finishReason, usage }
}

/**
 * Text deltas as a stream. A provider or transport failure errors the returned
 * stream (the consumer's `read()` rejects) instead of ending it early and
 * silently, and cancelling the stream cancels the upstream generation.
 */
export function stream(options: StreamOptions): ReadableStream<string> {
  const result = streamText({
    model: options.model,
    prompt: options.prompt,
    system: options.system,
    abortSignal: options.abortSignal,
    // Without an onError the SDK only logs; the stream below carries the error.
    onError: () => undefined,
  })
  const reader = result.fullStream.getReader()
  return new ReadableStream<string>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          return
        }
        if (value.type === 'text-delta') {
          controller.enqueue(value.text)
          return
        }
        if (value.type === 'error') {
          options.onError?.(value.error)
          controller.error(value.error)
          return
        }
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}
