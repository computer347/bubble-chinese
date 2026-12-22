import type { Progress, SaveStatus } from '../game/progress';
import { dayKey } from '../game/daily';
import { $ } from './dom';

const WARNINGS: Record<Exclude<SaveStatus, 'ok'>, string> = {
  unread: 'Your saved progress couldn’t be opened, so nothing you do now will be kept. What was saved is untouched: try reloading the page.',
  newer: 'Your progress was saved by a newer Squish, so nothing you do now will be kept. Reload the page to update.',
  unsaved: 'Your progress isn’t being saved. This device may be out of space. Save a backup in You to be safe.'
};

/** Looking after progress: a warning when it isn't being kept, and backups to a file and back. */
export class Keep {
  constructor(private readonly progress: Progress, onRestored: () => void) {
    const file = $('restoreFile') as HTMLInputElement, note = $('backupNote');
    $('backupSave').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([progress.backup()], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `squish-backup-${dayKey(new Date())}.json` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      note.textContent = 'Backup saved to your downloads.';
    });
    $('backupRestore').addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';                                // so the same file can be chosen again
      if (!f) return;
      try {
        const { words, lessons } = await progress.restore(await f.text());
        note.textContent = `Restored: ${words} ${words === 1 ? 'word' : 'words'} and ${lessons} ${lessons === 1 ? 'lesson' : 'lessons'}, added to what was here.`;
        onRestored();
      } catch (e) { note.textContent = e instanceof Error ? e.message : 'The backup couldn’t be read.'; }
    });
    this.render();
  }

  /** Shows or clears the warning. */
  render(): void {
    const { status } = this.progress, el = $('saveNote');
    el.hidden = status === 'ok';
    if (status !== 'ok') el.textContent = WARNINGS[status];
  }
}
