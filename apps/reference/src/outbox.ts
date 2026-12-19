import type { ResolvedEmailMessage } from '@swcstudio/email'

/**
 * The outbox as one recipient sees it (SPE-47633): only messages
 * addressed to `email` (case-insensitive), each projected to what that
 * recipient receives — other `to` recipients are redacted, `replyTo` is
 * kept only when it is the recipient's own address, and raw headers
 * (which can carry Cc/Bcc and other parties' metadata) are dropped.
 */
export function projectOutboxFor(messages: ReadonlyArray<ResolvedEmailMessage>, email: string) {
  const self = email.toLowerCase()
  return messages.flatMap((message) => {
    const recipient = message.to.find((to) => to.toLowerCase() === self)
    if (recipient === undefined) return []
    return [
      {
        from: message.from,
        to: [recipient],
        subject: message.subject,
        text: message.text,
        html: message.html,
        replyTo: message.replyTo?.toLowerCase() === self ? message.replyTo : undefined,
      },
    ]
  })
}
