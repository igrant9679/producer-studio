// Producer's own spaces: the nightly rehearsal's (step 26), the demo videos' (step 38) and the AI scoring's (step 44).
// They belong to no member, so members' limits don't count for them (each has its own limit in dollars) and what they
// do is left out of what Live site counts. Nothing imported but their ids: limits and counts read it freely.
import { REHEARSAL_SPACE } from '../rehearsal/ids'
import { DEMO_SPACE } from '../demos/ids'
import { SCORE_SPACE } from '../scoring/ids'

export const HOUSE_SPACES: string[] = [REHEARSAL_SPACE, DEMO_SPACE, SCORE_SPACE]
export const isHouseSpace = (workspaceId: string | null | undefined) => !!workspaceId && HOUSE_SPACES.includes(workspaceId)
