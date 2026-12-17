// Pictures to post (roadmap step 24): a quote card or a carousel from a line or a frame of an export, in the brand's
// colours and fonts and in each network's size.
//
// The words are the video's own. A quote is a line as it was said (the person may shorten it, and words the video
// never says are pointed out); a carousel's slides each quote a line, under a short heading. The pictures are drawn by
// fixed code on the server (apps/server/src/render/postPictures.ts), each painted twice: the picture, then its words
// alone, white on black. Shrunk to the width a post has in a phone's feed, those two are what the check measures: real
// pixels at the real size.
import { inkRows, wordsContrast } from "./thumbnails";
import { numbersNotSaid } from "./postWords";
import { estimateCost } from "./usage";
import type { ThumbFrame } from "./thumbnails";

export type PictureKind = "quote" | "carousel";
export const PICTURE_KIND_NAMES: Record<PictureKind, string> = {
  quote: "Quote card",
  carousel: "Carousel",
};

/** The sizes a picture is drawn in, and where each is posted. */
export type PictureSize = "portrait" | "square" | "landscape" | "story";
export const PICTURE_SIZE_LIST: PictureSize[] = [
  "portrait",
  "square",
  "landscape",
  "story",
];
export const PICTURE_SIZES: Record<
  PictureSize,
  { width: number; height: number; name: string; where: string }
> = {
  portrait: {
    width: 1080,
    height: 1350,
    name: "Portrait 4:5",
    where: "Instagram, Facebook and Threads",
  },
  square: { width: 1080, height: 1080, name: "Square", where: "LinkedIn" },
  landscape: {
    width: 1600,
    height: 900,
    name: "Wide 16:9",
    where: "X and Bluesky",
  },
  story: {
    width: 1080,
    height: 1920,
    name: "Story 9:16",
    where: "Stories and Pinterest",
  },
};
/** The sizes each kind is made in. A carousel is swiped in a feed: X and Bluesky show four pictures at most, as a grid. */
export const KIND_SIZES: Record<PictureKind, PictureSize[]> = {
  quote: ["portrait", "square", "landscape", "story"],
  carousel: ["portrait", "square"],
};

/** How wide a post is in a phone's feed (CSS pixels): what the check shrinks a picture to. */
export const FEED_WIDTH = 360;
/**
 * The check's bars at feed width: each line of words at least `minLine` pixels tall (about 9 pt, the small print of a
 * phone's own apps); the words against what is right behind them at least `minContrast`:1 (WCAG 2 AA for ordinary
 * text), or `largeContrast`:1 for a line at least `largeLine` tall (large text, as WCAG counts it); nothing within `edge` of the sides, which a grid or a rounded corner cuts.
 */
export const PICTURE_CHECK = {
  minLine: 9,
  minContrast: 4.5,
  largeLine: 18,
  largeContrast: 3,
  edge: 0.035,
};
/** A story's top and bottom, where Instagram puts the name and the reply box. */
export const STORY_SAFE = { top: 0.13, bottom: 0.17 };

/** A quote: at least a few words, short enough to read at a glance. */
export const QUOTE = { minWords: 4, maxChars: 220 };
/** A slide's heading, and the cover's. */
export const HEADING = { maxWords: 8, maxChars: 56 };
/** A carousel: a cover, two to six points, and an end slide. */
export const CAROUSEL = { minPoints: 2, maxPoints: 6 };
/** Sets kept on an export; making one more drops the oldest that wasn't sent. */
export const PICTURE_SETS_MAX = 12;
/** Lines suggested as quotes. */
export const QUOTES_OFFERED = 6;

export interface PictureLine {
  /** Seconds into the export. */
  at: number;
  text: string;
}

export interface CarouselPoint {
  heading: string;
  quote: string;
  /** Where the quote is said. */
  at: number;
}

export interface CarouselPlan {
  cover: string;
  points: CarouselPoint[];
  /** The last slide's words (“Watch the whole video”, or the person's). */
  end: string;
}

/** What a set is made from: the words, and a frame of the video behind (or the brand's colour). */
export type PictureSpec =
  | {
      kind: "quote";
      quote: string;
      at: number;
      by: string;
      frameAt: number | null;
      sizes: PictureSize[];
    }
  | {
      kind: "carousel";
      plan: CarouselPlan;
      by: string;
      frameAt: number | null;
      sizes: PictureSize[];
    };

export type PictureProblemKind = "empty" | "small" | "contrast" | "edge";
export interface PictureCheck {
  /** Width it was measured at. */
  feedWidth: number;
  lines: number[];
  contrast: number | null;
  problems: Array<{ kind: PictureProblemKind; text: string }>;
}

