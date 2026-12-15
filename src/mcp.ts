// Minimal MCP server logic (tools only), shared by the HTTP and stdio transports.
import { SERVICE_ID, SERVICE_NAME } from './config.ts';
import { BadRequest } from './check.ts';
import type { SignedVerdict } from './types.ts';

const TOOL = {
  name: `${SERVICE_ID}_check_trade`,
  description: 'Check a Solana token purchase before signing it. Returns APPROVE, DECLINE or REVIEW with every check, its data source and a signature. Act only on APPROVE.',
  inputSchema: {
    type: 'object',
    properties: {
      mint: { type: 'string', description: 'Token mint address you are about to buy' },
      amountUsd: { type: 'number', description: 'Trade size in USD (default 100)' },
      quoteOutAmount: { type: 'string', description: 'Optional: output amount of your own quote, in token base units' },
      transaction: { type: 'string', description: 'Optional: the unsigned transaction you are about to sign, base64. Simulated to confirm it delivers this token. Send with owner' },
      owner: { type: 'string', description: 'Optional: the wallet that will sign the transaction. Required with transaction' },
      fresh: { type: 'boolean', description: 'Optional: skip the shared network answer and run a full check now' },
    },
    required: ['mint'],
  },
};

export async function handleRpc(msg: any, check: (input: unknown) => Promise<SignedVerdict>): Promise<object | null> {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'invalid request' } };
  if (msg.id === undefined) return null; // notification
  const reply = (result: object) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVICE_NAME, version: '0.1.0' } });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: [TOOL] });
    case 'tools/call': {
      if (msg.params?.name !== TOOL.name) return fail(-32602, 'unknown tool');
      try {
        const v = await check(msg.params.arguments);
        return reply({ content: [{ type: 'text', text: JSON.stringify(v) }], structuredContent: v });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: err instanceof BadRequest ? err.message : 'check failed; do not proceed' }], isError: true });
      }
    }
    default: return fail(-32601, 'method not found');
  }
}
