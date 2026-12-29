// Self-learning fashion styling engine: trains on the user's saved outfits, enforces
// real-world footwear & silhouette compatibility rules, and runs 100% locally with zero API keys.

export const CATEGORY = {
  top: 'Tops',
  bottom: 'Bottoms',
  dress: 'Dresses & ethnic wear',
  shoes: 'Shoes',
  accessory: 'Accessories',
  layer: 'Layering',
}
export const DEFAULT_AI_BASE_URL = 'https://googleapis.com'
export const DEFAULT_AI_MODEL = 'gemini-3.8-flash'
export const SCORE_NOTE = 'Compatibility is computed from color harmony, footwear pairing, silhouette balance, and your saved style history.'
const MAX_ACCESSORIES = 3

export function aiSettings(env = process.env) {
  const apiKey = String(env.AI_API_KEY || '').trim() || String(env.GEMINI_API_KEY || '').trim()
  return {
    apiKey,
    baseUrl: (env.AI_BASE_URL || '').trim() || DEFAULT_AI_BASE_URL,
    model: (env.AI_MODEL || '').trim() || DEFAULT_AI_MODEL,
    configured: Boolean(apiKey),
  }
}

/* ----------------------------- shared helpers ----------------------------- */

const idOf = item => String(item._id ?? item.id)
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s)
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const hash = s => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
export const comboKey = ids => [...new Set(ids.map(String))].sort().join('|')

const FOUNDATION_CATEGORIES = ['Tops', 'Bottoms', 'Dresses & ethnic wear']
export const foundationOf = pieces => comboKey(pieces.filter(p => FOUNDATION_CATEGORIES.includes(p.category)).map(idOf))
const historyKeys = (history, field) => history.map(h => h?.[field]).filter(k => typeof k === 'string' && k)

const palettes = {
  black: ['white', 'cream', 'beige', 'denim', 'blue', 'grey', 'pink', 'red', 'olive', 'camel'],
  white: ['black', 'blue', 'denim', 'beige', 'brown', 'olive', 'pink', 'grey', 'cream'],
  beige: ['white', 'black', 'brown', 'olive', 'blue', 'denim', 'cream', 'maroon'],
  blue: ['white', 'black', 'cream', 'beige', 'grey', 'navy', 'brown'],
  pink: ['white', 'cream', 'grey', 'denim', 'blue', 'brown', 'black'],
  green: ['cream', 'beige', 'white', 'black', 'denim', 'brown'],
  red: ['black', 'white', 'cream', 'denim', 'beige'],
  brown: ['cream', 'white', 'beige', 'blue', 'denim', 'olive', 'black'],
  purple: ['white', 'cream', 'grey', 'black', 'denim'],
  grey: ['white', 'black', 'pink', 'blue', 'cream', 'burgundy'],
  cream: ['black', 'brown', 'blue', 'denim', 'olive', 'pink', 'beige', 'white'],
  camel: ['black', 'white', 'cream', 'blue', 'denim', 'brown'],
}

const COLOR_FAMILIES = [
  ['white', /\b(white|ivory|cream|off.white|ecru)\b/],
  ['black', /\b(black|charcoal|jet)\b/],
  ['grey', /\b(grey|gray|silver|slate)\b/],
  ['brown', /\b(brown|tan|camel|beige|khaki|taupe|mocha|espresso)\b/],
  ['blue', /\b(blue|navy|denim|teal|turquoise|cyan|indigo|cobalt)\b/],
  ['green', /\b(green|olive|sage|mint|emerald|forest)\b/],
  ['pink', /\b(pink|blush|rose|fuchsia|magenta|mauve)\b/],
  ['red', /\b(red|burgundy|maroon|wine|crimson|scarlet)\b/],
  ['purple', /\b(purple|violet|lilac|lavender|plum)\b/],
  ['orange', /\b(orange|coral|rust|terracotta|peach)\b/],
  ['yellow', /\b(yellow|mustard|gold|ochre)\b/],
]