export interface DrawnSize {
  size: PictureSize;
  /** One per slide (a quote card has one). */
  slides: Array<{ bytes: number; check: PictureCheck }>;
}

export interface PictureSet {
  id: string;
  spec: PictureSpec;
  sizes: DrawnSize[];
  /** What is wrong with the words, if anything (said; drawn anyway). */
  wordProblems: string[];
  /** The words posted with the pictures (Send to Publisher). */
  caption: string;
  madeAt: number;
  /** The post it became in Publisher. */
  sent?: { postId: string; url: string; at: number; existing?: boolean; leftOut?: Array<{ network: string; why: string }> };
  /** The space's AI's look at these pictures (step 27), asked for by the person, priced first. */
  look?: PictureLook;
}

/** What the AI saw on a set's pictures: each thing on its picture (1 = the first), and whether it is plainly wrong. */
export interface PictureLook {
  at: number;
  /** The size it looked at. */
  size: PictureSize;
  seen: Array<{ picture: number; what: string; sure: boolean }>;
  /** How many of the space's rules the AI was given. */
  rules?: number;
}

/** The pictures go to the AI no longer than this on their long side. */
export const PICTURE_LOOK_SIDE = 768;

/** Roughly how many tokens the AI's look at a set of `pictures` takes. */
export function pictureLookTokens(pictures: number): { input: number; output: number } {
  const each = Math.ceil((PICTURE_LOOK_SIDE * PICTURE_LOOK_SIDE * 0.8) / 750) + 40;
  return { input: 900 + pictures * (each + 80), output: 900 };
}

/** Roughly what the AI's look at a set costs in US dollars (0: no price known, or the person's own plan). */
export function pictureLookPrice(provider: string, model: string | undefined, pictures: number): number {
  if (!model) return 0;
  const t = pictureLookTokens(pictures);
  return estimateCost(provider, model, t.input, t.output);
}

/** What is kept on an export: the lines and frames to make pictures from, what the AI suggested, and the sets made. */
export interface PostPictures {
  /** Every line said (to pick any as a quote). */
  lines: PictureLine[];
  frames: ThumbFrame[];
  /** Lines suggested as quotes, best first. */
  quotes: PictureLine[];
  /** A carousel suggested from the video, or none (too little said, or no AI). */
  plan: CarouselPlan | null;
  suggestedBy: "ai" | "code";
  sets: PictureSet[];
  note?: string;
  /** How many of the space's rules the AI was given. */
  rules?: number;
  /** When the lines and suggestions were made (the frames' storage folder is under it). */
  madeAt: number;
}

