import type { AzChange } from "./shapes";

export interface ChangesPage {
  changeEntries: AzChange[];
  nextSkip?: number;
}

/**
 * Tracks Azure DevOps's `$skip` cursors (`nextSkip`) per PR iteration so
 * page-numbered callers follow the server's actual offsets even when a page
 * returns fewer than `size` entries.
 */
export class IterationFilePages {
  private skips = new Map<string, number[]>();

  async read(
    key: string,
    page: number,
    fetchPage: (skip: number) => Promise<ChangesPage>,
  ): Promise<{ entries: AzChange[]; nextPage: number | null }> {
    let cursors = this.skips.get(key);
    if (!cursors) {
      cursors = [0];
      this.skips.set(key, cursors);
      if (this.skips.size > 20)
        this.skips.delete(this.skips.keys().next().value!);
    }
    while (cursors.length < page) {
      const prev = cursors.at(-1)!;
      const data = await fetchPage(prev);
      if (!data.nextSkip || data.nextSkip <= prev)
        return { entries: [], nextPage: null };
      cursors.push(data.nextSkip);
    }
    const skip = cursors[page - 1]!;
    const data = await fetchPage(skip);
    const nextSkip = data.nextSkip && data.nextSkip > skip ? data.nextSkip : 0;
    if (nextSkip) cursors[page] = nextSkip;
    return { entries: data.changeEntries, nextPage: nextSkip ? page + 1 : null };
  }
}
