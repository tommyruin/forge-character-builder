/**
 * Gives the event loop a turn. The test runner takes a process that answers
 * nothing for a minute to be dead and fails the run, although every test in it
 * passed. The tests here are synchronous, and some files need longer than that
 * on a slow machine. So the loop gets a turn before every test (setup.ts), and
 * a test that works through a whole library gives it one as it goes.
 */

// Kept from before a test puts fake timers in its place.
const { setImmediate } = globalThis;

export const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
