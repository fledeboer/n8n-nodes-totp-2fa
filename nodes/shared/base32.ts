const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Encodes bytes as RFC 4648 Base32 without padding (the form authenticator apps expect). */
export function base32Encode(data: Uint8Array): string {
	let result = '';
	let bits = 0;
	let value = 0;

	for (const byte of data) {
		value = ((value << 8) | byte) & 0xffff;
		bits += 8;

		while (bits >= 5) {
			result += ALPHABET[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}

	if (bits > 0) {
		result += ALPHABET[(value << (5 - bits)) & 31];
	}

	return result;
}

/**
 * Decodes an RFC 4648 Base32 string. Case, spaces, hyphens and trailing padding are ignored,
 * so secrets can be passed the way authenticator apps display them ("ABCD EFGH ...").
 */
export function base32Decode(input: string): Buffer {
	if (typeof input !== 'string') {
		throw new Error('The secret must be a Base32 string');
	}

	const normalized = input.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');

	if (normalized.length === 0) {
		throw new Error('The secret is empty');
	}

	const bytes: number[] = [];
	let bits = 0;
	let value = 0;

	for (const char of normalized) {
		const index = ALPHABET.indexOf(char);
		if (index === -1) {
			throw new Error(`The secret contains a character that is not valid Base32: "${char}"`);
		}

		value = ((value << 5) | index) & 0xfff;
		bits += 5;

		if (bits >= 8) {
			bytes.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}

	if (bytes.length === 0) {
		throw new Error('The secret is too short');
	}

	return Buffer.from(bytes);
}
