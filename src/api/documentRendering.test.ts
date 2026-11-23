import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdownDocument, svgMarkupToPngDataUrl } from './documentRendering';

vi.mock('../components/ui/MermaidDiagram', () => ({
  renderMermaidToSvg: vi.fn(async () => '<svg role="img"></svg>'),
}));

class MockSvg {
  firstChild = null;
  cloneNode() { return this; }
  getAttribute() { return '0 0 100 50'; }
  setAttribute = vi.fn();
  insertBefore = vi.fn();
}

function mockRasterization(toDataURL: () => string) {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ scale: vi.fn(), drawImage: vi.fn() }),
    toDataURL,
  };
  vi.stubGlobal('SVGSVGElement', MockSvg);
  vi.stubGlobal('DOMParser', class {
    parseFromString() { return { documentElement: new MockSvg() }; }
  });
  vi.stubGlobal('XMLSerializer', class {
    serializeToString() { return '<svg></svg>'; }
  });
  vi.stubGlobal('document', {
    createElementNS: () => ({ setAttribute: vi.fn() }),
    createElement: () => canvas,
  });
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:diagram-test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  return { canvas, revoke };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Diagram rasterization', () => {
  it('uses the diagram accessible title for the exported figure and visible caption', async () => {
    const markdown = '# Guide\n\n```mermaid\nflowchart LR\n  accTitle: Installation dependencies\n  a --> b\n```';
    const rendered = await renderMarkdownDocument(markdown);
    expect(rendered.bodyHtml).toContain('aria-label="Installation dependencies"');
    expect(rendered.bodyHtml).toContain('<figcaption>Installation dependencies</figcaption>');
    expect(rendered.diagramSvgs).toEqual(['<svg role="img"></svg>']);
  });

  it('returns a PNG and revokes its temporary SVG URL', async () => {
    const { canvas, revoke } = mockRasterization(() => 'data:image/png;base64,test');
    await expect(svgMarkupToPngDataUrl('<svg></svg>')).resolves.toBe('data:image/png;base64,test');
    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(100);
    expect(revoke).toHaveBeenCalledWith('blob:diagram-test');
  });

  it('returns the documented fallback when canvas export throws instead of hanging', async () => {
    const { revoke } = mockRasterization(() => { throw new DOMException('Tainted canvas', 'SecurityError'); });
    await expect(svgMarkupToPngDataUrl('<svg></svg>')).resolves.toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:diagram-test');
  });
});