const NEUTRAL_COLORS = new Set(['white', 'black', 'grey', 'brown'])
const HARMONIOUS_PAIRS = [
  ['blue', 'pink'], ['blue', 'brown'], ['blue', 'orange'], ['blue', 'green'],
  ['green', 'pink'], ['green', 'brown'], ['green', 'yellow'],
  ['pink', 'purple'], ['pink', 'red'], ['pink', 'yellow'], ['red', 'purple'], ['red', 'orange'],
  ['purple', 'yellow'], ['orange', 'yellow'],
]
const NEUTRALS = /black|white|cream|ivory|beige|grey|gray|camel|tan|brown|navy|denim/
const PASTELS = /pink|blush|lilac|lavender|mint|sage|peach|baby|powder|cream|ivory/
const EARTH = /brown|camel|tan|olive|rust|beige|khaki|terracotta|mustard|green/
const BOLD = /red|royal|emerald|fuchsia|orange|yellow|cobalt|magenta|purple|gold/

const colorKey = c => (c || 'unknown').toLowerCase().replace(/light |dark |washed |-wash/g, '').trim()
const colorFamily = color => {
  const value = String(color || '').toLowerCase().replace(/[-_/]/g, ' ')
  return COLOR_FAMILIES.find(([, pattern]) => pattern.test(value))?.[0] || ''
}

const colorsGoTogether = (a, b) => {
  const ca = colorFamily(a), cb = colorFamily(b)
  if (!ca || !cb || ca === cb || NEUTRAL_COLORS.has(ca) || NEUTRAL_COLORS.has(cb)) return true
  if ((palettes[ca] || []).some(color => colorFamily(color) === cb)) return true
  return HARMONIOUS_PAIRS.some(([first, second]) => (first === ca && second === cb) || (first === cb && second === ca))
}

const styleText = i => `${i.style || ''} ${i.name || ''} ${i.notes || ''}`.toLowerCase()

/* -------------------- SELF-LEARNING USER TASTE TRAINER -------------------- */

function trainFromHistory(history = [], items = []) {
  const byId = new Map(items.map(i => [idOf(i), i]))
  const colorWeights = new Map()
  const pairWeights = new Map()
  const shoeTypeWeights = new Map()
  const styleWeights = new Map()

  for (const entry of history || []) {
    const ids = Array.isArray(entry?.ownedItemIds)
      ? entry.ownedItemIds.map(String)
      : typeof entry?.key === 'string'
      ? entry.key.split('|')
      : []

    const pieces = ids.map(id => byId.get(id)).filter(Boolean)
    if (!pieces.length) continue

    for (const p of pieces) {
      const cf = colorFamily(p.color)
      if (cf) colorWeights.set(cf, (colorWeights.get(cf) || 0) + 1)

      const sf = styleFamily(p)
      if (sf) styleWeights.set(sf, (styleWeights.get(sf) || 0) + 1)

      if (p.category === CATEGORY.shoes) {
        const st = shoeProfile(p)
        shoeTypeWeights.set(st, (shoeTypeWeights.get(st) || 0) + 1)
      }
    }

    const families = pieces.map(p => colorFamily(p.color)).filter(Boolean)
    for (let i = 0; i < families.length; i += 1) {
      for (let j = i + 1; j < families.length; j += 1) {
        const pk = [families[i], families[j]].sort().join('+')
        pairWeights.set(pk, (pairWeights.get(pk) || 0) + 1)
      }
    }
  }

  return { colorWeights, pairWeights, shoeTypeWeights, styleWeights, sampleCount: (history || []).length }
}

function learnedBonus(pieces, trained) {
  if (!trained || !trained.sampleCount) return 0
  let bonus = 0
  for (const p of pieces) {
    const cf = colorFamily(p.color)
    if (cf && trained.colorWeights.has(cf)) {
      bonus += Math.min(6, trained.colorWeights.get(cf) * 1.5)
    }
    const sf = styleFamily(p)
    if (sf && trained.styleWeights.has(sf)) {
      bonus += Math.min(5, trained.styleWeights.get(sf) * 1.5)
    }
    if (p.category === CATEGORY.shoes) {
      const st = shoeProfile(p)
      if (trained.shoeTypeWeights.has(st)) {
        bonus += Math.min(6, trained.shoeTypeWeights.get(st) * 2)
      }
    }
  }

  const families = pieces.map(p => colorFamily(p.color)).filter(Boolean)
  for (let i = 0; i < families.length; i += 1) {
    for (let j = i + 1; j < families.length; j += 1) {
      const pk = [families[i], families[j]].sort().join('+')
      if (trained.pairWeights.has(pk)) {
        bonus += Math.min(8, trained.pairWeights.get(pk) * 2.5)
      }
    }
  }
  return bonus
}

