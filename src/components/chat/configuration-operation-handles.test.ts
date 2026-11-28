import assert from 'node:assert/strict';
import test from 'node:test';
import { configurationOperationHandles } from './configuration-operation-handles';

test('reads an opaque handle from the native dispatch wrapper for Configuration', () => {
  const id = '10000000-0000-4000-8000-000000000001';
  const name = 'configuration_request_credential';
  const receipt = { kind: 'configuration_change_v1', change_id: id, credential_request_id: id };
  const descriptor = { id: `openclaw:claw-core-tools:${name}`, name, source: 'openclaw' };
  const result = { content: [{ type: 'text', text: JSON.stringify(receipt) }] };
  const wrap = (tool: object) => ({ tool: 'dispatch_action', id: 'fixture-call', output: JSON.stringify({ tool, result }) });

  assert.deepEqual(configurationOperationHandles([wrap(descriptor)]), [id]);
  assert.deepEqual(configurationOperationHandles([wrap({ ...descriptor, id: `openclaw:other:${name}` })]), []);
  assert.deepEqual(configurationOperationHandles([{ ...wrap(descriptor), output: JSON.stringify(receipt) }]), []);
  assert.deepEqual(configurationOperationHandles([{ tool: name, id: 'legacy-call', output: JSON.stringify(receipt) }]), [id]);
});
