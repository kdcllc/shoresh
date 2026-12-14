// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailClient } from '@azure/communication-email';
import { createAzureMailer, createConsoleMailer, renderCodeEmail, type EmailClientLike, type EmailMessage } from './mailer';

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
