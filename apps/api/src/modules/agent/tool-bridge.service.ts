import type { AgentMcpClient } from './mcp.client.js';
import type { GeminiTool } from './gemini.client.js';

interface DiscoveredTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export class ToolBridgeService {
  private tools = new Map<string, DiscoveredTool>();

  async discover(client: AgentMcpClient): Promise<GeminiTool[]> {
    const listed = await client.listTools();
    this.tools.clear();
    for (const tool of listed.tools) {
      if (
        typeof tool.name === 'string' &&
        typeof tool.inputSchema === 'object' &&
        tool.inputSchema !== null
      ) {
        this.tools.set(tool.name, {
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema as Record<string, unknown>,
        });
      }
    }

    const required = [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ];
    for (const name of required) {
      if (!this.tools.has(name)) throw new Error(`Required MCP tool missing: ${name}`);
    }

    return [...this.tools.values()].map((tool) => ({
      type: 'function',
      name: tool.name,
      description: tool.description ?? tool.name,
      parameters: tool.inputSchema,
    }));
  }

  async execute(
    client: AgentMcpClient,
    name: string,
    args: Record<string, unknown>,
    guardPlaceOrder: () => { allowed: boolean; highValueAcknowledged: boolean; reason?: string },
  ) {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Function call rejected: unknown MCP tool ${name}`);
    if ('user_id' in args || 'confirmation_id' in args && typeof args.confirmation_id !== 'string') {
      throw new Error(`Invalid arguments for ${name}`);
    }

    if (name === 'place_order') {
      const guard = guardPlaceOrder();
      if (!guard.allowed) throw new Error(guard.reason ?? 'Final order confirmation is required');
      args = { ...args, high_value_acknowledged: guard.highValueAcknowledged };
    }

    const result = await client.callTool(name, args);
    const serialized = JSON.stringify(result);
    const bounded = serialized.length > 20000 ? serialized.slice(0, 20000) : serialized;
    return JSON.parse(bounded) as unknown;
  }
}
