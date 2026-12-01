import { test as registerTest } from 'node:test';
import { readFile } from 'node:fs/promises';

// Retail extracts and tool output under build/ and .runtime/ stay off the
// checkout. Tests that need them skip, the same way the rest of the suite does,
// and still run when the files are present.
export async function readLocal(url) {
  try { return await readFile(url); }
  catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
}

export function testsUnless(ready, reason) {
  return (name, options, fn) => {
    if (typeof options === 'function') [fn, options] = [options, {}];
    const skip = ready ? options.skip ?? false : reason;
    return registerTest(name, { ...options, skip }, fn);
  };
}
