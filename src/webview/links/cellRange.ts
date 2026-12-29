// src/webview/links/cellRange.ts — Map string offsets in a buffer line to cell columns.

import type { IBufferLine } from "@xterm/xterm";

/**
 * Convert an inclusive UTF-16 range of `line.translateToString()` to an inclusive
 * 0-based cell range. The two differ once a wide glyph (2 cells, 1 code unit) or a
 * multi-code-unit emoji precedes or sits inside the range.
 */
export function stringRangeToCellRange(
  line: IBufferLine,
  startIdx: number,
  endIdx: number,
): { start: number; end: number } {
  let start = startIdx;
  let strIdx = 0;
  let col = 0;
  while (col < line.length) {
    const cell = line.getCell(col);
    if (!cell) {
      break;
    }
    // Same stepping as xterm's BufferLine.translateToString: an empty cell yields
    // one space, and an orphaned zero-width cell still advances one column.
    const width = cell.getWidth() || 1;
    const nextStrIdx = strIdx + (cell.getChars().length || 1);
    if (startIdx >= strIdx && startIdx < nextStrIdx) {
      start = col;
    }
    if (endIdx < nextStrIdx) {
      return { start, end: col + width - 1 };
    }
    strIdx = nextStrIdx;
    col += width;
  }
  return { start, end: endIdx };
}
