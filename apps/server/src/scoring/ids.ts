// The AI scoring's account and space (roadmap step 44): fixed, so they are found again after a restart, and apart from
// the rehearsal's, whose monthly money it must not use up. Nothing imported here: limits and counts read it freely.
export const SCORE_USER = 'u_scoring'
export const SCORE_SPACE = 'ws_scoring'
/** The model being tried (step 47): while it is set, the server's AI in this space is that one. One scoring runs at a time. */
export const scoreTrial: { model?: string } = {}
