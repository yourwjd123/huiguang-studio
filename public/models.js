// Shared by the request validator and the studio. Only enable combinations
// documented by the model's endpoint page, even if pricing lists other tiers.
export const models = {
  '25s': 'gpt-image-2.5-sunburst',
  '25f': 'gpt-image-2.5-flare',
  '26s': 'gpt-image-2.6-sunburst',
  '26f': 'gpt-image-2.6-flare',
  2: 'gpt-image-2'
}
export const qualities = { 自动: 'auto', 低: 'low', 中: 'medium', 高: 'high', 超高: 'xhigh', 最高: 'max' }
export const backgrounds = { 自动: 'auto', 透明: 'transparent', 不透明: 'opaque' }
export const textModels = ['gpt-4.1-mini', 'gpt-5.4-mini', 'gpt-4.1']
export const supportsBatch = (model) => model === '25s' || model === '25f'
export const sizes = {
  square: [1024, 1024],
  land: [1536, 1024],
  tall: [1024, 1536],
  wide: [1536, 864],
  story: [864, 1536],
  auto: [0, 0]
}
// Keep exact aspect ratios and multiples of 16 within the API pixel budget.
export const resolutions = {
  '1K': sizes,
  '2K': {
    square: [2048, 2048],
    land: [2304, 1536],
    tall: [1536, 2304],
    wide: [2304, 1296],
    story: [1296, 2304]
  },
  '4K': {
    square: [2880, 2880],
    land: [3504, 2336],
    tall: [2336, 3504],
    wide: [3840, 2160],
    story: [2160, 3840]
  }
}
export function identifySize(pair) {
  if (!validSize(pair) || !pair[0]) return { aspect: 'auto', tier: '1K' }
  for (const [tier, table] of Object.entries(resolutions)) {
    for (const [aspect, [w, h]] of Object.entries(table)) {
      if (pair[0] === w && pair[1] === h) return { aspect, tier }
    }
  }
  return { aspect: 'custom', tier: '1K', manual: pair }
}
export function validSize(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) return false
  if (pair.every((n) => n === 0)) return true
  const [w, h] = pair
  return (
    pair.every((n) => Number.isInteger(n) && n > 0 && n % 16 === 0 && n <= 3840) &&
    Math.max(w, h) <= 3 * Math.min(w, h) &&
    w * h >= 655360 &&
    w * h <= 8294400
  )
}

// Raster image output only, in millionths of a dollar. The guide excludes
// input (including edit references) and intermediate streaming images.
// https://developers.openai.com/api/docs/guides/image-generation/#calculating-costs
export function quote({ model, quality, count, channel, size }, requests = 1) {
  const [w, h] = size
  const rate = channel === 'batch' ? 15 : 30
  const info = { count: count * requests, requests, rate }
  const steps = model === '2' ? { 低: 16, 中: 48, 高: 96 } : { 低: 16, 中: 24, 高: 48, 超高: 64, 最高: 96 }
  const span = steps[quality]
  if (!w || !h || !span || !validSize(size)) return { ...info, known: false }
  // Round ties to even on the short edge before estimating output tokens.
  const long = Math.max(w, h)
  const scaled = span * Math.min(w, h)
  const floor = Math.floor(scaled / long)
  const remainder = 2 * (scaled % long)
  const short = floor + Number(remainder > long || (remainder === long && floor % 2 === 1))
  const base = Math.ceil((span * short * (2000000 + w * h)) / 4000000)
  const multiplier = model.startsWith('26') ? { 低: 42, 中: 33 }[quality] || 10 : 10
  const tokens = Math.ceil((base * multiplier) / 10)
  const unit = tokens * rate
  return { ...info, known: true, tokens, unit, total: unit * info.count }
}
