import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const jsQR = require('jsqr');
const { TotpSetup } = require('../dist/nodes/TotpSetup/TotpSetup.node.js');
const { TotpVerify } = require('../dist/nodes/TotpVerify/TotpVerify.node.js');
const { totp } = require('../dist/nodes/shared/totp.js');

/** Runs a node the way n8n does, with a minimal stand-in for the execution context. */
function execute(Node, parameters, items = [{ json: {} }], { continueOnFail = false } = {}) {
	const context = {
		getInputData: () => items,
		getNodeParameter: (name, itemIndex, fallback) => {
			const values = Array.isArray(parameters) ? parameters[itemIndex] : parameters;
			return values[name] === undefined ? fallback : values[name];
		},
		getNode: () => ({
			id: '1',
			name: 'Test',
			type: 'test',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => continueOnFail,
		helpers: {
			prepareBinaryData: async (buffer, fileName, mimeType) => ({
				data: buffer.toString('base64'),
				fileName,
				mimeType,
			}),
		},
	};
	return new Node().execute.call(context);
}

const setupParameters = {
	issuer: 'Acme Portal',
	accountName: 'jane@example.com',
	generateQrCode: true,
	qrCodeFormat: 'png',
	qrCodeOutput: 'both',
	binaryPropertyName: 'qrCode',
	options: {},
};

test('package.json registers the nodes that the build produces', () => {
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(pkg.n8n.nodes.length, 2);
	for (const file of pkg.n8n.nodes) {
		assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
		assert.ok(existsSync(new URL(`../${file.replace(/\.js$/, '.json')}`, import.meta.url)));
	}
	for (const Node of [TotpSetup, TotpVerify]) {
		const { icon } = new Node().description;
		for (const path of Object.values(icon)) {
			const folder = Node === TotpSetup ? 'TotpSetup' : 'TotpVerify';
			const file = new URL(`../dist/nodes/${folder}/${path.replace('file:', '')}`, import.meta.url);
			assert.ok(existsSync(file), path);
		}
	}
});

test('TOTP Setup returns secret, URI and QR code and keeps the input data', async () => {
	const [[item]] = await execute(TotpSetup, setupParameters, [
		{ json: { userId: 42 }, binary: { avatar: { data: '', mimeType: 'image/png' } } },
	]);

	assert.equal(item.json.userId, 42);
	assert.match(item.json.secret, /^[A-Z2-7]{32}$/);
	assert.equal(
		item.json.otpauthUri,
		`otpauth://totp/Acme%20Portal:jane%40example.com?secret=${item.json.secret}&issuer=Acme%20Portal&algorithm=SHA1&digits=6&period=30`,
	);
	assert.deepEqual(
		[
			item.json.issuer,
			item.json.accountName,
			item.json.algorithm,
			item.json.digits,
			item.json.period,
		],
		['Acme Portal', 'jane@example.com', 'SHA1', 6, 30],
	);
	assert.deepEqual(item.pairedItem, { item: 0 });

	assert.ok(item.binary.avatar, 'existing binary data is kept');
	assert.equal(item.binary.qrCode.mimeType, 'image/png');
	assert.equal(item.binary.qrCode.fileName, 'totp-qr-code.png');
	assert.equal(item.json.qrCodeDataUrl, `data:image/png;base64,${item.binary.qrCode.data}`);
	assert.ok(item.json.qrCodeDataUrl.length < 40_000);
});

test('TOTP Setup honors format, output and option settings', async () => {
	const [[svg]] = await execute(TotpSetup, {
		...setupParameters,
		qrCodeFormat: 'svg',
		qrCodeOutput: 'dataUrl',
		options: { algorithm: 'SHA256', digits: 8, period: 60, secretLength: 32 },
	});
	assert.equal(svg.binary, undefined);
	assert.ok(svg.json.qrCodeDataUrl.startsWith('data:image/svg+xml;base64,'));
	assert.ok(
		Buffer.from(svg.json.qrCodeDataUrl.split(',')[1], 'base64').toString().startsWith('<svg '),
	);
	assert.match(svg.json.secret, /^[A-Z2-7]{52}$/);
	assert.ok(svg.json.otpauthUri.endsWith('&algorithm=SHA256&digits=8&period=60'));

	const [[binaryOnly]] = await execute(TotpSetup, {
		...setupParameters,
		qrCodeOutput: 'binary',
		binaryPropertyName: 'code',
	});
	assert.equal(binaryOnly.json.qrCodeDataUrl, undefined);
	assert.ok(binaryOnly.binary.code);

	const [[noQr]] = await execute(TotpSetup, { ...setupParameters, generateQrCode: false });
	assert.equal(noQr.binary, undefined);
	assert.equal(noQr.json.qrCodeDataUrl, undefined);
	assert.ok(noQr.json.secret);
});

test('every item gets its own secret', async () => {
	const [items] = await execute(TotpSetup, setupParameters, [
		{ json: {} },
		{ json: {} },
		{ json: {} },
	]);
	assert.equal(new Set(items.map((item) => item.json.secret)).size, 3);
	assert.deepEqual(
		items.map((item) => item.pairedItem.item),
		[0, 1, 2],
	);
});

test('the QR code from TOTP Setup leads to codes that TOTP Verify accepts', async () => {
	const [[setup]] = await execute(TotpSetup, { ...setupParameters, qrCodeOutput: 'dataUrl' });

	// What an authenticator app does: scan the picture, read the secret from the URI.
	const svgSetup = await execute(TotpSetup, {
		...setupParameters,
		qrCodeFormat: 'svg',
		qrCodeOutput: 'dataUrl',
		options: { qrCodeModuleSize: 4 },
	});
	const svg = Buffer.from(svgSetup[0][0].json.qrCodeDataUrl.split(',')[1], 'base64').toString();
	const total = Number(svg.match(/viewBox="0 0 (\d+)/)[1]);
	const scale = 4;
	const width = total * scale;
	const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
	for (const [, x, y, length] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
		for (let py = y * scale; py < (Number(y) + 1) * scale; py++) {
			for (let px = x * scale; px < (Number(x) + Number(length)) * scale; px++) {
				pixels.fill(0, (py * width + px) * 4, (py * width + px) * 4 + 3);
			}
		}
	}
	const scanned = new URL(jsQR(pixels, width, width).data);
	assert.equal(scanned.href, svgSetup[0][0].json.otpauthUri);
	assert.equal(scanned.searchParams.get('secret'), svgSetup[0][0].json.secret);

	const secret = setup.json.secret;
	const settings = { algorithm: 'SHA1', digits: 6, period: 30 };
	const code = totp(secret, settings);
	const wrong = code === '000000' ? '000001' : '000000';

	const [[valid, invalid]] = await execute(
		TotpVerify,
		[
			{ secret, code, options: {} },
			{ secret, code: wrong, options: {} },
		],
		[{ json: { userId: 1 } }, { json: { userId: 2 } }],
	);

	assert.equal(valid.json.isValid, true);
	assert.equal(valid.json.delta, 0);
	assert.equal(valid.json.timeStep, Math.floor(Date.now() / 30000));
	assert.equal(valid.json.userId, 1);
	assert.deepEqual(invalid.json, { userId: 2, isValid: false, delta: null, timeStep: null });

	const [[replayed]] = await execute(TotpVerify, {
		secret,
		code,
		options: { lastUsedTimeStep: valid.json.timeStep },
	});
	assert.equal(replayed.json.isValid, false);
});

test('errors stop the node or, with Continue On Fail, are returned per item', async () => {
	await assert.rejects(
		execute(TotpVerify, { secret: 'not base32!', code: '123456', options: {} }),
		/not valid Base32/,
	);
	await assert.rejects(
		execute(TotpSetup, { ...setupParameters, issuer: 'A:B' }),
		/must not contain a colon/,
	);

	const [items] = await execute(
		TotpVerify,
		[
			{ secret: '', code: '123456', options: {} },
			{ secret: 'JBSWY3DPEHPK3PXP', code: '123456', options: {} },
		],
		[{ json: {} }, { json: {} }],
		{ continueOnFail: true },
	);
	assert.match(items[0].json.error, /empty/);
	assert.deepEqual(items[0].pairedItem, { item: 0 });
	assert.equal(typeof items[1].json.isValid, 'boolean');
});
