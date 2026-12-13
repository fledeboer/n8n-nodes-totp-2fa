import type {
	IBinaryKeyData,
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	algorithmOption,
	digitsOption,
	periodOption,
	readTotpSettings,
} from '../shared/descriptions';
import { encodeQrCode } from '../shared/qrcode';
import type { QrErrorCorrectionLevel } from '../shared/qrcode';
import { renderQrPng, renderQrSvg } from '../shared/qrImage';
import { buildOtpauthUri, generateSecret } from '../shared/totp';

export class TotpSetup implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TOTP Setup',
		name: 'totpSetup',
		icon: { light: 'file:../../icons/totp.svg', dark: 'file:../../icons/totp.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: 'Create Secret',
		description:
			'Create a TOTP secret for a user, with the otpauth URI and a QR code for authenticator apps',
		defaults: {
			name: 'TOTP Setup',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Create Secret',
						value: 'createSecret',
						description:
							'Create a new secret to store with the user, plus the otpauth URI and an optional QR code',
						action: 'Create a TOTP secret',
					},
				],
				default: 'createSecret',
			},
			{
				displayName: 'Issuer',
				name: 'issuer',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. Acme Portal',
				description: 'Name of your app or company. Authenticator apps show it next to the code.',
			},
			{
				displayName: 'Account Name',
				name: 'accountName',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. jane@example.com',
				description:
					'Identifies the user inside the authenticator app, usually the login name or email address',
			},
			{
				displayName: 'Generate QR Code',
				name: 'generateQrCode',
				type: 'boolean',
				default: true,
				required: true,
				description:
					'Whether to render the otpauth URI as a QR code that the user scans with an authenticator app',
			},
			{
				displayName: 'QR Code Format',
				name: 'qrCodeFormat',
				type: 'options',
				options: [
					{ name: 'PNG', value: 'png' },
					{ name: 'SVG', value: 'svg' },
				],
				default: 'png',
				required: true,
				displayOptions: { show: { generateQrCode: [true] } },
			},
			{
				displayName: 'QR Code Output',
				name: 'qrCodeOutput',
				type: 'options',
				options: [
					{
						name: 'Binary File',
						value: 'binary',
						description: 'Attach the image to the item as a file',
					},
					{
						name: 'Binary File and Data URL',
						value: 'both',
					},
					{
						name: 'Data URL',
						value: 'dataUrl',
						description:
							'Write the image into the JSON field "qrCodeDataUrl", ready for the src attribute of an img tag',
					},
				],
				default: 'both',
				required: true,
				displayOptions: { show: { generateQrCode: [true] } },
			},
			{
				displayName: 'Put Output File in Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'qrCode',
				required: true,
				hint: 'The name of the output binary field to put the file in',
				displayOptions: { show: { generateQrCode: [true], qrCodeOutput: ['binary', 'both'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					algorithmOption,
					digitsOption,
					periodOption,
					{
						displayName: 'QR Code Error Correction',
						name: 'qrCodeErrorCorrection',
						type: 'options',
						options: [
							{ name: 'Low (7%)', value: 'L' },
							{ name: 'Medium (15%)', value: 'M' },
							{ name: 'Quartile (25%)', value: 'Q' },
							{ name: 'High (30%)', value: 'H' },
						],
						default: 'M',
						description:
							'Share of the QR code that may be damaged or covered while it still scans. Higher levels make the code denser.',
					},
					{
						displayName: 'QR Code Module Size',
						name: 'qrCodeModuleSize',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 50, numberPrecision: 0 },
						default: 8,
						description: 'Edge length of one square of the QR code in pixels',
					},
					{
						displayName: 'QR Code Quiet Zone',
						name: 'qrCodeQuietZone',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 20, numberPrecision: 0 },
						default: 4,
						description:
							'Width of the white border around the QR code, in squares. Scanners expect at least 4.',
					},
					{
						displayName: 'Secret Length',
						name: 'secretLength',
						type: 'options',
						options: [
							{ name: '160 Bit (Recommended)', value: 20 },
							{ name: '256 Bit', value: 32 },
							{ name: '512 Bit', value: 64 },
						],
						default: 20,
						description:
							'Size of the random secret. 160 bit is what the standard recommends and what all authenticator apps accept.',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const issuer = this.getNodeParameter('issuer', itemIndex) as string;
				const accountName = this.getNodeParameter('accountName', itemIndex) as string;
				const generateQrCode = this.getNodeParameter('generateQrCode', itemIndex) as boolean;
				const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;

				const settings = readTotpSettings(options);
				const secret = generateSecret((options.secretLength as number | undefined) ?? 20);
				const otpauthUri = buildOtpauthUri({ ...settings, issuer, accountName, secret });

				const json: IDataObject = {
					...items[itemIndex].json,
					secret,
					otpauthUri,
					issuer: issuer.trim(),
					accountName: accountName.trim(),
					algorithm: settings.algorithm,
					digits: settings.digits,
					period: settings.period,
				};
				let binary: IBinaryKeyData | undefined = items[itemIndex].binary;

				if (generateQrCode) {
					const format = this.getNodeParameter('qrCodeFormat', itemIndex) as 'png' | 'svg';
					const output = this.getNodeParameter('qrCodeOutput', itemIndex) as
						| 'binary'
						| 'dataUrl'
						| 'both';

					const qrCode = encodeQrCode(
						otpauthUri,
						(options.qrCodeErrorCorrection as QrErrorCorrectionLevel | undefined) ?? 'M',
					);
					const imageOptions = {
						scale: (options.qrCodeModuleSize as number | undefined) ?? 8,
						margin: (options.qrCodeQuietZone as number | undefined) ?? 4,
					};
					const image =
						format === 'svg'
							? Buffer.from(renderQrSvg(qrCode.modules, imageOptions), 'utf8')
							: renderQrPng(qrCode.modules, imageOptions);
					const mimeType = format === 'svg' ? 'image/svg+xml' : 'image/png';

					if (output !== 'binary') {
						json.qrCodeDataUrl = `data:${mimeType};base64,${image.toString('base64')}`;
					}
					if (output !== 'dataUrl') {
						const propertyName = this.getNodeParameter('binaryPropertyName', itemIndex) as string;
						binary = {
							...binary,
							[propertyName]: await this.helpers.prepareBinaryData(
								image,
								`totp-qr-code.${format}`,
								mimeType,
							),
						};
					}
				}

				returnData.push({ json, binary, pairedItem: { item: itemIndex } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: itemIndex },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}

		return [returnData];
	}
}
