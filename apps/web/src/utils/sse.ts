export interface ParsedSseFrame {
  event?: string;
  data: string;
}

export function parseSseBuffer(
  buffer: string,
  onFrame: (frame: ParsedSseFrame) => void,
): string {
  let remaining = buffer;
  while (true) {
    const separatorIndex = remaining.indexOf('\n\n');
    const crSeparatorIndex = remaining.indexOf('\r\n\r\n');
    let frameIndex = separatorIndex;
    let frameLength = 2;
    if (crSeparatorIndex >= 0 && (frameIndex < 0 || crSeparatorIndex < frameIndex)) {
      frameIndex = crSeparatorIndex;
      frameLength = 4;
    }
    if (frameIndex < 0) break;

    const block = remaining.slice(0, frameIndex);
    remaining = remaining.slice(frameIndex + frameLength);
    let event: string | undefined;
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) onFrame({ event, data: dataLines.join('\n') });
  }
  return remaining;
}
