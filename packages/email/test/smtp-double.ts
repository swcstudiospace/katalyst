import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createTlsServer, TLSSocket } from 'node:tls'

/**
 * An in-process SMTP test double (SPE-47628): speaks just enough
 * of the protocol over a real socket — greeting, EHLO, STARTTLS,
 * AUTH PLAIN/LOGIN, MAIL FROM, RCPT TO, DATA capture, RSET, QUIT —
 * for the framework's SMTP transport to prove itself against the
 * wire shape, not a mock of its own interface. Received DATA
 * payloads are recorded verbatim.
 */
export interface ReceivedMail {
  mailFrom: string
  rcptTo: Array<string>
  data: string
  /** True when the message arrived over TLS (implicit or after STARTTLS). */
  tls: boolean
  /** The user that authenticated before this message, if any. */
  authUser: string | undefined
}

export interface SmtpDouble {
  port: number
  received: Array<ReceivedMail>
  /** Every command line received, in order, across all sessions. */
  commands: Array<string>
  close(): Promise<void>
}

export interface TlsMaterial {
  key: string
  cert: string
}

/** A throwaway self-signed certificate for 127.0.0.1 / localhost (needs `openssl`). */
export function createTlsMaterial(): TlsMaterial {
  const dir = mkdtempSync(join(tmpdir(), 'katalyst-smtp-tls-'))
  const keyPath = join(dir, 'key.pem')
  const certPath = join(dir, 'cert.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '2',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  )
  return { key: readFileSync(keyPath, 'utf8'), cert: readFileSync(certPath, 'utf8') }
}

export interface SmtpDoubleOptions {
  rejectRcpt?: boolean
  /** Serve TLS from the first byte (port-465 style). */
  implicitTls?: TlsMaterial
  /** Offer and accept STARTTLS. */
  startTls?: TlsMaterial
  /** Require AUTH before MAIL FROM; offered only over TLS unless `authInClear`. */
  auth?: { user: string; pass: string; mechanisms?: Array<'PLAIN' | 'LOGIN'> }
}

export function startSmtpDouble(options?: SmtpDoubleOptions): Promise<SmtpDouble> {
  const received: Array<ReceivedMail> = []
  const commands: Array<string> = []
  let counter = 0

  const handle = (socket: Socket, secure: boolean): void => {
    socket.setEncoding('utf8')
    let buffer = ''
    let inData = false
    let authStep: 'login-user' | 'login-pass' | undefined
    let authUser: string | undefined
    let loginUser = ''
    let current: ReceivedMail = { mailFrom: '', rcptTo: [], data: '', tls: secure, authUser }
    const mechanisms = options?.auth?.mechanisms ?? ['PLAIN', 'LOGIN']

    const checkCredentials = (user: string, pass: string): void => {
      if (user === options?.auth?.user && pass === options.auth.pass) {
        authUser = user
        socket.write('235 Authentication successful\r\n')
      } else {
        socket.write('535 Authentication credentials invalid\r\n')
      }
    }

    socket.on('data', (chunk: string) => {
      buffer += chunk
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end === -1) {
            return
          }
          current.data = buffer.slice(0, end)
          current.authUser = authUser
          buffer = buffer.slice(end + 5)
          inData = false
          counter += 1
          received.push(current)
          current = { mailFrom: '', rcptTo: [], data: '', tls: secure, authUser }
          socket.write(`250 OK id=double-${counter}\r\n`)
          continue
        }
        const at = buffer.indexOf('\r\n')
        if (at === -1) {
          return
        }
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        if (authStep === 'login-user') {
          loginUser = Buffer.from(line, 'base64').toString('utf8')
          authStep = 'login-pass'
          socket.write('334 UGFzc3dvcmQ6\r\n')
          continue
        }
        if (authStep === 'login-pass') {
          authStep = undefined
          checkCredentials(loginUser, Buffer.from(line, 'base64').toString('utf8'))
          continue
        }
        // Never record credentials: AUTH lines are logged by verb only.
        commands.push(line.toUpperCase().startsWith('AUTH') ? `${line.split(' ')[0]} ...` : line)
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          const lines = ['double.katalyst.dev greets']
          if (options?.startTls && !secure) {
            lines.push('STARTTLS')
          }
          if (options?.auth && secure) {
            lines.push(`AUTH ${mechanisms.join(' ')}`)
          }
          lines.push('OK')
          socket.write(
            `${lines.map((l, i) => `250${i === lines.length - 1 ? ' ' : '-'}${l}`).join('\r\n')}\r\n`,
          )
        } else if (upper === 'STARTTLS' && options?.startTls && !secure) {
          socket.write('220 Ready to start TLS\r\n')
          socket.removeAllListeners('data')
          const upgraded = new TLSSocket(socket, {
            isServer: true,
            key: options.startTls.key,
            cert: options.startTls.cert,
          })
          handle(upgraded, true)
          return
        } else if (upper.startsWith('AUTH PLAIN') && options?.auth && secure) {
          const [, user = '', pass = ''] = Buffer.from(line.slice(11), 'base64')
            .toString('utf8')
            .split('\0')
          checkCredentials(user, pass)
        } else if (upper === 'AUTH LOGIN' && options?.auth && secure) {
          authStep = 'login-user'
          socket.write('334 VXNlcm5hbWU6\r\n')
        } else if (upper.startsWith('MAIL FROM:')) {
          if (options?.auth && authUser === undefined) {
            socket.write('530 Authentication required\r\n')
            continue
          }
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
          current = { mailFrom: '', rcptTo: [], data: '', tls: secure, authUser }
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
    socket.on('error', () => undefined)
    if (!secure || options?.implicitTls) {
      socket.write('220 double.katalyst.dev ESMTP ready\r\n')
    }
  }

  const server: Server = options?.implicitTls
    ? createTlsServer({ key: options.implicitTls.key, cert: options.implicitTls.cert }, (socket) =>
        handle(socket, true),
      )
    : createServer((socket: Socket) => handle(socket, false))

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        port,
        received,
        commands,
        close: () =>
          new Promise((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}
