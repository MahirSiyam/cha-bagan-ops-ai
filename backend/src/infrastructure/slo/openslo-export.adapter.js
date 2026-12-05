/**
 * OpenSLO export adapter (R8 MVP).
 * Maps stored SLO configuration to an OpenSLO-like YAML document.
 *
 * Limitations (documented, not silently dropped):
 * - OpenSLO has no first-class fields for mesh/canary/retry exclusion rules,
 *   low-traffic minEligibleRequests, or freshness/no-data recovery policy.
 *   Those are emitted under `metadata.annotations` so operators retain them.
 * - Timeslices `slice_condition` is recorded as an annotation, not a native
 *   OpenSLO ratioMetric condition DSL.
 */

/**
 * @param {{
 *   id: string,
 *   name?: string|null,
 *   serviceId: string,
 *   route?: string|null,
 *   merchantId?: string|null,
 *   sliType?: string,
 *   objective: number,
 *   windowDays?: number,
 *   budgetingStrategy?: string,
 *   sliceDurationSeconds?: number,
 *   sliceCondition?: number|null,
 *   latencyThresholdMs?: number|null,
 *   latencyObjective?: number|null,
 *   exclusionRules?: unknown[],
 *   minEligibleRequests?: number,
 *   minCoveragePercent?: number,
 *   freshnessMs?: number,
 *   noDataPolicy?: object,
 *   burnTiers?: Array<{ tier: number, longSeconds: number, shortSeconds: number, threshold: number }>,
 *   version?: number,
 * }} config
 * @returns {{ format: 'openslo', version: string, document: object, yaml: string, limitations: string[] }}
 */
export function exportOpenSlo(config) {
  const name = sanitizeName(config.name || `${config.serviceId}-${config.sliType || 'availability'}`);
  const sliType = config.sliType || 'AVAILABILITY';
  const objective = Number(config.objective);
  const windowDays = config.windowDays ?? 30;
  const budgetingStrategy = config.budgetingStrategy || 'OCCURRENCES';

  /** @type {string[]} */
  const limitations = [
    'Custom exclusion rules (canary/mesh/retry/off-edge) are annotations only — OpenSLO has no native equivalent.',
    'Low-traffic, minimum-coverage, and no-data recovery policies are annotations only.',
    'Timeslice condition and duration are annotations when budgetingStrategy=TIMESLICES.',
    'Burn-tier multi-window thresholds are exported as annotations (not PrometheusRule).',
  ];

  /** @type {Record<string, string>} */
  const annotations = {
    'cha-bagan.ops/service-id': config.serviceId,
    'cha-bagan.ops/config-version': String(config.version ?? 1),
    'cha-bagan.ops/budgeting-strategy': budgetingStrategy,
    'cha-bagan.ops/exclusion-rules': JSON.stringify(config.exclusionRules ?? []),
    'cha-bagan.ops/min-eligible-requests': String(config.minEligibleRequests ?? 20),
    'cha-bagan.ops/min-coverage-percent': String(config.minCoveragePercent ?? 80),
    'cha-bagan.ops/freshness-ms': String(config.freshnessMs ?? 120000),
    'cha-bagan.ops/no-data-policy': JSON.stringify(config.noDataPolicy ?? {}),
  };
  if (config.route) annotations['cha-bagan.ops/route'] = config.route;
  if (config.merchantId) annotations['cha-bagan.ops/merchant-id'] = config.merchantId;
  if (config.sliceDurationSeconds) {
    annotations['cha-bagan.ops/slice-duration-seconds'] = String(config.sliceDurationSeconds);
  }
  if (config.sliceCondition != null) {
    annotations['cha-bagan.ops/slice-condition'] = String(config.sliceCondition);
  }
  if (config.latencyThresholdMs != null) {
    annotations['cha-bagan.ops/latency-threshold-ms'] = String(config.latencyThresholdMs);
  }
  if (config.burnTiers?.length) {
    annotations['cha-bagan.ops/burn-tiers'] = JSON.stringify(config.burnTiers);
  }

  const indicator =
    sliType === 'LATENCY'
      ? {
          ratioMetric: {
            good: {
              metricSource: {
                type: 'Prometheus',
                spec: {
                  query: `histogram_quantile(1, sum(rate(http_request_duration_seconds_bucket{service="${config.serviceId}",le="${(config.latencyThresholdMs ?? 0) / 1000}"}[5m])) by (le))`,
                },
              },
            },
            total: {
              metricSource: {
                type: 'Prometheus',
                spec: {
                  query: `sum(rate(http_request_duration_seconds_count{service="${config.serviceId}"}[5m]))`,
                },
              },
            },
          },
        }
      : {
          ratioMetric: {
            good: {
              metricSource: {
                type: 'Prometheus',
                spec: {
                  query: `sum(rate(http_requests_total{service="${config.serviceId}",outcome="SUCCESS"}[5m]))`,
                },
              },
            },
            total: {
              metricSource: {
                type: 'Prometheus',
                spec: {
                  query: `sum(rate(http_requests_total{service="${config.serviceId}"}[5m]))`,
                },
              },
            },
          },
        };

  const document = {
    apiVersion: 'openslo/v1',
    kind: 'SLO',
    metadata: {
      name,
      displayName: config.name || name,
      annotations,
    },
    spec: {
      description: `CHA-BAGAN OPS AI exported SLO for ${config.serviceId} (${sliType})`,
      service: config.serviceId,
      budgetingMethod: budgetingStrategy === 'TIMESLICES' ? 'Timeslices' : 'Occurrences',
      objectives: [
        {
          displayName: `${(objective * 100).toFixed(2)}% ${sliType.toLowerCase()}`,
          target: objective,
          timeWindow: [
            {
              duration: `${windowDays}d`,
              isRolling: true,
            },
          ],
          indicator,
        },
      ],
    },
  };

  return {
    format: 'openslo',
    version: 'openslo/v1',
    document,
    yaml: toYaml(document),
    limitations,
  };
}

/** @param {string} name */
function sanitizeName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63) || 'slo';
}

/** Minimal YAML serializer for OpenSLO documents (no external dep). */
/** @param {unknown} value @param {number} [indent] */
function toYaml(value, indent = 0) {
  const pad = '  '.repeat(indent);
  if (value === null || value === undefined) return `${pad}null`;
  if (typeof value === 'number' || typeof value === 'boolean') return `${pad}${value}`;
  if (typeof value === 'string') {
    if (/[:#\n"'{}[\],&*?|<>=!%@`]/.test(value) || value === '') {
      return `${pad}"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    return `${pad}${value}`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const nested = toYaml(item, indent + 1);
          return `${pad}-\n${nested}`;
        }
        return `${pad}- ${toYaml(item, 0).trimStart()}`;
      })
      .join('\n');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(/** @type {Record<string, unknown>} */ (value));
    if (entries.length === 0) return `${pad}{}`;
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === 'object') {
          return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
        }
        return `${pad}${k}: ${toYaml(v, 0).trimStart()}`;
      })
      .join('\n');
  }
  return `${pad}${String(value)}`;
}
