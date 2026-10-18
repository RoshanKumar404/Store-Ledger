export interface ISyncStateRepository {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  getDeviceId(): Promise<string>;
  getCursor(): Promise<number>;
  setCursor(cursor: number): Promise<void>;
  tryAcquireLease(token: string, durationMs: number): Promise<boolean>;
  releaseLease(token: string): Promise<void>;
}
