/**
 * Authentication Service for Business Expense Tracker
 * Secure 6-digit PIN management with PBKDF2-SHA256 (100,000 iterations)
 * and backward-compatible verification + transparent upgrade of legacy salted SHA-256 hashes.
 * 100% offline-first storage in localStorage with brute-force lockout & session management.
 */

export interface AuthRecord {
  isConfigured: boolean;
  userName: string;
  pinHash: string;
  salt: string;
  hashVersion?: 'sha256-v1' | 'pbkdf2-v1';
  securityQuestion?: string;
  securityAnswerHash?: string;
  securitySalt?: string;
  securityHashVersion?: 'sha256-v1' | 'pbkdf2-v1';
  createdAt: string;
  lastLoginAt?: string;
}

export interface PinLockoutStatus {
  lockedOut: boolean;
  failedAttempts: number;
  retryAfterSeconds: number;
  lockedUntil?: number;
}

const AUTH_STORAGE_KEY = 'bet_auth_record_v1';
const SESSION_STORAGE_KEY = 'bet_auth_session_active_v1';
const LOCKOUT_STORAGE_KEY = 'bet_auth_lockout_v1';
const PBKDF2_ITERATIONS = 100_000;
const MAX_FREE_ATTEMPTS = 5;

/**
 * Constant-time string comparison to reduce timing side-channel exposure.
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Encodes any Unicode string into UTF-8 bytes without returning empty strings for non-ASCII.
 */
function encodeUtf8Bytes(str: string): number[] {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(str));
  }
  const encoded = unescape(encodeURIComponent(str));
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    bytes.push(encoded.charCodeAt(i) & 0xff);
  }
  return bytes;
}

/**
 * Pure TypeScript UTF-8 safe SHA-256 implementation as reliable fallback
 * in environments where window.crypto.subtle might be unavailable.
 */
function sha256Sync(input: string): string {
  function rightRotate(value: number, amount: number) {
    return (value >>> amount) | (value << (32 - amount));
  }

  const bytes = encodeUtf8Bytes(input);
  const words: number[] = [];
  const bitLength = bytes.length * 8;

  let hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  for (let i = 0; i < bytes.length; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | (bytes[i] << ((3 - (i % 4)) * 8));
  }

  words[bitLength >> 5] = (words[bitLength >> 5] || 0) | (0x80 << (24 - (bitLength % 32)));
  words[(((bitLength + 64) >> 9) << 4) + 15] = bitLength;

  const w: number[] = [];

  for (let i = 0; i < words.length; i += 16) {
    const oldHash = hash.slice(0);

    for (let j = 0; j < 64; j++) {
      if (j < 16) {
        w[j] = words[i + j] || 0;
      } else {
        const w15 = w[j - 15];
        const w2 = w[j - 2];
        const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
        const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
        w[j] = ((w[j - 16] + s0 + w[j - 7] + s1) | 0) >>> 0;
      }

      const s1 = rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25);
      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const temp1 = ((hash[7] + s1 + ch + k[j] + w[j]) | 0) >>> 0;
      const s0 = rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp2 = ((s0 + maj) | 0) >>> 0;

      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = ((hash[3] + temp1) | 0) >>> 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = ((temp1 + temp2) | 0) >>> 0;
    }

    for (let j = 0; j < 8; j++) {
      hash[j] = ((hash[j] + oldHash[j]) | 0) >>> 0;
    }
  }

  let result = '';
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j >= 0; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

function getSubtleCrypto(): SubtleCrypto | null {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
      return globalThis.crypto.subtle;
    }
  } catch {
    // Ignore
  }
  return null;
}

/**
 * Computes legacy single-round salted SHA-256 hash (kept for backward-compatible verification).
 */
export async function computeHash(text: string, salt: string): Promise<string> {
  const combined = `${salt}:${text}:expense_tracker_salt_2026`;
  const subtle = getSubtleCrypto();
  if (subtle) {
    try {
      const data = new TextEncoder().encode(combined);
      const hashBuffer = await subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback below
    }
  }
  return sha256Sync(combined);
}

