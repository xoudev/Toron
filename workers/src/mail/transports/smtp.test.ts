import net from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { parseMailEnv } from '../env.ts';
import { createSmtpMailer } from './smtp.ts';

function startMockSmtp(handler?: (cmd: string, state: { inData: boolean; received: string[] }) => string | null) {
  const received: string[] = [];
  const server = net.createServer((socket) => {
    let buf = '';
    const state = { inData: false, received };
    socket.write('220 mock.toron.local ESMTP\r\n');
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (true) {
        if (state.inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end === -1) break;
          received.push(`DATA_BODY:${buf.slice(0, end)}`);
          buf = buf.slice(end + 5);
          state.inData = false;
          socket.write('250 2.0.0 OK queued\r\n');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl === -1) break;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        received.push(line);
        const custom = handler?.(line, state);
        if (custom !== undefined && custom !== null) {
          socket.write(`${custom}\r\n`);
          continue;
        }
        if (line.startsWith('EHLO')) socket.write('250-mock.toron.local\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH PLAIN')) socket.write('235 2.7.0 Authentication successful\r\n');
        else if (line.startsWith('MAIL FROM')) socket.write('250 2.1.0 OK\r\n');
        else if (line.startsWith('RCPT TO')) socket.write('250 2.1.5 OK\r\n');
        else if (line === 'DATA') {
          state.inData = true;
          socket.write('354 Start mail input\r\n');
        } else if (line === 'QUIT') {
          socket.write('221 Bye\r\n');
          socket.end();
        } else {
          socket.write('500 Unknown\r\n');
        }
      }
    });
  });

  return new Promise<{ port: number; received: string[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        received,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe('transport SMTP auto-hébergé', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    while (closers.length > 0) await closers.pop()!();
  });

  it('envoie un courriel multipart UTF-8 avec AUTH PLAIN', async () => {
    const mock = await startMockSmtp();
    closers.push(mock.close);

    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: mock.port,
      tls: 'none',
      user: 'toron-relay',
      pass: 'secret-pass',
      from: 'ne-pas-repondre@client.fr',
    });

    const res = await mailer.send({
      reference: '11111111-1111-4111-8111-111111111111',
      to: 'rssi@client.fr',
      subject: 'Réinitialisation de mot de passe',
      text: 'Bonjour Toron',
      html: '<p>Bonjour Toron</p>',
      sendBefore: new Date(Date.now() + 60_000),
    });

    expect(res.ok).toBe(true);
    expect(mock.received.some((l) => l.startsWith('AUTH PLAIN '))).toBe(true);
    expect(mock.received).toContain('MAIL FROM:<ne-pas-repondre@client.fr>');
    expect(mock.received).toContain('RCPT TO:<rssi@client.fr>');
    expect(mock.received.some((l) => l.includes('Content-Type: multipart/alternative'))).toBe(true);
  });

  it('classe un refus 4xx en reprise transitoire', async () => {
    const mock = await startMockSmtp((cmd) => (cmd.startsWith('RCPT TO') ? '451 4.3.0 Try again later' : null));
    closers.push(mock.close);

    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: mock.port,
      tls: 'none',
      user: null,
      pass: null,
      from: 'ne-pas-repondre@client.fr',
    });

    const res = await mailer.send({
      reference: '22222222-2222-4222-8222-222222222222',
      to: 'rssi@client.fr',
      subject: 'Essai',
      text: 'Test',
      html: '<p>Test</p>',
      sendBefore: new Date(Date.now() + 60_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.verdict).toEqual({ effect: 'reprise', code: 'FOURNISSEUR_INDISPONIBLE' });
  });

  it('classe un échec 535 d’authentification en erreur de configuration', async () => {
    const mock = await startMockSmtp((cmd) => (cmd.startsWith('AUTH PLAIN') ? '535 5.7.8 Auth failed' : null));
    closers.push(mock.close);

    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: mock.port,
      tls: 'none',
      user: 'bad',
      pass: 'creds',
      from: 'ne-pas-repondre@client.fr',
    });

    const res = await mailer.send({
      reference: '33333333-3333-4333-8333-333333333333',
      to: 'rssi@client.fr',
      subject: 'Essai',
      text: 'Test',
      html: '<p>Test</p>',
      sendBefore: new Date(Date.now() + 60_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.verdict).toEqual({ effect: 'liberation', code: 'CONFIGURATION' });
  });

  it('refuse toute injection CRLF dans les en-têtes', async () => {
    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: 2525,
      tls: 'none',
      user: null,
      pass: null,
      from: 'ne-pas-repondre@client.fr',
    });

    const res = await mailer.send({
      reference: '44444444-4444-4444-8444-444444444444',
      to: 'rssi@client.fr',
      subject: 'Normal\r\nBcc: evil@attacker.tld',
      text: 'Test',
      html: '<p>Test</p>',
      sendBefore: new Date(Date.now() + 60_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.cause).toBe('ENTETE_INVALIDE');
  });

  it('refuse toute injection d’enveloppe (< ou >) dans le destinataire', async () => {
    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: 2525,
      tls: 'none',
      user: null,
      pass: null,
      from: 'ne-pas-repondre@client.fr',
    });

    const res = await mailer.send({
      reference: '55555555-5555-4555-8555-555555555555',
      to: 'rssi@client.fr> <evil@attacker.tld',
      subject: 'Normal',
      text: 'Test',
      html: '<p>Test</p>',
      sendBefore: new Date(Date.now() + 60_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.cause).toBe('ENTETE_INVALIDE');
  });

  it('valide la configuration SMTP en production dans parseMailEnv', () => {
    const parsed = parseMailEnv({
      TORON_ENV: 'production',
      DATABASE_URL_MAIL: 'postgres://toron_mail_login:secret@db:5432/toron',
      MAIL_OUTBOX_KEY: 'a'.repeat(40),
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'smtp.entreprise.fr',
      SMTP_PORT: '587',
      SMTP_TLS: 'starttls',
      SMTP_USER: 'toron',
      SMTP_PASS: 'motdepasse',
      MAIL_FROM: 'grc@entreprise.fr',
      PUBLIC_BASE_URL: 'https://grc.entreprise.fr',
    });

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.env.transport).toEqual({
        kind: 'smtp',
        host: 'smtp.entreprise.fr',
        port: 587,
        tls: 'starttls',
        user: 'toron',
        pass: 'motdepasse',
      });
    }
  });
});
