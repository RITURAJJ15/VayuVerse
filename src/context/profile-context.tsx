import React, { useContext, useState, useEffect, useCallback, useRef } from "react";
import {
  type UserProfile,
  DEFAULT_USER_PROFILE,
  EVALUATOR_PRESETS,
} from "@/types/profile";
import { useLocationState } from "./location-context";
import { useAuth } from "./auth-context";
import { supabase } from "@/lib/supabase";
import { ProfileContext, type ProfileContextType } from "./profile-context-value";
import { getUserStorageKey } from "@/lib/user-storage";

export type { ProfileContextType };
export { ProfileContext };

const BASE_PROFILE_KEY = "vayuverse_user_profile_v1";
const BASE_PRESET_KEY = "vayuverse_active_preset_id_v1";

function loadSavedProfile(userId?: string | null): { profile: UserProfile; presetId: string | null } {
  try {
    const presetKey = getUserStorageKey(BASE_PRESET_KEY, userId);
    const profileKey = getUserStorageKey(BASE_PROFILE_KEY, userId);

    const savedPresetId = localStorage.getItem(presetKey);
    if (savedPresetId) {
      const match = EVALUATOR_PRESETS.find((p) => p.id === savedPresetId);
      if (match) {
        return { profile: match.profile, presetId: match.id };
      }
    }

    const savedJson = localStorage.getItem(profileKey);
    if (savedJson) {
      const parsed = JSON.parse(savedJson) as UserProfile;
      return { profile: parsed, presetId: null };
    }
  } catch {
    // ignore localStorage errors in guest/private mode
  }
  return { profile: DEFAULT_USER_PROFILE, presetId: null };
}

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const { setCurrentLocation } = useLocationState();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [initial] = useState(() => loadSavedProfile(null));
  const [currentProfile, setCurrentProfile] = useState<UserProfile>(initial.profile);
  const [activePresetId, setActivePresetId] = useState<string | null>(initial.presetId);
  const [isProfileDialogOpen, setIsProfileDialogOpen] = useState(false);
  const [isProfileLoading, setIsProfileLoading] = useState<boolean>(false);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(false);
  const lastProfileUserIdRef = useRef<string | null>(null);

  // Sync to user-scoped localStorage
  useEffect(() => {
    if (isProfileLoading) return;
    try {
      const presetKey = getUserStorageKey(BASE_PRESET_KEY, user?.id);
      const profileKey = getUserStorageKey(BASE_PROFILE_KEY, user?.id);

      localStorage.setItem(profileKey, JSON.stringify(currentProfile));
      if (activePresetId) {
        localStorage.setItem(presetKey, activePresetId);
      } else {
        localStorage.removeItem(presetKey);
      }
    } catch {
      // ignore
    }
  }, [currentProfile, activePresetId, user?.id, isProfileLoading]);

  // Load authenticated profile from Supabase when user or auth state changes
  useEffect(() => {
    if (isAuthLoading) {
      return;
    }

    let isCancelled = false;
    const currentUserId = user?.id;
    const currentFullName = user?.user_metadata?.full_name;

    // Guest Mode
    if (!currentUserId) {
      lastProfileUserIdRef.current = null;
      const guestData = loadSavedProfile(null);
      // Defer state update out of synchronous effect execution to prevent cascading renders
      queueMicrotask(() => {
        if (!isCancelled) {
          setCurrentProfile(guestData.profile);
          setActivePresetId(guestData.presetId);
          setHasCompletedOnboarding(false);
          setIsProfileLoading(false);
        }
      });
      return () => {
        isCancelled = true;
      };
    }

    // Same user already loaded
    if (lastProfileUserIdRef.current === currentUserId) {
      setIsProfileLoading(false);
      return;
    }

    lastProfileUserIdRef.current = currentUserId;
    setIsProfileLoading(true);
    async function loadUserProfileFromSupabase(userId: string, defaultName?: string) {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("*")
          .eq("user_id", userId)
          .maybeSingle();

        if (isCancelled) return;

        if (data && !error) {
          const loaded: UserProfile = {
            ...DEFAULT_USER_PROFILE,
            displayName: data.display_name || defaultName || "VayuVerse Member",
            category: (data.persona as UserProfile["category"]) || "general_individual",
            ...(data.preferences || {}),
          };
          setCurrentProfile(loaded);
          setActivePresetId(null);
          // Has completed onboarding if a valid persona was chosen and persisted
          const isPersonaValid = Boolean(data.persona && data.persona !== "general_individual");
          setHasCompletedOnboarding(isPersonaValid);
        } else {
          // No profile row in Supabase yet -> New user, not onboarded!
          // Fresh profile cleanly initialized with the authenticated user's Google name
          const fallbackName = defaultName || "VayuVerse Member";
          const freshProfile: UserProfile = {
            ...DEFAULT_USER_PROFILE,
            displayName: fallbackName,
          };
          setCurrentProfile(freshProfile);
          setActivePresetId(null);
          setHasCompletedOnboarding(false);
        }
      } catch (err) {
        console.warn("[Profile] Failed to fetch profile from Supabase:", err);
        setHasCompletedOnboarding(false);
      } finally {
        if (!isCancelled) {
          setIsProfileLoading(false);
        }
      }
    }

    loadUserProfileFromSupabase(currentUserId, currentFullName);

    return () => {
      isCancelled = true;
    };
  }, [user, isAuthLoading]);

  const activePreset = EVALUATOR_PRESETS.find((p) => p.id === activePresetId);

  // Switch to one of the five evaluator presets & synchronize city environmental queries
  const selectPreset = useCallback(
    (presetId: string) => {
      const preset = EVALUATOR_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;

      setCurrentProfile(preset.profile);
      setActivePresetId(preset.id);

      setCurrentLocation({
        id: preset.id,
        name: preset.cityName,
        latitude: preset.coordinates.latitude,
        longitude: preset.coordinates.longitude,
        state: preset.state,
        country: "India",
        countryCode: "IN",
        timezone: "Asia/Kolkata",
      });
    },
    [setCurrentLocation]
  );

  // Custom user updates (edits to timings, commute, etc.)
  const updateProfile = useCallback(
    (updates: Partial<UserProfile>) => {
      setCurrentProfile((prev) => {
        const updated = { ...prev, ...updates };

        // If authenticated, persist to Supabase profiles
        if (user) {
          void supabase
            .from("profiles")
            .upsert(
              {
                user_id: user.id,
                display_name: updated.displayName,
                persona: updated.category,
                preferences: updated,
              },
              { onConflict: "user_id" }
            )
            .then(({ error }) => {
              if (error) {
                console.warn("[Profile] Supabase profile upsert error:", error.message);
              } else {
                setHasCompletedOnboarding(true);
              }
            });
        }

        return updated;
      });
    },
    [user]
  );

  // Reset to default profile
  const resetProfile = useCallback(() => {
    setCurrentProfile(DEFAULT_USER_PROFILE);
    setActivePresetId(null);
    setHasCompletedOnboarding(false);
    try {
      const presetKey = getUserStorageKey(BASE_PRESET_KEY, user?.id);
      const profileKey = getUserStorageKey(BASE_PROFILE_KEY, user?.id);
      localStorage.removeItem(profileKey);
      localStorage.removeItem(presetKey);
    } catch {
      // ignore
    }
  }, [user]);

  return (
    <ProfileContext.Provider
      value={{
        currentProfile,
        activePresetId,
        activePreset,
        isProfileLoading,
        hasCompletedOnboarding,
        updateProfile,
        selectPreset,
        resetProfile,
        isProfileDialogOpen,
        setIsProfileDialogOpen,
      }}
    >
      {children}
    </ProfileContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useProfileState() {
  const context = useContext(ProfileContext);
  if (!context) {
    throw new Error("useProfileState must be used within a ProfileProvider");
  }
  return context;
}