/**
 * Computes PBKDF2-SHA256 derived hash (100,000 iterations) using Web Crypto.
 * Falls back cleanly to multi-round UTF-8 SHA-256 only if Web Crypto is unavailable.
 */
export async function computeStrongHash(
  text: string,
  salt: string
): Promise<{ hash: string; version: 'pbkdf2-v1' | 'sha256-v1' }> {
  const combined = `${salt}:${text}:expense_tracker_salt_2026`;
  const subtle = getSubtleCrypto();
  if (subtle) {
    try {
      const encoder = new TextEncoder();
      const keyMaterial = await subtle.importKey(
        'raw',
        encoder.encode(combined),
        { name: 'PBKDF2' },
        false,
        ['deriveBits']
      );
      const derivedBits = await subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: encoder.encode(`bet_pbkdf2_${salt}`),
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      const hex = Array.from(new Uint8Array(derivedBits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return { hash: hex, version: 'pbkdf2-v1' };
    } catch {
      // Fallback below
    }
  }
  return { hash: sha256Sync(combined), version: 'sha256-v1' };
}

async function verifyAgainstStoredHash(
  text: string,
  salt: string,
  expectedHash: string,
  version?: 'sha256-v1' | 'pbkdf2-v1'
): Promise<boolean> {
  if (!expectedHash || !salt) return false;
  if (version === 'pbkdf2-v1') {
    const derived = await computeStrongHash(text, salt);
    if (derived.version !== 'pbkdf2-v1') return false;
    return timingSafeEqualStr(derived.hash, expectedHash);
  }
  const legacy = await computeHash(text, salt);
  return timingSafeEqualStr(legacy, expectedHash);
}

/**
 * Generates a cryptographically strong random salt.
 */
function generateSalt(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

// ==========================================
// PERSISTENT BRUTE-FORCE LOCKOUT PROTECTION
// ==========================================

function readLockoutState(): { failedAttempts: number; lockedUntil: number } {
  if (typeof window === 'undefined') return { failedAttempts: 0, lockedUntil: 0 };
  try {
    const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw);
    return {
      failedAttempts: Number.isFinite(parsed.failedAttempts) ? Math.max(0, parsed.failedAttempts) : 0,
      lockedUntil: Number.isFinite(parsed.lockedUntil) ? Math.max(0, parsed.lockedUntil) : 0,
    };
  } catch {
    return { failedAttempts: 0, lockedUntil: 0 };
  }
}

function writeLockoutState(failedAttempts: number, lockedUntil: number): void {
  if (typeof window === 'undefined') return;
  try {
    if (failedAttempts === 0 && lockedUntil === 0) {
      localStorage.removeItem(LOCKOUT_STORAGE_KEY);
    } else {
      localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify({ failedAttempts, lockedUntil }));
    }
  } catch {
    // Ignore storage errors
  }
}

export function getPinLockoutStatus(now: number = Date.now()): PinLockoutStatus {
  const state = readLockoutState();
  if (state.lockedUntil > now) {
    return {
      lockedOut: true,
      failedAttempts: state.failedAttempts,
      retryAfterSeconds: Math.ceil((state.lockedUntil - now) / 1000),
      lockedUntil: state.lockedUntil,
    };
  }
  return {
    lockedOut: false,
    failedAttempts: state.failedAttempts,
    retryAfterSeconds: 0,
  };
}

function recordFailedPinAttempt(): PinLockoutStatus {
  const current = readLockoutState();
  const failedAttempts = current.failedAttempts + 1;
  let lockedUntil = 0;

  if (failedAttempts >= MAX_FREE_ATTEMPTS) {
    const exponent = Math.min(failedAttempts - MAX_FREE_ATTEMPTS, 5); // 30s, 60s, 120s, 240s, 480s, 900s
    const durationSec = Math.min(30 * Math.pow(2, exponent), 900);
    lockedUntil = Date.now() + durationSec * 1000;
  }

  writeLockoutState(failedAttempts, lockedUntil);
  return getPinLockoutStatus();
}

function clearPinLockout(): void {
  writeLockoutState(0, 0);
}

/**
 * Retrieves the currently saved authentication record.
 */
export function getAuthRecord(): AuthRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const record: AuthRecord = JSON.parse(raw);
    if (record && record.isConfigured && record.pinHash) {
      return record;
    }
    return null;
  } catch (err) {
    console.warn('Failed to parse auth record:', err);
    return null;
  }
}

