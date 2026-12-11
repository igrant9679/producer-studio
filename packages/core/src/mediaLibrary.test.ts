// The media library's helpers (step 9b: which of its clips could be a cutaway).
import { describe, expect, it } from 'vitest'
import { libraryClipsFor } from './mediaLibrary'

describe('library clips for a cutaway (step 9b)', () => {
  it('ranks by the words a clip shares with the search, its title counting twice; none sharing a word, none', () => {
    const clips = [
      { id: 'a', title: 'Rain on Leaves', prompt: 'Macro shot of raindrops falling on green leaves' },
      { id: 'b', title: 'Typing at Work', prompt: 'Close-up of hands typing on a laptop keyboard at a desk' },
      { id: 'c', title: 'Busy City Street', prompt: 'A lively city street: a bus and cyclists' },
      { id: 'd', title: 'City at Dusk', prompt: 'Time-lapse of a city skyline at dusk' },
    ]
    expect(libraryClipsFor('someone typing on a laptop', clips).map((c) => c.id)).toEqual(['b'])
    // "city" is in both titles: the one that also shows "street" first
    expect(libraryClipsFor('a busy city street', clips).map((c) => c.id)).toEqual(['c', 'd'])
    // plurals meet their singular
    expect(libraryClipsFor('two keyboards', clips).map((c) => c.id)).toEqual(['b'])
    // a word in a title counts more than in what a clip shows (the forest walk comes first in the list)
    const walk = { id: 'e', title: 'Forest Walk', prompt: 'A path through the woods, rain falling on the leaves' }
    expect(libraryClipsFor('rain on leaves', [walk, ...clips]).map((c) => c.id)).toEqual(['a', 'e'])
    expect(libraryClipsFor('a harbour at dawn', clips)).toEqual([])
    expect(libraryClipsFor('the and of', clips)).toEqual([])
  })
})
