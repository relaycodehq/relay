// Hears someone breathing on the microphone, and tells it from talking.
//
// Breath is noise: loud over the room, with no pitch, and it lasts. Speech
// has a pitch most of the time, and its own noisy bits (s, sh, f) are over in
// under a fifth of a second. A fan is noise too, but it's always there, so it
// counts as the room.

/** How much louder than the room a breath is, in dB: noticed, and full on. */
const LOUDER = { least: 9, most: 28 };
/** Seconds breath has to last before it counts, and right after talking. */
const LASTS = { quiet: 0.28, talking: 0.75 };
/** Seconds after a voice until it isn't talking any more. */
const TALKING = 1.2;
/** From here up a sound has a pitch, so it's a voice. */
const PITCHED = 0.42;
/** From here up it's a hiss, an s or an f: breath sits much lower. */
const HISSING = 0.2;

/** How strongly `samples` repeat at any pitch a voice has, 0 to 1. */
export function pitchedness(samples: Float32Array, rate: number) {
  const shortest = Math.floor(rate / 420);
  const longest = Math.floor(rate / 75);
  const long = samples.length - longest;
  let best = 0;
  for (let lag = shortest; lag <= longest; lag += 2) {
    let together = 0;
    let here = 0;
    let there = 0;
    for (let i = 0; i < long; i += 2) {
      const a = samples[i]!;
      const b = samples[i + lag]!;
      together += a * b;
      here += a * a;
      there += b * b;
    }
    best = Math.max(best, together / Math.sqrt(here * there + 1e-12));
  }
  return best;
}

/** How much of the sound is high: near 0 for a rumble, 2 for white noise. */
export function hiss(samples: Float32Array) {
  let steps = 0;
  let all = 1e-12;
  for (let i = 1; i < samples.length; i++) {
    steps += (samples[i]! - samples[i - 1]!) ** 2;
    all += samples[i]! ** 2;
  }
  return steps / all;
}

const decibels = (samples: Float32Array) => {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return 10 * Math.log10(sum / samples.length + 1e-10);
};

export class BreathEar {
  /** How loud the room is by itself, in dB. */
  private room?: number;
  private lasted = 0;
  private sinceVoice = TALKING;
  private strength = 0;

  /** How hard someone breathes on it now, 0 to 1. */
  hear(samples: Float32Array, rate: number, dt: number) {
    const loud = decibels(samples);
    this.room ??= loud;
    // The room is what's left when it goes quiet; it's slow to get louder.
    const follow = loud < this.room ? 6 : 0.05;
    this.room += (loud - this.room) * Math.min(1, dt * follow);
    const over = loud - Math.max(this.room, -72);
    const isLoud = over > LOUDER.least;
    const isVoice = isLoud && pitchedness(samples, rate) > PITCHED;
    const isHiss = isLoud && hiss(samples) * (rate / 48000) ** 2 > HISSING;
    this.sinceVoice = isVoice ? 0 : this.sinceVoice + dt;
    if (isVoice || isHiss) this.lasted = 0;
    else this.lasted = Math.max(0, this.lasted + (isLoud ? dt : -dt * 2));
    const isTalking = this.sinceVoice < TALKING;
    const goal =
      isLoud && this.lasted > (isTalking ? LASTS.talking : LASTS.quiet)
        ? Math.min(
            1,
            0.25 + (over - LOUDER.least) / (LOUDER.most - LOUDER.least),
          )
        : 0;
    this.strength += (goal - this.strength) * Math.min(1, dt * 9);
    return this.strength;
  }
}

export interface BreathMic {
  /** How hard someone breathes on it now, 0 to 1. */
  read(dt: number): number;
  close(): void;
}

/** Opens the microphone as it is: cleaning it up would take the breath out. */
export async function openBreathMic(
  deviceId: string | undefined,
): Promise<BreathMic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const context = new AudioContext();
  await context.resume();
  // Under this it's thumps on the desk and wind on the capsule.
  const highpass = new BiquadFilterNode(context, {
    type: "highpass",
    frequency: 140,
  });
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  context.createMediaStreamSource(stream).connect(highpass).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const ear = new BreathEar();
  return {
    read(dt) {
      analyser.getFloatTimeDomainData(samples);
      return ear.hear(samples, context.sampleRate, dt);
    },
    close() {
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
    },
  };
}
