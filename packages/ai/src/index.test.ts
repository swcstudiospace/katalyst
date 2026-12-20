import { describe, expect, it } from '@rstest/core'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { generate, stream } from './index'

const usage = {
  inputTokens: { total: 3 },
  outputTokens: { total: 2 },
}

function createMockModel(): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'mock summary' }],
      finishReason: { unified: 'length', raw: 'length' },
      usage,
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'text-start', id: 'text-1' },
          { type: 'text-delta', id: 'text-1', delta: 'mock ' },
          { type: 'text-delta', id: 'text-1', delta: 'summary' },
          { type: 'text-end', id: 'text-1' },
          { type: 'finish', finishReason: 'stop', usage },
        ],
      }),
    }),
  })
}

describe('@swcstudio/ai facade', () => {
  it('generates text through the supplied model', async () => {
    const model = createMockModel()
    const result = await generate({ model, prompt: 'Summarise Katalyst' })
    expect(result.text).toBe('mock summary')
    expect(model.doGenerateCalls).toHaveLength(1)
  })

  it('streams text deltas through the supplied model', async () => {
    const model = createMockModel()
    let text = ''
    for await (const delta of stream({ model, prompt: 'Summarise Katalyst' })) {
      text += delta
    }
    expect(text).toBe('mock summary')
    expect(model.doStreamCalls).toHaveLength(1)
  })

  it('returns the finish reason and usage', async () => {
    const result = await generate({ model: createMockModel(), prompt: 'Summarise Katalyst' })
    expect(result.usage.totalTokens).toBe(5)
    // The mock stops on a length limit; callers can now see the truncation.
    expect(result.finishReason).toBe('length')
  })

  it('rejects when the model rejects', async () => {
    const model = new MockLanguageModelV3({
      doGenerate: async () => {
        throw new Error('provider down')
      },
    })
    await expect(generate({ model, prompt: 'x' })).rejects.toThrow('provider down')
  })

  it('forwards the abort signal to the model', async () => {
    const model = createMockModel()
    const controller = new AbortController()
    await generate({ model, prompt: 'x', abortSignal: controller.signal })
    expect(model.doGenerateCalls[0]?.abortSignal).toBe(controller.signal)
  })

  it('errors the stream when the provider fails mid-stream instead of ending silently', async () => {
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'text-1' },
            { type: 'text-delta', id: 'text-1', delta: 'partial ' },
            { type: 'error', error: new Error('upstream failed') },
          ],
        }),
      }),
    })
    const seen: Array<unknown> = []
    const reader = stream({ model, prompt: 'x', onError: (error) => seen.push(error) }).getReader()
    expect((await reader.read()).value).toBe('partial ')
    await expect(reader.read()).rejects.toThrow('upstream failed')
    expect(seen).toHaveLength(1)
  })
})