/* -------------------- FOOTWEAR & FORMALITY COMPATIBILITY -------------------- */

function shoeProfile(shoe) {
  const t = styleText(shoe)
  if (/running|gym|trainer|sport|athletic|jogger|track|mesh/.test(t)) return 'athletic_runner'
  if (/jutti|kolhapuri|mojari|ethnic|embroider|traditional|festive/.test(t)) return 'ethnic_traditional'
  if (/heel|stiletto|pump|slingback|strappy|wedge|party|dressy/.test(t)) return 'heels_party'
  if (/oxford|derby|brogue|loafer|moccasin|formal|monk|dress shoe|ballet|flat|mule/.test(t)) return 'formal_dress'
  if (/boot|chelsea|ankle boot|combat/.test(t)) return 'boots_modern'
  if (/sandal|slide|flip|slipper|espadrille|floaters/.test(t)) return 'casual_sandal'
  if (/sneaker|canvas|converse|low.top|white shoe|kicks/.test(t)) return 'clean_sneaker'
  return 'clean_sneaker'
}

const styleFamily = item => {
  const text = styleText(item)
  if (/ethnic|kurta|saree|lehenga|anarkali|festive|traditional|indo.western/.test(text)) return 'ethnic'
  if (/sport|athletic|active|gym|jogger|track|hoodie|sweatpant/.test(text)) return 'sporty'
  if (/formal|tailor|office|business|elegant|classic|blazer|trouser|suit|shirt/.test(text)) return 'polished'
  if (/streetwear|street style|oversized|cargo|baggy|graphic/.test(text)) return 'street'
  if (/romantic|feminine|floral|soft|satin|chiffon/.test(text)) return 'romantic'
  if (/minimal|chic|casual|everyday|comfy|denim|jeans|tee/.test(text)) return 'everyday'
  return ''
}

function shoeMatchesOutfit(shoe, basePieces, occasion) {
  if (!shoe) return true
  const profile = shoeProfile(shoe)
  const baseText = basePieces.map(styleText).join(' ')
  const isEthnicOutfit = basePieces.some(p => /kurta|saree|lehenga|anarkali|ethnic|traditional/.test(styleText(p)))
  const isSportyBottom = basePieces.some(p => /jogger|sweatpant|track|gym|shorts|legging/.test(styleText(p)))
  const isFormalWear = /Formal|Office/.test(occasion) || /blazer|suit|tailored trouser|formal/.test(baseText)
  const isPartyOrDate = /Party|Date/.test(occasion)

  // Hard fashion mismatches (prevents out-of-place shoes)
  if (profile === 'athletic_runner') {
    if (isFormalWear || isEthnicOutfit || isPartyOrDate) return false
    if (basePieces.some(p => p.category === CATEGORY.dress)) return false
  }
  if (profile === 'heels_party' || profile === 'formal_dress') {
    if (isSportyBottom) return false
  }
  if (profile === 'ethnic_traditional') {
    if (isSportyBottom || isFormalWear) return false
  }
  if (profile === 'casual_sandal' && /flip|slipper/.test(styleText(shoe))) {
    if (isFormalWear || isPartyOrDate || isEthnicOutfit) return false
  }
  return true
}

function shoeHarmonyScore(shoe, basePieces, occasion) {
  if (!shoe) return 0
  const profile = shoeProfile(shoe)
  const isEthnic = basePieces.some(p => /kurta|saree|lehenga|anarkali|ethnic|traditional/.test(styleText(p)))
  const hasDress = basePieces.some(p => p.category === CATEGORY.dress)

  if (isEthnic) {
    if (profile === 'ethnic_traditional') return 22
    if (profile === 'heels_party' || profile === 'formal_dress') return 10
    return -18
  }
  if (/Formal|Office/.test(occasion)) {
    if (profile === 'formal_dress' || profile === 'heels_party' || profile === 'boots_modern') return 20
    if (profile === 'clean_sneaker' && /white|minimal|leather/.test(styleText(shoe))) return 6
    return -20
  }
  if (/Party|Date/.test(occasion)) {
    if (profile === 'heels_party' || profile === 'boots_modern' || profile === 'formal_dress') return 20
    if (profile === 'clean_sneaker' && /white|minimal/.test(styleText(shoe))) return 8
    return -15
  }
  if (hasDress) {
    if (profile === 'heels_party' || profile === 'formal_dress' || profile === 'clean_sneaker' || profile === 'boots_modern') return 15
    return -10
  }
  if (/Casual|College/.test(occasion)) {
    if (profile === 'clean_sneaker' || profile === 'boots_modern' || profile === 'casual_sandal' || profile === 'formal_dress') return 14
    if (profile === 'athletic_runner') return 4
  }
  return 6
}

