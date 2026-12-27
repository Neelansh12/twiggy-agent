import { describe, expect, it } from 'vitest';
import { parseSseBuffer } from './sse';

describe('SSE parser', () => {
  it('handles chunk boundaries, multiple data lines and event names', () => {
    const frames: Array<{ event?: string; data: string }> = [];
    const remaining = parseSseBuffer(
      'event: message.delta\n' +
        'data: {"delta":"Hello "}\n' +
        'data: {"delta":"again"}\n\n' +
        'event: tool.started\ndata: {"type":"tool_start","toolName":"search_restaurants"}\n\n',
      (frame) => frames.push(frame),
    );

    expect(frames).toEqual([
      {
        event: 'message.delta',
        data: '{"delta":"Hello "}\n{"delta":"again"}',
      },
      {
        event: 'tool.started',
        data: '{"type":"tool_start","toolName":"search_restaurants"}',
      },
    ]);
    expect(remaining).toBe('');
  });

  it('preserves a partial frame until completion', () => {
    const frames: Array<{ event?: string; data: string }> = [];
    const remaining = parseSseBuffer(
      'event: message.delta\ndata: {"delta":"par',
      (frame) => frames.push(frame),
    );
    expect(frames).toHaveLength(0);
    expect(remaining).toContain('{"delta":"par');
  });
});
