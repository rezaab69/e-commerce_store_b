import { describe, expect, it } from 'vitest';
import { runProcess } from './process.ts';

const node = process.execPath;

describe('runProcess', () => {
  it('writes the input to the program and captures what it prints', async () => {
    const result = await runProcess(node, ['-e', 'process.stdin.pipe(process.stdout)'], {
      env: {},
      input: 'hello',
      capture: true,
    });
    expect(result).toEqual({ code: 0, stdout: 'hello' });
  });

  it('reports the exit code', async () => {
    const result = await runProcess(node, ['-e', 'process.exit(3)'], { env: {}, capture: true });
    expect(result.code).toBe(3);
  });

  it('gives the program exactly the environment passed', async () => {
    const result = await runProcess(
      node,
      ['-e', 'process.stdout.write(process.env.SB_PROBE ?? "unset")'],
      { env: { SB_PROBE: 'yes' }, capture: true },
    );
    expect(result.stdout).toBe('yes');
  });

  it('lets the output through to the terminal unless asked to capture it', async () => {
    const result = await runProcess(node, ['-e', ''], { env: {} });
    expect(result).toEqual({ code: 0, stdout: '' });
  });

  it('rejects when the program cannot be started', async () => {
    await expect(runProcess('sb-no-such-program', [], { env: {} })).rejects.toThrow(/ENOENT/);
  });
});
