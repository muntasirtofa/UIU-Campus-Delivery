// The browser's price calculator must match the API on every route. Run after tools/build_preview.py.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { quote } from '../frontend/src/lib/preview.ts'

const cases = JSON.parse(readFileSync(new URL('./preview_cases.json', import.meta.url), 'utf8'))
for (const c of cases) assert.deepEqual(quote(c.body, new Date(c.at)), c.quote, JSON.stringify(c.body))
console.log(cases.length, 'prices match')
