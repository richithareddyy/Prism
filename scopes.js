// The two permissions Zoom needs before it will tell the server a stream has
// started or stopped. They are optional boxes on the consent screen, unticked by
// default, and without them everything else still works: the start request
// succeeds and the event simply never comes.

export const EVENT_SCOPES = ["rtms:read:rtms_started", "rtms:read:rtms_stopped"];

export function missingEventScopes(granted) {
  const have = new Set(String(granted ?? "").split(/\s+/));
  return EVENT_SCOPES.filter((scope) => !have.has(scope));
}

export function warnIfEventsWontArrive(granted, warn = console.warn) {
  const missing = missingEventScopes(granted);
  if (!missing.length) return;
  warn(`\nWARNING: not granted: ${missing.join(", ")}`);
  warn("   Zoom will accept a start request but won't send the event for it.");
  warn("   Refreshing can't add a permission. Add the app again from the Marketplace");
  warn("   and tick RTMS Started and RTMS Stopped on the consent screen.");
}
