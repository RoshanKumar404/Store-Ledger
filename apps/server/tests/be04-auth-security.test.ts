import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  validatePasswordSecurity,
  hashPassword,
  verifyPassword,
  verifyDummy,
  signAccessToken,
  verifyAccessToken,
  generateRawRefreshToken,
  hashRefreshToken,
  Semaphore,
} from '../src/security/index.js';
import { ValidationError, UnauthorizedError } from '../src/errors/app-error.js';

describe('BE-04 / BE-05: Authentication & Cryptographic Security (§8.4)', () => {
  describe('Password Security & Common Password Guard', () => {
    test('should reject passwords shorter than 8 characters', () => {
      assert.throws(() => validatePasswordSecurity('1234567'), ValidationError);
    });

    test('should reject passwords longer than 128 characters', () => {
      const longPassword = 'a'.repeat(129);
      assert.throws(() => validatePasswordSecurity(longPassword), ValidationError);
    });

    test('should reject top common passwords from the OWASP blacklist', () => {
      const blacklisted = ['password', 'password123', '12345678', 'qwerty123', 'admin123'];
      for (const pass of blacklisted) {
        assert.throws(
          () => validatePasswordSecurity(pass),
          ValidationError,
          `Expected blacklist to reject "${pass}"`,
        );
      }
    });

    test('should accept strong unique passwords', () => {
      assert.doesNotThrow(() => validatePasswordSecurity('Super-Secure-Kirana-Pass-2026!'));
    });
  });

  describe('Argon2id Hashing & Uniform Timing Padding', () => {
    test('should hash and verify passwords using Argon2id', async () => {
      const plaintext = 'CorrectHorseBatteryStaple1!';
      const hash = await hashPassword(plaintext);

      assert.ok(hash.startsWith('$argon2id$'), 'Must use argon2id algorithm');
      assert.equal(await verifyPassword(hash, plaintext), true);
      assert.equal(await verifyPassword(hash, 'WrongPassword1!'), false);
    });

    test('should execute dummy hash verification for unknown users without error', async () => {
      const result = await verifyDummy('SomeAttemptedPassword1!');
      assert.equal(result, false);
    });
  });

  describe('Concurrency Semaphore Protection (§8.3)', () => {
    test('should limit concurrent executions and release permits upon completion', async () => {
      const sem = new Semaphore(2);
      assert.equal(sem.getAvailablePermits(), 2);

      const release1 = await sem.acquire();
      assert.equal(sem.getAvailablePermits(), 1);

      const release2 = await sem.acquire();
      assert.equal(sem.getAvailablePermits(), 0);

      release1();
      assert.equal(sem.getAvailablePermits(), 1);

      release2();
      assert.equal(sem.getAvailablePermits(), 2);
    });
  });

  describe('Pinned HS256 JWT Access Tokens', () => {
    const claims = {
      userId: '11111111-1111-1111-1111-111111111111',
      shopId: '22222222-2222-2222-2222-222222222222',
      role: 'OWNER' as const,
    };
    const secret = 'test_secret_at_least_32_characters_long_for_unit_tests!';

    test('should sign and verify valid HS256 access tokens with claims', () => {
      const token = signAccessToken(claims, secret);
      const verified = verifyAccessToken(token, secret);

      assert.equal(verified.sub, claims.userId);
      assert.equal(verified.shop_id, claims.shopId);
      assert.equal(verified.role, 'OWNER');
      assert.ok(verified.exp > verified.iat);
    });

    test('should strictly reject tokens with alg: none (§8.4)', () => {
      // Craft an unverified token with alg: none
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          sub: claims.userId,
          shop_id: claims.shopId,
          role: 'OWNER',
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 900,
        }),
      ).toString('base64url');
      const forgedToken = `${header}.${payload}.`;

      assert.throws(
        () => verifyAccessToken(forgedToken, secret),
        (err: any) => {
          assert.ok(err instanceof UnauthorizedError);
          return true;
        },
        'Expected alg: none token to be strictly rejected',
      );
    });

    test('should reject tokens signed with a different secret', () => {
      const token = signAccessToken(claims, secret);
      const differentSecret = 'different_secret_that_does_not_match_at_all_32_chars!';

      assert.throws(() => verifyAccessToken(token, differentSecret), UnauthorizedError);
    });
  });

  describe('Refresh Token Cryptographic Invariants (§BE-05)', () => {
    test('should generate 256-bit random tokens with high entropy', () => {
      const token1 = generateRawRefreshToken();
      const token2 = generateRawRefreshToken();

      assert.equal(token1.length, 64); // 32 bytes = 64 hex chars = 256 bits
      assert.equal(token2.length, 64);
      assert.notEqual(token1, token2);
    });

    test('should deterministically compute SHA-256 hashes for storage at rest', () => {
      const token = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
      const hash1 = hashRefreshToken(token);
      const hash2 = hashRefreshToken(token);

      assert.equal(hash1.length, 64);
      assert.equal(hash1, hash2);
    });
  });
});
