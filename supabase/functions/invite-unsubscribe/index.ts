// invite-unsubscribe — Supabase Edge Function
// -----------------------------------------------------------------------------
// The https half of the claim invite's List-Unsubscribe header (RFC 8058).
// The invite and its reminder carry
//
//   List-Unsubscribe: <https://…/functions/v1/invite-unsubscribe?i=<id>&s=<sig>>, <mailto:alex@gunforma.com?subject=unsubscribe>
//   List-Unsubscribe-Post: List-Unsubscribe=One-Click
//
// and a mailbox provider's Unsubscribe button POSTs here with the body
// "List-Unsubscribe=One-Click" and no credentials. So:
//
//   POST  verifies the signature (HMAC of the invite id, _shared/email.ts),
//         stamps claim_invites.unsubscribed_at (once — a second POST keeps
//         the first time), and answers 200. From then on resend-claim's
//         service path skips the invite and launch-invite refuses to resend
//         it. A bad or missing signature is a 400 and writes nothing.
//   GET   NEVER unsubscribes (RFC 8058 §3: link scanners and prefetchers
//         GET every URL they see). It answers with a line saying how.
//
// Deployed with verify_jwt = false (supabase/config.toml), because the
// provider sends no apikey. The signature is the credential: it names one
// invite and does one thing to it, so nothing else here is reachable.
//
// Before *_claim_invites_unsubscribed.sql is applied the column does not
// exist, the stamp fails, and the POST answers 500 — loudly, because the
// opt-out did NOT happen. The mailto in the same header still reaches Alex.
//
// Deploy:
//   supabase functions deploy invite-unsubscribe --project-ref lagjjcpclvzrjlrswojt
// -----------------------------------------------------------------------------

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { verifyUnsubscribe } from '../_shared/email.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(body: string, status = 200): Response {
  return new Response(body + '\n', {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function log(ref: string | null, result: string, error: string | null = null) {
  const line = JSON.stringify({ fn: 'invite-unsubscribe', ref, result, error });
  if (error) console.error(line); else console.log(line);
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const id = (url.searchParams.get('i') || '').trim();
  const sig = (url.searchParams.get('s') || '').trim();

  if (req.method === 'GET' || req.method === 'HEAD') {
    return text('To stop Gunforma\'s emails about your build, use the Unsubscribe button in your mail app, or reply "unsubscribe" to the email.');
  }
  if (req.method !== 'POST') return text('Method not allowed.', 405);

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  if (!serviceKey || !supabaseUrl) { log(null, 'misconfigured', 'missing env'); return text('Something went wrong.', 500); }

  if (!UUID_RE.test(id) || !(await verifyUnsubscribe(id, sig, serviceKey))) {
    log(null, 'bad-signature');
    return text('This unsubscribe link is not valid.', 400);
  }

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  // Stamp once. A row already stamped matches nothing here, which is fine:
  // the opt-out stands, and the first time is the one kept.
  const { data, error } = await supabase.from('claim_invites')
    .update({ unsubscribed_at: new Date().toISOString() })
    .eq('id', id).is('unsubscribed_at', null)
    .select('id');
  if (error) {
    log(id, 'write-failed', error.message);
    return text('Something went wrong. Reply "unsubscribe" to the email instead.', 500);
  }
  log(id, Array.isArray(data) && data.length === 1 ? 'unsubscribed' : 'already-or-gone');
  // Already unsubscribed, or an invite that no longer exists (released,
  // claimed and deleted): either way nothing more will be sent for it.
  return text("You're unsubscribed. Gunforma won't email you about this build again.");
});
