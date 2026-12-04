/**
 * /api/tex — TeX installation status, installs and missing packages.
 *
 * These routes start programs on the user's computer, so every POST must
 * come from TexOwl's own page: it must carry the X-TexOwl header (a web
 * page on another site cannot add a custom header without a CORS preflight,
 * which the server refuses) and, when the browser sends an Origin, that
 * origin must be local. Commands are fixed server-side templates; requests
 * only choose among them or pass package names that are validated and
 * looked up first.
 */
import express from 'express';
import { requireLocalAction } from '../middleware/localAction.js';
import { runDoctor, fixMiktexAutoInstall } from '../services/doctor.js';
import { installPlans, fixSteps } from '../services/texSetup.js';
import { startJob, getJob, cancelJob, publicJob } from '../services/texJobs.js';
import {
  PACKAGE_NAME, resolvePackages, installPackageSteps, manualInstallCommand, commonPackages, invalidatePackageIndex,
} from '../services/texPackages.js';

const router = express.Router();
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// The doctor takes a few seconds (it compiles a test document); cache it.
let cached = null;
let cachedAt = 0;
let inflight = null;
async function status({ refresh = false } = {}) {
  if (!refresh && cached && Date.now() - cachedAt < 5 * 60 * 1000) return cached;
  if (!inflight) {
    inflight = runDoctor().then((r) => {
      cached = r; cachedAt = Date.now(); return r;
    }).finally(() => { inflight = null; });
  }
  return inflight;
}
export function invalidateTexStatus() {
  cached = null;
}

const afterInstall = async () => {
  invalidateTexStatus();
  invalidatePackageIndex();
};

const sendJobError = (res, err) => res.status(err.status || 400).json({ error: true, message: err.message });

router.get('/status', route(async (req, res, next) => {
  try {
    const report = await status({ refresh: req.query.refresh === '1' });
    res.json({ data: { ...report, plans: installPlans({ packageManagers: report.packageManagers, distKind: report.dist?.kind }) } });
  } catch (err) {
    next(err);
  }
}));

router.use((req, res, next) => (req.method === 'POST' ? requireLocalAction(req, res, next) : next()));

/** POST /api/tex/install { plan: 'lite'|'full', acceptLicense: true } */
router.post('/install', route(async (req, res) => {
  const { plan: planId, acceptLicense } = req.body || {};
  if (!['lite', 'full'].includes(planId)) return res.status(400).json({ error: true, message: 'Choose the lite or full package.' });
  if (acceptLicense !== true) return res.status(400).json({ error: true, message: 'Please accept the license first.' });
  const report = await status();
  const plan = installPlans({ packageManagers: report.packageManagers, distKind: report.dist?.kind })[planId];
  const runnable = plan.steps.filter((s) => s.kind === 'run');
  if (!runnable.length || runnable.length !== plan.steps.length) {
    return res.status(400).json({ error: true, message: 'This plan has steps you need to run yourself. Follow the commands shown.' });
  }
  try {
    const job = startJob({
      kind: 'install',
      title: `Install TeX (${plan.title})`,
      steps: runnable,
      onSuccess: afterInstall,
      classifyFailure: (j) => (/elevat|administrator|access is denied|0x80070005/i.test(j.output)
        ? { reason: 'admin', message: 'The installer needs administrator rights. Run the command shown in an Administrator terminal, or use the official installer.' }
        : null),
      meta: { plan: planId },
    });
    res.status(202).json({ data: publicJob(job) });
  } catch (err) {
    sendJobError(res, err);
  }
}));

