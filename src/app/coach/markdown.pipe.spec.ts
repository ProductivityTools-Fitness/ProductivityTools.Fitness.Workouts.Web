import { MarkdownPipe } from './markdown.pipe';

describe('MarkdownPipe', () => {
  const pipe = new MarkdownPipe();

  it('should render headings, bold, lists, and arrows', () => {
    const md = [
      '### Plan działania',
      '* **Wiosłowanie** $\\rightarrow$ **Hantle**',
      '  * Podpunkt',
    ].join('\n');

    const html = pipe.transform(md);

    expect(html).toContain('<h4 class="md-h md-h3">Plan działania</h4>');
    expect(html).toContain('<strong>Wiosłowanie</strong> → <strong>Hantle</strong>');
    expect(html).toContain('<li class="md-li-nested">Podpunkt</li>');
  });

  it('should render markdown tables', () => {
    const md = '| Ćwiczenie | Ciężar |\n|---|---|\n| Bench press | **62.5 kg** |';
    const html = pipe.transform(md);

    expect(html).toContain('<table class="md-table">');
    expect(html).toContain('<th>Ćwiczenie</th>');
    expect(html).toContain('<td><strong>62.5 kg</strong></td>');
  });

  it('should escape raw HTML to prevent XSS', () => {
    const html = pipe.transform('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
