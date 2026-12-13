import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { TotpSetup } = require('../dist/nodes/TotpSetup/TotpSetup.node.js');
const { TotpVerify } = require('../dist/nodes/TotpVerify/TotpVerify.node.js');

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = JSON.parse(read('../examples/totp-test-workflow.json'));
const nodes = Object.fromEntries(workflow.nodes.map((node) => [node.name, node]));

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/** Runs the JavaScript of a Code node with the parts of the n8n sandbox that it uses. */
function runCodeNode(name, items) {
	const run = new AsyncFunction('$input', 'require', nodes[name].parameters.jsCode);
	return run({ first: () => items[0], all: () => items }, require);
}

/** Resolves the "={{ $json.field }}" expressions that the example workflow uses. */
function resolve(value, json) {
	if (typeof value === 'string' && value.startsWith('={{')) {
		return json[value.match(/^=\{\{ \$json\.(\w+) \}\}$/)[1]];
	}
	if (value && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [key, resolve(entry, json)]),
		);
	}
	return value;
}

/** Runs one of the TOTP nodes with the parameters stored in the workflow. */
function runTotpNode(Node, name, items) {
	return new Node().execute.call({
		getInputData: () => items,
		getNodeParameter: (parameter, itemIndex, fallback) => {
			const value = resolve(nodes[name].parameters[parameter], items[itemIndex].json);
			return value === undefined ? fallback : value;
		},
		getNode: () => ({
			id: '1',
			name,
			type: 'test',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => false,
		helpers: {
			prepareBinaryData: async (buffer, fileName, mimeType) => ({
				data: buffer.toString('base64'),
				fileName,
				mimeType,
			}),
		},
	});
}

test('the example workflow is one chain that uses both nodes of this package', () => {
	const chain = [];
	let name = workflow.nodes.find((node) => node.type === 'n8n-nodes-base.manualTrigger').name;
	while (name) {
		chain.push(name);
		name = workflow.connections[name]?.main[0][0]?.node;
	}
	assert.deepEqual(chain, [
		'Run Test',
		'Test User',
		'TOTP Setup',
		'Simulate Authenticator App',
		'TOTP Verify',
		'Evaluate',
		'Summary',
	]);

	for (const [name, Node] of [
		['TOTP Setup', TotpSetup],
		['TOTP Verify', TotpVerify],
	]) {
		const { description } = new Node();
		assert.equal(nodes[name].type, `n8n-nodes-totp-2fa.${description.name}`);
		assert.ok(description.version.includes(nodes[name].typeVersion));

		// Every parameter in the workflow exists in the node, options included.
		const known = Object.fromEntries(description.properties.map((p) => [p.name, p]));
		for (const [parameter, value] of Object.entries(nodes[name].parameters)) {
			assert.ok(known[parameter], `${name} has a parameter "${parameter}"`);
			if (parameter === 'options') {
				const options = known.options.options.map((option) => option.name);
				for (const option of Object.keys(value)) {
					assert.ok(options.includes(option), `${name} has an option "${option}"`);
				}
			}
		}
	}
});

test('the example workflow passes all of its own test cases', async () => {
	const user = Object.fromEntries(
		nodes['Test User'].parameters.assignments.assignments.map(({ name, value }) => [name, value]),
	);

	const [setup] = await runTotpNode(TotpSetup, 'TOTP Setup', [{ json: user }]);
	assert.ok(setup[0].binary.qrCode, 'the QR code for a real authenticator app is there');

	const cases = await runCodeNode('Simulate Authenticator App', setup);
	const [verified] = await runTotpNode(TotpVerify, 'TOTP Verify', cases);
	const evaluated = await runCodeNode('Evaluate', verified);
	const [summary] = await runCodeNode('Summary', evaluated);

	assert.equal(evaluated.length, 8);
	assert.deepEqual(
		evaluated.map((item) => item.json.isValid),
		[true, true, true, true, false, false, false, true],
	);
	assert.deepEqual(summary.json, {
		result: 'ALL TESTS PASSED',
		testCount: 8,
		passed: 8,
		failed: [],
	});
});

test('the README shows the same workflow as the example file', () => {
	const readme = read('../README.md');
	const block = readme.match(/<summary>Workflow JSON<\/summary>\s+```json\n([\s\S]+?)\n```/);
	assert.ok(block, 'the README contains the workflow JSON');
	assert.deepEqual(JSON.parse(block[1]), workflow);
});
