// Small helpers for the design agent (step 7B4): does a message ask for a house layout, and does it
// state a lot size. These are facts read from the user's words. No design decision is made here.

const AR_DIGITS = '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'
export function latinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669]/g, (d) => String(AR_DIGITS.indexOf(d)))
}

const LAYOUT_WORDS =
  /villa|vila|floor ?plan|layout|rooms?|generate|design|bedroom|floors|storey|stories|\u0641\u064a\u0644\u0627|\u0645\u062e\u0637\u0637|\u063a\u0631\u0641|\u062a\u0635\u0645\u064a\u0645|\u0635\u0645\u0645/i

/** Does this message ask for a house layout? Plain questions stay on the normal chat path. */
export function looksLikeLayoutRequest(text: string): boolean {
  return LAYOUT_WORDS.test(text)
}

/** "20x20", "20 x 15", "20*30 m" in the text, as metres. Null when absent. */
export function lotFromText(text: string): { width: number; depth: number } | null {
  const m = latinDigits(text).match(/(\d+(?:\.\d+)?)\s*(?:x|\u00d7|\*|by)\s*(\d+(?:\.\d+)?)/i)
  if (!m) return null
  const width = Number(m[1])
  const depth = Number(m[2])
  return width >= 8 && depth >= 8 && width <= 90 && depth <= 90 ? { width, depth } : null
}

const NUM_WORD = 'one|two|three|four|five|six|seven|eight'
/** Does the request say how many bedrooms? ("4 bedrooms", "three bed", Arabic "4 \u063a\u0631\u0641 \u0646\u0648\u0645"). */
export function statedBedrooms(text: string): boolean {
  const t = latinDigits(text)
  return (
    new RegExp(`(\\d+|${NUM_WORD})\\s*(?:-|\\s)?\\s*(?:bed ?rooms?|beds?|br\\b)`, 'i').test(t) ||
    /(\d+)\s*(?:\u063a\u0631\u0641|\u063a\u0631\u0641\u0629)/.test(t) ||
    /(?:\u063a\u0631\u0641|\u063a\u0631\u0641\u0629)\s*(?:\u0646\u0648\u0645\s*)?(\d+)/.test(t)
  )
}

// Facts the code reads from the request and the user's answers, so a weak model does not have to
// parse free text (and cannot lose a fact and ask for it again). Counts near keywords, features
// with a small fixed list and negation ("لا خادم أو سائق", "no pool").

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  'واحد': 1, 'واحده': 1, 'واحدة': 1, 'اثنين': 2, 'اتنين': 2, 'اثنان': 2,
  'ثلاثه': 3, 'ثلاثة': 3, 'ثلاث': 3, 'اربعه': 4, 'أربعة': 4, 'اربعة': 4,
  'خمسه': 5, 'خمسة': 5, 'سته': 6, 'ستة': 6, 'سبعه': 7, 'سبعة': 7, 'ثمانيه': 8, 'ثمانية': 8,
}

const NUM_TOKEN = '\\d+|one|two|three|four|five|six|seven|eight|واحد|واحده|واحدة|اثنين|اتنين|اثنان|ثلاثه|ثلاثة|اربعه|أربعة|اربعة|خمسه|خمسة|سته|ستة|سبعه|سبعة|ثمانيه|ثمانية'

function numOf(token: string): number | null {
  const t = latinDigits(token.trim().toLowerCase())
  if (/^\d+$/.test(t)) return Number(t)
  return WORD_NUM[t] ?? null
}

/** A count said near a keyword: "3 bedrooms", "غرف نوم 4", "2 حمام", "حمامين". Returns null when absent. */
function countNear(text: string, ...keywordGroups: string[][]): number | null {
  const t = latinDigits(text)
  for (const group of keywordGroups) {
    for (const kw of group) {
      const before = new RegExp(`(${NUM_TOKEN})\\s*(?:-|\\s)?${kw}`, 'iu')
      const after = new RegExp(`${kw}\\s*(?:-|\\s)?(${NUM_TOKEN})`, 'iu')
      const m = t.match(before) ?? t.match(after)
      if (m) {
        const n = numOf(m[1] ?? '')
        if (n !== null && n >= 1 && n <= 12) return n
      }
    }
  }
  return null
}

/** Bedrooms / bathrooms stated in the request or in any answer. Null when never stated.
 * The texts arrive request-first; the LAST text wins, because the newest answer is the user's final word. */