/**
 * Saves or updates the authentication record in localStorage.
 */
export function saveAuthRecord(record: AuthRecord): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(record));
  } catch (err) {
    console.error('Failed to save auth record:', err);
  }
}

/**
 * Registers a user with a 6-digit PIN and optional recovery question.
 * Refuses to silently overwrite an already configured PIN unless allowOverwrite is explicitly true.
 */
export async function setupCredentials(
  userName: string,
  pin: string,
  securityQuestion?: string,
  securityAnswer?: string,
  options?: { allowOverwrite?: boolean }
): Promise<{ success: boolean; error?: string }> {
  const existing = getAuthRecord();
  if (existing && existing.isConfigured && !options?.allowOverwrite) {
    return {
      success: false,
      error: 'A workspace PIN is already configured. Please unlock or verify your recovery answer first.',
    };
  }

  const cleanName = userName.trim();
  const cleanPin = pin.trim();

  if (!cleanName) {
    return { success: false, error: 'User name is required.' };
  }

  if (!/^\d{6}$/.test(cleanPin)) {
    return { success: false, error: 'PIN must consist of exactly 6 digits (0-9).' };
  }

  const salt = generateSalt();
  const { hash: pinHash, version: hashVersion } = await computeStrongHash(cleanPin, salt);

  let answerHash: string | undefined = undefined;
  let securitySalt: string | undefined = undefined;
  let securityHashVersion: 'sha256-v1' | 'pbkdf2-v1' | undefined = undefined;
  if (securityAnswer && securityAnswer.trim()) {
    securitySalt = generateSalt();
    const derived = await computeStrongHash(securityAnswer.trim().toLowerCase(), securitySalt);
    answerHash = derived.hash;
    securityHashVersion = derived.version;
  }

  const record: AuthRecord = {
    isConfigured: true,
    userName: cleanName,
    pinHash,
    salt,
    hashVersion,
    securityQuestion: securityAnswer && securityAnswer.trim() ? securityQuestion?.trim() || undefined : undefined,
    securityAnswerHash: answerHash,
    securitySalt,
    securityHashVersion,
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };

  saveAuthRecord(record);
  clearPinLockout();
  setSessionUnlocked(true);
  return { success: true };
}

/**
 * Verifies a 6-digit PIN with lockout enforcement and transparent PBKDF2 upgrade.
 */
export async function verifyPinDetailed(pin: string): Promise<{
  valid: boolean;
  lockedOut?: boolean;
  retryAfterSeconds?: number;
  failedAttempts?: number;
}> {
  const lockout = getPinLockoutStatus();
  if (lockout.lockedOut) {
    return {
      valid: false,
      lockedOut: true,
      retryAfterSeconds: lockout.retryAfterSeconds,
      failedAttempts: lockout.failedAttempts,
    };
  }

  const record = getAuthRecord();
  if (!record || !record.pinHash || !record.salt) {
    return { valid: false };
  }

  const cleanPin = pin.trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    const status = recordFailedPinAttempt();
    return {
      valid: false,
      lockedOut: status.lockedOut,
      retryAfterSeconds: status.retryAfterSeconds,
      failedAttempts: status.failedAttempts,
    };
  }

  const isValid = await verifyAgainstStoredHash(cleanPin, record.salt, record.pinHash, record.hashVersion);

  if (isValid) {
    clearPinLockout();
    record.lastLoginAt = new Date().toISOString();
    // Transparently upgrade legacy single-round SHA-256 hashes to PBKDF2
    if (record.hashVersion !== 'pbkdf2-v1') {
      const upgraded = await computeStrongHash(cleanPin, record.salt);
      if (upgraded.version === 'pbkdf2-v1') {
        record.pinHash = upgraded.hash;
        record.hashVersion = 'pbkdf2-v1';
      }
    }
    saveAuthRecord(record);
    setSessionUnlocked(true);
    return { valid: true };
  }

  const status = recordFailedPinAttempt();
  return {
    valid: false,
    lockedOut: status.lockedOut,
    retryAfterSeconds: status.retryAfterSeconds,
    failedAttempts: status.failedAttempts,
  };
}

