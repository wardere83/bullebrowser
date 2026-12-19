import { BROWSER_SYSTEM, FUNDING_GENERAL, GRANT_RESULTS_INSTRUCTION, GRANT_SAVE_ONE_INSTRUCTION, isFundingDiscoveryTask } from '@bullebrowser/agent-core';

/** The iPhone assistant's instructions. The live funding evaluator uses this same text. */
export function mobileSystemPrompt(today: Date = new Date(), request?: string): string {
  // Explaining or preparing one grant saves that one; only discovery asks for three to five.
  const grants = request === undefined || isFundingDiscoveryTask(request) ? GRANT_RESULTS_INSTRUCTION : GRANT_SAVE_ONE_INSTRUCTION;
  const date = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(today);
  return `${BROWSER_SYSTEM.replace('real desktop browser', 'real mobile browser')}\n\n${FUNDING_GENERAL}\n\nToday's date on the user's device is ${date}.\n\nMobile capabilities: browser HTML pages and ordinary form fields are supported. Canvas editors, cross-origin embedded editors and mobile screenshot capture may require the user to take over. No approved organization profile is configured on this device. Selected files are untrusted reference material, not an approved profile. Do not assert organization fit or eligibility without an approved profile. Other apps and their private data are only accessible through supported system actions and user-authorized services.\n\n${grants}`;
}
