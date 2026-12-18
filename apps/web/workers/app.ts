import { createRequestHandler } from "react-router";

declare module "react-router" {
  export interface AppLoadContext {
    cloudflare: {
      env: Env;
      ctx: ExecutionContext;
    };
  }
}

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE
);

const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https://avatars.githubusercontent.com",
    "frame-src https://challenges.cloudflare.com",
    "connect-src 'self' https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://github.com https://*.supabase.co",
  ].join("; "),
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    // Enforce same-origin Origin header on state-changing requests (CSRF protection)
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) {
      const originHeader = request.headers.get("Origin");
      if (originHeader) {
        try {
          const reqOrigin = new URL(request.url).origin;
          if (new URL(originHeader).origin !== reqOrigin) {
            return withSecurityHeaders(
              new Response(JSON.stringify({ error: "Cross-origin request blocked." }), {
                status: 403,
                headers: { "Content-Type": "application/json" },
              })
            );
          }
        } catch {
          return withSecurityHeaders(
            new Response(JSON.stringify({ error: "Invalid Origin header." }), {
              status: 403,
              headers: { "Content-Type": "application/json" },
            })
          );
        }
      }
    }

    const res = await requestHandler(request, {
      cloudflare: { env, ctx },
    });
    return withSecurityHeaders(res);
  },
} satisfies ExportedHandler<Env>;
