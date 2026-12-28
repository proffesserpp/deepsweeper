import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lock, isLock } from '../js/seat.js'

test('lock is the first 16 bytes of SHA-256, for every length around the block edges', () => {
  const real = s => createHash('sha256').update(s, 'utf8').digest().subarray(0, 16).toString('base64url')
  for (let n = 0; n < 200; n++) assert.equal(lock('q7'.repeat(100).slice(0, n)), real('q7'.repeat(100).slice(0, n)), String(n))
  for (let n = 0; n < 500; n++) { const s = createHash('md5').update(String(n)).digest('hex').slice(0, 16 + n % 17); assert.equal(lock(s), real(s)) }
  assert.equal(lock('漢字😀'), real('漢字😀'))
})

test('isLock', () => {
  assert.ok(isLock(lock('abcdefgh12345678')))
  for (const v of [undefined, null, 1, {}, [lock('a')], '', 'a'.repeat(21), 'a'.repeat(23), 'a'.repeat(21) + '=', 'a'.repeat(21) + '+', 'a'.repeat(22) + '\n']) assert.equal(isLock(v), false, String(v))
})
