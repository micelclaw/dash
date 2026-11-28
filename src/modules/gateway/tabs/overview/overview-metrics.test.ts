import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSamples, safeGatewayWebSocketUrl, summarizeConnectionPing } from './overview-metrics';

test('ping keeps zero and uses the native nearest-rank percentiles', () => {
  assert.equal(summarizeConnectionPing([]), null);
  assert.deepEqual(summarizeConnectionPing([20, 0, 5, 10]), {
    count: 4, averageMs: 8.75, p50Ms: 5, p95Ms: 20, p99Ms: 20,
  });
  assert.deepEqual(collectSamples([8, undefined, 0, 3], value => value), [0, 3]);
});

test('copy accepts a websocket URL and rejects possible credentials rather than stripping silently', () => {
  assert.equal(safeGatewayWebSocketUrl('wss://gateway.example/'), 'wss://gateway.example');
  for (const value of [
    'https://gateway.example', 'wss://user:pass@gateway.example', 'wss://gateway.example?token=fixture',
    'wss://gateway.example/#token=fixture', 'javascript:void(0)',
  ]) assert.equal(safeGatewayWebSocketUrl(value), undefined);
});
