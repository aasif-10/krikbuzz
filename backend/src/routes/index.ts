import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { requireAuth, requireRole } from '../middleware/auth';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { validateBody, validateQuery } from '../middleware/validate';
import { getHealth, getHealthDetails } from '../controllers/healthController';
import {
  handleLogin,
  handleMe,
  handleSignup,
  loginSchema,
  signupSchema,
} from '../controllers/authController';
import {
  ballsQuerySchema,
  handleGetBalls,
  handleGetMatch,
  handleListMatches,
  handleSimulate,
  simulateBodySchema,
} from '../controllers/matchController';
import {
  createPredictionSchema,
  handleGetLeaderboard,
  handleGetUserPredictions,
  handleSubmitPrediction,
} from '../controllers/predictionController';
import {
  chatQuerySchema,
  createChatSchema,
  handleGetChat,
  handlePostChat,
} from '../controllers/chatController';
import { askSchema, handleAskMatch } from '../controllers/askController';

export const apiRouter = Router();

// Health endpoints
apiRouter.get('/health', getHealth);
apiRouter.get('/health/details', asyncHandler(getHealthDetails));

// Auth endpoints
apiRouter.post('/auth/signup', validateBody(signupSchema), asyncHandler(handleSignup));
apiRouter.post('/auth/login', validateBody(loginSchema), asyncHandler(handleLogin));
apiRouter.get('/auth/me', requireAuth, asyncHandler(handleMe));

// Match & ball endpoints
apiRouter.get('/matches', asyncHandler(handleListMatches));
apiRouter.get('/matches/:id', asyncHandler(handleGetMatch));
apiRouter.get(
  '/matches/:id/balls',
  validateQuery(ballsQuerySchema),
  asyncHandler(handleGetBalls)
);

// Predictions & leaderboard
apiRouter.post(
  '/matches/:id/predictions',
  requireAuth,
  validateBody(createPredictionSchema),
  asyncHandler(handleSubmitPrediction)
);
apiRouter.get(
  '/matches/:id/predictions',
  requireAuth,
  asyncHandler(handleGetUserPredictions)
);
apiRouter.get('/matches/:id/leaderboard', asyncHandler(handleGetLeaderboard));

// Rate-limited, AI-moderated chat (max 5 messages per user per 10 seconds)
const chatRateLimiter = createRateLimitMiddleware({
  prefix: 'chat',
  maxRequests: 5,
  windowMs: 10_000,
  keyFn: (req) => req.user?.id ?? req.ip ?? 'anon',
  message: 'Too many chat messages. Maximum 5 messages per 10 seconds.',
});

apiRouter.post(
  '/matches/:id/chat',
  requireAuth,
  chatRateLimiter,
  validateBody(createChatSchema),
  asyncHandler(handlePostChat)
);
apiRouter.get(
  '/matches/:id/chat',
  validateQuery(chatQuerySchema),
  asyncHandler(handleGetChat)
);

// Ask the Match (grounded DB facts + LLM phrasing)
const askRateLimiter = createRateLimitMiddleware({
  prefix: 'ask',
  maxRequests: 15,
  windowMs: 60_000,
  keyFn: (req) => req.user?.id ?? req.ip ?? 'anon',
  message: 'Too many Ask the Match questions. Please wait a moment and try again.',
});

apiRouter.post(
  '/matches/:id/ask',
  askRateLimiter,
  validateBody(askSchema),
  asyncHandler(handleAskMatch)
);

// Admin-only simulation control
apiRouter.post(
  '/matches/:id/simulate',
  requireAuth,
  requireRole('admin'),
  validateBody(simulateBodySchema),
  asyncHandler(handleSimulate)
);
