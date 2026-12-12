import { BACKUP_LABELS, exportBackup, validateBackup } from '../data/backup.js';
import { loadSnapshot } from '../data/repository.js';
import { localDate } from '../domain/dates.js';
import { ValidationError } from '../domain/validation.js';
import { action, element, field, input, openEditor, performChange } from './records.js';

async function downloadBackup(context) {
  const json = await exportBackup(await loadSnapshot());
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  try {
    const link = element('a');
    link.href = url;
    link.download = `kutsu-no-debancho-${localDate()}.json`;
    link.hidden = true;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
    context.announce('バックアップのダウンロードを開始しました。');
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

function openRestore(context, returnFocus) {
  const file = input('backupFile', 'file');
  file.accept = '.json,application/json';
  file.required = true;
  const warning = element('p', null, '復元すると、現在のデータと表示設定はファイルの内容で置き換わります。');
  const status = element('p', 'muted', '書き出した JSON ファイルを選択してください。');
  status.id = 'backup-file-status';
  status.setAttribute('role', 'status');
  file.setAttribute('aria-describedby', status.id);
  const counts = element('dl', 'backup-counts');
  counts.hidden = true;
  let candidate;
  let selection = 0;
  const submit = openEditor(context, 'バックアップを復元', [warning, field('バックアップファイル', file), status, counts],
    async () => {
      if (!candidate) throw new ValidationError('検証が完了したファイルを選択してください。', file.name);
      await context.restoreBackup(candidate);
    }, { submitLabel: 'データを置き換えて復元', returnFocus, successMessage: 'バックアップを復元しました。' });
  submit.disabled = true;

  file.addEventListener('change', async () => {
    const currentSelection = ++selection;
    const selectedFile = file.files[0];
    candidate = null;
    submit.disabled = true;
    counts.hidden = true;
    counts.replaceChildren();
    file.removeAttribute('aria-invalid');
    status.className = 'muted';
    status.textContent = selectedFile ? 'バックアップを検証しています。' : '書き出した JSON ファイルを選択してください。';
    if (!selectedFile) return;
    try {
      const validated = await validateBackup(selectedFile);
      if (currentSelection !== selection || !file.isConnected) return;
      for (const [store, count] of Object.entries(validated.counts)) {
        counts.append(element('dt', null, BACKUP_LABELS[store]), element('dd', null, `${count}件`));
      }
      counts.hidden = false;
      status.textContent = 'ファイルを確認しました。復元される件数をご確認ください。';
      candidate = validated;
      submit.disabled = false;
    } catch (error) {
      if (currentSelection !== selection || !file.isConnected) return;
      file.setAttribute('aria-invalid', 'true');
      status.className = 'field-error';
      status.textContent = error.message;
    }
  });
}

export function renderBackupMenu(context) {
  const summary = element('summary', null, 'バックアップ');
  summary.id = 'backup-menu';
  const download = action('書き出す', event => {
    void performChange(context, event.currentTarget, () => downloadBackup(context));
  }, { id: 'export-backup' });
  const restore = action('復元する', () => openRestore(context, summary));
  return element('details', 'backup-menu', summary, element('div', 'record-actions', download, restore));
}
