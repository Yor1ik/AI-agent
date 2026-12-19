import { createRemoteJWKSet, jwtVerify } from "jose";
import { AppError } from "./errors.js";
const resolvers = new Map();
const guestCookie = "__Host-socratic-guest";
const hex = (bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

async function authorizeGuest(request, url) {
  const cookie = request.headers.get("Cookie") ?? "";
  const prefix = `${guestCookie}=`;
  let token = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  let setCookie;
  if (!/^[a-f0-9]{64}$/.test(token ?? "")) {
    if (request.method !== "GET" || !/^\/api\/config\/?$/.test(url.pathname))
      throw new AppError("GUEST_SESSION", "페이지를 새로고침해 주세요.", 401);
    token = hex(crypto.getRandomValues(new Uint8Array(32)));
    setCookie = `${prefix}${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`;
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return {
    ownerId: `guest:${hex(new Uint8Array(digest))}`,
    guest: true,
    setCookie,
  };
}

export async function authorize(request, env, keyResolver) {
  const url = new URL(request.url);
  if (
    env.ENVIRONMENT === "local" &&
    env.LOCAL_DEV === "true" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    return { ownerId: "local-owner" };
  if (url.protocol === "https:" && url.hostname === env.PUBLIC_PREVIEW_HOST)
    return authorizeGuest(request, url);
  const allowedEmails = new Set(
    (env.ALLOWED_EMAILS ?? env.ALLOWED_EMAIL ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter((email) => /^[^\s@]+@[^\s@]+$/.test(email)),
  );
  if (!env.ACCESS_ISSUER || !env.ACCESS_AUDIENCE || !allowedEmails.size)
    throw new AppError("AUTH_CONFIG", "접근 인증 설정이 필요합니다.", 503);
  const issuer = env.ACCESS_ISSUER.replace(/\/$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))
    throw new AppError(
      "AUTH_CONFIG",
      "올바른 Access 팀 도메인을 설정하세요.",
      503,
    );
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token)
    throw new AppError(
      "UNAUTHORIZED",
      "초대받은 계정으로 로그인해 주세요.",
      401,
    );
  try {
    if (!keyResolver) {
      if (!resolvers.has(issuer))
        resolvers.set(
          issuer,
          createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)),
        );
      keyResolver = resolvers.get(issuer);
    }
    const { payload } = await jwtVerify(token, keyResolver, {
      issuer,
      audience: env.ACCESS_AUDIENCE,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "email"],
    });
    if (
      typeof payload.email !== "string" ||
      !allowedEmails.has(payload.email.toLowerCase())
    )
      throw Error("owner");
    return { ownerId: payload.email.toLowerCase() };
  } catch {
    throw new AppError(
      "UNAUTHORIZED",
      "초대받은 계정으로 다시 로그인해 주세요.",
      401,
    );
  }
}
export function checkOrigin(request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  if (request.headers.get("origin") !== new URL(request.url).origin)
    throw new AppError(
      "ORIGIN",
      "다른 사이트에서 보낸 요청은 허용하지 않습니다.",
      403,
    );
}
