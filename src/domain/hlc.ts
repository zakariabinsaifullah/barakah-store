/**
 * Hybrid logical clock. Format: "<13-digit ms>:<4-char base36 counter>:<device_id>".
 * Plain string comparison orders two stamps; the newer one wins (last-writer-wins per row).
 */

const MAX_COUNTER = 36 ** 4 - 1;

export interface HlcParts {
  pt: number;
  counter: number;
  deviceId: string;
}

export function formatHlc(pt: number, counter: number, deviceId: string): string {
  return `${String(pt).padStart(13, '0')}:${counter.toString(36).padStart(4, '0')}:${deviceId}`;
}

export function parseHlc(hlc: string): HlcParts {
  const m = /^(\d{13}):([0-9a-z]{4}):(.+)$/.exec(hlc);
  if (!m) throw new Error(`Bad HLC: ${hlc}`);
  return { pt: Number(m[1]), counter: parseInt(m[2]!, 36), deviceId: m[3]! };
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class Hlc {
  private pt = 0;
  private counter = 0;

  constructor(
    readonly deviceId: string,
    last?: string | null,
    private readonly wallClock: () => number = Date.now,
  ) {
    if (!deviceId) throw new Error('Hlc needs a device id');
    if (last) {
      const p = parseHlc(last);
      this.pt = p.pt;
      this.counter = p.counter;
    }
  }

  private bump(): void {
    this.counter += 1;
    if (this.counter > MAX_COUNTER) {
      this.pt += 1;
      this.counter = 0;
    }
  }

  /** A new stamp, always greater than every stamp this clock has produced or received. */
  now(): string {
    const wall = this.wallClock();
    if (wall > this.pt) {
      this.pt = wall;
      this.counter = 0;
    } else {
      this.bump();
    }
    return formatHlc(this.pt, this.counter, this.deviceId);
  }

  /** Moves the clock forward after seeing a stamp from another device. */
  receive(remoteHlc: string): void {
    const remote = parseHlc(remoteHlc);
    if (remote.pt > this.pt || (remote.pt === this.pt && remote.counter > this.counter)) {
      this.pt = remote.pt;
      this.counter = remote.counter;
    }
  }

  /** The latest stamp without advancing (for persisting). */
  peek(): string {
    return formatHlc(this.pt, this.counter, this.deviceId);
  }
}