export function countFacts(texts: string[]): { bedrooms: number | null; bathrooms: number | null } {
  let bedrooms: number | null = null
  let bathrooms: number | null = null
  for (const text of [...texts].reverse()) {
    bedrooms ??= countNear(
      text,
      ['bed ?rooms?', 'beds?', 'bedrooms'],
      ['غرف(?:ة)?\\s*نوم', 'غرف(?:ة)?', 'نوم'],
    )
    bathrooms ??= countNear(
      text,
      ['bath ?rooms?', 'baths?', 'toilets?', 'wc'],
      ['حمامات', 'حمام', 'دورات\\s*مياه', 'دورة\\s*مياه', 'مغاسل'],
    )
  }
  return { bedrooms, bathrooms }
}

// Fixed feature list: canonical English label + keywords (Arabic and English).
const FEATURES: { label: string; keywords: RegExp }[] = [
  { label: 'majlis (guest room)', keywords: /مجلس|majlis|majlis|ضيوف/giu },
  { label: 'maid room', keywords: /خادم|خدام|maid/giu },
  { label: 'driver room', keywords: /سائق|سواق|driver/giu },
  { label: 'pool', keywords: /مسبح|pool|swimming/giu },
  { label: 'laundry room', keywords: /غسيل|laundry/giu },
  { label: 'elevator', keywords: /مصعد|elevator|lift/giu },
  { label: 'office', keywords: /مكتب|office/giu },
  { label: 'gym', keywords: /جيم|رياضة|رياضه|gym/giu },
  { label: 'storage', keywords: /مخزن|تخزين|storage/giu },
]

const PREP_BEFORE = /(?:من|عن|إلى|الى|بجانب|قرب|near|next to)\s*(?:ال)?$/iu

// Whole words only: "لا" inside "فيلا" is not a negation.
const NEG_WORD = /(?<![ء-ي])(?:لا|لأ|بدون|من غير|مش عايز|مش عاوز|مش عايزة|ما ابي|ما أبي)(?![ء-ي])|\bno\b|\bwithout\b/iu
const POS_WORD = /(?<![ء-ي])(?:أريد|اريد|عايز|عاوز|عايزة|ابي|أبي|ابغى|أبغى|أبغا|مع)(?![ء-ي])|\bwant\b|\bwith\b|\bneed\b/iu

/** Is the keyword occurrence refused? A negation in the ~30 chars before it, with no positive-intent
 * word after that negation: "لا خادم أو سائق" refuses both, "أريد مجلس و سائق" refuses none. */
function refusedAt(text: string, index: number): boolean {
  const window = text.slice(Math.max(0, index - 30), index)
  const neg = [...window.matchAll(new RegExp(NEG_WORD.source, 'giu'))].pop()
  if (!neg) return false
  const afterNeg = window.slice((neg.index ?? 0) + neg[0].length)
  return !POS_WORD.test(afterNeg)
}

/** Features the user asked for or refused, across the request and the answers. */
export function featureFacts(texts: string[]): { wanted: string[]; refused: string[] } {
  const wanted = new Set<string>()
  const refused = new Set<string>()
  for (const text of texts) {
    const t = latinDigits(text)
    for (const f of FEATURES) {
      f.keywords.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = f.keywords.exec(t)) !== null) {
        // A location mention ("قريب من المجلس", "next to the pool") is not a wish: skip it.
        if (PREP_BEFORE.test(t.slice(Math.max(0, m.index - 12), m.index))) continue
        if (refusedAt(t, m.index)) refused.add(f.label)
        else wanted.add(f.label)
      }
    }
  }
  // A clear refusal wins over an earlier mention (the latest word is the user's decision).
  for (const r of refused) wanted.delete(r)
  return { wanted: [...wanted], refused: [...refused] }
}

/** One line of facts for the prompt, or '' when nothing is known yet. */
export function factsLine(message: string, qa: { a: string }[]): string {
  const texts = [message, ...qa.map((x) => x.a)]
  const counts = countFacts(texts)
  const feats = featureFacts(texts)
  const parts: string[] = []
  if (counts.bedrooms !== null) parts.push(`bedrooms ${counts.bedrooms}`)
  if (counts.bathrooms !== null) parts.push(`bathrooms ${counts.bathrooms}`)
  if (feats.wanted.length) parts.push(`wants: ${feats.wanted.join(', ')}`)
  if (feats.refused.length) parts.push(`does NOT want: ${feats.refused.join(', ')}`)
  return parts.length ? parts.join('; ') : ''
}