// ---------- the words ----------

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/** A quote as it is shown: single spaces, no quotation marks around it. */
export function cleanQuote(s: string): string {
  return tidy(s)
    .replace(/^[“”"'‘’«»]+|[“”"'‘’«»]+$/g, "")
    .trim();
}

/** A heading as it is shown: single spaces, no ending full stop or hashtags. */
export function cleanHeading(s: string): string {
  return tidy(s.replace(/(^|\s)#(?=\S)/g, "$1")).replace(/[.;,:]+$/, "");
}

const wordList = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Words of `text` the video never says (a quote may be shortened, not added to). */
export function wordsNotSaid(text: string, said: string): string[] {
  const known = new Set(wordList(said));
  const out: string[] = [];
  for (const w of wordList(text))
    if (!known.has(w) && !/^\d/.test(w) && !out.includes(w)) out.push(w);
  return out;
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** What is wrong with a quote: too short or long, words or numbers the video doesn't say. */
export function quoteProblems(quote: string, said: string): string[] {
  const out: string[] = [];
  const q = cleanQuote(quote);
  if (wordCount(q) < QUOTE.minWords)
    out.push(`A quote needs at least ${QUOTE.minWords} words.`);
  if (q.length > QUOTE.maxChars)
    out.push(
      `Shorten the quote to ${QUOTE.maxChars} characters or fewer (it is ${q.length}), so it reads at a glance.`,
    );
  const added = wordsNotSaid(q, said);
  if (added.length)
    out.push(
      `${added.length === 1 ? "This word isn’t" : "These words aren’t"} said in the video: ${added.slice(0, 5).join(", ")}. A quote should be your own words.`,
    );
  for (const n of numbersNotSaid(q, said))
    out.push(`${n} isn’t said in the video. Check it before posting.`);
  return out;
}

/** What is wrong with a heading: too long, numbers the video doesn't say. */
export function headingProblems(
  heading: string,
  said: string,
  what = "A heading",
): string[] {
  const out: string[] = [];
  const h = cleanHeading(heading);
  if (!h) out.push(`${what} is empty.`);
  else if (wordCount(h) > HEADING.maxWords || h.length > HEADING.maxChars)
    out.push(`${what} is long: keep it to ${HEADING.maxWords} words.`);
  for (const n of numbersNotSaid(h, said))
    out.push(`${n} isn’t said in the video. Check it before posting.`);
  return out;
}

/** What is wrong with a set's words, said once each. */
export function specProblems(spec: PictureSpec, said: string): string[] {
  if (spec.kind === "quote") return quoteProblems(spec.quote, said);
  const out: string[] = [];
  const p = spec.plan;
  if (p.points.length < CAROUSEL.minPoints)
    out.push(`A carousel needs at least ${CAROUSEL.minPoints} points.`);
  out.push(...headingProblems(p.cover, said, "The cover"));
  p.points.forEach((pt, i) => {
    for (const x of headingProblems(
      pt.heading,
      said,
      `Point ${i + 1}’s heading`,
    ))
      out.push(x);
    for (const x of quoteProblems(pt.quote, said))
      out.push(`Point ${i + 1}: ${x}`);
  });
  return [...new Set(out)];
}

/**
 * Lines that could stand alone as a quote, when there is no AI to pick: whole sentences of eight to forty words, a few
 * spread through the video.
 */
export function quotableLines(
  lines: PictureLine[],
  n = QUOTES_OFFERED,
): PictureLine[] {
  const ok = lines.filter((l) => {
    const c = wordCount(l.text);
    return c >= 8 && c <= 40 && cleanQuote(l.text).length <= QUOTE.maxChars;
  });
  if (ok.length <= n) return ok;
  return Array.from(
    { length: n },
    (_, i) => ok[Math.floor(((i + 0.5) * ok.length) / n)],
  );
}

/**
 * The AI's carousel, from the lines it pointed at: each point's quote is that line as it was said (never the AI's own
 * words), points in the order of the video, at most CAROUSEL.maxPoints, no line twice. Null with too few points.
 */
export function planFromAnswer(
  a: { cover: string; points: Array<{ heading: string; line: number }> },
  lines: PictureLine[],
  end = "Watch the whole video",
): CarouselPlan | null {
  const seen = new Set<number>();
  const points: CarouselPoint[] = [];
  for (const p of a.points) {
    const l = lines[p.line];
    const heading = cleanHeading(p.heading);
    if (!l || seen.has(p.line) || !heading) continue;
    seen.add(p.line);
    points.push({ heading, quote: cleanQuote(l.text), at: l.at });
  }
  points.sort((x, y) => x.at - y.at);
  const cover = cleanHeading(a.cover);
  if (!cover || points.length < CAROUSEL.minPoints) return null;
  return { cover, points: points.slice(0, CAROUSEL.maxPoints), end };
}

/** The words posted with a set: the quote or the cover, then the video's hashtags. */
export function pictureCaption(
  spec: PictureSpec,
  hashtags: string[] = [],
): string {
  const tags = hashtags
    .slice(0, 5)
    .map((t) => `#${t.replace(/^#/, "")}`)
    .join(" ");
  const head =
    spec.kind === "quote"
      ? `“${cleanQuote(spec.quote)}”${spec.by ? ` — ${spec.by}` : ""}`
      : spec.plan.cover;
  return [head, tags].filter(Boolean).join("\n\n");
}

/** How many pictures a set has in each size: a quote card one, a carousel a cover, its points and an end. */
export const slideCount = (spec: PictureSpec) =>
  spec.kind === "quote" ? 1 : spec.plan.points.length + 2;

// ---------- the check of a drawn picture ----------

/** A box of a picture (`ch` bytes a pixel), as its own picture. */
function crop(
  a: ArrayLike<number>,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  ch: number,
): number[] {
  const out: number[] = [];
  for (let y = y0; y <= y1; y++)
    for (let i = (y * w + x0) * ch; i < (y * w + x1 + 1) * ch; i++)
      out.push(a[i]);
  return out;
}

/** The pieces of a line of words: runs of columns with words in them, apart where a gap is wider than a few letters. */
function inkPieces(
  mask: ArrayLike<number>,
  w: number,
  top: number,
  bottom: number,
): Array<[number, number]> {
  const gap = Math.max(4, Math.round(w * 0.05));
  const out: Array<[number, number]> = [];
  let start = -1;
  let last = -1;
  for (let x = 0; x < w; x++) {
    let ink = false;
    for (let y = top; y <= bottom && !ink; y++)
      if (mask[y * w + x] >= 128) ink = true;
    if (!ink) continue;
    if (start < 0) start = x;
    else if (x - last > gap) {
      out.push([start, last]);
      start = x;
    }
    last = x;
  }
  if (start >= 0) out.push([start, last]);
  return out;
}

/**
 * The checks of one drawn picture at feed width (`full` RGB, `words` one byte a pixel, 255 where words are): each line
 * tall enough to read, standing out from what is behind it (each line measured on its own), and clear of the edges (and of a story's top and bottom).
 */
export function checkPicture(
  l: {
    w: number;
    h: number;
    full: ArrayLike<number>;
    words: ArrayLike<number>;
  },
  size: PictureSize,
): PictureCheck {
  const { w, h } = l;
  const problems: PictureCheck["problems"] = [];
  const rows = inkRows(l.words, w, h);
  const lines = rows.map((r) => r.bottom - r.top + 1);
  // each line on its own, and each piece of a line apart (a slide's number in the accent and its words in the ink, a
  // name and a button side by side, are measured apart); the least
  let contrast: number | null = null;
  let faint: { c: number; bar: number } | null = null;
  for (const r of rows) {
    const y0 = Math.max(0, r.top - 2);
    const y1 = Math.min(h - 1, r.bottom + 2);
    for (const [x0, x1] of inkPieces(l.words, w, r.top, r.bottom)) {
      const a = Math.max(0, x0 - 2);
      const b = Math.min(w - 1, x1 + 2);
      const c = wordsContrast(
        crop(l.full, w, a, b, y0, y1, 3),
        crop(l.words, w, a, b, y0, y1, 1),
        b - a + 1,
        y1 - y0 + 1,
      );
      if (c === null) continue;
      if (contrast === null || c < contrast) contrast = c;
      const bar =
        r.bottom - r.top + 1 >= PICTURE_CHECK.largeLine
          ? PICTURE_CHECK.largeContrast
          : PICTURE_CHECK.minContrast;
      if (c < bar && (!faint || c < faint.c)) faint = { c, bar };
    }
  }
  if (!rows.length)
    problems.push({
      kind: "empty",
      text: "The words didn’t come out in the picture.",
    });
  else {
    const least = Math.min(...lines);
    if (least < PICTURE_CHECK.minLine)
      problems.push({
        kind: "small",
        text: `Some words are too small to read in a feed: ${least} px tall at ${w} px wide (at least ${PICTURE_CHECK.minLine}). Shorten them.`,
      });
    if (faint)
      problems.push({
        kind: "contrast",
        text: `Some words don’t stand out enough from what is behind them (${faint.c}:1; at least ${faint.bar}:1).`,
      });
  }
  const m = Math.max(1, Math.round(w * PICTURE_CHECK.edge));
  let x0 = w;
  let x1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (l.words[y * w + x] >= 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
  const top = rows.length ? rows[0].top : h;
  const bottom = rows.length ? rows[rows.length - 1].bottom : 0;
  if (
    rows.length &&
    (x0 < m || x1 > w - 1 - m || top < m || bottom > h - 1 - m)
  )
    problems.push({
      kind: "edge",
      text: "The words run to the edge, where a grid or a rounded corner cuts them.",
    });
  else if (
    rows.length &&
    size === "story" &&
    (top < h * STORY_SAFE.top || bottom > h * (1 - STORY_SAFE.bottom))
  )
    problems.push({
      kind: "edge",
      text: "The words sit where a story shows your name or the reply box.",
    });
  return { feedWidth: w, lines, contrast, problems };
}

/** The sets whose every picture passes. */
export const setPasses = (s: Pick<PictureSet, "sizes">) =>
  s.sizes.every((z) => z.slides.every((x) => !x.check.problems.length));

/** The file name of one picture of a set: “Quote 1 - Portrait 4-5.jpg”, “Carousel 2 - Square - 3.jpg”. */
export function pictureFileName(
  set: Pick<PictureSet, "spec">,
  n: number,
  size: PictureSize,
  slide: number,
): string {
  const kind = set.spec.kind === "quote" ? "Quote" : "Carousel";
  const sz = PICTURE_SIZES[size].name.replace(":", "-");
  return set.spec.kind === "quote"
    ? `${kind} ${n} - ${sz}.jpg`
    : `${kind} ${n} - ${sz} - ${slide + 1}.jpg`;
}
