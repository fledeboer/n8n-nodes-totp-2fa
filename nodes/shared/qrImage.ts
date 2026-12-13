// Renders a QR matrix as PNG or SVG without external libraries.

import type { QrMatrix } from './qrcode';

export interface QrImageOptions {
	/** Edge length of one module in pixels. */
	scale: number;
	/** Width of the light border around the code in modules. The standard asks for 4. */
	margin: number;
}

function assertImageOptions(options: QrImageOptions): void {
	if (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 50) {
		throw new Error('Module size must be a whole number between 1 and 50');
	}
	if (!Number.isInteger(options.margin) || options.margin < 0 || options.margin > 20) {
		throw new Error('Quiet zone must be a whole number between 0 and 20');
	}
}

// ── PNG ─────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
	let s1 = 1;
	let s2 = 0;
	for (const byte of bytes) {
		s1 = (s1 + byte) % 65521;
		s2 = (s2 + s1) % 65521;
	}
	return ((s2 << 16) | s1) >>> 0;
}

function uint32(value: number): Buffer {
	const buffer = Buffer.alloc(4);
	buffer.writeUInt32BE(value >>> 0);
	return buffer;
}

/** zlib stream made of stored (uncompressed) deflate blocks. */
function zlibStored(data: Buffer): Buffer {
	const BLOCK_SIZE = 65535;
	const parts: Buffer[] = [Buffer.from([0x78, 0x01])];

	for (let offset = 0; offset < data.length || offset === 0; offset += BLOCK_SIZE) {
		const block = data.subarray(offset, offset + BLOCK_SIZE);
		const header = Buffer.alloc(5);
		header[0] = offset + BLOCK_SIZE >= data.length ? 1 : 0;
		header.writeUInt16LE(block.length, 1);
		header.writeUInt16LE(~block.length & 0xffff, 3);
		parts.push(header, block);
	}

	parts.push(uint32(adler32(data)));
	return Buffer.concat(parts);
}

function pngChunk(type: string, data: Buffer): Buffer {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

/** Black-and-white PNG with one bit per pixel. */
export function renderQrPng(modules: QrMatrix, options: QrImageOptions): Buffer {
	assertImageOptions(options);
	const { scale, margin } = options;

	const size = modules.length;
	const pixels = (size + margin * 2) * scale;
	const rowLength = 1 + Math.ceil(pixels / 8); // filter byte + packed pixels
	const raw = Buffer.alloc(rowLength * pixels);

	// In 1-bit grayscale a set bit is white, so rows start white and dark modules clear bits.
	const whiteRow = Buffer.alloc(rowLength, 0xff);
	whiteRow[0] = 0;
	if (pixels % 8 !== 0) whiteRow[rowLength - 1] = (0xff << (8 - (pixels % 8))) & 0xff;

	for (let moduleRow = -margin; moduleRow < size + margin; moduleRow++) {
		const row = Buffer.from(whiteRow);

		if (moduleRow >= 0 && moduleRow < size) {
			for (let moduleCol = 0; moduleCol < size; moduleCol++) {
				if (!modules[moduleRow][moduleCol]) continue;
				const start = (moduleCol + margin) * scale;
				for (let x = start; x < start + scale; x++) {
					row[1 + (x >>> 3)] &= ~(0x80 >>> (x & 7));
				}
			}
		}

		const firstPixelRow = (moduleRow + margin) * scale;
		for (let y = firstPixelRow; y < firstPixelRow + scale; y++) {
			row.copy(raw, y * rowLength);
		}
	}

	const header = Buffer.concat([uint32(pixels), uint32(pixels), Buffer.from([1, 0, 0, 0, 0])]);

	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk('IHDR', header),
		pngChunk('IDAT', zlibStored(raw)),
		pngChunk('IEND', Buffer.alloc(0)),
	]);
}

// ── SVG ─────────────────────────────────────────────────────────────────────

/** Vector image, one path with a rectangle per horizontal run of dark modules. */
export function renderQrSvg(modules: QrMatrix, options: QrImageOptions): string {
	assertImageOptions(options);
	const { scale, margin } = options;

	const size = modules.length;
	const total = size + margin * 2;
	let path = '';

	for (let row = 0; row < size; row++) {
		for (let col = 0; col < size; col++) {
			if (!modules[row][col]) continue;
			let length = 1;
			while (col + length < size && modules[row][col + length]) length++;
			path += `M${col + margin} ${row + margin}h${length}v1h-${length}z`;
			col += length;
		}
	}

	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
		`width="${total * scale}" height="${total * scale}" shape-rendering="crispEdges">` +
		`<rect width="${total}" height="${total}" fill="#fff"/>` +
		`<path fill="#000" d="${path}"/></svg>`
	);
}
