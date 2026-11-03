import test from 'node:test';
import assert from 'node:assert/strict';
import {core} from '../src/index.js';
import type {OrderId} from 'tilcai-core/contracts';
import {MONITOR_EVENT_TYPES} from 'tilcai-core/monitor';
test('SDK compatibility exports retain Core nominal IDs and gateway monitor contract', () => {
  const id: OrderId = core.parseId('order', 'order_shared');
  assert.equal(id, 'order_shared');
  assert.equal(MONITOR_EVENT_TYPES.includes('qr.collection_paid'), true);
});
