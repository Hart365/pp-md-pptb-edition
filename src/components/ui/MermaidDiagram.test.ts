import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMermaidToSvg } from './MermaidDiagram';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
  mermaidAPI: { getConfig: vi.fn() },
}));

vi.mock('mermaid', () => ({ default: mermaid }));

describe('Mermaid export rendering', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mermaid.render.mockResolvedValue({ svg: '<svg></svg>' });
    mermaid.mermaidAPI.getConfig.mockReturnValue({ themeVariables: { background: '#333' } });
    vi.stubGlobal('CSS', { supports: (_property: string, value: string) => /^#[0-9a-f]{3,6}$/i.test(value) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves strict classic Dagre rendering and the requested theme with Mermaid 12', async () => {
    const chart = 'flowchart LR\n  provider --> consumer';
    await expect(renderMermaidToSvg(chart, 'dark')).resolves.toBe(
      '<svg><rect x="0" y="0" width="100%" height="100%" style="fill:#333;stroke:none" aria-hidden="true"/></svg>',
    );
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      look: 'classic',
      layout: 'dagre',
      theme: 'dark',
      flowchart: { useMaxWidth: false, htmlLabels: false },
      er: { useMaxWidth: false },
    }));
    expect(mermaid.render).toHaveBeenCalledWith(expect.stringMatching(/^m_export_\d+$/), chart);
  });

  it('surfaces a render failure without blocking subsequent exports', async () => {
    const error = new Error('Invalid diagram');
    mermaid.render.mockRejectedValueOnce(error);
    await expect(renderMermaidToSvg('invalid diagram')).rejects.toBe(error);
    await expect(renderMermaidToSvg('flowchart LR\n  a --> b')).resolves.toContain('style="fill:#333;stroke:none"');
  });

  it('covers the exact viewBox while keeping accessible SVG metadata before the background', async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg viewBox="6.25 -1 200 50"><title>Dependencies</title><desc>Providers first</desc><g/></svg>',
    });
    await expect(renderMermaidToSvg('chart', 'dark')).resolves.toBe(
      '<svg viewBox="6.25 -1 200 50"><title>Dependencies</title><desc>Providers first</desc>'
      + '<rect x="6.25" y="-1" width="200" height="50" style="fill:#333;stroke:none" aria-hidden="true"/><g/></svg>',
    );
  });

  it('keeps concurrent renders paired with their own theme and background', async () => {
    let activeTheme = '';
    let releaseFirst!: () => void;
    const firstRender = new Promise<void>((resolve) => { releaseFirst = resolve; });
    mermaid.initialize.mockImplementation((config: { theme: string }) => { activeTheme = config.theme; });
    mermaid.render.mockImplementation(async (_id: string, chart: string) => {
      const renderedTheme = activeTheme;
      if (chart === 'dark chart') await firstRender;
      return { svg: `<svg><title>${renderedTheme}</title></svg>` };
    });
    mermaid.mermaidAPI.getConfig.mockImplementation(() => ({
      themeVariables: { background: activeTheme === 'dark' ? '#333' : '#fff' },
    }));

    const darkRender = renderMermaidToSvg('dark chart', 'dark');
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(1));
    const neutralRender = renderMermaidToSvg('neutral chart', 'neutral');
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mermaid.initialize).toHaveBeenCalledTimes(1);
    } finally {
      releaseFirst();
    }
    const [dark, neutral] = await Promise.all([darkRender, neutralRender]);
    expect(dark).toContain('<title>dark</title><rect');
    expect(dark).toContain('fill:#333');
    expect(neutral).toContain('<title>neutral</title><rect');
    expect(neutral).toContain('fill:#fff');
  });

  it('rejects invalid colours and SVG dimensions instead of inserting unsafe markup', async () => {
    mermaid.mermaidAPI.getConfig.mockReturnValueOnce({ themeVariables: { background: 'red;fill:url(evil)' } });
    await expect(renderMermaidToSvg('chart')).rejects.toThrow('invalid diagram background colour');
    mermaid.render.mockResolvedValueOnce({ svg: '<svg viewBox="0 0 -1 5"></svg>' });
    await expect(renderMermaidToSvg('chart')).rejects.toThrow('invalid SVG viewBox');
  });
});
