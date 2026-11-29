/**
 * Multi-user isolated storage utility for VayuVerse.
 * Ensures user-specific client-side state is isolated by authenticated user ID
 * and completely cleared on logout or account switching.
 */

const USER_SPECIFIC_PREFIXES = [
  "vayuverse_active_location_v2",
  "vayuverse_user_profile_v1",
  "vayuverse_active_preset_id_v1",
  "vayuverse_onboarded_v1",
  "vayuverse_alerts_v1_",
  "vayuverse_notif_prefs_v1_",
  "vayuverse_indoor_checklist_",
  "vayuverse_guest_saved_commutes_v1",
  "vayuverse_saved_commutes_v2_",
];

/**
 * Returns a user-scoped localStorage key.
 * If userId is provided, returns `${baseKey}_uid_${userId}`.
 * If guest (null/undefined), returns `${baseKey}` for backward compatibility with local testing/guest mode.
 */
export function getUserStorageKey(baseKey: string, userId?: string | null): string {
  if (userId) {
    return `${baseKey}_uid_${userId}`;
  }
  return baseKey;
}

/**
 * Clears all user-specific data from localStorage across all keys.
 * Preserves system-level non-user settings like nature audio mute.
 */
export function clearAllUserScopedStorage(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      // If it matches any of the user prefixes, mark for removal
      const isUserKey = USER_SPECIFIC_PREFIXES.some((prefix) => key.startsWith(prefix));
      if (isUserKey) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch (err) {
    console.warn("[UserStorage] Failed to clear user scoped storage:", err);
  }
}

/**
 * Clears storage scoped strictly to a specific user ID.
 */
export function clearStorageForUser(userId?: string | null): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  if (!userId) {
    // Clear guest keys
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key && (key.endsWith("_guest") || key === "vayuverse_onboarded_v1" || key === "vayuverse_active_location_v2")) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore
    }
    return;
  }

  try {
    const userSuffix = `_uid_${userId}`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && (key.endsWith(userSuffix) || key.includes(userId))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
