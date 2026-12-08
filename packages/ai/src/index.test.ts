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
      finishReason: 'stop',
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
})
