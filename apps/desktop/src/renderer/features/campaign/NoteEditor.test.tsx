import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useCampaignStore } from '../../stores/campaignStore';
import { isCampaignPath, NoteEditor, notePictureSrc } from './NoteEditor';

describe('NoteEditor', () => {
  it('shows markdown as formatted text', () => {
    render(
      <NoteEditor
        markdown={'# Arrival\n\nThe **gates** are shut.\n\n- [ ] Pay the toll\n- [x] Knock'}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Arrival');
    expect(screen.getByLabelText('Body').querySelector('strong')).toHaveTextContent('gates');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes[1]).toBeChecked();
  });

  // The test's own limit must cover its two 10 s waits; under the 5 s default the macOS runner
  // timed the whole test out at 5.0 s before a wait could finish.
  it(
    'hands back markdown as the text changes, and the toolbar applies formatting',
    {
      timeout: 25_000,
    },
    async () => {
      const onChange = vi.fn();
      render(<NoteEditor markdown="" onChange={onChange} autoFocus />);

      // The toolbar keeps the caret where it was, so typing lands in the new heading.
      await userEvent.click(screen.getByRole('button', { name: 'Heading 2' }));
      await userEvent.keyboard('Secrets');
      // The first keystrokes also pay for the editor's setup; a loaded CI runner needs more than
      // the 3 s default (the macOS job failed at 3.1 s once).
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('## Secrets'), {
        timeout: 10_000,
      });
      expect(screen.getByRole('button', { name: 'Heading 2' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      await userEvent.keyboard('{Enter}');
      await userEvent.click(screen.getByRole('button', { name: 'Bulleted list' }));
      await userEvent.keyboard('The warden owes the guild');
      await waitFor(
        () =>
          expect(onChange).toHaveBeenLastCalledWith('## Secrets\n\n- The warden owes the guild'),
        { timeout: 10_000 },
      );
    },
  );

  it('highlights every occurrence of a phrase and singles out the active one', () => {
    const { rerender } = render(
      <NoteEditor
        markdown={'The dolls are cloth. **Dolls** of the party, then more dolls.'}
        onChange={() => undefined}
        highlight={{ phrase: 'dolls', active: 1 }}
      />,
    );
    const hits = () => Array.from(document.querySelectorAll('.search-hit'));
    expect(hits().map((h) => h.textContent)).toEqual(['dolls', 'Dolls', 'dolls']);
    expect(hits()[1]).toHaveClass('active');

    rerender(
      <NoteEditor
        markdown={'The dolls are cloth. **Dolls** of the party, then more dolls.'}
        onChange={() => undefined}
        highlight={null}
      />,
    );
    expect(hits()).toHaveLength(0);
  });
});

describe('pictures in notes (DESIGN.md §6.3)', () => {
  const picture = { path: 'images/01MAP.jpg', alt: 'World map', width: 2048, height: 1536 };

  it('reads a campaign path, and nothing with a scheme, absolute or climbing out', () => {
    expect(isCampaignPath('images/01MAP.jpg')).toBe(true);
    for (const src of ['', 'https://example.test/a.png', 'data:image/png;base64,AA', '/etc/a.png'])
      expect(isCampaignPath(src)).toBe(false);
    expect(isCampaignPath('images/../../secret.png')).toBe(false);
  });

  it("shows a note's picture from its campaign, and leaves the markdown's path alone", () => {
    render(
      <NoteEditor
        markdown={'Before.\n\n![World map](images/01MAP.jpg)'}
        onChange={() => undefined}
        campaignSlug="silt"
      />,
    );
    const img = screen.getByRole('img', { name: 'World map' });
    expect(img).toHaveAttribute('src', 'trifold-media://library/campaigns/silt/images/01MAP.jpg');
  });

  it('has no Insert picture outside a campaign, and shows no picture there', () => {
    render(<NoteEditor markdown={'![Map](images/01MAP.jpg)'} onChange={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Insert picture' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Map' })).not.toHaveAttribute('src');
  });

  it('never fetches a picture from the web, the computer or a network share', () => {
    const addresses = [
      'https://example.test/a.png',
      'file:///C:/Users/a.png',
      'file://host/share/a.png',
      '//host/share/a.png',
      '/C:/a.png',
      '\\\\host\\share\\a.png',
      'trifold-media://library/campaigns/other/images/01X.jpg',
    ];
    const markdown = addresses.map((a, n) => `![Picture ${n}](${a})`).join('\n\n');
    render(<NoteEditor markdown={markdown} onChange={() => undefined} campaignSlug="silt" />);
    for (const [n] of addresses.entries())
      expect(screen.getByRole('img', { name: `Picture ${n}` })).not.toHaveAttribute('src');
  });

  it('keeps a copied picture by its campaign path, from the clipboard or an older note', async () => {
    const own = 'trifold-media://library/campaigns/silt/images/01MAP.jpg';
    expect(notePictureSrc(own, 'silt')).toBe('images/01MAP.jpg');
    expect(notePictureSrc(own, 'other')).toBe(own);
    expect(notePictureSrc('https://example.test/a.png', 'silt')).toBe('https://example.test/a.png');
    const onChange = vi.fn();
    render(
      <NoteEditor markdown={`Map:\n\n![Map](${own})`} onChange={onChange} campaignSlug="silt" />,
    );
    expect(screen.getByRole('img', { name: 'Map' })).toHaveAttribute('src', own);
    const user = userEvent.setup();
    await user.click(screen.getByText('Map:'));
    await user.keyboard('!');
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.lastCall![0]).toContain('![Map](images/01MAP.jpg)');
  });

  it('inserts a picked picture, kept in the markdown by its campaign path', async () => {
    vi.mocked(window.trifold.notes.addPicture).mockResolvedValueOnce(picture);
    const onChange = vi.fn();
    render(<NoteEditor markdown="The realm." onChange={onChange} campaignSlug="silt" autoFocus />);
    await userEvent.click(screen.getByRole('button', { name: 'Insert picture' }));
    expect(window.trifold.notes.addPicture).toHaveBeenCalledWith(undefined);
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.stringContaining('![World map](images/01MAP.jpg)'),
      ),
    );
    expect(await screen.findByRole('img', { name: 'World map' })).toHaveAttribute(
      'src',
      'trifold-media://library/campaigns/silt/images/01MAP.jpg',
    );
  });

  it('adds a pasted picture by its bytes, and says why one could not be read', async () => {
    vi.mocked(window.trifold.notes.addPicture)
      .mockResolvedValueOnce(picture)
      .mockRejectedValueOnce(new Error('That file could not be read as a picture'));
    const onChange = vi.fn();
    render(<NoteEditor markdown="" onChange={onChange} campaignSlug="silt" />);
    const file = {
      name: 'World map.png',
      type: 'image/png',
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
    const paste = () =>
      fireEvent.paste(screen.getByLabelText('Body'), {
        clipboardData: { files: [file], getData: () => '', types: ['Files'] },
      });
    // The editor reads its note a tick after it mounts; a paste is never quicker than that.
    await new Promise((r) => setTimeout(r, 0));
    paste();
    await waitFor(() =>
      expect(window.trifold.notes.addPicture).toHaveBeenCalledWith({
        bytes: new Uint8Array([1, 2, 3]),
        name: 'World map.png',
      }),
    );
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('images/01MAP.jpg')),
    );
    paste();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That file could not be read as a picture',
    );
  });

  describe('pasted and dropped pictures (renderer-campaign-compendium#7)', () => {
    const file = (name: string, type = 'image/png', size = 3) => ({
      name,
      type,
      size,
      arrayBuffer: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
    });
    const paste = (...files: ReturnType<typeof file>[]) =>
      fireEvent.paste(screen.getByLabelText('Body'), {
        clipboardData: { files, getData: () => '', types: ['Files'] },
      });
    const ready = () => new Promise((r) => setTimeout(r, 0));

    it('adds several pictures in the order they were pasted', async () => {
      vi.mocked(window.trifold.notes.addPicture)
        .mockResolvedValueOnce({ ...picture, path: 'images/01FIRST.jpg', alt: 'First' })
        .mockResolvedValueOnce({ ...picture, path: 'images/01SECOND.jpg', alt: 'Second' });
      const onChange = vi.fn();
      render(<NoteEditor markdown="" onChange={onChange} campaignSlug="silt" />);
      await ready();
      paste(file('First.png'), file('Second.png'));
      await waitFor(() =>
        expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('01SECOND')),
      );
      const body = onChange.mock.lastCall![0] as string;
      expect(body.indexOf('01FIRST')).toBeLessThan(body.indexOf('01SECOND'));
    });

    it('says which pictures it takes when a GIF is pasted, and sends nothing', async () => {
      render(<NoteEditor markdown="" onChange={vi.fn()} campaignSlug="silt" />);
      await ready();
      paste(file('Spin.gif', 'image/gif'));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Pictures can be PNG, JPG or WebP.',
      );
      expect(window.trifold.notes.addPicture).not.toHaveBeenCalled();
    });

    it('refuses a picture over 64 MB without reading it', async () => {
      render(<NoteEditor markdown="" onChange={vi.fn()} campaignSlug="silt" />);
      await ready();
      const huge = file('Huge.png', 'image/png', 65 * 1024 * 1024);
      paste(huge);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Huge.png is over 64 MB, too large to add.',
      );
      expect(huge.arrayBuffer).not.toHaveBeenCalled();
      expect(window.trifold.notes.addPicture).not.toHaveBeenCalled();
    });

    it('says so in the campaign banner when the note closed before its picture was ready', async () => {
      let arrive!: (p: typeof picture) => void;
      vi.mocked(window.trifold.notes.addPicture).mockImplementationOnce(
        () => new Promise((resolve) => (arrive = resolve)),
      );
      useCampaignStore.setState({ error: null });
      const { unmount } = render(<NoteEditor markdown="" onChange={vi.fn()} campaignSlug="silt" />);
      await ready();
      paste(file('Map.png'));
      await waitFor(() => expect(window.trifold.notes.addPicture).toHaveBeenCalled());
      unmount();
      arrive(picture);
      await waitFor(() =>
        expect(useCampaignStore.getState().error).toBe(
          'The note was closed before its picture was ready. Open it and add the picture again.',
        ),
      );
    });
  });
});