/** POST /api/tex/fix { action } — one-click fixes from the status report */
router.post('/fix', route(async (req, res) => {
  const action = String(req.body?.action || '');
  const report = await status();
  if (action === 'miktex-autoinstall' && report.dist?.kind === 'miktex') {
    try {
      await fixMiktexAutoInstall();
      invalidateTexStatus();
      return res.json({ data: { done: true } });
    } catch (e) {
      return res.status(500).json({ error: true, message: e.message });
    }
  }
  const steps = fixSteps(action, { packageManagers: report.packageManagers });
  if (!steps) return res.status(400).json({ error: true, message: 'Unknown fix.' });
  try {
    const job = startJob({ kind: 'fix', title: steps[0].title, steps, onSuccess: afterInstall });
    res.status(202).json({ data: publicJob(job) });
  } catch (err) {
    sendJobError(res, err);
  }
}));

/** POST /api/tex/packages/resolve { files: ['chemfig.sty'] } */
router.post('/packages/resolve', route(async (req, res, next) => {
  const files = Array.isArray(req.body?.files) ? req.body.files.map(String).filter((f) => /^[A-Za-z0-9][A-Za-z0-9._+-]{0,80}$/.test(f)).slice(0, 20) : [];
  if (!files.length) return res.status(400).json({ error: true, message: 'No files to look up.' });
  try {
    const report = await status();
    const results = await resolvePackages(files, report.dist);
    res.json({ data: { results, canInstall: report.canInstallPackages, distribution: report.distribution } });
  } catch (err) {
    next(err);
  }
}));

/** POST /api/tex/packages/install { packages: ['chemfig'] } */
router.post('/packages/install', route(async (req, res) => {
  const packages = Array.isArray(req.body?.packages) ? [...new Set(req.body.packages.map(String))] : [];
  if (!packages.length || packages.length > 20 || !packages.every((p) => PACKAGE_NAME.test(p))) {
    return res.status(400).json({ error: true, message: 'Invalid package list.' });
  }
  const report = await status();
  if (!report.canInstallPackages) {
    return res.status(400).json({ error: true, message: 'TexOwl cannot install packages into this TeX installation.' });
  }
  try {
    const job = startJob({
      kind: 'packages',
      title: `Install ${packages.join(', ')}`,
      steps: installPackageSteps(packages, report.dist).map((s) => ({ ...s, timeoutMs: 20 * 60 * 1000 })),
      onSuccess: afterInstall,
      classifyFailure: (j) => (/permission|not writable|cannot write|You don't have permission|Access is denied|administrator/i.test(j.output)
        ? { reason: 'admin', message: 'Installing packages here needs administrator rights.', command: manualInstallCommand(packages, report.dist) }
        : /unable to download|could not resolve|network|timed out|no connection|cannot contact/i.test(j.output)
          ? { reason: 'offline', message: 'Could not reach the package server. Check your internet connection and try again.' }
          : { reason: 'other', message: 'The install did not finish. The output below has the details.', command: manualInstallCommand(packages, report.dist) }),
      meta: { packages },
    });
    res.status(202).json({ data: publicJob(job) });
  } catch (err) {
    sendJobError(res, err);
  }
}));

/** POST /api/tex/packages/common — the offline starter set */
router.post('/packages/common', route(async (req, res) => {
  const report = await status();
  if (!report.canInstallPackages) {
    return res.status(400).json({ error: true, message: 'TexOwl cannot install packages into this TeX installation.' });
  }
  try {
    const { packages, alreadyInstalled } = await commonPackages(report.dist);
    if (!packages.length) return res.json({ data: { done: true, alreadyInstalled } });
    const job = startJob({
      kind: 'common',
      title: `Download ${packages.length} common packages`,
      steps: installPackageSteps(packages, report.dist).map((s) => ({ ...s, timeoutMs: 60 * 60 * 1000 })),
      onSuccess: afterInstall,
      meta: { packages, alreadyInstalled },
    });
    res.status(202).json({ data: publicJob(job) });
  } catch (err) {
    sendJobError(res, err);
  }
}));

router.get('/jobs/:jobId', (req, res) => {
  const job = getJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: true, message: 'Job not found.' });
  res.json({ data: publicJob(job) });
});

router.post('/jobs/:jobId/cancel', (req, res) => {
  res.json({ data: { cancelled: cancelJob(req.params.jobId) } });
});

export default router;
