import argon2 from 'argon2';
import { argon2Semaphore } from './semaphore.js';

// OWASP Recommended Parameters for Argon2id (§8.4)
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2, // 2 iterations
  parallelism: 1, // 1 lane/thread
} as const;

// Pre-computed dummy hash of identical cost for uniform error timing (§8.3)
let dummyHashCache: string | null = null;

async function getDummyHash(): Promise<string> {
  if (!dummyHashCache) {
    const h = await argon2.hash('__kirana_dummy_password_timing_pad__', ARGON2_OPTIONS);
    dummyHashCache = typeof h === 'string' ? h : (h as any).toString();
  }
  return dummyHashCache!;
}

/**
 * Hashes a plaintext password using Argon2id protected by concurrency semaphore (§BE-04)
 */
export async function hashPassword(password: string): Promise<string> {
  const release = await argon2Semaphore.acquire();
  try {
    const h = await argon2.hash(password, ARGON2_OPTIONS);
    return typeof h === 'string' ? h : (h as any).toString();
  } finally {
    release();
  }
}

/**
 * Verifies a plaintext password against an Argon2 hash protected by concurrency semaphore (§BE-04)
 */
export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  const release = await argon2Semaphore.acquire();
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    return false;
  } finally {
    release();
  }
}

/**
 * Executes a dummy verification for uniform timing when user is not found (§BE-04, §8.3)
 * Guarantees that login response timing is identical whether email exists or not.
 */
export async function verifyDummy(plaintext: string): Promise<boolean> {
  const dummy = await getDummyHash();
  const release = await argon2Semaphore.acquire();
  try {
    await argon2.verify(dummy, plaintext);
    return false;
  } catch {
    return false;
  } finally {
    release();
  }
}
