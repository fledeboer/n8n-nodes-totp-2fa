import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

import { base32Decode, base32Encode } from './base32';

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface TotpSettings {
	algorithm: TotpAlgorithm;
	digits: number;
	/** Length of one time step in seconds. */
	period: number;
}

export const DEFAULT_TOTP_SETTINGS: TotpSettings = {
	algorithm: 'SHA1',
	digits: 6,
	period: 30,
};

export interface OtpauthUriInput extends TotpSettings {
	issuer: string;
	accountName: string;
	secret: string;
}

export interface VerifyInput extends TotpSettings {
	secret: string;
	code: string;
	/** Number of time steps before and after the current one that are still accepted. */
	window: number;
	/** Codes from this time step or earlier are rejected (replay protection). */
	lastUsedTimeStep?: number;
	/** Unix time in milliseconds, defaults to now. */
	timestamp?: number;
}

export interface VerifyResult {
	isValid: boolean;
	/** Offset of the matching time step relative to the current one, null if no match. */
	delta: number | null;
	/** The time step the code belongs to, null if no match. Store it to block reuse. */
	timeStep: number | null;
}

export function assertTotpSettings(settings: TotpSettings): void {
	if (!['SHA1', 'SHA256', 'SHA512'].includes(settings.algorithm)) {
		throw new Error(`Unsupported algorithm: ${settings.algorithm}`);
	}
	if (!Number.isInteger(settings.digits) || settings.digits < 6 || settings.digits > 8) {
		throw new Error('Digits must be 6, 7 or 8');
	}
	if (!Number.isInteger(settings.period) || settings.period < 1) {
		throw new Error('Period must be a whole number of seconds greater than 0');
	}
}

/** Creates a random secret. 20 bytes (160 bit) is the size recommended by RFC 4226. */
export function generateSecret(byteLength = 20): string {
	if (!Number.isInteger(byteLength) || byteLength < 16 || byteLength > 64) {
		throw new Error('Secret length must be between 16 and 64 bytes');
	}
	return base32Encode(randomBytes(byteLength));
}

/** HOTP as defined in RFC 4226, with the hash choice of RFC 6238. */
export function hotp(
	key: Buffer,
	counter: number,
	digits: number,
	algorithm: TotpAlgorithm,
): string {
	const counterBytes = Buffer.alloc(8);
	counterBytes.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
	counterBytes.writeUInt32BE(counter >>> 0, 4);

	const hmac = createHmac(algorithm.toLowerCase(), key).update(counterBytes).digest();
	const offset = hmac[hmac.length - 1] & 0x0f;
	const binary = hmac.readUInt32BE(offset) & 0x7fffffff;

	return (binary % 10 ** digits).toString().padStart(digits, '0');
}

export function currentTimeStep(period: number, timestamp = Date.now()): number {
	return Math.floor(timestamp / 1000 / period);
}

/** The code that is valid at the given time (defaults to now). */
export function totp(secret: string, settings: TotpSettings, timestamp = Date.now()): string {
	assertTotpSettings(settings);
	return hotp(
		base32Decode(secret),
		currentTimeStep(settings.period, timestamp),
		settings.digits,
		settings.algorithm,
	);
}

/**
 * Brings user input into the form of a code: whitespace is dropped and numeric input that lost
 * its leading zeros (e.g. because a form field was parsed as a number) is padded again.
 * Returns null if the input cannot be a code.
 */
export function normalizeCode(code: unknown, digits: number): string | null {
	if (typeof code !== 'string' && typeof code !== 'number') return null;

	const cleaned = String(code).replace(/[\s-]/g, '');
	if (!/^\d+$/.test(cleaned) || cleaned.length > digits) return null;

	return cleaned.padStart(digits, '0');
}

export function verifyTotp(input: VerifyInput): VerifyResult {
	assertTotpSettings(input);
	if (!Number.isInteger(input.window) || input.window < 0 || input.window > 20) {
		throw new Error('Tolerance must be a whole number between 0 and 20');
	}

	const key = base32Decode(input.secret);
	const result: VerifyResult = { isValid: false, delta: null, timeStep: null };

	const code = normalizeCode(input.code, input.digits);
	if (code === null) return result;

	const codeBytes = Buffer.from(code);
	const now = currentTimeStep(input.period, input.timestamp);
	const lastUsed = input.lastUsedTimeStep ?? -1;

	// Every candidate is checked, even after a match, so the run time does not reveal which
	// time step matched.
	for (let delta = -input.window; delta <= input.window; delta++) {
		const timeStep = now + delta;
		if (timeStep < 0) continue;

		const candidate = Buffer.from(hotp(key, timeStep, input.digits, input.algorithm));
		const matches = timingSafeEqual(candidate, codeBytes);

		if (matches && timeStep > lastUsed && !result.isValid) {
			result.isValid = true;
			result.delta = delta;
			result.timeStep = timeStep;
		}
	}

	return result;
}

/**
 * Builds the otpauth:// URI that authenticator apps read from the QR code.
 * Format: https://github.com/google/google-authenticator/wiki/Key-Uri-Format
 */
export function buildOtpauthUri(input: OtpauthUriInput): string {
	assertTotpSettings(input);

	const issuer = input.issuer.trim();
	const accountName = input.accountName.trim();

	if (accountName === '') {
		throw new Error('Account Name must not be empty');
	}
	if (issuer.includes(':') || accountName.includes(':')) {
		throw new Error('Issuer and Account Name must not contain a colon');
	}

	const label =
		issuer === ''
			? encodeURIComponent(accountName)
			: `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;

	const query = [`secret=${input.secret}`];
	if (issuer !== '') query.push(`issuer=${encodeURIComponent(issuer)}`);
	query.push(`algorithm=${input.algorithm}`, `digits=${input.digits}`, `period=${input.period}`);

	return `otpauth://totp/${label}?${query.join('&')}`;
}