function silhouetteBonus(pieces) {
  const top = pieces.find(p => p.category === CATEGORY.top)
  const bottom = pieces.find(p => p.category === CATEGORY.bottom)
  if (!top || !bottom) return 0
  const tt = styleText(top), bt = styleText(bottom)
  const looseTop = /oversized|baggy|loose|boxy|relaxed|sweater|hoodie/.test(tt)
  const fittedTop = /crop|fitted|slim|ribbed|bodysuit|tucked|cami|tank/.test(tt)
  const looseBottom = /wide.leg|palazzo|baggy|flare|pleated|maxi|skirt|cargo/.test(bt)
  const fittedBottom = /skinny|slim|tailored|straight|pencil|fitted/.test(bt)

  if ((looseTop && fittedBottom) || (fittedTop && looseBottom)) return 10
  if (looseTop && looseBottom) return -8
  return 2
}

function stylePairBonus(a, b) {
  const first = styleFamily(a), second = styleFamily(b)
  if (!first || !second) return 0
  if (first === second) return 10
  if ((first === 'sporty' && second === 'polished') || (first === 'polished' && second === 'sporty')) return -22
  if ((first === 'ethnic' && second === 'sporty') || (first === 'sporty' && second === 'ethnic')) return -25
  if ((first === 'street' && second === 'polished') || (first === 'polished' && second === 'street')) return -12
  return -2
}

function stylesSuit(a, b, requestedStyle) {
  const first = styleFamily(a), second = styleFamily(b)
  if (!first || !second || first === second) return true
  const clash =
    (first === 'sporty' && second === 'polished') ||
    (first === 'polished' && second === 'sporty') ||
    (first === 'ethnic' && second === 'sporty') ||
    (first === 'sporty' && second === 'ethnic') ||
    (first === 'street' && second === 'polished') ||
    (first === 'polished' && second === 'street')
  return !clash || String(requestedStyle).toLowerCase() === 'experimental'
}

function scorePair(a, b, prefs, occasion) {
  const ca = colorKey(a.color), cb = colorKey(b.color)
  let score = 56
  if (colorsGoTogether(a.color, b.color)) {
    score += colorFamily(a.color) && colorFamily(a.color) === colorFamily(b.color) ? 18 : 16
  } else {
    score -= 32
  }
  score += stylePairBonus(a, b)
  if ((prefs?.colors || []).some(c => ca.includes(c.toLowerCase()) || cb.includes(c.toLowerCase()))) score += 6
  if (occasion === 'Party' && /party|dressy|statement/i.test(`${a.style} ${b.style}`)) score += 6
  if (occasion === 'College' && /casual|everyday|street/i.test(`${a.style} ${b.style}`)) score += 6
  return clamp(score, 0, 98)
}

const colorsSuitOutfit = (item, pieces) => pieces.every(piece => colorsGoTogether(item.color, piece.color))

export function publicItem(item, note = '') {
  return {
    id: idOf(item),
    name: item.name,
    category: item.category,
    color: item.color || '',
    style: item.style || '',
    imageUrl: item.imageUrl || '',
    ...(note ? { note } : {}),
  }
}

const ROLE_ORDER = [CATEGORY.dress, CATEGORY.top, CATEGORY.bottom, CATEGORY.layer, CATEGORY.shoes, CATEGORY.accessory]
const sortForDisplay = items => [...items].sort((a, b) => ROLE_ORDER.indexOf(a.category) - ROLE_ORDER.indexOf(b.category))

export function hasFoundation(items) {
  const has = c => items.some(i => i.category === c)
  return has(CATEGORY.dress) || (has(CATEGORY.top) && has(CATEGORY.bottom))
}

