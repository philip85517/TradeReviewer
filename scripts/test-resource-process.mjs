// Track a child immediately after spawning it with detached: true.
// Only ESRCH proves the process group has disappeared; all other errors fail closed.
export function trackTestProcess(child, { intervalMs = 50, termMs = 2000, killMs = 2000, signal = process.kill.bind(process) } = {}) {
  for (const [name, value] of Object.entries({ intervalMs, termMs, killMs })) {
    if (!Number.isSafeInteger(value) || value < (name === 'intervalMs' ? 1 : 0) || value > 2147483647) throw new RangeError(`Invalid ${name}`);
  }
  if (termMs + killMs > 2147483647) throw new RangeError('Invalid total shutdown duration');
  let exit = null, close = null, error = null, retired = false, stopping;
  child.once('exit', (code, sig) => { exit = { code, signal: sig }; });
  child.once('close', (code, sig) => { close = { code, signal: sig }; });
  child.once('error', e => { error = String(e.code || e.message).slice(0, 160); });
  const pause = () => new Promise(resolve => setTimeout(resolve, intervalMs));
  const probe = () => {
    if (!child.pid) return 'NO_PID';
    try { signal(-child.pid, 0); return 'LIVE'; } catch (e) { return String(e.code || 'UNKNOWN').slice(0, 80); }
  };
  const send = sig => { try { signal(-child.pid, sig); return 'OK'; } catch (e) { return String(e.code || 'UNKNOWN').slice(0, 80); } };
  const snapshot = (safe, last, sent) => ({ safe, exit, close, error, probe: last, signals: sent });
  async function retire() {
    if (retired) return snapshot(true, 'ESRCH', []);
    const last = probe();
    if (close && (last === 'ESRCH' || (last === 'NO_PID' && error))) { retired = true; return snapshot(true, last, []); }
    return snapshot(false, last, []);
  }
  function stop() {
    if (stopping) return stopping;
    stopping = (async () => {
      if (retired) return snapshot(true, 'ESRCH', []);
      const sent = []; let last = probe();
      if (last !== 'ESRCH' && child.pid) sent.push({ signal: 'SIGTERM', result: send('SIGTERM') });
      const start = performance.now(); let killed = false;
      while (true) {
        last = probe();
        if (close && (last === 'ESRCH' || (last === 'NO_PID' && error))) { retired = true; return snapshot(true, last, sent); }
        const elapsed = performance.now() - start;
        if (!killed && elapsed >= termMs) {
          killed = true;
          if (last !== 'ESRCH' && child.pid) sent.push({ signal: 'SIGKILL', result: send('SIGKILL') });
        }
        if (elapsed >= termMs + killMs) return snapshot(false, last, sent);
        await pause();
      }
    })();
    return stopping;
  }
  return { stop, retire, get exit() { return exit; }, get close() { return close; } };
}
