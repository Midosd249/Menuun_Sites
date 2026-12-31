import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

// Protect all private Next.js surfaces, including /owner. Verify identity with Supabase SSR and fail closed when auth is unavailable; tenant membership is enforced separately by RLS and workspace queries.
const PRIVATE_ROUTE_PREFIXES = ["/app", "/platform-admin", "/owner", "/admin"];

// Private token links (/booking/<token> manage, /queue/<token> TV
// display): never cached, never indexed, no Referer leak. Set here
// as well as in next.config headers so the guarantee holds on the
// actual response.
function applyBookingHeaders(response: NextResponse, pathname: string) {
  if (pathname === "/booking" || pathname.startsWith("/booking/")
      || pathname === "/queue" || pathname.startsWith("/queue/")
      || pathname.startsWith("/review/")) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  return response;
}

function isPrivateRoute(pathname: string): boolean {
  return PRIVATE_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function loginRedirect(request: NextRequest, response: NextResponse, reason?: string) {
  const destination = new URL("/login/", request.url);
  destination.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  if (reason) destination.searchParams.set("error", reason);

  const redirectResponse = NextResponse.redirect(destination);
  response.cookies.getAll().forEach(({ name, value, ...options }) => {
    redirectResponse.cookies.set(name, value, options);
  });
  for (const name of ["cache-control", "expires", "pragma"]) {
    const value = response.headers.get(name);
    if (value) redirectResponse.headers.set(name, value);
  }
  redirectResponse.headers.set("Cache-Control", "private, no-store, max-age=0");
  return redirectResponse;
}

export async function middleware(request: NextRequest) {
  const requestedLocale = request.nextUrl.searchParams.get("lang");
  if (requestedLocale === "ar" || requestedLocale === "en") {
    request.cookies.set("menuun-locale", requestedLocale);
  }
  const privateRoute = isPrivateRoute(request.nextUrl.pathname);
  // H1: public pages (salon page, marketing) must not pay an auth
  // round-trip. Only verify identity on private routes, or when a
  // Supabase session cookie is actually present to refresh.
  const hasSessionCookie = request.cookies.getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  if (!privateRoute && !hasSessionCookie) {
    const response = NextResponse.next({ request });
    if (requestedLocale === "ar" || requestedLocale === "en") {
      response.cookies.set("menuun-locale", requestedLocale,
        { path: "/", maxAge: 31536000, sameSite: "lax" });
    }
    return applyBookingHeaders(response, request.nextUrl.pathname);
  }
  const publicConfig = getSupabasePublicConfig();

  // Fail closed for private application surfaces. The static owner workspace
  // handles its own login screen and is intentionally excluded above.
  if (!publicConfig) {
    const response = NextResponse.next({ request });
    if (requestedLocale === "ar" || requestedLocale === "en") response.cookies.set("menuun-locale", requestedLocale, { path: "/", maxAge: 31536000, sameSite: "lax" });
    if (privateRoute) return loginRedirect(request, response, "auth_unavailable");
    return applyBookingHeaders(response, request.nextUrl.pathname);
  }

  let response = NextResponse.next({ request });
  if (requestedLocale === "ar" || requestedLocale === "en") response.cookies.set("menuun-locale", requestedLocale, { path: "/", maxAge: 31536000, sameSite: "lax" });
  const supabase = createServerClient(publicConfig.url, publicConfig.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });

        for (const [name, value] of Object.entries(headers ?? {})) {
          response.headers.set(name, value);
        }
        response.headers.set("Cache-Control", "private, no-store, max-age=0");
      }
    }
  });

  let hasVerifiedIdentity = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    hasVerifiedIdentity = !error && typeof data.claims?.sub === "string";
  } catch {
    hasVerifiedIdentity = false;
  }

  if (privateRoute && !hasVerifiedIdentity) {
    // An anonymous visit needs a sign-in prompt, not an authentication failure banner.
    return loginRedirect(request, response);
  }

  if (privateRoute) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
  }

  return applyBookingHeaders(response, request.nextUrl.pathname);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|assets/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"
  ]
};
