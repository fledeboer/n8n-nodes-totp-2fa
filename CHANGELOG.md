# Changelog

## 0.1.1

- README: test workflow that demonstrates both nodes, and a note that no credentials are needed.
- TOTP Setup: the QR code fields are marked as required, which resolves the warnings of the n8n package scanner. Existing workflows are not affected.

## 0.1.0

- TOTP Setup node: creates a secret, the otpauth URI and an optional QR code (PNG or SVG, as binary file and/or data URL).
- TOTP Verify node: checks a code with a configurable tolerance and optional protection against code reuse.
