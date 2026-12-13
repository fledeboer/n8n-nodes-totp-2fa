import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { base32Decode, base32Encode } = require('../dist/nodes/shared/base32.js');
const {
	buildOtpauthUri,
	generateSecret,
	hotp,
	totp,
	verifyTotp,
} = require('../dist/nodes/shared/totp.js');

const settings = { algorithm: 'SHA1', digits: 6, period: 30 };

test('Base32 matches the RFC 4648 test vectors', () => {
	const vectors = {
		f: 'MY',
		fo: 'MZXQ',
		foo: 'MZXW6',
		foob: 'MZXW6YQ',
		fooba: 'MZXW6YTB',
		foobar: 'MZXW6YTBOI',
	};
	for (const [plain, encoded] of Object.entries(vectors)) {
		assert.equal(base32Encode(Buffer.from(plain)), encoded);
		assert.equal(base32Decode(encoded).toString(), plain);
	}
	assert.equal(base32Decode('mzxw 6ytb-oi======').toString(), 'foobar');
	assert.throws(() => base32Decode('MZXW1'), /not valid Base32/);
	assert.throws(() => base32Decode(''), /empty/);
});

test('TOTP matches the RFC 6238 test vectors', () => {
	const keys = {
		SHA1: Buffer.from('12345678901234567890'),
		SHA256: Buffer.from('12345678901234567890123456789012'),
		SHA512: Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'),
	};
	const vectors = [
		[59, { SHA1: '94287082', SHA256: '46119246', SHA512: '90693936' }],
		[1111111109, { SHA1: '07081804', SHA256: '68084774', SHA512: '25091201' }],
		[1111111111, { SHA1: '14050471', SHA256: '67062674', SHA512: '99943326' }],
		[1234567890, { SHA1: '89005924', SHA256: '91819424', SHA512: '93441116' }],
		[2000000000, { SHA1: '69279037', SHA256: '90698825', SHA512: '38618901' }],
		[20000000000, { SHA1: '65353130', SHA256: '77737706', SHA512: '47863826' }],
	];
	for (const [seconds, expected] of vectors) {
		for (const [algorithm, code] of Object.entries(expected)) {
			assert.equal(hotp(keys[algorithm], Math.floor(seconds / 30), 8, algorithm), code);
			assert.equal(
				totp(base32Encode(keys[algorithm]), { algorithm, digits: 8, period: 30 }, seconds * 1000),
				code,
			);
		}
	}
});

test('generated secrets are random Base32 strings of the requested size', () => {
	const secret = generateSecret();
	assert.match(secret, /^[A-Z2-7]{32}$/);
	assert.equal(base32Decode(secret).length, 20);
	assert.equal(base32Decode(generateSecret(32)).length, 32);
	assert.notEqual(generateSecret(), secret);
	assert.throws(() => generateSecret(8));
});

test('verification accepts codes inside the tolerance only', () => {
	const secret = generateSecret();
	const timestamp = 1_800_000_000_000;
	const at = (steps) => totp(secret, settings, timestamp + steps * 30_000);
	const verify = (code, extra = {}) =>
		verifyTotp({ ...settings, secret, code, window: 1, timestamp, ...extra });

	assert.deepEqual(verify(at(0)), { isValid: true, delta: 0, timeStep: 60_000_000 });
	assert.deepEqual(verify(at(-1)), { isValid: true, delta: -1, timeStep: 59_999_999 });
	assert.equal(verify(at(1)).delta, 1);
	assert.equal(verify(at(2)).isValid, false);
	assert.equal(verify(at(-2)).isValid, false);
	assert.equal(verify(at(-2), { window: 2 }).isValid, true);
	assert.equal(verify(at(-1), { window: 0 }).isValid, false);
});

test('verification tolerates formatting and rejects everything that is not a code', () => {
	const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // RFC 6238 SHA1 key
	const timestamp = 1111111109 * 1000; // 6-digit code 081804, has a leading zero
	const verify = (code) => verifyTotp({ ...settings, secret, code, window: 0, timestamp }).isValid;

	assert.equal(verify('081804'), true);
	assert.equal(verify(' 081 804 '), true);
	assert.equal(verify(81804), true, 'numeric input that lost its leading zero');
	assert.equal(verify('81804'), true);
	for (const bad of ['081805', '', 'abcdef', '0818040', null, undefined, {}, '08180a']) {
		assert.equal(verify(bad), false, String(bad));
	}
	assert.throws(() => verifyTotp({ ...settings, secret: '!!', code: '1', window: 1 }));
});

test('a used time step blocks the reuse of a code', () => {
	const secret = generateSecret();
	const timestamp = 1_800_000_000_000;
	const code = totp(secret, settings, timestamp);
	const base = { ...settings, secret, code, window: 1, timestamp };

	const first = verifyTotp(base);
	assert.equal(first.isValid, true);
	assert.equal(verifyTotp({ ...base, lastUsedTimeStep: first.timeStep }).isValid, false);
	assert.equal(verifyTotp({ ...base, lastUsedTimeStep: first.timeStep - 1 }).isValid, true);
});

test('the otpauth URI follows the key URI format', () => {
	const uri = buildOtpauthUri({
		...settings,
		issuer: 'Acme Portal',
		accountName: 'jane@example.com',
		secret: 'JBSWY3DPEHPK3PXP',
	});
	assert.equal(
		uri,
		'otpauth://totp/Acme%20Portal:jane%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Acme%20Portal&algorithm=SHA1&digits=6&period=30',
	);

	const parsed = new URL(uri);
	assert.equal(decodeURIComponent(parsed.pathname), '/Acme Portal:jane@example.com');
	assert.equal(parsed.searchParams.get('issuer'), 'Acme Portal');

	assert.throws(() =>
		buildOtpauthUri({ ...settings, issuer: 'A:B', accountName: 'x', secret: 'A' }),
	);
	assert.throws(() => buildOtpauthUri({ ...settings, issuer: 'A', accountName: ' ', secret: 'A' }));
});
