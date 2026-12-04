/**
 * Background jobs for installs (TeX distribution, packages, fixes).
 *
 * One job runs at a time. Each job is a fixed list of steps built by the
 * server ({tool, args}); nothing from a request is ever run as a command.
 * The UI polls GET /api/tex/jobs/:id for status and the output tail.
 */
import { spawn } from 'child_process';
import crypto from 'crypto';
import { commandFor, ensureTexOnPath } from './texToolchain.js';

const MAX_OUTPUT = 256 * 1024;
const jobs = new Map();
let running = null;

/** Turn carriage-return progress bars into their final state per line. */
function appendOutput(job, chunk) {
  let text = chunk.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  text = text.split('\n').map((line) => {
    const parts = line.split('\r').filter((p) => p.trim());
    return parts.length ? parts[parts.length - 1] : '';
  }).join('\n');
  job.output += text;
  if (job.output.length > MAX_OUTPUT) job.output = job.output.slice(-MAX_OUTPUT);
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

function runStep(job, step) {
  return new Promise((resolve) => {
    // Re-check PATH before every step: the previous step may have just
    // installed the distribution whose tools this step needs.
    ensureTexOnPath();
    let cmd; let args;
    try {
      [cmd, args] = commandFor(step.tool, step.args);
    } catch (e) {
      appendOutput(job, `${e.message}\n`);
      resolve(-1);
      return;
    }
    appendOutput(job, `\n$ ${[step.tool, ...step.args].join(' ')}\n`);
    const child = spawn(cmd, args, {
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: process.env,
    });
    job.child = child;
    const timer = setTimeout(() => {
      appendOutput(job, `\nStopped: the step took longer than ${Math.round(step.timeoutMs / 60000)} minutes.\n`);
      killTree(child);
    }, step.timeoutMs);
    child.stdout.on('data', (d) => appendOutput(job, d));
    child.stderr.on('data', (d) => appendOutput(job, d));
    child.on('error', (e) => {
      appendOutput(job, `${e.code === 'ENOENT' ? `${step.tool} was not found on this computer.` : e.message}\n`);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      job.child = null;
      resolve(code ?? -1);
    });
  });
}

/**
 * Start a job.
 * @param {{kind: string, title: string, steps: {title, tool, args, timeoutMs?, optional?}[],
 *          onSuccess?: (job) => Promise<void>, classifyFailure?: (job) => object}} spec
 * @returns the job, or throws {status: 409} when another job is running
 */
export function startJob({ kind, title, steps, onSuccess, classifyFailure, meta = {} }) {
  if (running) {
    const err = new Error(`"${running.title}" is still running. Wait for it to finish.`);
    err.status = 409;
    throw err;
  }
  const job = {
    id: crypto.randomUUID(),
    kind,
    title,
    meta,
    status: 'running',
    steps: steps.map((s) => ({ title: s.title, status: 'pending' })),
    output: '',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    failure: null,
    cancelled: false,
    child: null,
  };
  jobs.set(job.id, job);
  running = job;
  // Keep the last 20 jobs
  if (jobs.size > 20) jobs.delete(jobs.keys().next().value);

  (async () => {
    let ok = true;
    for (let i = 0; i < steps.length; i++) {
      if (job.cancelled) { ok = false; break; }
      job.steps[i].status = 'running';
      const code = await runStep(job, { timeoutMs: 30 * 60 * 1000, ...steps[i] });
      if (code === 0 || steps[i].optional) {
        job.steps[i].status = code === 0 ? 'done' : 'skipped';
      } else {
        job.steps[i].status = 'failed';
        appendOutput(job, `\nStep failed with exit code ${code}.\n`);
        ok = false;
        break;
      }
    }
    if (ok && onSuccess) {
      try { await onSuccess(job); } catch (e) { appendOutput(job, `\n${e.message}\n`); }
    }
    if (!ok && classifyFailure) {
      try { job.failure = classifyFailure(job); } catch { /* best effort */ }
    }
    job.status = job.cancelled ? 'cancelled' : ok ? 'succeeded' : 'failed';
    job.finishedAt = new Date().toISOString();
    running = null;
  })();

  return job;
}

export function getJob(id) {
  return jobs.get(id) || null;
}

export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job || job.status !== 'running') return false;
  job.cancelled = true;
  killTree(job.child);
  return true;
}

/** JSON-safe view of a job for the API. */
export function publicJob(job, { tail = 16 * 1024 } = {}) {
  const { child, ...rest } = job;
  return { ...rest, output: job.output.slice(-tail) };
}
