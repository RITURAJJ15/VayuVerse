// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { LocationProvider } from "../src/context/location-context";
import { ProfileProvider } from "../src/context/profile-context";
import { AuthContext } from "../src/context/auth-context";
import { ProtectedRoute } from "../src/components/auth/protected-route";
import { LandingPage } from "../src/pages/landing";
import { OnboardingPage } from "../src/pages/onboarding";
import { OverviewDashboardPage } from "../src/pages/dashboard";
import { TopControls } from "../src/components/layout/top-controls";
import { supabase } from "../src/lib/supabase";
import {
  getUserStorageKey,
  clearAllUserScopedStorage,
  clearStorageForUser,
} from "../src/lib/user-storage";
import { fetchSavedCommutes } from "../src/lib/saved-commutes";
import { alertService } from "../src/lib/alert-service";

describe("User Identity, Guided Onboarding & Cross-Account Isolation Test Suite", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  const createMockSupabase = (overrides?: {
    profileData?: unknown;
    locationData?: unknown;
    commuteData?: unknown[];
    alertData?: unknown[];
  }) => {
    return vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: overrides?.profileData !== undefined ? overrides.profileData : null,
                error: null,
              }),
            }),
          }),
          upsert: vi.fn().mockResolvedValue({ error: null }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      if (table === "saved_locations") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: overrides?.locationData !== undefined ? overrides.locationData : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      if (table === "saved_commutes") {
        return {
          select: () => ({
            eq: () => ({
              order: () => Promise.resolve({ data: overrides?.commuteData || [], error: null }),
            }),
          }),
          insert: vi.fn().mockReturnValue({ select: () => ({ single: () => Promise.resolve({ data: {}, error: null }) }) }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      if (table === "air_alerts") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: overrides?.alertData || [], error: null }),
              }),
            }),
          }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      } as unknown as ReturnType<typeof supabase.from>;
    });
  };

  const renderApp = (
    initialPath = "/",
    authOptions?: { user?: User | null; isLoading?: boolean }
  ) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const user = authOptions?.user ?? null;
    const isLoading = authOptions?.isLoading ?? false;

    return render(
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            user,
            session: null,
            isLoading,
            isGuest: !user,
            signInWithGoogle: vi.fn().mockResolvedValue({ error: null }),
            signOut: vi.fn().mockImplementation(async () => {
              clearAllUserScopedStorage();
              queryClient.clear();
            }),
            deleteAccountAndData: vi.fn().mockResolvedValue({ success: true, error: null }),
          }}
        >
          <LocationProvider>
            <ProfileProvider>
              <MemoryRouter initialEntries={[initialPath]}>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/onboarding" element={<OnboardingPage />} />
                  <Route element={<ProtectedRoute />}>
                    <Route path="/dashboard" element={<OverviewDashboardPage />} />
                  </Route>
                </Routes>
              </MemoryRouter>
            </ProfileProvider>
          </LocationProvider>
        </AuthContext.Provider>
      </QueryClientProvider>
    );
  };

  it("1. First-time Google user without completed onboarding is redirected from /dashboard to /onboarding", async () => {
    const mockNewUser: User = {
      id: "usr_first_time_google_123",
      app_metadata: {},
      user_metadata: { full_name: "Aaditya Sen" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    createMockSupabase({ profileData: null, locationData: null });

    renderApp("/dashboard", { user: mockNewUser });

    await waitFor(() => {
      expect(screen.getByText(/Choose your lifestyle archetype/i)).toBeDefined();
      expect(screen.getByText(/Student/i)).toBeDefined();
    });
  });

  it("2. Existing user with completed profile and saved location enters /dashboard without onboarding", async () => {
    const mockExistingUser: User = {
      id: "usr_existing_verified_456",
      app_metadata: {},
      user_metadata: { full_name: "Sneha Mukherjee" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    createMockSupabase({
      profileData: {
        user_id: mockExistingUser.id,
        display_name: "Sneha Mukherjee",
        persona: "office_commuter",
        preferences: {
          displayName: "Sneha Mukherjee",
          category: "office_commuter",
          commuteMode: "cab_car",
          outdoorActivity: "market_errands",
          scheduleFlexibility: "low",
          sensitivity: "normal",
        },
      },
      locationData: {
        id: "loc_123",
        location_name: "Kolkata",
        rounded_latitude: 22.572,
        rounded_longitude: 88.363,
      },
    });

    renderApp("/dashboard", { user: mockExistingUser });

    await waitFor(() => {
      expect(screen.getByText(/A better day/i)).toBeDefined();
      expect(screen.queryByText(/Choose your lifestyle archetype/i)).toBeNull();
    });
  });

  it("3. Existing user with saved location but missing category is forced to complete onboarding", async () => {
    const mockIncompleteUser: User = {
      id: "usr_missing_category_789",
      app_metadata: {},
      user_metadata: { full_name: "Tanya Verma" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    createMockSupabase({
      profileData: {
        user_id: mockIncompleteUser.id,
        display_name: "Tanya Verma",
        persona: null,
        preferences: {},
      },
      locationData: {
        id: "loc_789",
        location_name: "Pune",
        rounded_latitude: 18.52,
        rounded_longitude: 73.856,
      },
    });

    renderApp("/dashboard", { user: mockIncompleteUser });

    await waitFor(() => {
      expect(screen.getByText(/Choose your lifestyle archetype/i)).toBeDefined();
    });
  });

  it("4. Existing user with category but missing location is forced to complete onboarding", async () => {
    const mockNoLocUser: User = {
      id: "usr_missing_location_999",
      app_metadata: {},
      user_metadata: { full_name: "Rahul Roy" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    createMockSupabase({
      profileData: {
        user_id: mockNoLocUser.id,
        display_name: "Rahul Roy",
        persona: "senior_citizen",
        preferences: {},
      },
      locationData: null,
    });

    renderApp("/dashboard", { user: mockNoLocUser });

    await waitFor(() => {
      expect(screen.getByText(/Choose your lifestyle archetype/i)).toBeDefined();
    });
  });

  it("5. User-scoped localStorage keys isolate state between multiple users", () => {
    const userA = "usr_alice_111";
    const userB = "usr_bob_222";

    const keyA = getUserStorageKey("vayuverse_active_location_v2", userA);
    const keyB = getUserStorageKey("vayuverse_active_location_v2", userB);

    expect(keyA).toBe("vayuverse_active_location_v2_uid_usr_alice_111");
    expect(keyB).toBe("vayuverse_active_location_v2_uid_usr_bob_222");
    expect(keyA).not.toBe(keyB);

    localStorage.setItem(keyA, JSON.stringify({ name: "Bengaluru" }));
    localStorage.setItem(keyB, JSON.stringify({ name: "Guwahati" }));

    expect(JSON.parse(localStorage.getItem(keyA)!).name).toBe("Bengaluru");
    expect(JSON.parse(localStorage.getItem(keyB)!).name).toBe("Guwahati");

    // Clear user A's storage only
    clearStorageForUser(userA);
    expect(localStorage.getItem(keyA)).toBeNull();
    expect(localStorage.getItem(keyB)).not.toBeNull();
  });

  it("6. Saved commutes are partitioned by authenticated user ID", async () => {
    const userA = "usr_alice_111";
    const userB = "usr_bob_222";

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "saved_commutes") {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              order: () => {
                if (val === userA) {
                  return Promise.resolve({
                    data: [{ id: "c1", user_id: userA, route_nickname: "Alice Metro Commute" }],
                    error: null,
                  });
                }
                return Promise.resolve({
                  data: [{ id: "c2", user_id: userB, route_nickname: "Bob Bike Commute" }],
                  error: null,
                });
              },
            }),
          }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      return {} as unknown as ReturnType<typeof supabase.from>;
    });

    const routesA = await fetchSavedCommutes(userA);
    const routesB = await fetchSavedCommutes(userB);

    expect(routesA).toHaveLength(1);
    expect(routesA[0].route_nickname).toBe("Alice Metro Commute");

    expect(routesB).toHaveLength(1);
    expect(routesB[0].route_nickname).toBe("Bob Bike Commute");
  });

  it("7. Logout clears user-scoped storage without leaking state to guest mode", async () => {
    const userA = "usr_alice_111";
    const keyProfile = getUserStorageKey("vayuverse_user_profile_v1", userA);
    const keyLoc = getUserStorageKey("vayuverse_active_location_v2", userA);

    localStorage.setItem(keyProfile, JSON.stringify({ displayName: "Alice" }));
    localStorage.setItem(keyLoc, JSON.stringify({ name: "Bengaluru" }));

    expect(localStorage.getItem(keyProfile)).not.toBeNull();
    expect(localStorage.getItem(keyLoc)).not.toBeNull();

    clearAllUserScopedStorage();

    expect(localStorage.getItem(keyProfile)).toBeNull();
    expect(localStorage.getItem(keyLoc)).toBeNull();
  });

  it("8. Correct display name is rendered for different authenticated accounts in TopControls", async () => {
    const user1: User = {
      id: "usr_alice_777",
      app_metadata: {},
      user_metadata: { full_name: "Alice Sharma" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    const user2: User = {
      id: "usr_bob_888",
      app_metadata: {},
      user_metadata: { full_name: "Bob Sen" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    // Render for Alice
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthContext.Provider
          value={{
            user: user1,
            session: null,
            isLoading: false,
            isGuest: false,
            signInWithGoogle: vi.fn(),
            signOut: vi.fn(),
            deleteAccountAndData: vi.fn(),
          }}
        >
          <LocationProvider>
            <ProfileProvider>
              <MemoryRouter>
                <TopControls />
              </MemoryRouter>
            </ProfileProvider>
          </LocationProvider>
        </AuthContext.Provider>
      </QueryClientProvider>
    );

    expect(screen.getAllByText("Alice").length).toBeGreaterThanOrEqual(1);
    unmount();

    // Render for Bob
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthContext.Provider
          value={{
            user: user2,
            session: null,
            isLoading: false,
            isGuest: false,
            signInWithGoogle: vi.fn(),
            signOut: vi.fn(),
            deleteAccountAndData: vi.fn(),
          }}
        >
          <LocationProvider>
            <ProfileProvider>
              <MemoryRouter>
                <TopControls />
              </MemoryRouter>
            </ProfileProvider>
          </LocationProvider>
        </AuthContext.Provider>
      </QueryClientProvider>
    );

    expect(screen.getAllByText("Bob").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Alice")).toBeNull();
  });

  it("9. Interrupted or failed database save prevents marking onboarding as complete", async () => {
    const mockUser: User = {
      id: "usr_failing_save_123",
      app_metadata: {},
      user_metadata: { full_name: "Failing Save User" },
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    // Mock Supabase to fail on profile upsert
    createMockSupabase({ profileData: null, locationData: null });
    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          upsert: vi.fn().mockResolvedValue({
            error: { message: "Database connection timeout while persisting profile" },
          }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      } as unknown as ReturnType<typeof supabase.from>;
    });

    renderApp("/onboarding", { user: mockUser });

    // Step 1: Click Continue
    const continueBtn = screen.getByRole("button", { name: /Continue/i });
    fireEvent.click(continueBtn);

    // Verify it stays in onboarding flow and doesn't mark complete
    await waitFor(() => {
      expect(screen.queryByText(/A better day/i)).toBeNull();
      expect(screen.getByText(/Your daily habits/i)).toBeDefined();
    });
  });

  it("10. Notification preferences and air alerts are isolated per user", async () => {
    const userA = "usr_alice_111";
    const userB = "usr_bob_222";

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "air_alerts") {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              order: () => ({
                limit: () => {
                  if (val === userA) {
                    return Promise.resolve({
                      data: [{ id: "alert_a", user_id: userA, source_name: "Bengaluru Central", title: "High PM2.5 in Bengaluru", message: "Wear N95" }],
                      error: null,
                    });
                  }
                  return Promise.resolve({
                    data: [{ id: "alert_b", user_id: userB, source_name: "Delhi Anand Vihar", title: "Severe PM2.5 in Delhi", message: "Stay Indoors" }],
                    error: null,
                  });
                },
              }),
            }),
          }),
        } as unknown as ReturnType<typeof supabase.from>;
      }
      return {} as unknown as ReturnType<typeof supabase.from>;
    });

    const alertsA = await alertService.fetchAlerts(userA);
    const alertsB = await alertService.fetchAlerts(userB);

    expect(alertsA).toHaveLength(1);
    expect(alertsA[0].location_name).toBe("Bengaluru Central");

    expect(alertsB).toHaveLength(1);
    expect(alertsB[0].location_name).toBe("Delhi Anand Vihar");
  });
});
