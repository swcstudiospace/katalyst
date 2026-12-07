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
}

export interface GenerateResult {
  text: string
}

export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  const { text } = await generateText({
    model: options.model,
    prompt: options.prompt,
    system: options.system,
  })
  return { text }
}

export function stream(options: GenerateOptions): ReadableStream<string> {
  return streamText({
    model: options.model,
    prompt: options.prompt,
    system: options.system,
  }).textStream
}
