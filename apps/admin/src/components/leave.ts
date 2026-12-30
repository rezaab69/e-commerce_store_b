/** Leaves the admin, for the bank's page or an app's. On its own, as tests have nowhere to go. */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