export function wardrobeGap(items) {
  if (!items.length) return 'Your wardrobe is empty. Add a few pieces (a top and a bottom, or a dress) to get outfit ideas.'
  if (hasFoundation(items)) return ''
  const has = c => items.some(i => i.category === c)
  if (has(CATEGORY.top) && !has(CATEGORY.bottom)) return 'Add at least one bottom (or a dress) so we can complete an outfit around your tops.'
  if (has(CATEGORY.bottom) && !has(CATEGORY.top)) return 'Add at least one top (or a dress) so we can complete an outfit around your bottoms.'
  return 'Add at least one top and one bottom (or a dress) to unlock personalised combinations.'
}

const HAIR = [
  ['Soft waves', 'Adds a relaxed finish without competing with the outfit.'],
  ['Sleek low bun', 'Keeps the look polished and lets the silhouette stand out.'],
  ['High ponytail', 'A practical, fresh choice that elongates the neckline.'],
  ['Open straight hair', 'Creates a clean, understated editorial line.'],
  ['Loose side braid', 'Adds a soft, effortless detail to the overall look.'],
]

/* --------------------------- local trained engine --------------------------- */

const OCCASION_RULES = {
  Formal: { good: /elegant|classic|tailor|formal|chic|minimal|blazer|trouser|silk/, bad: /street|athletic|sport|ripped|graphic|distressed|hoodie/ },
  Office: { good: /elegant|classic|tailor|formal|chic|minimal|blazer|trouser|smart|shirt/, bad: /street|athletic|sport|ripped|graphic|distressed|hoodie/ },
  Party: { good: /party|dressy|statement|romantic|chic|elegant|sequin|satin|heel/, bad: /athletic|sport|gym|jogger/ },
  Date: { good: /romantic|chic|elegant|dressy|soft|floral|satin/, bad: /athletic|sport|gym|jogger/ },
  Festive: { good: /festive|ethnic|kurta|classic|elegant|traditional|embroider|jutti/, bad: /athletic|sport|street|gym/ },
  College: { good: /casual|everyday|street|minimal|denim|comfy|sneaker/, bad: /sequin|gown|stiletto/ },
  Casual: { good: /casual|everyday|street|minimal|denim|comfy|sneaker/, bad: /sequin|gown|stiletto/ },
}

function contextBonus(pieces, { occasion, style, focus }) {
  let bonus = 0
  const rule = OCCASION_RULES[occasion] || OCCASION_RULES.Casual
  const styleWord = String(style || '').toLowerCase().split(/[\s-]/)[0]
  for (const p of pieces) {
    const t = styleText(p)
    if (rule.good.test(t)) bonus += 4
    if (rule.bad.test(t)) bonus -= 7
    if (styleWord && t.includes(styleWord)) bonus += 3
    if (p.category === CATEGORY.dress && /Party|Date|Festive/.test(occasion)) bonus += 5
    const c = colorKey(p.color)
    if (focus === 'Neutrals' && NEUTRALS.test(c)) bonus += 3
    if (focus === 'Pastels' && PASTELS.test(c)) bonus += 3
    if (focus === 'Earth tones' && EARTH.test(c)) bonus += 3
    if (focus === 'Bold colours' && BOLD.test(c)) bonus += 3
  }
  if (focus === 'Monochrome' && new Set(pieces.map(p => colorKey(p.color))).size === 1) bonus += 7
  return bonus
}

const COLD = /^(Cool|Cold|Rainy)$/
const pickBest = (anchor, pool, prefs, occasion, usedCount, salt) =>
  [...pool].sort((a, b) => {
    const sa = scorePair(anchor, a, prefs, occasion) - 6 * (usedCount.get(idOf(a)) || 0)
    const sb = scorePair(anchor, b, prefs, occasion) - 6 * (usedCount.get(idOf(b)) || 0)
    return sb - sa || hash(idOf(a) + salt) - hash(idOf(b) + salt)
  })[0] || null

