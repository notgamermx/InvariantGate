export interface TurnstileEnv {
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_HOSTNAMES?: string;
}

export interface TurnstileVerifyResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

/**
 * Canonical Cloudflare Turnstile server-side Siteverify.
 * Fails closed whenever TURNSTILE_SECRET is configured:
 * requires success === true, exact expected action, and approved frontend hostname.
 */
export async function verifyTurnstileToken(params: {
  request: Request;
  env: TurnstileEnv;
  token: string | null | undefined;
  expectedAction: string;
}): Promise<TurnstileVerifyResult> {
  const secret = params.env.TURNSTILE_SECRET?.trim();
  if (!secret) {
    // Turnstile not yet provisioned in this environment; allow non-blocking preview until secret is bound
    return { ok: true, skipped: true };
  }

  const token = params.token?.trim() ?? "";
  const expectedHostnames = new Set(
    (params.env.TURNSTILE_HOSTNAMES ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );

  if (token.length === 0 || token.length > 2048) {
    return { ok: false, error: "Complete the Cloudflare bot verification check to continue." };
  }

  if (expectedHostnames.size === 0) {
    return { ok: false, error: "Turnstile hostnames are not configured on this server." };
  }

  const clientIp =
    params.request.headers.get("CF-Connecting-IP") ??
    params.request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "";

  let result: {
    success?: boolean;
    action?: string;
    hostname?: string;
    "error-codes"?: string[];
  };

  try {
    const form = new URLSearchParams({
      secret,
      response: token,
    });
    if (clientIp) form.set("remoteip", clientIp);

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: form,
    });

    if (!res.ok) {
      return { ok: false, error: `Bot verification service returned HTTP ${res.status}.` };
    }
    result = (await res.json()) as typeof result;
  } catch {
    // Fail closed on network/timeout/JSON errors
    return { ok: false, error: "Bot verification timed out. Please retry." };
  }

  const returnedHostname = (result.hostname ?? "").toLowerCase();
  if (
    !result.success ||
    result.action !== params.expectedAction ||
    !expectedHostnames.has(returnedHostname)
  ) {
    return {
      ok: false,
      error: "Cloudflare bot verification failed. Refresh the challenge and try again.",
    };
  }

  return { ok: true };
}
