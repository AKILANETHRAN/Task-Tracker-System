import { Router } from 'express';
import {
  getActivityLogs,
  getTasks,
  updateTaskOwner,
  updateTaskReview,
  updateTaskStatus,
} from '../controllers/taskController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';
import { requireRoles } from '../middleware/roleMiddleware.js';
import { ROLES } from '../utils/permissions.js';

const router = Router();

router.use(authenticateToken);

router.get(
  '/tasks',
  requireRoles(ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR),
  getTasks
);

router.patch(
  '/tasks/:id/status',
  requireRoles(ROLES.STUDENT, ROLES.OWNER),
  updateTaskStatus
);

router.patch(
  '/tasks/:id/owner',
  requireRoles(ROLES.OWNER),
  updateTaskOwner
);

router.patch(
  '/tasks/:id/review',
  requireRoles(ROLES.OWNER),
  updateTaskReview
);

router.get(
  '/activity',
  requireRoles(ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR),
  getActivityLogs
);

export default router;
