import { it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { RpcWorker, type Row } from '../extension/subagents/rpc.ts';

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  });
  const row: Row = { id: 'launch', name: 'worker', state: 'starting', task: 'test', startedAt: 0 };
  const spawn = t.mock.method(childProcess, 'spawn', () => child);
  syncBuiltinESMExports();
  let rpc: RpcWorker;
  try {
    rpc = new RpcWorker(row, [], '.', {}, { change() {}, ask() {} });
  } finally {
    spawn.mock.restore();
    syncBuiltinESMExports();
  }
  const event = (data: object) => child.stdout.write(JSON.stringify(data) + '\n');
  const dialog = (id: string, timeout?: number) => event({ type: 'extension_ui_request', method: 'confirm', title: 'Approve?', id, timeout });
  return { rpc, row, child, event, dialog };
}

it('the RPC history keeps ordinals across a rolling window, stream completion and multiple blocks', t => {
  const { rpc, event } = fixture(t);
  const end = (message: object) => event({ type: 'message_end', message });
  end({ role: 'assistant', content: [{ type: 'thinking', thinking: 'private' }] });
  for (let i = 0; i < 502; i++) end({ role: 'toolResult', content: 'same' });
  const prior = 20;
  const initial = rpc.history(prior);
  assert.equal(initial.length, 500);
  assert.equal(initial[0]!.ordinal, 22);
  assert.equal(initial.at(-1)!.ordinal, 521);
  event({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'draft' } });
  assert.equal(rpc.history(prior).at(-1)!.ordinal, 522);
  end({ role: 'assistant', content: [{ type: 'text', text: 'draft complete' },
    { type: 'toolCall', name: 'read' }, { type: 'toolCall', name: 'read' }] });
  const final = rpc.history(prior);
  assert.equal(final.length, 500);
  assert.equal(final[0]!.ordinal, 25);
  assert.deepEqual(final.slice(-3).map(l => [l.ordinal, l.text]), [[522, 'draft complete'], [523, 'read'], [524, 'read']]);
});

it('prompt preflight waits for all user dialogs, then restores the RPC deadline', async t => {
  const { rpc, row, dialog, child } = fixture(t);
  const pending = rpc.send('approval');
  const rejection = assert.rejects(pending, /timed out: prompt/);
  dialog('first');
  dialog('second', 120000);
  t.mock.timers.tick(95000);
  assert.equal(row.question?.id, 'first');
  await rpc.respond('first', false);
  assert.equal(row.question?.id, 'second');
  t.mock.timers.tick(25000);
  assert.equal(row.state, 'running');
  await assert.rejects(rpc.respond('second', true), /Expired/);
  t.mock.timers.tick(90000);
  await rejection;
  child.emit('close', 1);
  assert.match((await rpc.completion).error!, /timed out: prompt/);
});

it('worker exit starts bounded cleanup even when inherited pipes stay open', async t => {
  const { rpc, row, child, dialog } = fixture(t);
  dialog('approval');
  child.emit('exit', 17, null);
  assert.equal(row.state, 'finishing');
  assert.equal(row.question, undefined);
  t.mock.timers.tick(5000);
  assert.ok(child.stdout.destroyed && child.stderr.destroyed);
  child.emit('close', 17, null);
  assert.match((await rpc.completion).error!, /17/);
});
