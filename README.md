# n8n-nodes-totp-2fa

This is an n8n community node package. It adds two nodes for two-factor authentication with time-based one-time passwords (TOTP, RFC 6238), the codes that apps like Google Authenticator, Microsoft Authenticator, Authy or 1Password show:

- **TOTP Setup** creates a secret for a user, the matching `otpauth://` URI and, if you want, a QR code of that URI.
- **TOTP Verify** checks a code that the user typed in against the stored secret.

The package has no runtime dependencies. Secrets, codes, the QR code and the PNG/SVG image are all produced with Node.js built-ins.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)  
[Nodes](#nodes)  
[Usage](#usage)  
[Security notes](#security-notes)  
[Compatibility](#compatibility)  
[Development](#development)  
[Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation and install `n8n-nodes-totp-2fa`.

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

The tests check the TOTP codes against the RFC 6238 test vectors, compare the QR codes of all 40 versions and four error correction levels with the `qrcode` package module by module, and read the generated images back with the `jsqr` decoder. Both packages are development dependencies only.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [RFC 6238: TOTP](https://datatracker.ietf.org/doc/html/rfc6238) and [RFC 4226: HOTP](https://datatracker.ietf.org/doc/html/rfc4226)
- [Key URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format) of the `otpauth://` URI

## License

[MIT](LICENSE.md)
