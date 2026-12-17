// The nightly rehearsal's account and space (roadmap step 26): fixed, so the space is found again after a restart and
// left out of what members' counts and limits add up. Nothing imported here: limits and counts read it freely.
export const REHEARSAL_USER = 'u_rehearsal'
export const REHEARSAL_SPACE = 'ws_rehearsal'
export const isRehearsalSpace = (workspaceId: string | null | undefined) => workspaceId === REHEARSAL_SPACE
