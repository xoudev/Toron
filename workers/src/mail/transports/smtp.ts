// Transport SMTP standard pour déploiements auto-hébergés (on-premise / cloud
// privé). Zéro dépendance externe : socket Node.js (net/tls), RFC 5321,
// STARTTLS / SMTPS, AUTH PLAIN, MIME multipart/alternative UTF-8.
// Ne lève jamais : tout échec revient classé en ProviderVerdict.

import { randomBytes } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

import { errorCode, logMail } from '../log.ts';
import type { Mailer, OutgoingEmail, SendOutcome } from '../mailer.ts';

export type SmtpTlsMode = 'starttls' | 'smtps' | 'none';

export interface SmtpConfig {
  host: string;
  port: number;
  tls: SmtpTlsMode;
  user: string | null;
  pass: string | null;
  from: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BUFFER_BYTES = 65_536;
const HEADER_UNSAFE = /[\r\n\0]/;
const ENVELOPE_UNSAFE = /[\r\n\0<>]/;

function encodeHeaderUtf8(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function chunkBase64(input: string): string {
  const b64 = Buffer.from(input, 'utf8').toString('base64');
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join('\r\n');
}

function buildMimeMessage(from: string, email: OutgoingEmail): string {
  const boundary = `toron_${randomBytes(12).toString('hex')}`;
  const date = new Date().toUTCString();
  const domain = from.split('@')[1] ?? 'toron.local';
  const msgId = `<${email.reference}@${domain}>`;

  const raw = [
    `From: ${from}`,
    `To: ${email.to}`,
    `Subject: ${encodeHeaderUtf8(email.subject)}`,
    `Date: ${date}`,
    `Message-ID: ${msgId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    chunkBase64(email.text),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    chunkBase64(email.html),
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n');

  // RFC 5321 §4.5.2 : transparence des points en début de ligne.
  return raw.replace(/(^|\r\n)\./g, '$1..');
}

interface SmtpResponse {
  code: number;
  lines: string[];
}

class SmtpSession {
  private socket: net.Socket | tls.TLSSocket;
  private buffer = '';
  private queue: { resolve: (r: SmtpResponse) => void; reject: (e: Error) => void }[] = [];
  private closed = false;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.bindSocket(socket);
  }

  private bindSocket(sock: net.Socket | tls.TLSSocket): void {
    sock.setEncoding('utf8');
    sock.on('data', (chunk: string) => {
      if (this.buffer.length + chunk.length > MAX_BUFFER_BYTES) {
        const err = Object.assign(new Error('SMTP response exceeded maximum buffer size'), { code: 'EMSGSIZE' });
        sock.destroy(err);
        this.failAll(err);
        return;
      }
      this.buffer += chunk;
      this.drain();
    });
    sock.on('error', (err) => this.failAll(err));
    sock.on('timeout', () => {
      const err = Object.assign(new Error('SMTP timeout'), { code: 'ETIMEDOUT' });
      sock.destroy(err);
      this.failAll(err);
    });
    sock.on('close', () => {
      this.closed = true;
      this.failAll(Object.assign(new Error('SMTP connection closed'), { code: 'ECONNRESET' }));
    });
  }

  private drain(): void {
    while (this.queue.length > 0) {
      const idx = this.buffer.indexOf('\r\n');
      if (idx === -1) return;
      const lines: string[] = [];
      let scan = 0;
      let completeCode: number;
      while (true) {
        const nl = this.buffer.indexOf('\r\n', scan);
        if (nl === -1) return;
        const line = this.buffer.slice(scan, nl);
        scan = nl + 2;
        lines.push(line);
        if (line.length >= 3 && /^\d{3}(?: |$)/.test(line)) {
          completeCode = Number(line.slice(0, 3));
          break;
        }
      }
      this.buffer = this.buffer.slice(scan);
      const waiter = this.queue.shift();
      waiter?.resolve({ code: completeCode, lines });
    }
  }

  private failAll(err: Error): void {
    while (this.queue.length > 0) {
      this.queue.shift()?.reject(err);
    }
  }

  read(): Promise<SmtpResponse> {
    if (this.closed) return Promise.reject(Object.assign(new Error('Closed'), { code: 'ECONNRESET' }));
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.drain();
    });
  }

  async command(line: string): Promise<SmtpResponse> {
    this.socket.write(`${line}\r\n`);
    return this.read();
  }

  async sendData(mime: string): Promise<SmtpResponse> {
    this.socket.write(`${mime}\r\n.\r\n`);
    return this.read();
  }

  upgradeTls(host: string, timeoutMs: number): Promise<void> {
    // Protection CVE-2011-0411 : refuse toute donnée en clair pipelinée après 220 STARTTLS.
    if (this.buffer.length > 0) {
      return Promise.reject(Object.assign(new Error('Unexpected plaintext data buffered before STARTTLS'), { code: 'EPROTO' }));
    }
    const plain = this.socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('close');
    plain.removeAllListeners('timeout');
    return new Promise((resolve, reject) => {
      const secure = tls.connect({ socket: plain, servername: host, minVersion: 'TLSv1.2' }, () => {
        secure.setTimeout(timeoutMs);
        this.socket = secure;
        this.buffer = '';
        this.bindSocket(secure);
        resolve();
      });
      secure.setTimeout(timeoutMs);
      secure.once('error', reject);
    });
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.socket.end();
    }
  }
}

function classifySmtpCode(code: number, phase: 'auth' | 'send'): SendOutcome {
  if (phase === 'auth' && (code === 535 || code === 530 || code === 534 || code === 504)) {
    return { ok: false, verdict: { effect: 'liberation', code: 'CONFIGURATION' }, cause: `SMTP_${code}` };
  }
  if (code >= 400 && code < 500) {
    return { ok: false, verdict: { effect: 'reprise', code: 'FOURNISSEUR_INDISPONIBLE' }, cause: `SMTP_${code}` };
  }
  return { ok: false, verdict: { effect: 'definitif', code: 'REFUS_FOURNISSEUR' }, cause: `SMTP_${code}` };
}

export function createSmtpMailer(config: SmtpConfig): Mailer {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const ehloDomain = config.from.split('@')[1] ?? 'toron.local';

  async function connect(): Promise<SmtpSession> {
    const socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      const sock = config.tls === 'smtps'
        ? tls.connect({ host: config.host, port: config.port, servername: config.host, minVersion: 'TLSv1.2' })
        : net.createConnection({ host: config.host, port: config.port });
      sock.setTimeout(timeoutMs);
      const onError = (err: Error) => reject(err);
      sock.once('error', onError);
      sock.once(config.tls === 'smtps' ? 'secureConnect' : 'connect', () => {
        sock.off('error', onError);
        resolve(sock);
      });
    });
    return new SmtpSession(socket);
  }

  async function send(email: OutgoingEmail): Promise<SendOutcome> {
    if (
      ENVELOPE_UNSAFE.test(config.from) ||
      ENVELOPE_UNSAFE.test(email.to) ||
      HEADER_UNSAFE.test(email.subject) ||
      (config.user !== null && HEADER_UNSAFE.test(config.user)) ||
      (config.pass !== null && HEADER_UNSAFE.test(config.pass))
    ) {
      return { ok: false, verdict: { effect: 'definitif', code: 'REFUS_FOURNISSEUR' }, cause: 'ENTETE_INVALIDE' };
    }

    let session: SmtpSession | null = null;
    try {
      session = await connect();
      const greet = await session.read();
      if (greet.code !== 220) return classifySmtpCode(greet.code, 'send');

      let ehlo = await session.command(`EHLO ${ehloDomain}`);
      if (ehlo.code !== 250) return classifySmtpCode(ehlo.code, 'send');

      if (config.tls === 'starttls') {
        const starttls = await session.command('STARTTLS');
        if (starttls.code !== 220) {
          return { ok: false, verdict: { effect: 'liberation', code: 'CONFIGURATION' }, cause: `SMTP_${starttls.code}` };
        }
        await session.upgradeTls(config.host, timeoutMs);
        ehlo = await session.command(`EHLO ${ehloDomain}`);
        if (ehlo.code !== 250) return classifySmtpCode(ehlo.code, 'send');
      }

      if (config.user !== null && config.pass !== null) {
        const token = Buffer.from(`\0${config.user}\0${config.pass}`, 'utf8').toString('base64');
        const authRes = await session.command(`AUTH PLAIN ${token}`);
        if (authRes.code !== 235) return classifySmtpCode(authRes.code, 'auth');
      }

      const mailFrom = await session.command(`MAIL FROM:<${config.from}>`);
      if (mailFrom.code !== 250) return classifySmtpCode(mailFrom.code, 'send');

      const rcptTo = await session.command(`RCPT TO:<${email.to}>`);
      if (rcptTo.code !== 250 && rcptTo.code !== 251) return classifySmtpCode(rcptTo.code, 'send');

      const dataCmd = await session.command('DATA');
      if (dataCmd.code !== 354) return classifySmtpCode(dataCmd.code, 'send');

      const sent = await session.sendData(buildMimeMessage(config.from, email));
      if (sent.code !== 250) return classifySmtpCode(sent.code, 'send');

      await session.command('QUIT').catch(() => {});
      logMail('envoye', { outboxId: email.reference, transport: 'smtp' });
      return { ok: true, providerMessageId: `<${email.reference}@${ehloDomain}>` };
    } catch (err) {
      const code = errorCode(err);
      const isConfig = code === 'ENOTFOUND' || code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT';
      return {
        ok: false,
        verdict: isConfig ? { effect: 'liberation', code: 'CONFIGURATION' } : { effect: 'reprise', code: 'RESEAU' },
        cause: code,
      };
    } finally {
      session?.close();
    }
  }

  return { transport: 'smtp', send };
}