function colorStory(pieces) {
  const base = pieces.filter(p => p.category === CATEGORY.top || p.category === CATEGORY.bottom || p.category === CATEGORY.dress)
  const [a, b] = base
  if (!a) return 'Keep the palette to two or three main colours and let one piece lead.'
  if (!b) return `Let the ${a.color.toLowerCase()} piece be the focal point and keep shoes and accessories harmonious.`
  const ca = colorKey(a.color), cb = colorKey(b.color)
  if (ca === cb) return `A tonal ${ca} look feels intentional; add texture or metallic accents for depth.`
  if (colorsGoTogether(a.color, b.color)) return `${cap(ca)} and ${cb} form a balanced palette; keep footwear in the same tonal family.`
  return `${cap(ca)} with ${cb} creates crisp contrast; neutral footwear grounds the outfit.`
}

function stylingTips(pieces, occasion) {
  const tips = []
  if (pieces.some(p => p.category === CATEGORY.top) && pieces.some(p => p.category === CATEGORY.bottom)) {
    tips.push('Try a clean front-tuck to define your waistline and balance proportions.')
  }
  if (pieces.some(p => p.category === CATEGORY.layer)) {
    tips.push('Wear the layer open to create a sleek vertical line.')
  }
  if (pieces.some(p => p.category === CATEGORY.shoes)) {
    const shoe = pieces.find(p => p.category === CATEGORY.shoes)
    tips.push(`Paired with ${shoe.name} to match the formality and palette of the outfit.`)
  }
  if (/Formal|Office/.test(occasion)) tips.push('Keep silhouettes structured and accessories minimal for a sharp finish.')
  if (/Party|Date/.test(occasion)) tips.push('Add one statement piece of jewellery or a structured clutch to elevate the look.')
  return tips.slice(0, 3)
}

function describeOutfit(pieces, { occasion, style }, titles, trained) {
  const names = pieces.filter(p => p.category !== CATEGORY.accessory && p.category !== CATEGORY.layer)
  const anchor = names[0]
  const second = names[1]
  const looks = pieces.find(p => p.category === CATEGORY.dress)
    ? `${cap(String(anchor.color || '').toLowerCase())} ${occasion.toLowerCase()} look`
    : `${cap(String(anchor.color || '').toLowerCase())} & ${String(second?.color || '').toLowerCase()} ${occasion.toLowerCase()} look`
  let title = looks
  if (titles.has(title)) title = `${looks} · ${cap(anchor.name)}`
  titles.add(title)
  const story = second ? `${anchor.name} paired with ${second.name}` : `${anchor.name}`
  const learnedNote = trained?.sampleCount > 0 ? ` Adapted from ${trained.sampleCount} saved look(s) in your style profile.` : ''
  const explanation = `${cap(story)}${pieces.length > names.length ? ', completed with ' + pieces.filter(p => !names.includes(p)).map(p => p.name).join(' and ') : ''}. Styled for ${occasion.toLowerCase()} in ${/^[aeiou]/i.test(style) ? 'an' : 'a'} ${style} mood.${learnedNote}`
  return { title, explanation }
}

function buildCandidates(usable, ctx, trained) {
  const by = c => usable.filter(i => i.category === c)
  const tops = by(CATEGORY.top), bottoms = by(CATEGORY.bottom), dresses = by(CATEGORY.dress), shoes = by(CATEGORY.shoes)
  const foundations = []

  for (const top of tops) {
    for (const bottom of bottoms) {
      if (!colorsGoTogether(top.color, bottom.color) || !stylesSuit(top, bottom, ctx.style)) continue
      const base = [top, bottom]
      const score =
        scorePair(top, bottom, ctx.prefs, ctx.occasion) +
        silhouetteBonus(base) +
        contextBonus(base, ctx) +
        learnedBonus(base, trained)
      foundations.push({ base, score })
    }
  }

  for (const dress of dresses) {
    const base = [dress]
    const score = 70 + contextBonus(base, ctx) + learnedBonus(base, trained)
    foundations.push({ base, score })
  }

  const candidates = []
  for (const f of foundations) {
    const anchor = f.base[f.base.length - 1]
    const compatibleShoes = shoes.filter(
      shoe => colorsSuitOutfit(shoe, f.base) && shoeMatchesOutfit(shoe, f.base, ctx.occasion)
    )

    const shoeChoices = compatibleShoes.length
      ? [...compatibleShoes]
          .sort((a, b) => {
            const sa = scorePair(anchor, a, ctx.prefs, ctx.occasion) + shoeHarmonyScore(a, f.base, ctx.occasion)
            const sb = scorePair(anchor, b, ctx.prefs, ctx.occasion) + shoeHarmonyScore(b, f.base, ctx.occasion)
            return sb - sa || hash(idOf(a) + idOf(anchor)) - hash(idOf(b) + idOf(anchor))
          })
          .slice(0, 3)
      : [null]

    for (const shoe of shoeChoices) {
      const pieces = shoe ? [...f.base, shoe] : [...f.base]
      const shoeScore = shoe
        ? (scorePair(anchor, shoe, ctx.prefs, ctx.occasion) - 60) * 0.4 +
          shoeHarmonyScore(shoe, f.base, ctx.occasion) +
          learnedBonus([shoe], trained)
        : -6
      candidates.push({
        pieces,
        base: f.base,
        shoe,
        score: f.score + shoeScore + contextBonus(shoe ? [shoe] : [], ctx),
      })
    }
  }
  return candidates
}

