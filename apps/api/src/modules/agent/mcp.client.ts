import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export class AgentMcpClient {
  private readonly client: Client;

  constructor(private readonly baseUrl: string, private readonly bearerToken: string) {
    this.client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
  }

  async connect(): Promise<void> {
    const transport = new StreamableHTTPClientTransport(
      new URL('/mcp', this.baseUrl),
      { requestInit: { headers: { Authorization: `Bearer ${this.bearerToken}` } } },
    );
    await this.client.connect(transport);
  }

  async listTools() {
    return this.client.listTools();
  }

  async callTool(name: string, args: Record<string, unknown>) {
    return this.client.callTool({ name, arguments: args });
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
