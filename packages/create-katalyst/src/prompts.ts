import { createInterface } from 'node:readline/promises'

/** Prompts are a terminal-only convenience, never a requirement. */
export function canPrompt(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY)
}

export async function promptForName(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await rl.question('Project name: ')
    return answer.trim()
  } finally {
    rl.close()
  }
}
