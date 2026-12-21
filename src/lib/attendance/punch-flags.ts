// Plain words for the flags on a phone punch (safe to use in client components).
export const PUNCH_FLAG_TEXT: Record<string, string> = {
  CLOCK_CHANGED: "Phone clock was changed",
  IMPOSSIBLE_TRAVEL: "Too far from their other punch",
  SAME_SPOT: "Exact same spot as another day",
  ZERO_ACCURACY: "GPS accuracy reported as 0 m",
  MOCK_LOCATION: "Phone reported a faked location",
  OUTSIDE_GEOFENCE: "Outside the allowed locations",
  LATE_SYNC: "Saved offline, sent later",
};
