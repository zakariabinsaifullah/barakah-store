import { describe, expect, it } from 'vitest';
import { BackupError, checkBackupDir, parseBackupState } from '@/backup/backup';
import { toDhakaIso } from '@/domain/dates';
import { hashPin, normalisePin, verifyPin } from '@/domain/pin';

describe('PIN', () => {
  it('accepts 4–6 digits in either script and never stores the PIN itself', async () => {
    expect(normalisePin('১২৩৪')).toBe('1234');
    expect(normalisePin('123')).toBeNull();
    expect(normalisePin('1234567')).toBeNull();
    expect(normalisePin('12a4')).toBeNull();

    const a = await hashPin('1234');
    const b = await hashPin('1234');
    expect(a.hash).toHaveLength(64);
    expect(a.hash).not.toContain('1234');
    expect(a.salt).not.toBe(b.salt); // a fresh salt every time
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPin('1234', a.hash, a.salt)).toBe(true);
    expect(await verifyPin('১২৩৪', a.hash, a.salt)).toBe(true);
    expect(await verifyPin('1235', a.hash, a.salt)).toBe(false);
    expect(await verifyPin('', a.hash, a.salt)).toBe(false);
    expect(await verifyPin('1234', a.hash, b.salt)).toBe(false);
  });
});

describe('backup state', () => {
  it('warns when there is no folder or the last backup is 3 days old', () => {
    const daysAgo = (n: number) => toDhakaIso(new Date(Date.now() - n * 86_400_000));
    expect(parseBackupState({})).toMatchObject({ dir: null, keep: 30, stale: true });
    expect(parseBackupState({ backup_dir: '/d' }).stale).toBe(true); // never backed up
    expect(parseBackupState({ backup_dir: '/d', last_backup_at: daysAgo(0) }).stale).toBe(false);
    expect(parseBackupState({ backup_dir: '/d', last_backup_at: daysAgo(2) }).stale).toBe(false);
    expect(parseBackupState({ backup_dir: '/d', last_backup_at: daysAgo(4) }).stale).toBe(true);
    expect(parseBackupState({ backup_keep: '60' }).keep).toBe(60);
    expect(parseBackupState({ backup_keep: '0' }).keep).toBe(30);
  });

  it('refuses a backup folder that contains the live database', () => {
    const data = '/Users/x/Library/Application Support/com.barakahstore.app';
    expect(() => checkBackupDir('/Users/x/Library/Application Support', data)).toThrow(BackupError);
    expect(() => checkBackupDir(data, data)).toThrow(BackupError);
    expect(() => checkBackupDir('/Users/x/Google Drive/Backup', data)).not.toThrow();
    // A folder that merely starts with the same letters is fine.
    expect(() => checkBackupDir('/Users/x/Lib', data)).not.toThrow();
    expect(() =>
      checkBackupDir('C:\\Users\\x\\AppData', 'C:\\Users\\x\\AppData\\Roaming\\app'),
    ).toThrow(BackupError);
  });
});

describe('Firebase config', () => {
  it('reads both clean JSON and the snippet copied from the Firebase console', async () => {
    const { parseFirebaseConfig } = await import('@/sync/config');
    const snippet = `// Your web app's Firebase configuration
      const firebaseConfig = {
        apiKey: "AIzaSyD-example",
        authDomain: "barakah-store.firebaseapp.com",
        projectId: "barakah-store",
        storageBucket: "barakah-store.appspot.com",
        messagingSenderId: "1234567890",
        appId: "1:1234567890:web:abcdef"
      };`;
    const parsed = parseFirebaseConfig(snippet);
    expect(parsed).toMatchObject({
      apiKey: 'AIzaSyD-example',
      projectId: 'barakah-store',
      appId: '1:1234567890:web:abcdef',
    });
    expect(parseFirebaseConfig(JSON.stringify(parsed))).toEqual(parsed);
    expect(parseFirebaseConfig('{"apiKey":"x","projectId":"y"}')).toBeNull(); // parts missing
    expect(parseFirebaseConfig('hello')).toBeNull();
  });
});