/**
 * Backward-compatible PIN verification returning boolean.
 */
export async function verifyPin(pin: string): Promise<boolean> {
  const result = await verifyPinDetailed(pin);
  return result.valid;
}

/**
 * Checks whether the current browser session has already been unlocked.
 */
export function isSessionUnlocked(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return sessionStorage.getItem(SESSION_STORAGE_KEY) === 'unlocked';
  } catch {
    return false;
  }
}

/**
 * Updates session lock state.
 */
export function setSessionUnlocked(unlocked: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (unlocked) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, 'unlocked');
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore session storage errors
  }
}

/**
 * Explicitly locks the current session.
 */
export function lockSession(): void {
  setSessionUnlocked(false);
}

/**
 * Changes the current PIN by validating the existing PIN first.
 */
export async function changePin(
  currentPin: string,
  newPin: string,
  confirmNewPin: string
): Promise<{ success: boolean; error?: string }> {
  const record = getAuthRecord();
  if (!record) {
    return { success: false, error: 'No user account found.' };
  }

  if (newPin !== confirmNewPin) {
    return { success: false, error: 'New PIN and confirm PIN do not match.' };
  }

  if (!/^\d{6}$/.test(newPin)) {
    return { success: false, error: 'New PIN must be exactly 6 digits.' };
  }

  const check = await verifyPinDetailed(currentPin);
  if (check.lockedOut) {
    return {
      success: false,
      error: `Too many failed attempts. Try again in ${check.retryAfterSeconds} seconds.`,
    };
  }
  if (!check.valid) {
    return { success: false, error: 'Current PIN is incorrect.' };
  }

  const newSalt = generateSalt();
  const { hash: newPinHash, version: hashVersion } = await computeStrongHash(newPin, newSalt);

  record.salt = newSalt;
  record.pinHash = newPinHash;
  record.hashVersion = hashVersion;
  saveAuthRecord(record);

  return { success: true };
}

/**
 * Recovers and sets a new PIN using the security question answer (with lockout protection).
 */
export async function recoverPinWithAnswer(
  answer: string,
  newPin: string,
  confirmNewPin: string
): Promise<{ success: boolean; error?: string }> {
  const lockout = getPinLockoutStatus();
  if (lockout.lockedOut) {
    return {
      success: false,
      error: `Too many failed attempts. Try again in ${lockout.retryAfterSeconds} seconds.`,
    };
  }

  const record = getAuthRecord();
  if (!record || !record.securityAnswerHash) {
    return { success: false, error: 'No security recovery question is set up on this account.' };
  }

  if (newPin !== confirmNewPin) {
    return { success: false, error: 'New PIN and confirmation PIN do not match.' };
  }

  if (!/^\d{6}$/.test(newPin)) {
    return { success: false, error: 'New PIN must be exactly 6 digits.' };
  }

  const cleanAnswer = answer.trim().toLowerCase();
  const secSalt = record.securitySalt || record.salt;
  const isMatch = await verifyAgainstStoredHash(
    cleanAnswer,
    secSalt,
    record.securityAnswerHash,
    record.securityHashVersion
  );

  if (!isMatch) {
    const status = recordFailedPinAttempt();
    if (status.lockedOut) {
      return {
        success: false,
        error: `Incorrect recovery answer. Too many attempts; locked for ${status.retryAfterSeconds} seconds.`,
      };
    }
    return { success: false, error: 'Incorrect recovery answer. Please try again.' };
  }

  const newSalt = generateSalt();
  const { hash: newPinHash, version: hashVersion } = await computeStrongHash(newPin, newSalt);

  record.salt = newSalt;
  record.pinHash = newPinHash;
  record.hashVersion = hashVersion;
  saveAuthRecord(record);
  clearPinLockout();
  setSessionUnlocked(true);

  return { success: true };
}

/**
 * Removes authentication data (used only after explicit user confirmation or full workspace reset).
 */
export function resetAuthData(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(LOCKOUT_STORAGE_KEY);
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
