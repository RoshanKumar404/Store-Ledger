import { AppError } from '../errors/app-error.js';

/**
 * Concurrency Semaphore for CPU/Memory Intensive Cryptographic Operations (§8.3)
 * Limits concurrent Argon2 operations (default cap: 4) to protect the server from CPU and memory exhaustion DoS.
 */
export class Semaphore {
  private capacity: number;
  private current: number = 0;
  private queue: Array<{
    resolve: () => void;
    reject: (err: any) => void;
    timeout: NodeJS.Timeout;
  }> = [];

  constructor(capacity: number = 4) {
    this.capacity = capacity;
  }

  /**
   * Acquires a permit. If full, waits up to timeoutMs before throwing a 429 TOO_MANY_REQUESTS.
   */
  public async acquire(timeoutMs: number = 5000): Promise<() => void> {
    if (this.current < this.capacity) {
      this.current++;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          this.release();
        }
      };
    }

    return new Promise<() => void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((item) => item.timeout === timer);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
        reject(
          new AppError(
            429,
            'TOO_MANY_REQUESTS',
            'Server is busy processing authentication requests. Please try again shortly.',
          ),
        );
      }, timeoutMs);

      this.queue.push({
        resolve: () => {
          clearTimeout(timer);
          let released = false;
          resolve(() => {
            if (!released) {
              released = true;
              this.release();
            }
          });
        },
        reject,
        timeout: timer,
      });
    });
  }

  private release(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) {
        next.resolve();
        return;
      }
    }
    this.current = Math.max(0, this.current - 1);
  }

  public getAvailablePermits(): number {
    return Math.max(0, this.capacity - this.current);
  }
}

export const argon2Semaphore = new Semaphore(4);
