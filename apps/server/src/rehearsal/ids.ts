// The nightly rehearsal's account and space (roadmap step 26): fixed, so the space is found again after a restart and
// left out of what members' counts and limits add up. Nothing imported here: limits and counts read it freely.
export const REHEARSAL_USER = 'u_rehearsal'
export const REHEARSAL_SPACE = 'ws_rehearsal'
export const isRehearsalSpace = (workspaceId: string | null | undefined) => workspaceId === REHEARSAL_SPACE
/**
 * The rehearsal's trial member (step 31e), signed up the way the website signs members up and kept from night to
 * night: its membership's id on the "website", and its address (".invalid": nothing can be sent to it).
 */
export const REHEARSAL_TRIAL_ID = 'nightly-rehearsal-trial'
export const REHEARSAL_TRIAL_EMAIL = 'trial-member@rehearsal.invalid'
