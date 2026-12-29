import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isBlockedIp,
  isValidJobId,
  resolveSafePath,
  sanitizeDownloadName,
  validateExternalUrlSyntax,
} from './security';

test('isBlockedIp rejects loopback, private, metadata, and link-local addresses', () => {
  assert.equal(isBlockedIp('127.0.0.1'), true);
  assert.equal(isBlockedIp('10.0.0.5'), true);
  assert.equal(isBlockedIp('172.16.10.1'), true);
  assert.equal(isBlockedIp('192.168.1.25'), true);
  assert.equal(isBlockedIp('169.254.169.254'), true);
  assert.equal(isBlockedIp('0.0.0.0'), true);
  assert.equal(isBlockedIp('::1'), true);
  assert.equal(isBlockedIp('fc00::1'), true);
  assert.equal(isBlockedIp('fe80::1'), true);
  assert.equal(isBlockedIp('::ffff:127.0.0.1'), true);

  // Public IPs are allowed
  assert.equal(isBlockedIp('93.184.216.34'), false);
  assert.equal(isBlockedIp('8.8.8.8'), false);
  assert.equal(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);
});

test('validateExternalUrlSyntax enforces http/https and rejects localhost/credentials', () => {
  assert.equal(validateExternalUrlSyntax('https://cdn.example.com/video.mp4').ok, true);
  assert.equal(validateExternalUrlSyntax('http://localhost:3000/secret').ok, false);
  assert.equal(validateExternalUrlSyntax('http://127.0.0.1/admin').ok, false);
  assert.equal(validateExternalUrlSyntax('file:///etc/passwd').ok, false);
  assert.equal(validateExternalUrlSyntax('javascript:alert(1)').ok, false);
  assert.equal(validateExternalUrlSyntax('https://user:pass@example.com/a.mp4').ok, false);
});

test('isValidJobId strictly accepts UUID format', () => {
  assert.equal(isValidJobId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidJobId('../../etc/passwd'), false);
  assert.equal(isValidJobId('not-a-uuid'), false);
});

test('resolveSafePath blocks directory traversal outside base directory', () => {
  const base = path.resolve('/tmp/test-ovozformat');
  assert.equal(resolveSafePath(base, 'abc.mp4'), path.join(base, 'abc.mp4'));
  assert.throws(() => resolveSafePath(base, '../outside.mp4'));
  assert.throws(() => resolveSafePath(base, '../../etc/passwd'));
});

test('sanitizeDownloadName removes header injection and unsafe path chars', () => {
  assert.equal(sanitizeDownloadName('../evil/name\r\n.mov', 'mp3'), 'evil-name.mp3');
  assert.equal(sanitizeDownloadName('Mening videom 2026.mp4', 'mp4'), 'Mening-videom-2026.mp4');
  assert.equal(sanitizeDownloadName('***', 'mp3'), 'ovozformat-fayl.mp3');
});
