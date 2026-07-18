import { NextResponse } from "next/server";
import { auth } from "@/auth";

export const proxy = auth((req) => {
  if (!req.auth) {
    // Preserve where they were headed so login can return them there —
    // the extension opens /talk directly and must land back on it.
    const login = new URL("/login", req.url);
    const dest = req.nextUrl.pathname + req.nextUrl.search;
    if (dest && dest !== "/") login.searchParams.set("callbackUrl", dest);
    return NextResponse.redirect(login);
  }
});

export const config = {
  // mic-processor.js is the /talk AudioWorklet — a static, secret-free asset
  // that must load without depending on session cookies.
  matcher: [
    "/((?!api/auth|login|_next/static|_next/image|favicon.ico|mic-processor.js).*)",
  ],
};
