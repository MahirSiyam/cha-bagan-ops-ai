import { Router } from 'express';
import { createHealthRouter } from './routes/health-routes.js';
import { createDirectoryRouter } from './routes/directory-routes.js';
import { createTelemetryRouter } from './routes/telemetry-routes.js';
import { createIncidentRouter } from './routes/incident-routes.js';
import { createRemediationRouter } from './routes/remediation-routes.js';
import { createSloRouter } from './routes/slo-routes.js';
import { createAdvancedSloRouter } from './routes/advanced-slo-routes.js';
import { createOverviewRouter } from './routes/overview-routes.js';
import { createMeshRouter } from './routes/mesh-routes.js';
import { createTelemetryHealthRouter } from './routes/telemetry-health-routes.js';
import { createEvidenceCorrelationRouter } from './routes/evidence-correlation-routes.js';

/**
 * @param {object} deps
 */
export function createApiRouter(deps) {
  const router = Router();
  router.use('/health', createHealthRouter(deps.healthController));

  if (deps.telemetryHealthController) {
    router.use(
      '/v1/telemetry',
      createTelemetryHealthRouter({
        requireAuth: deps.requireAuth,
        telemetryHealthController: deps.telemetryHealthController,
      }),
    );
  }

  router.use(
    '/directory',
    createDirectoryRouter({
      requireAuth: deps.requireAuth,
      directoryController: deps.directoryController,
    }),
  );

  router.use(
    '/telemetry',
    createTelemetryRouter({
      requireAuth: deps.requireAuth,
      telemetryController: deps.telemetryController,
    }),
  );

  if (deps.incidentController) {
    router.use(
      '/incidents',
      createIncidentRouter({
        requireAuth: deps.requireAuth,
        incidentController: deps.incidentController,
      }),
    );
  }

  if (deps.remediationController) {
    router.use(
      '/remediation',
      createRemediationRouter({
        requireAuth: deps.requireAuth,
        remediationController: deps.remediationController,
      }),
    );
  }

  if (deps.sloController) {
    router.use(
      '/slo',
      createSloRouter({
        requireAuth: deps.requireAuth,
        sloController: deps.sloController,
      }),
    );
  }

  if (deps.advancedSloController) {
    router.use(
      '/v1',
      createAdvancedSloRouter({
        requireAuth: deps.requireAuth,
        advancedSloController: deps.advancedSloController,
      }),
    );
  }

  if (deps.evidenceCorrelationController) {
    router.use(
      '/v1',
      createEvidenceCorrelationRouter({
        requireAuth: deps.requireAuth,
        evidenceCorrelationController: deps.evidenceCorrelationController,
      }),
    );
  }

  if (deps.overviewController) {
    router.use(
      '/overview',
      createOverviewRouter({
        requireAuth: deps.requireAuth,
        overviewController: deps.overviewController,
      }),
    );
  }

  if (deps.meshController) {
    router.use(
      '/mesh',
      createMeshRouter({
        requireAuth: deps.requireAuth,
        meshController: deps.meshController,
      }),
    );
  }

  return router;
}