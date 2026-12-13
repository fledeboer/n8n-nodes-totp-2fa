import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { inflateSync, crc32 } from 'node:zlib';

const require = createRequire(import.meta.url);
const jsQR = require('jsqr');
const referenceQr = require('qrcode');
const { encodeQrCode, qrByteCapacity } = require('../dist/nodes/shared/qrcode.js');
const { renderQrPng, renderQrSvg } = require('../dist/nodes/shared/qrImage.js');

const URI =
	'otpauth://totp/Acme%20Portal:jane%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Acme%20Portal&algorithm=SHA1&digits=6&period=30';

/** Draws the matrix into an RGBA bitmap and reads it back with an independent decoder. */
function decodeMatrix(modules, scale = 4, margin = 4) {
	const width = (modules.length + margin * 2) * scale;
	const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
	modules.forEach((row, r) =>
		row.forEach((dark, c) => {
			if (!dark) return;
			for (let y = (r + margin) * scale; y < (r + margin + 1) * scale; y++) {
				for (let x = (c + margin) * scale; x < (c + margin + 1) * scale; x++) {
					pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
				}
			}
		}),
	);
	return jsQR(pixels, width, width, { inversionAttempts: 'dontInvert' });
}

function textOfLength(length) {
	let text = '';
	for (let i = 0; text.length < length; i++) text += (i * 7919).toString(36);
	return text.slice(0, length);
}

const toMatrix = (bitMatrix) =>
	Array.from({ length: bitMatrix.size }, (_, row) =>
		Uint8Array.from({ length: bitMatrix.size }, (_, col) => bitMatrix.get(row, col)),
	);

for (const level of ['L', 'M', 'Q', 'H']) {
	test(`every version equals the reference encoder at error correction level ${level}`, () => {
		for (let version = 1; version <= 40; version++) {
			const capacity = qrByteCapacity(version, level);

			// Filled to the last byte, and one byte less.
			for (const length of [capacity, capacity - 1]) {
				const text = textOfLength(length);
				const qr = encodeQrCode(text, level);
				assert.equal(qr.version, version, `version for ${length} bytes`);
				assert.equal(qr.size, version * 4 + 17);

				const reference = referenceQr.create([{ data: Buffer.from(text), mode: 'byte' }], {
					errorCorrectionLevel: level,
					maskPattern: qr.mask,
				});
				assert.equal(reference.version, version);
				assert.deepEqual(qr.modules, toMatrix(reference.modules), `${version}-${level}`);
			}
		}
	});

	test(`an independent decoder reads the codes at error correction level ${level}`, () => {
		// Versions 1-20 hold up to 858 bytes, far more than any otpauth URI.
		for (let version = 1; version <= 20; version++) {
			const text = textOfLength(qrByteCapacity(version, level));
			const decoded = decodeMatrix(encodeQrCode(text, level).modules);
			assert.ok(decoded, `version ${version}-${level} is readable`);
			assert.equal(decoded.data, text);
			assert.equal(decoded.version, version);
		}
	});
}

test('capacities match the published byte-mode table', () => {
	const published = {
		L: { 1: 17, 2: 32, 7: 154, 10: 271, 27: 1465, 40: 2953 },
		M: { 1: 14, 2: 26, 7: 122, 10: 213, 27: 1125, 40: 2331 },
		Q: { 1: 11, 2: 20, 7: 86, 10: 151, 27: 805, 40: 1663 },
		H: { 1: 7, 2: 14, 7: 64, 10: 119, 27: 625, 40: 1273 },
	};
	for (const [level, table] of Object.entries(published)) {
		for (const [version, bytes] of Object.entries(table)) {
			assert.equal(qrByteCapacity(Number(version), level), bytes, `${version}-${level}`);
		}
	}
	assert.throws(() => encodeQrCode('x'.repeat(2954), 'L'), /too long/);
});

test('UTF-8 text survives the round trip', () => {
	const text = 'otpauth://totp/Zoll%20%26%20Co:müller@example.com?secret=ABC – ✓';
	assert.equal(decodeMatrix(encodeQrCode(text, 'Q').modules).data, text);
});

test('the PNG is a valid image that scans', () => {
	const qr = encodeQrCode(URI, 'M');
	const scale = 5;
	const margin = 4;
	const png = renderQrPng(qr.modules, { scale, margin });
	const width = (qr.size + margin * 2) * scale;

	assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

	const chunks = {};
	for (let offset = 8; offset < png.length; ) {
		const length = png.readUInt32BE(offset);
		const type = png.toString('latin1', offset + 4, offset + 8);
		const data = png.subarray(offset + 8, offset + 8 + length);
		assert.equal(
			png.readUInt32BE(offset + 8 + length),
			crc32(png.subarray(offset + 4, offset + 8 + length)),
			`CRC of ${type}`,
		);
		chunks[type] = data;
		offset += 12 + length;
	}
	assert.deepEqual(Object.keys(chunks), ['IHDR', 'IDAT', 'IEND']);
	assert.equal(chunks.IHDR.readUInt32BE(0), width);
	assert.equal(chunks.IHDR.readUInt32BE(4), width);
	assert.deepEqual([...chunks.IHDR.subarray(8)], [1, 0, 0, 0, 0]);

	const raw = inflateSync(chunks.IDAT);
	const rowLength = 1 + Math.ceil(width / 8);
	assert.equal(raw.length, rowLength * width);

	const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
	for (let y = 0; y < width; y++) {
		assert.equal(raw[y * rowLength], 0, 'filter type none');
		for (let x = 0; x < width; x++) {
			const white = (raw[y * rowLength + 1 + (x >> 3)] >> (7 - (x & 7))) & 1;
			if (!white) pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
		}
	}
	assert.equal(jsQR(pixels, width, width).data, URI);

	// Stays small: a large code has to fit into several stored deflate blocks.
	assert.ok(png.length < 40_000, `PNG has ${png.length} bytes`);
	const large = renderQrPng(encodeQrCode('x'.repeat(2000), 'L').modules, { scale: 10, margin: 4 });
	assert.equal(inflateSync(large.subarray(41, large.length - 16)).length > 65535, true);
});

test('the SVG draws exactly the dark modules', () => {
	const qr = encodeQrCode(URI, 'M');
	const margin = 2;
	const svg = renderQrSvg(qr.modules, { scale: 6, margin });
	const total = qr.size + margin * 2;

	assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
	assert.ok(svg.includes(`viewBox="0 0 ${total} ${total}"`));
	assert.ok(svg.includes(`width="${total * 6}"`));

	const drawn = qr.modules.map((row) => new Uint8Array(row.length));
	for (const [, x, y, length] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
		for (let i = 0; i < Number(length); i++) drawn[y - margin][x - margin + i] = 1;
	}
	assert.deepEqual(drawn, qr.modules);
});
