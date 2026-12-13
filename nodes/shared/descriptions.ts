import type { IDataObject, INodeProperties } from 'n8n-workflow';

import { DEFAULT_TOTP_SETTINGS } from './totp';
import type { TotpAlgorithm, TotpSettings } from './totp';

// The three TOTP settings have to be identical when a secret is set up and when a code is
// verified, so both nodes share these option definitions.

export const algorithmOption: INodeProperties = {
	displayName: 'Algorithm',
	name: 'algorithm',
	type: 'options',
	options: [
		{ name: 'SHA1', value: 'SHA1' },
		{ name: 'SHA256', value: 'SHA256' },
		{ name: 'SHA512', value: 'SHA512' },
	],
	default: 'SHA1',
	description:
		'Hash function behind the codes. SHA1 is the default of the TOTP standard and the only choice that every authenticator app supports.',
};

export const digitsOption: INodeProperties = {
	displayName: 'Digits',
	name: 'digits',
	type: 'options',
	options: [
		{ name: '6', value: 6 },
		{ name: '8', value: 8 },
	],
	default: 6,
	description: 'Length of the codes. Some authenticator apps only support 6 digits.',
};

export const periodOption: INodeProperties = {
	displayName: 'Period (Seconds)',
	name: 'period',
	type: 'number',
	typeOptions: { minValue: 1, numberPrecision: 0 },
	default: 30,
	description:
		'How long one code is valid. Some authenticator apps only support the standard of 30 seconds.',
};

export function readTotpSettings(options: IDataObject): TotpSettings {
	return {
		algorithm: (options.algorithm as TotpAlgorithm | undefined) ?? DEFAULT_TOTP_SETTINGS.algorithm,
		digits: (options.digits as number | undefined) ?? DEFAULT_TOTP_SETTINGS.digits,
		period: (options.period as number | undefined) ?? DEFAULT_TOTP_SETTINGS.period,
	};
}
