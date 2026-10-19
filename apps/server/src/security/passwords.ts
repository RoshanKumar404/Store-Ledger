import { ValidationError } from '../errors/app-error.js';
import { LIMITS } from '@kirana/shared';

// Top common passwords rejected per §BE-04 and §8.4
const COMMON_PASSWORDS = new Set([
  '12345678',
  '123456789',
  'password',
  'password123',
  'qwerty123',
  'admin123',
  'welcome123',
  'iloveyou',
  '1234567890',
  'letmein1',
  'passw0rd',
  'storeledger',
  'kirana123',
]);

/**
 * Validates password length and common password blacklist (§BE-04, §8.4)
 */
export function validatePasswordSecurity(password: string): void {
  if (!password || typeof password !== 'string') {
    throw new ValidationError('Password is required');
  }

  if (password.length < LIMITS.PASSWORD_MIN_LENGTH) {
    throw new ValidationError(`Password must be at least ${LIMITS.PASSWORD_MIN_LENGTH} characters`);
  }

  if (password.length > LIMITS.PASSWORD_MAX_LENGTH) {
    throw new ValidationError(`Password must not exceed ${LIMITS.PASSWORD_MAX_LENGTH} characters`);
  }

  if (COMMON_PASSWORDS.has(password.toLowerCase().trim())) {
    throw new ValidationError(
      'Password is too common or easily guessable. Please choose a stronger password.',
    );
  }
}
