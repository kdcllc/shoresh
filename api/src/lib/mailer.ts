// Sends the sign-in code. Azure Communication Services in production, the console for local development.
// Never logs the recipient or the connection string.
import { EmailClient } from '@azure/communication-email';
import type { Mailer } from './ports';

export const CODE_VALID_MINUTES = 10;
export const LOCAL_CONSOLE = 'local-console';
/** No SDK retries: on a 429 the SDK would otherwise wait out Retry-After inside the request instead of giving `busy`. */
export const MAIL_CLIENT_OPTIONS = { retryOptions: { maxRetries: 0 } } as const;

export interface EmailMessage {
  senderAddress: string;
  recipients: { to: Array<{ address: string }> };
  content: { subject: string; plainText: string; html: string };
}
/** The slice of EmailClient used here. beginSend sends once, then asks for the status once; its result is never awaited.
 * onResponse is called for every HTTP answer, the first one being the answer to the send request. */
export interface EmailSendOptions { onResponse?: (response: { status: number }) => void }
export interface EmailClientLike { beginSend(message: EmailMessage, options?: EmailSendOptions): Promise<unknown> }

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function renderCodeEmail(code: string): { subject: string; plainText: string; html: string } {
  const subject = `Your Shoresh code: ${code}`;
  const plainText = [
    'Shoresh',
    `Your sign-in code is ${code}`,
    `The code works for ${CODE_VALID_MINUTES} minutes.`,
    'Ignore this email if you did not ask for it.',
  ].join('\n\n');
  const safe = escapeHtml(code);
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shoresh</title></head>' +
    '<body style="font-family:-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">' +
    '<h1 style="font-size:20px;">Shoresh</h1>' +
    '<p>Your sign-in code is</p>' +
    `<p style="font-size:32px;font-weight:700;letter-spacing:6px;">${safe}</p>` +
    `<p>The code works for ${CODE_VALID_MINUTES} minutes.</p>` +
    '<p style="color:#6b7280;">Ignore this email if you did not ask for it.</p>' +
    '</body></html>';
  return { subject, plainText, html };
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' ? status : undefined;
}

export function createAzureMailer(
  connectionString: string,
  sender: string,
  createClient: (connectionString: string) => EmailClientLike = (cs) => new EmailClient(cs, MAIL_CLIENT_OPTIONS),
): Mailer {
  let client: EmailClientLike | undefined;
  return {
    async sendCode(to, code) {
      // Only the answer to the send request counts: the SDK's status request that follows may fail after Azure accepted the mail.
      let sendStatus: number | undefined;
      const onResponse = (response: { status: number }) => { sendStatus ??= response.status; };
      try {
        client ??= createClient(connectionString);
        await client.beginSend({ senderAddress: sender, recipients: { to: [{ address: to }] }, content: renderCodeEmail(code) }, { onResponse });
        return 'sent';
      } catch (error) {
        if (sendStatus === 202) return 'sent';
        return (sendStatus ?? statusOf(error)) === 429 ? 'busy' : 'failed';
      }
    },
  };
}

/** For local development only: prints the code (and nothing else about the person). */
export function createConsoleMailer(): Mailer {
  return {
    async sendCode(_to, code) {
      console.log(`Shoresh sign-in code: ${code}`);
      return 'sent';
    },
  };
}
