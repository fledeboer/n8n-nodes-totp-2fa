import type {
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
import { verifyTotp } from '../shared/totp';

export class TotpVerify implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TOTP Verify',
		name: 'totpVerify',
		icon: { light: 'file:../../icons/totp.svg', dark: 'file:../../icons/totp.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: 'Verify Code',
		description: 'Check a code from an authenticator app against the TOTP secret of a user',
		defaults: {
			name: 'TOTP Verify',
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
						name: 'Verify Code',
						value: 'verifyCode',
						description: 'Check whether a code is currently valid for a secret',
						action: 'Verify a TOTP code',
					},
				],
				default: 'verifyCode',
			},
			{
				displayName: 'Secret',
				name: 'secret',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				required: true,
				description:
					'The Base32 secret that was stored for the user when TOTP was set up. Usually an expression that reads it from your database.',
			},
			{
				displayName: 'Code',
				name: 'code',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. 123456',
				description: 'The code the user entered. Spaces are ignored.',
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
					{
						displayName: 'Last Used Time Step',
						name: 'lastUsedTimeStep',
						type: 'number',
						typeOptions: { minValue: 0, numberPrecision: 0 },
						default: 0,
						description:
							'Blocks the reuse of a code. Store the "timeStep" of every successful check with the user and pass it in here, then codes from that time step or earlier are rejected.',
					},
					periodOption,
					{
						displayName: 'Tolerance (Time Steps)',
						name: 'window',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 20, numberPrecision: 0 },
						default: 1,
						description:
							'How many codes before and after the current one are still accepted. 1 covers small clock differences and slow typing, 0 accepts the current code only.',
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
				const secret = this.getNodeParameter('secret', itemIndex) as string;
				const code = this.getNodeParameter('code', itemIndex) as string;
				const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;

				const result = verifyTotp({
					...readTotpSettings(options),
					secret,
					code,
					window: (options.window as number | undefined) ?? 1,
					lastUsedTimeStep: (options.lastUsedTimeStep as number | undefined) ?? 0,
				});

				returnData.push({
					json: { ...items[itemIndex].json, ...result },
					binary: items[itemIndex].binary,
					pairedItem: { item: itemIndex },
				});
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
