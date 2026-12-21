import { jwtVerify, SignJWT } from "jose";
import { env } from "../env.ts";

const key = new TextEncoder().encode(env.JWT_SECRET);
const ISSUER = "twiggy";

export const issueToken = (userId: string) =>
  new SignJWT().setProtectedHeader({ alg: "HS256" }).setSubject(userId)
    .setIssuer(ISSUER).setIssuedAt().setExpirationTime("7d").sign(key);

/** Returns the user id, or undefined when the token is forged, malformed or expired. */
export async function readToken(token: string): Promise<string | undefined> {
  try {
    const { payload } = await jwtVerify(token, key, { issuer: ISSUER, algorithms: ["HS256"] });
    return payload.sub;
  } catch {
    return undefined;
  }
}