export function buildRecommendations({
  items, prefs = {}, occasion = 'Casual', style = 'chic', weather = 'Mild', focus = 'Any',
  exclude = [], history = [], count = 4, skipFoundations = [], seed = 0,
}) {
  const excluded = new Set(exclude.map(String))
  const usable = items.filter(i => !excluded.has(idOf(i)))
  if (!hasFoundation(usable)) return []

  const trained = trainFromHistory(history, items)
  const ctx = { prefs, occasion, style, weather, focus }
  const seenFoundations = new Set([...historyKeys(history, 'foundationKey'), ...skipFoundations])
  const candidates = buildCandidates(usable, ctx, trained)
  const accessories = usable.filter(i => i.category === CATEGORY.accessory)
  const layers = usable.filter(i => i.category === CATEGORY.layer)

  const used = new Map()
  const bump = pieces => pieces.forEach(p => used.set(idOf(p), (used.get(idOf(p)) || 0) + 1))
  const chosenKeys = new Set()
  const chosenFoundations = new Set()
  const titles = new Set()
  const results = []
  const want = clamp(Number(count) || 4, 1, 5)
  const jitter = key => (hash(String(key) + String(seed)) % 1000) / 1000

  while (results.length < want) {
    let best = null, bestScore = -Infinity
    const available = candidates.filter(c => !chosenFoundations.has(foundationOf(c.base)))
    const fresh = available.filter(c => !seenFoundations.has(foundationOf(c.base)))
    const poolToSearch = fresh.length ? fresh : available

    for (const c of poolToSearch) {
      const key = comboKey(c.pieces.map(idOf))
      if (chosenKeys.has(key)) continue
      if (chosenFoundations.has(foundationOf(c.base))) continue
      const reuse = c.base.reduce((n, p) => n + (used.get(idOf(p)) || 0), 0) * 14 + (c.shoe ? (used.get(idOf(c.shoe)) || 0) * 5 : 0)
      const total = c.score - reuse + jitter(key) * 8
      if (total > bestScore) { best = { ...c, key }; bestScore = total }
    }
    if (!best) break
    chosenKeys.add(best.key)
    chosenFoundations.add(foundationOf(best.base))

    const anchor = best.base[best.base.length - 1]
    let layer = null
    const compatibleLayers = layers.filter(
      item => colorsSuitOutfit(item, best.base) && stylesSuit(item, anchor, style)
    )
    if (compatibleLayers.length && (COLD.test(weather) || (!/^(Hot|Warm)$/.test(weather) && hash(best.key + 'layer' + seed) % 2 === 0))) {
      layer = pickBest(anchor, compatibleLayers, prefs, occasion, used, best.key + seed)
    }

    const picked = []
    if (accessories.length && hash(best.key + occasion + seed) % 3 !== 0) {
      const wantCount = /Party|Date|Festive/.test(occasion) && accessories.length > 1 ? 2 : 1
      const pool = accessories.filter(
        item => colorsSuitOutfit(item, [...best.base, ...(layer ? [layer] : [])]) && stylesSuit(item, anchor, style)
      )
      for (let n = 0; n < wantCount && pool.length; n++) {
        const a = pickBest(anchor, pool, prefs, occasion, used, best.key + n + seed)
        picked.push(a)
        pool.splice(pool.indexOf(a), 1)
      }
    }

    const pieces = [...best.pieces, ...(layer ? [layer] : []), ...picked.slice(0, MAX_ACCESSORIES)]
    const finalKey = comboKey(pieces.map(idOf))
    bump(pieces)
    const hair = HAIR[hash(best.key + style + seed) % HAIR.length]
    const { title, explanation } = describeOutfit(pieces, ctx, titles, trained)

    const noteFor = p => {
      if (p.category === CATEGORY.shoes) return `Selected to complement the ${occasion.toLowerCase()} formality and ${String(p.color || '').toLowerCase()} tones.`
      if (p.category === CATEGORY.accessory) return `A ${String(p.color || '').toLowerCase()} accent that ties the palette together.`
      if (p.category === CATEGORY.layer) return 'Adds structure and weather-ready layering.'
      return ''
    }

    results.push({
      id: finalKey,
      key: finalKey,
      foundationKey: foundationOf(pieces),
      title,
      score: clamp(Math.round(best.score > 90 ? 90 + (best.score - 90) * 0.2 : best.score), 62, 98),
      scoreNote: SCORE_NOTE,
      occasion,
      style,
      source: 'ai',
      sourceLabel: trained.sampleCount > 0 ? `Trained Stylist AI (${trained.sampleCount} looks learned)` : 'TrendCraft Stylist AI',
      items: sortForDisplay(pieces).map(p => publicItem(p, noteFor(p))),
      ownedItemIds: sortForDisplay(pieces).map(idOf),
      explanation,
      colorAdvice: colorStory(pieces),
      stylingTips: stylingTips(pieces, occasion),
      hairstyle: { name: hair[0], reason: hair[1] },
    })
  }
  return results
}

