import type { FaceLandmarker, HandLandmarker } from '@mediapipe/tasks-vision';
import { levelDb, voicing, type Sound } from './breath';
import type { Point } from './geometry';

const MODELS = 'https://storage.googleapis.com/mediapipe-models';
const HAND_MODEL = `${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`;
const FACE_MODEL = `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`;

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
    // Drop mains hum and desk rumble before measuring anything.
    const highpass = new BiquadFilterNode(this.context, { type: 'highpass', frequency: 180 });
    this.context.createMediaStreamSource(stream).connect(highpass).connect(this.analyser);
    void this.context.resume();
  }

  listen(): Sound {
    this.analyser.getFloatTimeDomainData(this.samples);
    return { db: levelDb(this.samples), voicing: voicing(this.samples, this.context.sampleRate) };
  }

  close() { void this.context.close(); }
}

/** What this frame looked for: null means looked and not found; absent, not looked. */
export interface Sight { hand?: Point[] | null; face?: Point[] | null }

export class Eye {
  private frame = 0;

  private constructor(private hands: HandLandmarker, private faces: FaceLandmarker) {}

  static async load(): Promise<Eye> {
    // Loaded on demand so the first screen doesn't wait for it.
    const { FaceLandmarker, FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(new URL('wasm', document.baseURI).href);
    const [hands, faces] = await Promise.all([
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: HAND_MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 1,
      }),
      FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
      }),
    ]);
    return new Eye(hands, faces);
  }

  /**
   * Runs one model per video frame, so no frame pays for both. The pen needs the
   * detail, so the hand gets two frames in three; stroke smoothing hides the gap.
   */
  look(image: HTMLVideoElement | HTMLCanvasElement, now: number): Sight {
    if (this.frame++ % 3 === 0) {
      return { face: this.faces.detectForVideo(image, now).faceLandmarks[0] ?? null };
    }
    return { hand: this.hands.detectForVideo(image, now).landmarks[0] ?? null };
  }

  close() { this.hands.close(); this.faces.close(); }
}
