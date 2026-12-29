// What a script writer calls an everyday thing, and what the illustration sets call it. Iconify searches the names of
// the pictures and nothing else, and these sets name them as the emoji standard does: there is a globe, a mobile phone
// and a bullseye, but nothing for "earth", "smartphone" or "target" (a labelled circle stood in), and some words found
// the wrong thing (a seal for "sea", a screwdriver for "river"). Every name on the right is a picture in both Fluent
// sets and Noto, checked against Iconify's own lists on 28 Dec 2026.

const CALLED: Record<string, string> = {
  // the sky and the weather
  'globe showing americas': 'earth, world, planet earth, globe',
  'ringed planet': 'planet, saturn, solar system, orbit',
  'milky way': 'space, galaxy, universe, outer space',
  'night with stars': 'night, night sky',
  'crescent moon': 'moon',
  'flying saucer': 'ufo, spaceship',
  sun: 'sunlight, sunshine, daylight, day, summer',
  sunrise: 'morning, dawn',
  'cloud with lightning and rain': 'storm, thunderstorm',
  'cloud with lightning': 'thunder',
  'cloud with rain': 'rain, weather',
  snowflake: 'winter, snow',
  'wind face': 'wind',
  // land and water
  'water wave': 'sea, ocean, wave, river, lake, water',
  droplet: 'water drop, drop of water',
  'evergreen tree': 'forest, woods, jungle',
  'deciduous tree': 'tree',
  'potted plant': 'plant, houseplant',
  'leaf fluttering in wind': 'leaf, nature',
  'fallen leaf': 'autumn',
  seedling: 'seed, sprout, growth, garden, crop',
  tractor: 'farm, farming, agriculture',
  motorway: 'road, highway, street, route',
  'beach with umbrella': 'beach, holiday, vacation',
  // places
  house: 'home',
  houses: 'neighborhood, neighbourhood, village, town, community, housing',
  cityscape: 'city, skyline',
  'office building': 'office, building, company, business, headquarters, skyscraper',
  'convenience store': 'store, shop, small business',
  airplane: 'plane, airport, flight, travel, jet',
  metro: 'subway, underground',
  automobile: 'car, vehicle',
  'delivery truck': 'delivery, truck, shipping, shipment, van',
  sailboat: 'boat',
  // people
  'health worker': 'doctor, nurse, medic',
  'office worker': 'manager, boss, employee, businessperson, professional, banker, accountant',
  technologist: 'developer, programmer, coder, engineer, it worker',
  'construction worker': 'builder',
  'bust in silhouette': 'customer, client, user, person, member, patient, volunteer, donor, applicant',
  'busts in silhouette': 'people, team, group, crowd, customers, clients, users, members, audience, volunteers, staff, colleagues, meeting',
  'police officer': 'police',
  // computers and messages
  'mobile phone': 'phone, smartphone, cell phone, cellphone, mobile, app, mobile app',
  'desktop computer': 'computer, screen, monitor, pc',
  television: 'tv',
  laptop: 'software, code, programming',
  'globe with meridians': 'internet, website, web, online, browser, network',
  wireless: 'wifi, wi-fi',
  'file cabinet': 'database, data, records, archive',
  gear: 'settings, process, system, automation, machine',
  locked: 'lock, padlock, password, security, privacy',
  shield: 'protection, safety, insurance',
  'e-mail': 'email, mail',
  'speech balloon': 'chat, message, conversation, comment, talk, discussion, feedback',
  loudspeaker: 'announcement, marketing, advertising, promotion',
  'magnifying glass tilted left': 'search, magnifying glass, research, find, investigation',
  // money
  'money bag': 'money, cash, savings, funds, funding, budget, profit, wealth, grant, donation',
  'credit card': 'payment, card, debit card',
  purse: 'wallet',
  receipt: 'invoice, bill, tax, taxes',
  coin: 'cent, penny',
  bank: 'banking, credit union, finance',
  'chart increasing': 'graph, chart, line chart, success rate, progress, increase, sales, analytics, statistics',
  'chart decreasing': 'decrease, decline, loss',
  // work and school
  'light bulb': 'idea, lightbulb, bulb, inspiration, innovation, solution',
  'high voltage': 'electricity, energy, power, lightning, lightning bolt',
  'page facing up': 'document, paper, page, report, article, form',
  scroll: 'contract, certificate, agreement, law, policy',
  'file folder': 'folder, file',
  memo: 'note, notes, homework, exam, application',
  clipboard: 'checklist, to-do list, survey, plan',
  books: 'library, learning, study, knowledge',
  'open book': 'book, reading, story',
  'graduation cap': 'education, graduation, degree, university, college, scholarship',
  bullseye: 'target, goal, aim, focus, objective',
  trophy: 'award, prize, winner, win, success, achievement',
  handshake: 'partnership, partner, deal, trust, cooperation',
  'balance scale': 'justice, scale, scales, balance, fairness',
  'ballot box with ballot': 'vote, voting, election, ballot',
  'puzzle piece': 'puzzle, jigsaw',
  'artist palette': 'art, design, palette, creativity',
  'hammer and wrench': 'tools, tool, repair, maintenance',
  calendar: 'schedule, date, appointment, deadline',
  'alarm clock': 'clock, time',
  stopwatch: 'timer, speed',
  // signs
  'check mark button': 'check, checkmark, tick, approval, approved, yes, done',
  'cross mark': 'cross, mistake, error, failure, no, wrong',
  warning: 'danger, risk, alert, caution',
  'red question mark': 'question, question mark',
  'red heart': 'heart, love, charity, kindness',
  // things
  'hot beverage': 'coffee, tea, cup of coffee, cup of tea, coffee cup',
  'glass of milk': 'milk',
  'fork and knife with plate': 'meal, food, lunch, dinner, breakfast, restaurant',
  'red apple': 'apple, fruit',
  'leafy green': 'vegetable, vegetables',
  'couch and lamp': 'sofa, couch, living room',
  package: 'box, parcel',
  'wrapped gift': 'gift, present',
  pill: 'medicine, medication, drug',
  microbe: 'virus, germ, bacteria',
  thermometer: 'temperature',
  'framed picture': 'picture, photo, photograph, painting',
  'movie camera': 'film, movie, video',
  'person lifting weights': 'exercise, gym, workout, fitness',
  'person running': 'running, runner',
  'person walking': 'walking',
  'person swimming': 'swimming, swimmer',
  'person in bed': 'sleep, sleeping',
  'thought balloon': 'dream, thought, thinking',
  brain: 'mind, memory, intelligence',
}

const NAMES = new Map(Object.entries(CALLED).flatMap(([icon, words]) => words.split(',').map((w) => [w.trim(), icon] as const)))

/** Every picture named above, and what it is called. */
export const CALLED_AS: ReadonlyMap<string, string> = NAMES

/** One of a thing, from a plural: "planets" → "planet", "batteries" → "battery". Undefined when it isn't one. */
function one(word: string): string | undefined {
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`
  if (/(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2)
  return /[^s]s$/.test(word) && word.length > 3 ? word.slice(0, -1) : undefined
}

/** What to ask the picture sets for, best first: the set's own name for it, else the word itself, then one of them. */
export function iconWords(word: string): string[] {
  const single = one(word)
  const known = NAMES.get(word) ?? (single ? NAMES.get(single) : undefined)
  return known ? [known] : [word, ...(single ? [single] : [])]
}
