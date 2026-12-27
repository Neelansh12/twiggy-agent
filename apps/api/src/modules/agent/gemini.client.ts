import { GoogleGenAI, type GoogleGenAIInteraction } from '@google/genai';

export type GeminiInput = NonNullable<GoogleGenAIInteraction['input']>;
export type GeminiTool = NonNullable<GoogleGenAIInteraction['tools']>[number];
type GeminiStep = NonNullable<GoogleGenAIInteraction['steps']>[number];
type GeminiFunctionCallStep = Extract<GeminiStep, { type: 'function_call' }>;
type GeminiFunctionResultStep = Extract<GeminiStep, { type: 'function_result' }>;
type GeminiModelOutputStep = Extract<GeminiStep, { type: 'model_output' }>;

export interface GeminiFunctionCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface GeminiCreateResult {
  id: string;
  status: string;
  functionCalls: GeminiFunctionCall[];
  text?: string;
  usage?: unknown;
}

export type GeminiFunctionResult = GeminiFunctionResultStep;

export function normalizeGeminiInteraction(
  interaction: Pick<GoogleGenAIInteraction, 'id' | 'status' | 'steps' | 'usage'>,
): GeminiCreateResult {
  const steps = interaction.steps ?? [];
  const functionCalls = steps
    .filter((step): step is GeminiFunctionCallStep => step.type === 'function_call')
    .map((step) => ({
      id: step.id,
      name: step.name,
      arguments: step.arguments,
    }));
  const text = steps
    .filter((step): step is GeminiModelOutputStep => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .filter((content) => content.type === 'text')
    .map((content) => content.text)
    .join('\n');

  return {
    id: interaction.id,
    status: interaction.status,
    functionCalls,
    ...(text ? { text } : {}),
    usage: interaction.usage,
  };
}

export function createGeminiFunctionResult(
  call: Pick<GeminiFunctionCall, 'id' | 'name'>,
  result: unknown,
  isError: boolean,
): GeminiFunctionResult {
  const resultValue =
    result !== null && typeof result === 'object' && !Array.isArray(result)
      ? result
      : JSON.stringify(result) ?? 'null';

  return {
    type: 'function_result',
    call_id: call.id,
    name: call.name,
    result: resultValue,
    is_error: isError,
  };
}

export class GeminiClient {
  private readonly client: GoogleGenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async create(
    input: GeminiInput,
    tools: GeminiTool[],
    systemInstruction: string,
    previousId?: string,
  ): Promise<GeminiCreateResult> {
    const interaction = await this.client.interactions.create({
      model: this.model,
      input,
      tools,
      system_instruction: systemInstruction,
      previous_interaction_id: previousId,
      stream: false,
    });
    return normalizeGeminiInteraction(interaction);
  }
}
