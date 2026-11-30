/**
 * The optional phone bridge, seen from the app: start and stop the local server, offer a code
 * to dial on the phone, and collect SMS texts the phone handed over.
 * Nothing here dials or sends money; the phone page only fills the dialler for a person.
 */
import { invoke } from '@tauri-apps/api/core';

export interface BridgeInfo {
  port: number;
  ips: string[];
}

export interface BridgeStatus {
  running: boolean;
  port: number | null;
  last_seen_secs: number | null;
  pending: number;
}

export interface DialItem {
  id: string;
  /** Big line on the phone: the number being recharged. */
  title: string;
  sub: string;
  dial: string;
}

/** The phone counts as connected when its page asked for something this recently. */
export const PHONE_SEEN_SECS = 8;

export const startBridge = (port: number, token: string) =>
  invoke<BridgeInfo>('bridge_start', { port, token });
export const stopBridge = () => invoke<void>('bridge_stop');
export const pushDial = (item: DialItem) => invoke<void>('bridge_push', { item });
/** `at`: when the phone received the message (ms since 1970), when the helper app sent it. */
export const takeSms = () =>
  invoke<{ sender?: string; body: string; at?: number | null }[]>('bridge_take_sms');
export const bridgeStatus = () => invoke<BridgeStatus>('bridge_status');

/** Something the phone sent for the sale screen: a scanned barcode or spoken words. */
export interface PosInput {
  kind: 'barcode' | 'voice';
  text: string;
  /** Other ways the speech may have been heard, best first. */
  alts: string[];
  /** When the PC received it (ms since 1970). */
  at: number;
}
export const takePosInputs = () => invoke<PosInput[]>('bridge_take_pos');

/** A new pairing code: 12 letters and digits, without the easily confused ones. */
export function newPairingCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/** The address the phone opens. */
export const bridgeUrl = (ip: string, port: number, token: string) =>
  `http://${ip}:${port}/b/${token}/`;
