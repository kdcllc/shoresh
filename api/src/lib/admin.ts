// Who is an admin. Nothing here logs an email address.
import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import { requireAccount, type SignedIn } from './auth';
import { fail } from './http';
import type { Deps } from './ports';

/** The addresses of ADMIN_EMAILS: split on commas, semicolons and whitespace, lower-cased; blank or absent gives none. */
export function parseAdminEmails(value: string | undefined): ReadonlySet<string> {
  return new Set((value ?? '').split(/[,;\s]+/).map((part) => part.toLowerCase()).filter((part) => part !== ''));
}

/** 401 signed-out without a session, 403 forbidden for an account that is not an admin. Absent `adminEmails` means nobody. */
export async function requireAdmin(
  deps: Deps,
  request: HttpRequest,
): Promise<{ ok: true; value: SignedIn } | { ok: false; response: HttpResponseInit }> {
  const signedIn = await requireAccount(deps, request);
  if (!signedIn.ok) return signedIn;
  if (!deps.adminEmails?.has(signedIn.value.account.email.toLowerCase())) return { ok: false, response: fail(403, 'forbidden') };
  return signedIn;
}
