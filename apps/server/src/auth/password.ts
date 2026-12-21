import { hash, verify } from "@node-rs/argon2";

// The library defaults to argon2id with a per-password random salt.
export const hashPassword = (password: string) => hash(password);

let decoy: Promise<string> | undefined;

/** Does the same work when there is no such user, so timing does not reveal which emails exist. */
export async function verifyPassword(stored: string | null | undefined, password: string): Promise<boolean> {
  if (stored) return verify(stored, password);
  await verify(await (decoy ??= hash("decoy-password")), password);
  return false;
}
