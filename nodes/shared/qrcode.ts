// QR code encoder without external libraries (ISO/IEC 18004, model 2).
// Byte mode, versions 1-40, all four error correction levels.

export type QrErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

/** Square matrix of modules, indexed [row][column]. 1 = dark, 0 = light. */
export type QrMatrix = Uint8Array[];

export interface QrCode {
	version: number;
	size: number;
	errorCorrectionLevel: QrErrorCorrectionLevel;
	mask: number;
	modules: QrMatrix;
}

const MIN_VERSION = 1;
const MAX_VERSION = 40;

// Index = version, index 0 is unused.
const EC_CODEWORDS_PER_BLOCK: Record<QrErrorCorrectionLevel, number[]> = {
	L: [
		-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
		30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
	M: [
		-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
		28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
	],
	Q: [
		-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
		30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
	H: [
		-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
		30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
};

const EC_BLOCKS: Record<QrErrorCorrectionLevel, number[]> = {
	L: [
		-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
		15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
	],
	M: [
		-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23,
		25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
	],
	Q: [
		-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
		34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
	],
	H: [
		-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35,
		37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
	],
};

// The two bits that identify the level inside the format information.
const EC_FORMAT_BITS: Record<QrErrorCorrectionLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

// ── Galois field GF(256) for Reed-Solomon ───────────────────────────────────

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
	let x = 1;
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = x;
		GF_LOG[x] = i;
		x <<= 1;
		if (x & 0x100) x ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a: number, b: number): number => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

function rsGenerator(degree: number): Uint8Array {
	let generator = new Uint8Array([1]);
	for (let i = 0; i < degree; i++) {
		const next = new Uint8Array(generator.length + 1);
		for (let j = 0; j < generator.length; j++) {
			next[j] ^= generator[j];
			next[j + 1] ^= gfMul(generator[j], GF_EXP[i]);
		}
		generator = next;
	}
	return generator;
}

/** Returns the error correction codewords for one block of data codewords. */
function rsEncode(data: Uint8Array, ecLength: number): Uint8Array {
	const generator = rsGenerator(ecLength);
	const remainder = new Uint8Array(data.length + ecLength);
	remainder.set(data);

	for (let i = 0; i < data.length; i++) {
		const factor = remainder[i];
		if (factor === 0) continue;
		for (let j = 1; j < generator.length; j++) {
			remainder[i + j] ^= gfMul(generator[j], factor);
		}
	}

	return remainder.slice(data.length);
}

// ── Capacity ────────────────────────────────────────────────────────────────

const sizeOf = (version: number): number => version * 4 + 17;

function alignmentPositions(version: number): number[] {
	if (version === 1) return [];

	const count = Math.floor(version / 7) + 2;
	const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
	const positions = [6];
	for (let pos = sizeOf(version) - 7; positions.length < count; pos -= step) {
		positions.splice(1, 0, pos);
	}
	return positions;
}

/** Number of modules that are left for data and error correction after all function patterns. */
function rawDataModules(version: number): number {
	let result = (16 * version + 128) * version + 64;
	if (version >= 2) {
		const count = Math.floor(version / 7) + 2;
		result -= (25 * count - 10) * count - 55;
		if (version >= 7) result -= 36;
	}
	return result;
}

function dataCodewords(version: number, level: QrErrorCorrectionLevel): number {
	return (
		Math.floor(rawDataModules(version) / 8) -
		EC_CODEWORDS_PER_BLOCK[level][version] * EC_BLOCKS[level][version]
	);
}

const lengthBits = (version: number): number => (version < 10 ? 8 : 16);

/** Number of bytes of text that fit into a version, after the mode and length header. */
export function qrByteCapacity(version: number, level: QrErrorCorrectionLevel): number {
	return Math.floor((dataCodewords(version, level) * 8 - 4 - lengthBits(version)) / 8);
}

/** Smallest version that holds the given number of bytes. */
function chooseVersion(byteLength: number, level: QrErrorCorrectionLevel): number {
	for (let version = MIN_VERSION; version <= MAX_VERSION; version++) {
		if (byteLength <= qrByteCapacity(version, level)) return version;
	}
	throw new Error(
		`The text is too long for a QR code with error correction level ${level} (${byteLength} bytes)`,
	);
}

// ── Codewords ───────────────────────────────────────────────────────────────

function buildDataCodewords(
	data: Uint8Array,
	version: number,
	level: QrErrorCorrectionLevel,
): Uint8Array {
	const capacity = dataCodewords(version, level);
	const bits: number[] = [];
	const write = (value: number, length: number) => {
		for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
	};

	write(0b0100, 4); // byte mode
	write(data.length, lengthBits(version));
	for (const byte of data) write(byte, 8);

	write(0, Math.min(4, capacity * 8 - bits.length)); // terminator
	while (bits.length % 8 !== 0) bits.push(0);

	const codewords = new Uint8Array(capacity);
	for (let i = 0; i < bits.length; i++) {
		codewords[i >>> 3] |= bits[i] << (7 - (i & 7));
	}
	for (let i = bits.length / 8, pad = 0xec; i < capacity; i++, pad ^= 0xec ^ 0x11) {
		codewords[i] = pad;
	}

	return codewords;
}

/** Splits the data into blocks, adds error correction and interleaves everything. */
function addErrorCorrection(
	data: Uint8Array,
	version: number,
	level: QrErrorCorrectionLevel,
): Uint8Array {
	const blockCount = EC_BLOCKS[level][version];
	const ecLength = EC_CODEWORDS_PER_BLOCK[level][version];
	const rawCodewords = Math.floor(rawDataModules(version) / 8);
	const shortBlockCount = blockCount - (rawCodewords % blockCount);
	const shortDataLength = Math.floor(rawCodewords / blockCount) - ecLength;

	const blocks: Array<{ data: Uint8Array; ec: Uint8Array }> = [];
	for (let i = 0, offset = 0; i < blockCount; i++) {
		const length = shortDataLength + (i < shortBlockCount ? 0 : 1);
		const block = data.slice(offset, offset + length);
		offset += length;
		blocks.push({ data: block, ec: rsEncode(block, ecLength) });
	}

	const result = new Uint8Array(rawCodewords);
	let index = 0;
	for (let i = 0; i <= shortDataLength; i++) {
		for (const block of blocks) {
			if (i < block.data.length) result[index++] = block.data[i];
		}
	}
	for (let i = 0; i < ecLength; i++) {
		for (const block of blocks) result[index++] = block.ec[i];
	}

	return result;
}

// ── Matrix ──────────────────────────────────────────────────────────────────

const MASKS: Array<(row: number, col: number) => boolean> = [
	(r, c) => (r + c) % 2 === 0,
	(r) => r % 2 === 0,
	(_r, c) => c % 3 === 0,
	(r, c) => (r + c) % 3 === 0,
	(r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
	(r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
	(r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
	(r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

const newMatrix = (size: number): QrMatrix =>
	Array.from({ length: size }, () => new Uint8Array(size));

class MatrixBuilder {
	readonly size: number;

	readonly modules: QrMatrix;

	/** Marks finder, timing, alignment, format and version modules, which data must not touch. */
	readonly reserved: QrMatrix;

	constructor(
		private readonly version: number,
		private readonly level: QrErrorCorrectionLevel,
	) {
		this.size = sizeOf(version);
		this.modules = newMatrix(this.size);
		this.reserved = newMatrix(this.size);
		this.drawFunctionPatterns();
	}

	private set(row: number, col: number, dark: boolean | number): void {
		this.modules[row][col] = dark ? 1 : 0;
		this.reserved[row][col] = 1;
	}

	private drawFunctionPatterns(): void {
		const { size, version } = this;

		for (let i = 0; i < size; i++) {
			this.set(6, i, i % 2 === 0);
			this.set(i, 6, i % 2 === 0);
		}

		this.drawFinder(3, 3);
		this.drawFinder(3, size - 4);
		this.drawFinder(size - 4, 3);

		const positions = alignmentPositions(version);
		const last = positions.length - 1;
		for (let i = 0; i <= last; i++) {
			for (let j = 0; j <= last; j++) {
				const overlapsFinder =
					(i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
				if (!overlapsFinder) this.drawAlignment(positions[i], positions[j]);
			}
		}

		this.drawFormat(0); // reserves the area, the real mask is written later
		this.drawVersion();
	}

	/** Finder pattern with its light separator, centered on the given module. */
	private drawFinder(centerRow: number, centerCol: number): void {
		for (let dr = -4; dr <= 4; dr++) {
			for (let dc = -4; dc <= 4; dc++) {
				const row = centerRow + dr;
				const col = centerCol + dc;
				if (row < 0 || row >= this.size || col < 0 || col >= this.size) continue;
				const distance = Math.max(Math.abs(dr), Math.abs(dc));
				this.set(row, col, distance !== 2 && distance !== 4);
			}
		}
	}

	private drawAlignment(centerRow: number, centerCol: number): void {
		for (let dr = -2; dr <= 2; dr++) {
			for (let dc = -2; dc <= 2; dc++) {
				this.set(centerRow + dr, centerCol + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
			}
		}
	}

	/** Writes both copies of the 15 format bits (error correction level and mask). */
	drawFormat(mask: number): void {
		const { size } = this;
		const data = (EC_FORMAT_BITS[this.level] << 3) | mask;
		let remainder = data;
		for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
		const bits = ((data << 10) | remainder) ^ 0x5412;
		const bit = (i: number) => (bits >>> i) & 1;

		for (let i = 0; i <= 5; i++) this.set(i, 8, bit(i));
		this.set(7, 8, bit(6));
		this.set(8, 8, bit(7));
		this.set(8, 7, bit(8));
		for (let i = 9; i < 15; i++) this.set(8, 14 - i, bit(i));

		for (let i = 0; i < 8; i++) this.set(8, size - 1 - i, bit(i));
		for (let i = 8; i < 15; i++) this.set(size - 15 + i, 8, bit(i));
		this.set(size - 8, 8, 1); // dark module
	}

	/** Versions 7 and up carry two copies of an 18-bit version block. */
	private drawVersion(): void {
		if (this.version < 7) return;

		let remainder = this.version;
		for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
		const bits = (this.version << 12) | remainder;

		for (let i = 0; i < 18; i++) {
			const dark = (bits >>> i) & 1;
			const a = this.size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			this.set(a, b, dark);
			this.set(b, a, dark);
		}
	}

	/** Places the codewords in the zigzag pattern, starting at the bottom right. */
	drawCodewords(codewords: Uint8Array): void {
		const { size } = this;
		let index = 0;

		for (let right = size - 1; right >= 1; right -= 2) {
			if (right === 6) right = 5; // the vertical timing pattern is skipped
			const upward = ((size - 1 - right) & 2) === 0;

			for (let step = 0; step < size; step++) {
				const row = upward ? size - 1 - step : step;
				for (let col = right; col >= right - 1; col--) {
					if (this.reserved[row][col]) continue;
					if (index < codewords.length * 8) {
						this.modules[row][col] = (codewords[index >>> 3] >>> (7 - (index & 7))) & 1;
					}
					index++;
				}
			}
		}
	}

	/** XORs the mask over all data modules. Applying the same mask twice removes it again. */
	applyMask(mask: number): void {
		const fn = MASKS[mask];
		for (let row = 0; row < this.size; row++) {
			for (let col = 0; col < this.size; col++) {
				if (!this.reserved[row][col] && fn(row, col)) this.modules[row][col] ^= 1;
			}
		}
	}

	/** Penalty score of the current matrix, lower is better (ISO/IEC 18004 section 7.8.3). */
	penalty(): number {
		const { size, modules } = this;
		let score = 0;

		// Rule 1: runs of five or more modules of one color, rule 3: finder-like patterns.
		for (const byRow of [true, false]) {
			for (let i = 0; i < size; i++) {
				let run = 1;
				let history = 0;
				for (let j = 0; j < size; j++) {
					const current = byRow ? modules[i][j] : modules[j][i];
					history = ((history << 1) | current) & 0x7ff;

					if (j > 0) {
						const previous = byRow ? modules[i][j - 1] : modules[j - 1][i];
						if (current === previous) {
							run++;
							if (run === 5) score += 3;
							else if (run > 5) score++;
						} else {
							run = 1;
						}
					}

					// 10111010000 and 00001011101
					if (j >= 10 && (history === 0x5d0 || history === 0x05d)) score += 40;
				}
			}
		}

		// Rule 2: 2x2 blocks of one color.
		for (let row = 0; row < size - 1; row++) {
			for (let col = 0; col < size - 1; col++) {
				const color = modules[row][col];
				if (
					color === modules[row][col + 1] &&
					color === modules[row + 1][col] &&
					color === modules[row + 1][col + 1]
				) {
					score += 3;
				}
			}
		}

		// Rule 4: balance of dark and light modules.
		let dark = 0;
		for (const row of modules) for (const module of row) dark += module;
		score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;

		return score;
	}
}

// ── Public API ──────────────────────────────────────────────────────────────

export function encodeQrCode(text: string, level: QrErrorCorrectionLevel = 'M'): QrCode {
	if (!(level in EC_BLOCKS)) {
		throw new Error(`Unknown error correction level: ${String(level)}`);
	}

	const data = new Uint8Array(Buffer.from(text, 'utf8'));
	const version = chooseVersion(data.length, level);
	const codewords = addErrorCorrection(buildDataCodewords(data, version, level), version, level);

	const builder = new MatrixBuilder(version, level);
	builder.drawCodewords(codewords);

	let bestMask = 0;
	let bestPenalty = Infinity;
	for (let mask = 0; mask < MASKS.length; mask++) {
		builder.applyMask(mask);
		builder.drawFormat(mask);
		const penalty = builder.penalty();
		if (penalty < bestPenalty) {
			bestPenalty = penalty;
			bestMask = mask;
		}
		builder.applyMask(mask); // undo
	}

	builder.applyMask(bestMask);
	builder.drawFormat(bestMask);

	return {
		version,
		size: builder.size,
		errorCorrectionLevel: level,
		mask: bestMask,
		modules: builder.modules,
	};
}
