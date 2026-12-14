/** Runs inside the installed official Pi, before any provider request. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { runScript, type StartScriptOptions } from '../../extension/subagents/workflow/runner.ts';
import workspace from '../../extension/index.ts';

export default function (pi: ExtensionAPI) {
  workspace(pi);
  pi.on('session_start', async () => {
    const report = process.env.PI_PACKAGE_REPORT!;
    try {
      const commands = pi.getCommands().map(c => c.name);
      for (const name of ['sessions', 'side', 'subagent', 'workflow']) {
        assert.equal(commands.filter(c => c === name).length, 1, name);
      }
      const tools = pi.getAllTools();
      for (const name of ['subagent', 'subagents_list', 'subagent_message', 'subagent_inspect', 'subagent_interrupt', 'workflow']) {
        assert.equal(tools.filter(t => t.name === name).length, 1, name);
      }
      assert.equal(tools.find(t => t.name === 'workflow')?.exposure, 'codemode');
      const execute = (code: string, options: Partial<StartScriptOptions> = {}) => runScript({
        code, args: {}, startedAt: Date.now(), seed: 7, signal: new AbortController().signal,
        onCall(call, deliver) {
          assert.equal(call.name, '__wfBridgeBudget');
          deliver({ok:true, value:{total:null,spent:0,remaining:null}});
        }, ...options,
      });
      const ordinary = await execute('return {value:7, process:typeof process, require:typeof require};');
      assert.equal(ordinary.ok, true, ordinary.error?.message);
      assert.deepEqual(ordinary.value, {value:7,process:'undefined',require:'undefined'});
      const controller = new AbortController();
      let ticks = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let aborted;
      try {
        aborted = await execute('while(true) {}', {
          signal:controller.signal,
          onStarted() {
            heartbeat = setInterval(() => { ticks++; }, 10);
            timer = setTimeout(() => controller.abort('package CPU-loop probe'), 100);
          },
        });
      } finally { clearTimeout(timer); clearInterval(heartbeat); }
      assert.equal(aborted.ok, false);
      assert.equal(aborted.error?.kind, 'aborted', aborted.error?.message);
      assert.ok(ticks >= 2, 'the Pi event loop must remain responsive while the worker spins');
      const afterAbort = await execute('return "worker-still-usable";');
      assert.equal(afterAbort.value, 'worker-still-usable', afterAbort.error?.message);
      writeFileSync(report, JSON.stringify({ok:true,checks:['extension-load','isolated-vm','responsive-abort','run-after-abort'],ticks}));
      process.exit(0);
    } catch (error) {
      writeFileSync(report, JSON.stringify({ok:false,error:String(error instanceof Error ? error.stack : error)}));
      process.exit(1);
    }
  });
}
