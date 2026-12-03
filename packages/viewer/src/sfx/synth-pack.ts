// The "soft" sound pack: short cues made with WebAudio, so there are no files to license or download.
// Each situation gets its own shape: ticks for snapping, a low thud for placing, a rising pair for
// picking, a falling pair for deleting, a swish for doors, a small chime for done, a low pair for failed.
// Cues it does not know fall through to the recorded files.

type Tone = { f: number; to?: number; t?: number; d: number; type?: OscillatorType; g?: number }
type Hiss = { f: number; to?: number; q?: number; t?: number; d: number; g?: number }
type Recipe = { tones?: Tone[]; hiss?: Hiss[] }

const tick = (f: number, g = 0.5): Recipe => ({ tones: [{ f, d: 0.045, type: 'triangle', g }] })
const blip = (f: number, to: number, d = 0.09, g = 0.6): Recipe => ({ tones: [{ f, to, d, type: 'sine', g }] })
const swish = (from: number, to: number, d = 0.28, g = 0.5): Recipe => ({ hiss: [{ f: from, to, q: 0.9, d, g }] })
const notes = (list: number[], gap: number, d: number, g = 0.5, type: OscillatorType = 'sine'): Recipe => ({
  tones: list.map((f, i) => ({ f, t: i * gap, d, type, g })),
})

const RECIPES: Record<string, Recipe> = {
  menu_hover: tick(1900, 0.25),
  menu_click: tick(1250, 0.55),
  viewer_hover: tick(1700, 0.2),
  viewer_select: blip(620, 880, 0.08),
  viewer_deselect: blip(700, 480, 0.08),
  grid_snap: tick(1500, 0.35),
  resize: tick(1100, 0.4),
  item_pick: blip(420, 700, 0.1),
  item_place: { tones: [{ f: 190, to: 120, d: 0.12, type: 'sine', g: 0.9 }], hiss: [{ f: 900, d: 0.05, q: 1, g: 0.18 }] },
  item_rotate: tick(980, 0.4),
  item_delete: blip(520, 240, 0.16),
  structure_delete: blip(420, 160, 0.22, 0.7),
  structure_build_start: blip(260, 520, 0.2, 0.55),
  structure_build: notes([392, 523], 0.07, 0.2),
  structure_build_end: notes([392, 523], 0.07, 0.2),
  paint_apply: swish(2200, 900, 0.16, 0.3),
  snapshot_capture: { hiss: [{ f: 3000, q: 1.2, d: 0.05, g: 0.5 }, { f: 1800, q: 1.2, t: 0.07, d: 0.06, g: 0.4 }] },
  door_open: swish(500, 1100, 0.32),
  door_close: { hiss: [{ f: 700, to: 300, d: 0.22, g: 0.4 }], tones: [{ f: 140, d: 0.1, g: 0.7 }] },
  door_swing: swish(450, 800, 0.22, 0.3),
  garage_door: swish(260, 520, 0.6, 0.45),
  shutters_open: swish(1400, 2600, 0.3, 0.4),
  shutters_close: swish(2600, 1400, 0.3, 0.4),
  switch_on: { tones: [{ f: 1200, d: 0.03, type: 'triangle', g: 0.5 }, { f: 1700, t: 0.045, d: 0.04, type: 'triangle', g: 0.5 }] },
  switch_off: { tones: [{ f: 1700, d: 0.03, type: 'triangle', g: 0.5 }, { f: 1100, t: 0.045, d: 0.04, type: 'triangle', g: 0.5 }] },
  success: notes([523, 659, 784], 0.08, 0.24),
  turn_done: notes([659, 880], 0.1, 0.28),
  turn_failed: notes([330, 247], 0.14, 0.3, 0.5, 'triangle'),
  turn_needs_input: notes([587, 784], 0.12, 0.22, 0.45),
}

let ctx: AudioContext | null = null
let noiseBuffer: AudioBuffer | null = null

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
    }
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function keyOf(src: string | string[]): string {
  const first = Array.isArray(src) ? (src[0] ?? '') : src
  return first.replace(/\.[a-z0-9]+$/i, '').replace(/_\d+$/, '')
}

/** Play the soft cue for a recorded file name. Returns false when there is no soft version (play the file). */
export function playSynth(src: string | string[], volume: number, stereo?: number): boolean {
  const recipe = RECIPES[keyOf(src)]
  if (!recipe) return false
  const c = audio()
  if (!c) return false
  try {
    const now = c.currentTime
    const master = c.createGain()
    master.gain.value = Math.max(0, Math.min(1, volume)) * 0.6
    const lowpass = c.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 4200
    master.connect(lowpass)
    let out: AudioNode = lowpass
    if (stereo !== undefined && Number.isFinite(stereo) && typeof c.createStereoPanner === 'function') {
      const pan = c.createStereoPanner()
      pan.pan.value = Math.max(-1, Math.min(1, stereo))
      lowpass.connect(pan)
      out = pan
    }
    out.connect(c.destination)

    for (const tone of recipe.tones ?? []) {
      const start = now + (tone.t ?? 0)
      const osc = c.createOscillator()
      const env = c.createGain()
      osc.type = tone.type ?? 'sine'
      osc.frequency.setValueAtTime(tone.f, start)
      if (tone.to) osc.frequency.exponentialRampToValueAtTime(tone.to, start + tone.d)
      env.gain.setValueAtTime(0.0001, start)
      env.gain.linearRampToValueAtTime(tone.g ?? 0.5, start + 0.008)
      env.gain.exponentialRampToValueAtTime(0.0001, start + tone.d)
      osc.connect(env)
      env.connect(master)
      osc.start(start)
      osc.stop(start + tone.d + 0.02)
    }

    for (const hiss of recipe.hiss ?? []) {
      if (!noiseBuffer) {
        noiseBuffer = c.createBuffer(1, c.sampleRate, c.sampleRate)
        const data = noiseBuffer.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      }
      const start = now + (hiss.t ?? 0)
      const source = c.createBufferSource()
      source.buffer = noiseBuffer
      const band = c.createBiquadFilter()
      band.type = 'bandpass'
      band.Q.value = hiss.q ?? 1
      band.frequency.setValueAtTime(hiss.f, start)
      if (hiss.to) band.frequency.exponentialRampToValueAtTime(hiss.to, start + hiss.d)
      const env = c.createGain()
      env.gain.setValueAtTime(0.0001, start)
      env.gain.linearRampToValueAtTime(hiss.g ?? 0.4, start + hiss.d * 0.3)
      env.gain.exponentialRampToValueAtTime(0.0001, start + hiss.d)
      source.connect(band)
      band.connect(env)
      env.connect(master)
      source.start(start)
      source.stop(start + hiss.d + 0.02)
    }
    return true
  } catch {
    return false
  }
}
