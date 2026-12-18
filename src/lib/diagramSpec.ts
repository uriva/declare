// Shared parser for Markdown-embedded Mermaid diagrams (```mermaid / ```diagram).

export const DIAGRAM_LANG_RE = /^language-(mermaid|diagram)$/i;

export interface ParsedDiagramBlock {
  title: string | null;
  code: string;
}

const TITLE_DIRECTIVE_RE = /^(?:%%|\/\/)\s*title\s*:\s*(.+)$/i;

export const parseDiagramBlock = (rawCode: string): ParsedDiagramBlock => {
  const normalized = rawCode.replace(/\r\n/g, "\n").trim();
  const lines = normalized.split("\n");
  let title: string | null = null;
  const kept: string[] = [];
  let inHeader = true;

  for (const line of lines) {
    const trimmed = line.trim();
    if (inHeader) {
      if (!trimmed) continue;
      const match = trimmed.match(TITLE_DIRECTIVE_RE);
      if (match) {
        if (!title) title = match[1].trim().slice(0, 90) || null;
        continue;
      }
      if (trimmed.startsWith("%%")) {
        kept.push(line);
        continue;
      }
      inHeader = false;
    }
    kept.push(line);
  }

  return {
    title,
    code: kept.join("\n").trim(),
  };
};

const createDiagramBlockRegex = () =>
  /```(?:mermaid|diagram)\s*\n([\s\S]*?)```/gi;

// Extract all normalized ```mermaid / ```diagram blocks from a Markdown document
// so the Worker only records client-reported diagram failures committed to the latest doc.
export const extractDocumentDiagramCodes = (markdown: string): string[] => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const blocks: string[] = [];
  const re = createDiagramBlockRegex();
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const body = match[1].trim();
    if (body) blocks.push(body);
  }
  return blocks;
};