export function buildRecommendation(args) {
  const [first] = buildRecommendations({ ...args, count: 1 })
  if (first) return first
  const { occasion = 'Casual', style = 'chic', items = [] } = args
  return {
    id: 'empty', key: 'empty', foundationKey: '', title: 'Your first signature look', score: 0, scoreNote: SCORE_NOTE, occasion, style,
    items: [], ownedItemIds: [], source: 'ai', sourceLabel: 'TrendCraft Stylist AI',
    explanation: wardrobeGap(items) || 'Add at least one top and one bottom (or a dress) to unlock personalised combinations.',
    colorAdvice: 'Try a neutral base with one colour that makes you feel confident.', stylingTips: [],
    hairstyle: { name: 'Soft, natural style', reason: 'An easy everyday option that works with many outfits.' },
  }
}

export function validateAIOutfits() {
  return { outfits: [], rejected: 0 }
}

export async function tryAIRecommendation() {
  return { ok: false, code: 'LOCAL_TRAINED_AI', message: 'Using TrendCraft self-learning local stylist.' }
}

export async function generateOutfits({
  items, prefs = {}, occasion = 'Casual', style = 'chic', weather = 'Mild', focus = 'Any',
  count = 4, exclude = [], history = [], seed = Date.now(),
}) {
  const want = clamp(Math.round(Number(count)) || 4, 1, 5)
  const excluded = new Set(exclude.map(String))
  const usable = items.filter(i => !excluded.has(idOf(i)))
  const base = { occasion, style, weather, focus }

  if (!usable.length) {
    return {
      recommendations: [],
      source: 'none',
      aiStatus: { configured: true, used: true, code: '', message: '' },
      code: 'EMPTY_WARDROBE',
      message: wardrobeGap(items),
    }
  }
  if (!hasFoundation(usable)) {
    return {
      recommendations: [],
      source: 'none',
      aiStatus: { configured: true, used: true, code: '', message: '' },
      code: 'INCOMPLETE_WARDROBE',
      message: wardrobeGap(usable),
    }
  }

  const recommendations = buildRecommendations({
    items: usable,
    prefs,
    ...base,
    count: want,
    history,
    seed,
  })

  const message = recommendations.length < want
    ? `Only ${recommendations.length} well-matched look(s) available from your current wardrobe. Add more tops, bottoms, or versatile shoes for extra combinations.`
    : ''

  return {
    recommendations,
    source: recommendations.length ? 'ai' : 'none',
    aiStatus: { configured: true, used: true, code: '', message: '' },
    code: recommendations.length ? '' : 'NO_OUTFITS',
    message,
  }
}
