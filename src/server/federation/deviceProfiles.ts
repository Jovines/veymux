import { readSqliteValue, writeSqliteValue, getSqliteValueToken } from '../utils/sqliteValue.js';
import type { DeviceProfile } from './deviceProfile.js';

const LAST_SEEN_PERSIST_INTERVAL_MS = 60_000;

/** Separate from user-chosen names, so refreshes never overwrite a rename. */
export class DeviceProfiles {
  private cachedToken: string | null = null;
  private cachedProfiles: Record<string, DeviceProfile> = {};
  constructor(private file: string) {}
  private load(): Record<string, DeviceProfile> {
    const token = getSqliteValueToken(this.file);
    if (token === this.cachedToken) return this.cachedProfiles;
    try {
      this.cachedProfiles = readSqliteValue<Record<string, DeviceProfile>>(this.file) ?? {};
      this.cachedToken = getSqliteValueToken(this.file);
      return this.cachedProfiles;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }
  list(): Record<string, DeviceProfile> {
    return { ...this.load() };
  }
  set(subjectId: string, value: unknown): void {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const profile: DeviceProfile = {};
    for (const key of ['system', 'client', 'model', 'arch', 'cpu', 'hostname', 'mode', 'route'] as const) {
      const item = (value as Record<string, unknown>)[key];
      if (typeof item === 'string' && item.trim() && item.length <= 240 && !/[\x00-\x1f\x7f]/.test(item)) profile[key] = item.trim();
    }
    const profiles = this.load();
    const existing = profiles[subjectId];
    const now = Date.now();
    if (existing) {
      const unchanged = (['system', 'client', 'model', 'arch', 'cpu', 'hostname', 'mode', 'route'] as const)
        .every(key => existing[key] === profile[key]);
      if (unchanged && typeof existing.lastSeenAt === 'number' && now - existing.lastSeenAt < LAST_SEEN_PERSIST_INTERVAL_MS) {
        return;
      }
    }
    const next = { ...profiles, [subjectId]: { ...profile, firstSeenAt: existing?.firstSeenAt ?? now, lastSeenAt: now } };
    writeSqliteValue(this.file, next);
    this.cachedProfiles = next;
    this.cachedToken = getSqliteValueToken(this.file);
  }
}
