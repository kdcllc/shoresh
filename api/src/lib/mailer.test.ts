// @vitest-environment node
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailClient } from '@azure/communication-email';
import { createAzureMailer, createConsoleMailer, MAIL_CLIENT_OPTIONS, renderCodeEmail, type EmailClientLike, type EmailMessage } from './mailer';

vi.mock('@azure/communication-email', () => ({ EmailClient: vi.fn(function () { return { beginSend: async () => ({}) }; }) }));

describe('renderCodeEmail', () => {
  it('names Shoresh, the code, the 10-minute limit and the ignore line in both bodies; code is in the subject', () => {
    const mail = renderCodeEmail('012345');
    expect(mail.subject).toContain('012345');
    for (const body of [mail.plainText, mail.html]) {
      expect(body).toContain('Shoresh');
      expect(body).toContain('012345');
      expect(body).toContain('10 minutes');
      expect(body).toContain('Ignore this email if you did not ask for it');
    }
    expect(mail.html).toContain('<html');
  });
});

describe('createAzureMailer', () => {
  it('starts the send with the sender, recipient and both bodies and does not wait for delivery', async () => {
    const sent: EmailMessage[] = [];
    const poller = { pollUntilDone: vi.fn(() => new Promise(() => {})) };
    const client: EmailClientLike = {
      beginSend: vi.fn(async (message) => {
        sent.push(message);
        return poller; // its delivery never finishes: the mailer must not wait for it
      }),
    };
    const create = vi.fn(() => client);
    const mailer = createAzureMailer('conn', 'noreply@example.test', create);
    expect(await mailer.sendCode('a@b.test', '000123')).toBe('sent');
    await mailer.sendCode('a@b.test', '000124');
    expect(create).toHaveBeenCalledTimes(1);
    expect(poller.pollUntilDone).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith('conn');
    expect(sent[0]).toMatchObject({ senderAddress: 'noreply@example.test', recipients: { to: [{ address: 'a@b.test' }] } });
    expect(sent[0]?.content.plainText).toContain('000123');
    expect(sent[0]?.content.html).toContain('000123');
    expect(sent[0]?.content.subject).toContain('000123');
  });

  it('gives busy for a 429 and failed for any other error, including a throwing client factory', async () => {
    const failing = (statusCode?: number) =>
      createAzureMailer('conn', 's', () => ({
        beginSend: async () => {
          throw Object.assign(new Error('x'), statusCode !== undefined ? { statusCode } : {});
        },
      }));
    expect(await failing(429).sendCode('a@b.test', '1')).toBe('busy');
    expect(await failing(500).sendCode('a@b.test', '1')).toBe('failed');
    expect(await failing().sendCode('a@b.test', '1')).toBe('failed');
    const broken = createAzureMailer('conn', 's', () => {
      throw new Error('bad connection string');
    });
    expect(await broken.sendCode('a@b.test', '1')).toBe('failed');
  });
});

describe('default client', () => {
  it('is built with SDK retries off, so a 429 is not waited out inside the request', async () => {
    const mailer = createAzureMailer('the-connection', 'noreply@example.test');
    expect(await mailer.sendCode('a@b.test', '000123')).toBe('sent');
    expect(EmailClient).toHaveBeenCalledWith('the-connection', { retryOptions: { maxRetries: 0 } });
  });
});

describe('createAzureMailer with the real EmailClient against a local stub', () => {
  // The real client sends once, then asks for the status once. The stub answers the send, then the status.
  async function run(sendStatus: number, statusAnswer?: { status: number; body?: object }) {
    const requests: string[] = [];
    const server: Server = createServer((req, res) => {
      requests.push(`${req.method} ${(req.url ?? '').split('?')[0]}`);
      req.resume();
      req.on('end', () => {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        if (req.method === 'POST') {
          const headers = { 'content-type': 'application/json', 'operation-location': `${base}/emails/operations/op1?api-version=2023-03-31` };
          res.writeHead(sendStatus, headers);
          res.end(JSON.stringify(sendStatus === 202 ? { id: 'op1', status: 'Running' } : { error: { code: 'x', message: 'x' } }));
        } else {
          res.writeHead(statusAnswer?.status ?? 200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(statusAnswer?.body ?? { id: 'op1', status: 'Succeeded' }));
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const actual = await vi.importActual<typeof import('@azure/communication-email')>('@azure/communication-email');
      const port = (server.address() as AddressInfo).port;
      const connection = `endpoint=http://127.0.0.1:${port}/;accesskey=c2VjcmV0`;
      const mailer = createAzureMailer(connection, 'noreply@example.test', (cs) =>
        new actual.EmailClient(cs, { ...MAIL_CLIENT_OPTIONS, allowInsecureConnection: true }));
      const result = await mailer.sendCode('a@b.test', '000123');
      return { result, sends: requests.filter((r) => r.startsWith('POST')).length };
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it('says sent when the send was accepted, whatever the status request then says', async () => {
    expect(await run(202, { status: 200 })).toEqual({ result: 'sent', sends: 1 });
    expect(await run(202, { status: 429 })).toEqual({ result: 'sent', sends: 1 });
    expect(await run(202, { status: 500 })).toEqual({ result: 'sent', sends: 1 });
    expect(await run(202, { status: 200, body: { id: 'op1', status: 'Failed' } })).toEqual({ result: 'sent', sends: 1 });
  });

  it('gives busy for a refused 429 and failed for other refusals, with one send each', async () => {
    expect(await run(429)).toEqual({ result: 'busy', sends: 1 });
    expect(await run(400)).toEqual({ result: 'failed', sends: 1 });
    expect(await run(500)).toEqual({ result: 'failed', sends: 1 });
  });
});

describe('createConsoleMailer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs the code and not the address', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await createConsoleMailer().sendCode('someone@example.test', '987654')).toBe('sent');
    const text = JSON.stringify(log.mock.calls);
    expect(text).toContain('987654');
    expect(text).not.toContain('someone');
  });
});
