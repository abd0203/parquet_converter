import { NextResponse, type NextRequest } from "next/server";

const canonicalHost = "parquetconverter.com";
const wwwHost = `www.${canonicalHost}`;

export function proxy(request: NextRequest) {
  const { hostname, protocol } = request.nextUrl;
  if (
    (hostname === canonicalHost && protocol === "https:") ||
    (hostname !== canonicalHost && hostname !== wwwHost)
  ) {
    return NextResponse.next();
  }

  const canonicalUrl = request.nextUrl.clone();
  canonicalUrl.protocol = "https:";
  canonicalUrl.hostname = canonicalHost;
  return NextResponse.redirect(canonicalUrl, 308);
}
