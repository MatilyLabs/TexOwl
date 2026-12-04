import express from 'express';
import { requireLocalAction } from '../middleware/localAction.js';
import {
  getStatus, startSignIn, pollSignIn, cancelSignIn, disconnect, listRepositories,
} from '../services/githubAccount.js';

const router = express.Router();
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Everything here concerns the user's GitHub account: only TexOwl's own page may ask.
router.use(requireLocalAction);

/** GET /api/github  → { configured, connected, user, persistent } */
router.get('/', route(async (req, res) => {
  res.json({ data: await getStatus({ verify: req.query.verify === '1' }) });
}));

/** POST /api/github/device  → { id, userCode, verificationUri, interval, expiresIn } */
router.post('/device', route(async (req, res) => {
  res.json({ data: await startSignIn() });
}));

/** POST /api/github/device/:id/poll  → { state: pending|connected|denied|expired, user? } */
router.post('/device/:id/poll', route(async (req, res) => {
  res.json({ data: await pollSignIn(String(req.params.id)) });
}));

router.delete('/device/:id', (req, res) => {
  cancelSignIn(String(req.params.id));
  res.json({ data: { cancelled: true } });
});

router.post('/disconnect', (req, res) => {
  disconnect();
  res.json({ data: { connected: false } });
});

/** GET /api/github/repos  → the signed-in user's repositories */
router.get('/repos', route(async (req, res) => {
  res.json({ data: await listRepositories() });
}));

export default router;
