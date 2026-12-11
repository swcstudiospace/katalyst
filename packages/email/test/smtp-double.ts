import { createServer, type Server, type Socket } from 'node:net'

/**
 * An in-process SMTP test double (SPE-47628): speaks just enough
 * of the protocol over a real socket — greeting, EHLO, MAIL FROM,
 * RCPT TO, DATA capture, RSET, QUIT — for the framework's SMTP
 * transport to prove itself against the wire shape, not a mock of
 * its own interface. Received DATA payloads are recorded verbatim.
 */
export interface ReceivedMail {
  mailFrom: string
  rcptTo: Array<string>
  data: string
}

export interface SmtpDouble {
  port: number
  received: Array<ReceivedMail>
  close(): Promise<void>
}

export function startSmtpDouble(options?: { rejectRcpt?: boolean }): Promise<SmtpDouble> {
  const received: Array<ReceivedMail> = []
  let counter = 0

  const server: Server = createServer((socket: Socket) => {
    socket.setEncoding('utf8')
    let buffer = ''
    let inData = false
    let current: ReceivedMail = { mailFrom: '', rcptTo: [], data: '' }
    socket.write('220 double.katalyst.dev ESMTP ready\r\n')

    socket.on('data', (chunk: string) => {
      buffer += chunk
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end === -1) {
            return
          }
          current.data = buffer.slice(0, end)
          buffer = buffer.slice(end + 5)
          inData = false
          counter += 1
          received.push(current)
          current = { mailFrom: '', rcptTo: [], data: '' }
          socket.write(`250 OK id=double-${counter}\r\n`)
          continue
        }
        const at = buffer.indexOf('\r\n')
        if (at === -1) {
          return
        }
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-double.katalyst.dev greets\r\n250 OK\r\n')
        } else if (upper.startsWith('MAIL FROM:')) {
          current.mailFrom = line.slice(line.indexOf('<') + 1, line.indexOf('>'))
          socket.write('250 OK\r\n')
        } else if (upper.startsWith('RCPT TO:')) {
          if (options?.rejectRcpt) {
            socket.write('550 No such user\r\n')
          } else {
            current.rcptTo.push(line.slice(line.indexOf('<') + 1, line.indexOf('>')))
            socket.write('250 OK\r\n')
          }
        } else if (upper === 'DATA') {
          inData = true
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        } else if (upper === 'RSET') {
          current = { mailFrom: '', rcptTo: [], data: '' }
          socket.write('250 OK\r\n')
        } else if (upper === 'QUIT') {
          socket.write('221 Bye\r\n')
          socket.end()
          return
        } else {
          socket.write('502 Command not implemented\r\n')
        }
      }
    })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        port,
        received,
        close: () =>
          new Promise((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}
