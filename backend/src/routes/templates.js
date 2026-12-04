import { Router } from 'express';
import { TEMPLATES } from '../../../shared/constants.js';

const router = Router();

/**
 * GET /api/templates
 * List available LaTeX project templates.
 */
router.get('/', (req, res) => {
  res.json(TEMPLATES);
});

export default router;
