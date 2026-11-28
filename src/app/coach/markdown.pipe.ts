import { Pipe, PipeTransform } from '@angular/core';

/**
 * Lightweight, safe Markdown-to-HTML pipe for AI Coach replies.
 * Escapes all raw HTML first, then converts common GFM constructs (headings, bold/italic,
 * inline & fenced code, bullet/numbered lists, tables, horizontal rules, and simple arrow math).
 */
@Pipe({
  name: 'markdown',
})
export class MarkdownPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    if (!value) {
      return '';
    }

    const lines = value.replace(/\r\n/g, '\n').split('\n');
    const out: string[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Fenced code block
      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(this.escapeHtml(lines[i]));
          i++;
        }
        i++; // skip closing fence
        out.push(`<pre class="md-pre"><code>${codeLines.join('\n')}</code></pre>`);
        continue;
      }

      // Blank line
      if (trimmed === '') {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        out.push('<hr class="md-hr" />');
        i++;
        continue;
      }

      // Heading (# to ######)
      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(6, Math.max(2, headingMatch[1].length + 1));
        out.push(`<h${level} class="md-h md-h${headingMatch[1].length}">${this.formatInline(headingMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      // GFM Table (header row + separator row)
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const headers = this.splitTableRow(trimmed);
        i += 2; // skip header & separator
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          bodyRows.push(this.splitTableRow(lines[i].trim()));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${this.formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${bodyRows
          .map((row) => `<tr>${row.map((c) => `<td>${this.formatInline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Unordered list (* or -)
      if (/^\s*[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)[-*]\s+(.+)$/);
          if (m) {
            const nested = m[1].length >= 2;
            const cls = nested ? ' class="md-li-nested"' : '';
            items.push(`<li${cls}>${this.formatInline(m[2])}</li>`);
          }
          i++;
        }
        out.push(`<ul class="md-ul">${items.join('')}</ul>`);
        continue;
      }

      // Ordered list (1. 2. ...)
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const m = lines[i].match(/^\s*\d+\.\s+(.+)$/);
          if (m) {
            items.push(`<li>${this.formatInline(m[1])}</li>`);
          }
          i++;
        }
        out.push(`<ol class="md-ol">${items.join('')}</ol>`);
        continue;
      }

      // Paragraph (collect consecutive plain lines)
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,6})\s+/.test(lines[i].trim()) &&
        !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(this.formatInline(lines[i].trim()));
        i++;
      }
      out.push(`<p class="md-p">${paraLines.join('<br />')}</p>`);
    }

    return out.join('\n');
  }

  private splitTableRow(row: string): string[] {
    const stripped = row.replace(/^\|/, '').replace(/\|$/, '');
    return stripped.split('|').map((cell) => cell.trim());
  }

  private formatInline(text: string): string {
    // Replace common simple LaTeX symbols that Gemini sometimes emits
    let s = text
      .replace(/\$\\rightarrow\$/g, '→')
      .replace(/\$\\to\$/g, '→')
      .replace(/\$\\leftarrow\$/g, '←')
      .replace(/\$\\times\$/g, '×');

    s = this.escapeHtml(s);

    // Inline code (`...`)
    s = s.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
    // Bold (**...**)
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic (*...*)
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    return s;
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
