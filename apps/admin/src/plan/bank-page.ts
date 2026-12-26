/** Leaves the admin for the bank's page. On its own, as tests have nowhere to go. */
export function openBankPage(url: string): void {
  window.location.assign(url);
}
