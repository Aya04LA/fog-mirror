import type { FaceLandmarker, HandLandmarker } from '@mediapipe/tasks-vision';
import { levelDb, voicing, type Sound } from './breath';
import type { Point } from './geometry';
import type { Point3 } from './palm';

// Served from our own address: see scripts/assets.mjs.
const own = (path: string) => new URL(path, document.baseURI).href;

/** Opens camera and mic; a refused or missing mic still leaves a working mirror. */
export async function openStream(): Promise<MediaStream> {
  const video = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };
  // Browsers treat breath as noise and remove it unless told otherwise.
  const audio = { noiseSuppression: false, echoCancellation: false, autoGainControl: false };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio });
  } catch {
    return navigator.mediaDevices.getUserMedia({ video });
  }
}

export class Ear {
  private context = new AudioContext();
  private analyser = this.context.createAnalyser();
  private samples: Float32Array<ArrayBuffer>;

  constructor(stream: MediaStream) {
    this.analyser.fftSize = 2048;
    this.samples = new Float32Array(this.analyser.fftSize);
    // Fans, hum and desk rumble are mostly below this; breath is mostly above it.
    const highpass = new BiquadFilterNode(this.context, { type: 'highpass', frequency: 400 });
    try { this.context.createMediaStreamSource(stream).connect(highpass).connect(this.analyser); } catch (error) { this.close(); throw error; }
    void this.context.resume();
  }

  listen(): Sound {
    this.analyser.getFloatTimeDomainData(this.samples);
    return { db: levelDb(this.samples), voicing: voicing(this.samples, this.context.sampleRate) };
  }

  close() { void this.context.close(); }
}

/** What this frame looked for: null means looked and not found; absent, not looked. */
export interface Sight { hand?: Hand | null; face?: Point[] | null }

/** The same 21 joints twice: placed in the picture, and in 3D in metres. */
export interface Hand { points: Point[]; world: Point3[] }

export class Eye {
  private sinceFace = Infinity;

  private constructor(private hands: HandLandmarker, private faces: FaceLandmarker) {}

  static async load(): Promise<Eye> {
    // Loaded on demand so the first screen doesn't wait for it.
    const { FaceLandmarker, FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(own('wasm'));
    const [hands, faces] = await Promise.allSettled([
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: own('models/hand_landmarker.task'), delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 1,
        // Writing blurs the hand; following it loosely beats losing it mid-letter.
        // A closed hand is also harder to find again than an open one.
        minHandDetectionConfidence: 0.35,
        minHandPresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
      }),
      FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: own('models/face_landmarker.task'), delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
      }),
    ]);
    if (hands.status === 'fulfilled' && faces.status === 'fulfilled') return new Eye(hands.value, faces.value);
    // Each holds a graphics context, and browsers only allow a few.
    if (hands.status === 'fulfilled') hands.value.close();
    if (faces.status === 'fulfilled') faces.value.close();
    throw (hands as PromiseRejectedResult).reason ?? (faces as PromiseRejectedResult).reason;
  }

  /**
   * Runs one model per video frame, so no frame pays for both. They share the frames
   * by need: `faceEvery` is 2 to split them evenly, higher to favour the hand.
   */
  look(image: HTMLVideoElement | HTMLCanvasElement, now: number, faceEvery: number): Sight {
    if (++this.sinceFace >= faceEvery) {
      this.sinceFace = 0;
      return { face: this.faces.detectForVideo(image, now).faceLandmarks[0] ?? null };
    }
    const { landmarks, worldLandmarks } = this.hands.detectForVideo(image, now);
    return { hand: landmarks[0] ? { points: landmarks[0], world: worldLandmarks[0] } : null };
  }

  close() { this.hands.close(); this.faces.close(); }
}
