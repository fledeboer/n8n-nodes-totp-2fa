# n8n-nodes-totp-2fa

This is an n8n community node package. It adds two nodes for two-factor authentication with time-based one-time passwords (TOTP, RFC 6238), the codes that apps like Google Authenticator, Microsoft Authenticator, Authy or 1Password show:

- **TOTP Setup** creates a secret for a user, the matching `otpauth://` URI and, if you want, a QR code of that URI.
- **TOTP Verify** checks a code that the user typed in against the stored secret.

The package has no runtime dependencies. Secrets, codes, the QR code and the PNG/SVG image are all produced with Node.js built-ins.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)  
[Credentials](#credentials)  
[Nodes](#nodes)  
[Usage](#usage)  
[Test workflow](#test-workflow)  
[Security notes](#security-notes)  
[Compatibility](#compatibility)  
[Development](#development)  
[Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation and install `n8n-nodes-totp-2fa`.

## Credentials

The nodes need no credentials and no authentication. They call no external service: secrets, codes and QR codes are computed inside n8n. The secret of a user is passed in as a node parameter, usually by an expression that reads it from your own database.

## Nodes

### TOTP Setup

Operation **Create Secret**: creates a new random secret for each incoming item.

| Parameter                | Description                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| Issuer                   | Name of your app or company. Authenticator apps show it next to the code.                    |
| Account Name             | Identifies the user in the authenticator app, usually the login name or email address.       |
| Generate QR Code         | Renders the otpauth URI as a QR code. On by default.                                         |
| QR Code Format           | PNG or SVG.                                                                                  |
| QR Code Output           | Binary file, data URL in the JSON, or both.                                                  |
| Put Output File in Field | Name of the binary field for the image, `qrCode` by default.                                 |
| Options                  | Algorithm, Digits, Period, Secret Length, QR Code Error Correction, Module Size, Quiet Zone. |

The node keeps the fields of the incoming item and adds:

| Field                                        | Content                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| `secret`                                     | The Base32 secret. Store it with the user.                                       |
| `otpauthUri`                                 | The URI that the QR code contains. Users can also type the secret in by hand.    |
| `issuer`, `accountName`                      | The values that went into the URI.                                               |
| `algorithm`, `digits`, `period`              | The TOTP settings. TOTP Verify has to use the same ones.                         |
| `qrCodeDataUrl`                              | The image as `data:image/...;base64,...`, ready for the `src` of an `<img>` tag. |
| binary field (`qrCode` unless you rename it) | The image as a file, `totp-qr-code.png` or `totp-qr-code.svg`.                   |

### TOTP Verify

Operation **Verify Code**: checks one code per incoming item.

| Parameter                           | Description                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| Secret                              | The Base32 secret stored for the user.                                                          |
| Code                                | The code the user entered. Spaces are ignored, lost leading zeros are restored.                 |
| Options → Tolerance (Time Steps)    | How many codes before and after the current one still count. Default 1, which is ±30 seconds.   |
| Options → Last Used Time Step       | Rejects codes from this time step or earlier, see [Security notes](#security-notes).            |
| Options → Algorithm, Digits, Period | Have to match the values used in TOTP Setup. Leave them alone if you did not change them there. |

The node keeps the fields of the incoming item and adds:

| Field      | Content                                                                              |
| ---------- | ------------------------------------------------------------------------------------ |
| `isValid`  | `true` if the code is accepted.                                                      |
| `delta`    | Which time step matched relative to now: `0`, `-1`, `1`, ... `null` without a match. |
| `timeStep` | The absolute time step of the accepted code, `null` without a match.                 |

A wrong code is a normal result (`isValid: false`), not an error. The node only fails if the secret is not valid Base32 or an option is out of range.

## Usage

**Enrolling a user**

1. Run **TOTP Setup** with your issuer and the user's login name.
2. Save `secret` with the user in your database, marked as not yet confirmed.
3. Show the QR code to the user (`qrCodeDataUrl` in an `<img>` tag, or the binary file) and offer `secret` as text for manual entry.
4. Ask for the first code and check it with **TOTP Verify**. Only switch two-factor authentication on for the user once this check succeeds, otherwise a failed scan locks the user out.

**Checking a login**

1. Load the user's `secret` and the last used time step from your database.
2. Run **TOTP Verify** with the secret, the entered code and the last used time step.
3. If `isValid` is `true`, save `timeStep` as the new last used time step and let the user in.

## Test workflow

[`examples/totp-test-workflow.json`](https://github.com/fledeboer/n8n-nodes-totp-2fa/blob/main/examples/totp-test-workflow.json) is a workflow that shows both nodes at work and checks them at the same time. Copy the JSON, paste it onto an empty n8n canvas and click **Execute workflow**. It needs no database, no credentials and no authenticator app.

**What it does**

1. **Test User** provides a user ID and an email address.
2. **TOTP Setup** creates the secret, the otpauth URI and the QR code for that user.
3. **Simulate Authenticator App** is a Code node that computes the codes of several time steps from the secret, the way an app would, and turns them into eight test cases.
4. **TOTP Verify** checks every test case with a tolerance of one time step.
5. **Evaluate** compares each result with the expectation, **Summary** reports `ALL TESTS PASSED` or lists the failed cases.

**The test cases**

| #   | Input                                                       | Expected result   | What it shows                                        |
| --- | ----------------------------------------------------------- | ----------------- | ---------------------------------------------------- |
| 1   | Current code                                                | valid, `delta` 0  | The normal case.                                     |
| 2   | Current code with a space, like `123 456`                   | valid, `delta` 0  | Formatting from the app does not matter.             |
| 3   | Code of the previous time step                              | valid, `delta` -1 | A code still counts for 30 seconds after it changed. |
| 4   | Code of the next time step                                  | valid, `delta` 1  | A phone clock that runs ahead is tolerated.          |
| 5   | Code that is two time steps old                             | rejected          | Codes expire once they leave the tolerance.          |
| 6   | Wrong code                                                  | rejected          | A wrong code is a result, not an error.              |
| 7   | Current code, its time step passed as _Last Used Time Step_ | rejected          | A code cannot be used twice.                         |
| 8   | Current code, the time step before it passed as last used   | valid, `delta` 0  | The next code works again after a used one.          |

To see the time dependence yourself, run the workflow twice more than 30 seconds apart: the codes and `timeStep` change, the results stay the same.

**Trying a real authenticator app:** open the output of **TOTP Setup**, view the binary file `qrCode` and scan it. The app has to show the same code as test case 1. If it does not, the clock of the n8n host or of the phone is off.

**Requirement:** the Code node loads Node.js' `crypto` module with `require`. On self-hosted n8n this needs `NODE_FUNCTION_ALLOW_BUILTIN=crypto` (or `*`) in the environment. The two TOTP nodes themselves do not depend on this setting.

<details>
<summary>Workflow JSON</summary>

```json
{
	"name": "TOTP test (n8n-nodes-totp-2fa)",
	"nodes": [
		{
			"parameters": {},
			"type": "n8n-nodes-base.manualTrigger",
			"typeVersion": 1,
			"position": [0, 0],
			"id": "88a97a11-a48c-4b17-b9c0-3b6c0bfcd4b7",
			"name": "Run Test"
		},
		{
			"parameters": {
				"assignments": {
					"assignments": [
						{
							"id": "f01c2ab7-b7fa-4379-9c45-646e325ae58b",
							"name": "userId",
							"value": "u-1001",
							"type": "string"
						},
						{
							"id": "0b0e50f7-a85a-44e4-bae6-30225d2e02aa",
							"name": "email",
							"value": "test.user@example.com",
							"type": "string"
						}
					]
				},
				"options": {}
			},
			"type": "n8n-nodes-base.set",
			"typeVersion": 3.4,
			"position": [220, 0],
			"id": "0d714f6b-63b9-43f5-91a7-f873eb51ff3c",
			"name": "Test User"
		},
		{
			"parameters": {
				"operation": "createSecret",
				"issuer": "TOTP Test",
				"accountName": "={{ $json.email }}",
				"generateQrCode": true,
				"qrCodeFormat": "png",
				"qrCodeOutput": "both",
				"binaryPropertyName": "qrCode",
				"options": {}
			},
			"type": "n8n-nodes-totp-2fa.totpSetup",
			"typeVersion": 1,
			"position": [440, 0],
			"id": "65ae91c3-594a-4271-b36a-48aafd9ba1dc",
			"name": "TOTP Setup"
		},
		{
			"parameters": {
				"jsCode": "// Plays the part of the authenticator app: computes the codes of several\n// time steps from the secret and builds the test cases for \"TOTP Verify\".\nconst crypto = require('crypto');\n\nconst setup = $input.first().json;\nconst { secret, algorithm, digits, period } = setup;\n\nfunction base32Decode(text) {\n  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';\n  let bits = '';\n  for (const char of text.toUpperCase().replace(/=+$/, '')) {\n    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');\n  }\n  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));\n}\n\nfunction codeFor(timeStep) {\n  const counter = Buffer.alloc(8);\n  counter.writeUInt32BE(Math.floor(timeStep / 0x100000000), 0);\n  counter.writeUInt32BE(timeStep >>> 0, 4);\n  const hmac = crypto.createHmac(algorithm.toLowerCase(), base32Decode(secret)).update(counter).digest();\n  const offset = hmac[hmac.length - 1] & 0x0f;\n  const value = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;\n  return value.toString().padStart(digits, '0');\n}\n\n// Shortly before a time step ends, wait for the next one so that the codes\n// are computed and verified within the same time step.\nconst msLeft = period * 1000 - (Date.now() % (period * 1000));\nif (msLeft < 5000 && typeof setTimeout === 'function') {\n  await new Promise((resolve) => setTimeout(resolve, msLeft + 250));\n}\n\nconst now = Math.floor(Date.now() / 1000 / period);\nconst current = codeFor(now);\n\n// A code that is not valid in any of the three accepted time steps.\nconst accepted = [codeFor(now - 1), current, codeFor(now + 1)];\nlet wrong = current;\ndo {\n  wrong = ((Number(wrong) + 1) % 10 ** digits).toString().padStart(digits, '0');\n} while (accepted.includes(wrong));\n\nconst half = Math.floor(digits / 2);\n\nconst tests = [\n  { testCase: '1 Current code', code: current, lastUsedTimeStep: 0, expectedValid: true, expectedDelta: 0 },\n  { testCase: '2 Current code with a space', code: current.slice(0, half) + ' ' + current.slice(half), lastUsedTimeStep: 0, expectedValid: true, expectedDelta: 0 },\n  { testCase: '3 Code of the previous time step', code: codeFor(now - 1), lastUsedTimeStep: 0, expectedValid: true, expectedDelta: -1 },\n  { testCase: '4 Code of the next time step', code: codeFor(now + 1), lastUsedTimeStep: 0, expectedValid: true, expectedDelta: 1 },\n  { testCase: '5 Expired code (two time steps old)', code: codeFor(now - 2), lastUsedTimeStep: 0, expectedValid: false, expectedDelta: null },\n  { testCase: '6 Wrong code', code: wrong, lastUsedTimeStep: 0, expectedValid: false, expectedDelta: null },\n  { testCase: '7 Reuse: time step already used', code: current, lastUsedTimeStep: now, expectedValid: false, expectedDelta: null },\n  { testCase: '8 New code after a used predecessor', code: current, lastUsedTimeStep: now - 1, expectedValid: true, expectedDelta: 0 },\n];\n\nreturn tests.map((test) => ({\n  json: { userId: setup.userId, secret, currentTimeStep: now, ...test },\n}));"
			},
			"type": "n8n-nodes-base.code",
			"typeVersion": 2,
			"position": [660, 0],
			"id": "cb80d11b-42f2-4b3f-86bf-dc881da8a760",
			"name": "Simulate Authenticator App"
		},
		{
			"parameters": {
				"operation": "verifyCode",
				"secret": "={{ $json.secret }}",
				"code": "={{ $json.code }}",
				"options": {
					"lastUsedTimeStep": "={{ $json.lastUsedTimeStep }}",
					"window": 1
				}
			},
			"type": "n8n-nodes-totp-2fa.totpVerify",
			"typeVersion": 1,
			"position": [880, 0],
			"id": "734e6a25-acd3-478d-9729-24022c5d9c7d",
			"name": "TOTP Verify"
		},
		{
			"parameters": {
				"jsCode": "// Compares the result of \"TOTP Verify\" with the expectation of each test case.\nreturn $input.all().map((item) => {\n  const t = item.json;\n  return {\n    json: {\n      testCase: t.testCase,\n      code: t.code,\n      expectedValid: t.expectedValid,\n      isValid: t.isValid,\n      expectedDelta: t.expectedDelta,\n      delta: t.delta,\n      timeStep: t.timeStep,\n      passed: t.isValid === t.expectedValid && t.delta === t.expectedDelta,\n    },\n  };\n});"
			},
			"type": "n8n-nodes-base.code",
			"typeVersion": 2,
			"position": [1100, 0],
			"id": "05792bf8-af11-47ef-83fe-ecd71f7f22d4",
			"name": "Evaluate"
		},
		{
			"parameters": {
				"jsCode": "// Condenses all test cases into one overall result.\nconst results = $input.all().map((item) => item.json);\nconst failed = results.filter((r) => !r.passed).map((r) => r.testCase);\n\nreturn [\n  {\n    json: {\n      result: failed.length === 0 ? 'ALL TESTS PASSED' : 'TESTS FAILED',\n      testCount: results.length,\n      passed: results.length - failed.length,\n      failed,\n    },\n  },\n];"
			},
			"type": "n8n-nodes-base.code",
			"typeVersion": 2,
			"position": [1320, 0],
			"id": "f6bc1cca-e2aa-47a3-b7e5-dd5083aba695",
			"name": "Summary"
		},
		{
			"parameters": {
				"content": "## TOTP test (n8n-nodes-totp-2fa)\n\n**What happens:** A secret with a QR code is created for a test user. A Code node plays the part of the authenticator app and builds 8 test cases, which **TOTP Verify** checks.\n\n**Result:** *Evaluate* shows expectation and result per test case, *Summary* the overall result.\n\n**Try a real app:** Scan the QR code in the output of *TOTP Setup* (binary `qrCode`). The app has to show the same code as test case 1.\n\n**Requirement:** The Code node uses `require('crypto')`.",
				"height": 340,
				"width": 620
			},
			"type": "n8n-nodes-base.stickyNote",
			"typeVersion": 1,
			"position": [-40, -400],
			"id": "a2f5ee2b-925c-4eaa-9d9a-5e82c78db0a7",
			"name": "Note"
		}
	],
	"connections": {
		"Run Test": {
			"main": [
				[
					{
						"node": "Test User",
						"type": "main",
						"index": 0
					}
				]
			]
		},
		"Test User": {
			"main": [
				[
					{
						"node": "TOTP Setup",
						"type": "main",
						"index": 0
					}
				]
			]
		},
		"TOTP Setup": {
			"main": [
				[
					{
						"node": "Simulate Authenticator App",
						"type": "main",
						"index": 0
					}
				]
			]
		},
		"Simulate Authenticator App": {
			"main": [
				[
					{
						"node": "TOTP Verify",
						"type": "main",
						"index": 0
					}
				]
			]
		},
		"TOTP Verify": {
			"main": [
				[
					{
						"node": "Evaluate",
						"type": "main",
						"index": 0
					}
				]
			]
		},
		"Evaluate": {
			"main": [
				[
					{
						"node": "Summary",
						"type": "main",
						"index": 0
					}
				]
			]
		}
	},
	"pinData": {},
	"settings": {
		"executionOrder": "v1"
	}
}
```

</details>

## Security notes

- **The secret is as sensitive as a password**, and it cannot be hashed because the server needs it to compute codes. Encrypt it at rest if your database allows it, and keep access to it narrow.
- **n8n stores execution data.** The secret is part of the input and output of these nodes, so it appears in saved executions. For workflows that handle secrets, switch off saving successful executions in the workflow settings or limit who can see them.
- **Block code reuse.** A code stays valid for its whole time step plus the tolerance. Store `timeStep` after each successful check and pass it as _Last Used Time Step_ so that an intercepted code cannot be used a second time.
- **Limit attempts.** A 6-digit code has a million possibilities. Count failed attempts per user in your workflow and lock or delay after a handful.
- **Stay with the defaults unless you control the app.** SHA1, 6 digits and 30 seconds are what every authenticator app supports. Some apps silently ignore other settings and then show codes that never match.
- **The server clock has to be right.** TOTP depends on time, so the n8n host should sync its clock (NTP).

## Compatibility

Built and tested against `n8n-workflow` 3.5 with `@n8n/node-cli` 1.5 on Node.js 22.

## Development

```bash
npm install
npm run dev     # starts n8n with the nodes loaded and rebuilds on change
npm run lint
npm test        # builds, then runs the tests in test/
```

The tests check the TOTP codes against the RFC 6238 test vectors, compare the QR codes of all 40 versions and four error correction levels with the `qrcode` package module by module, and read the generated images back with the `jsqr` decoder. Both packages are development dependencies only. The [test workflow](#test-workflow) is run through both nodes as well, so the example in this README cannot go stale.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [RFC 6238: TOTP](https://datatracker.ietf.org/doc/html/rfc6238) and [RFC 4226: HOTP](https://datatracker.ietf.org/doc/html/rfc4226)
- [Key URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format) of the `otpauth://` URI

## License

[MIT](LICENSE.md)
