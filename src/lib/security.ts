/**
 * Segurança local: PIN opcional (hash SHA-256 com salt aleatório via WebCrypto).
 * O PIN nunca é armazenado em texto puro.
 */
import type { SecuritySettings } from '../domain/types';

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomSalt(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}:${pin}`);
}

export async function verifyPin(pin: string, sec: Pick<SecuritySettings, 'pinHash' | 'pinSalt'>): Promise<boolean> {
  if (!sec.pinHash) return true;
  return (await hashPin(pin, sec.pinSalt)) === sec.pinHash;
}

export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}
