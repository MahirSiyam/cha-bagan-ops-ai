/**
 * Persistence for R9 investigations, queries, correlations, gaps, and bundles.
 *
 * @typedef {object} EvidenceInvestigation
 * @property {string} id
 * @property {string} incidentId
 * @property {string} runId
 * @property {string} serviceId
 * @property {string[]} routes
 * @property {string|null} merchantId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string|null} anomalyType
 * @property {string|null} sloEvaluationId
 * @property {Record<string, unknown>} dependencyGraph
 * @property {Record<string, unknown>} telemetryAvailability
 * @property {Record<string, unknown>} queryBudget
 * @property {string} status
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 *
 * @typedef {object} EvidenceQueryRecord
 * @property {string} id
 * @property {string} investigationId
 * @property {string} incidentId
 * @property {string} signalType
 * @property {string} adapterName
 * @property {string} dataSource
 * @property {string} queryExpression
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string} executedAt
 * @property {number} resultCount
 * @property {number|null} durationMs
 * @property {string} status
 * @property {string|null} errorDetails
 * @property {string|null} uiLink
 * @property {string[]} evidenceIds
 * @property {Record<string, unknown>} metadata
 *
 * @typedef {object} EvidenceCorrelationRecord
 * @property {string} id
 * @property {string} investigationId
 * @property {string} incidentId
 * @property {string} relationshipType
 * @property {string} sourceNodeId
 * @property {string} targetNodeId
 * @property {string} correlationMethod
 * @property {string[]} supportingEvidenceIds
 * @property {string} validationStatus
 * @property {boolean} causalClaim
 * @property {Record<string, unknown>} details
 * @property {string} createdAt
 *
 * @typedef {object} EvidenceGapRecord
 * @property {string} id
 * @property {string} investigationId
 * @property {string} incidentId
 * @property {string} gapType
 * @property {string[]} affectedEvidenceIds
 * @property {string|null} expectedRelationship
 * @property {string|null} attemptedQueryId
 * @property {string} reason
 * @property {string|null} windowStart
 * @property {string|null} windowEnd
 * @property {string} attributionImpact
 * @property {string} reviewStatus
 * @property {Record<string, unknown>} details
 * @property {string} createdAt
 *
 * @typedef {object} EvidenceBundleRecord
 * @property {string} id
 * @property {string} investigationId
 * @property {string} incidentId
 * @property {number} version
 * @property {string} status
 * @property {Record<string, unknown>} scope
 * @property {Record<string, unknown>} evidence
 * @property {unknown[]} verifiedRelationships
 * @property {unknown[]} candidateAssociations
 * @property {unknown[]} evidenceGaps
 * @property {unknown[]} queryReferences
 * @property {Record<string, unknown>} completeness
 * @property {Record<string, unknown>} queryBudget
 * @property {Record<string, unknown>} graph
 * @property {string} createdAt
 *
 * @typedef {object} EvidenceInvestigationRepository
 * @property {(row: Omit<EvidenceInvestigation,'createdAt'|'updatedAt'> & { createdAt?: string, updatedAt?: string }) => Promise<EvidenceInvestigation>} saveInvestigation
 * @property {(id: string) => Promise<EvidenceInvestigation|null>} findInvestigationById
 * @property {(incidentId: string) => Promise<EvidenceInvestigation|null>} findLatestInvestigation
 * @property {(patch: { id: string, status?: string, queryBudget?: Record<string, unknown>, telemetryAvailability?: Record<string, unknown> }) => Promise<EvidenceInvestigation>} updateInvestigation
 * @property {(row: Omit<EvidenceQueryRecord,'executedAt'> & { executedAt?: string, id?: string }) => Promise<EvidenceQueryRecord>} saveQuery
 * @property {(investigationId: string) => Promise<EvidenceQueryRecord[]>} listQueries
 * @property {(queryId: string) => Promise<EvidenceQueryRecord|null>} findQueryById
 * @property {(rows: Omit<EvidenceCorrelationRecord,'id'|'createdAt'>[]) => Promise<EvidenceCorrelationRecord[]>} saveCorrelations
 * @property {(investigationId: string) => Promise<EvidenceCorrelationRecord[]>} listCorrelations
 * @property {(rows: Omit<EvidenceGapRecord,'id'|'createdAt'|'reviewStatus'>[]) => Promise<EvidenceGapRecord[]>} saveGaps
 * @property {(investigationId: string) => Promise<EvidenceGapRecord[]>} listGaps
 * @property {(row: Omit<EvidenceBundleRecord,'id'|'createdAt'> & { id?: string, createdAt?: string, evidenceIds?: string[], runId?: string }) => Promise<EvidenceBundleRecord>} saveBundle
 * @property {(incidentId: string, opts?: { limit?: number }) => Promise<EvidenceBundleRecord[]>} listBundles
 * @property {(incidentId: string) => Promise<EvidenceBundleRecord|null>} findLatestBundle
 * @property {(bundleId: string) => Promise<EvidenceBundleRecord|null>} findBundleById
 * @property {(input: { runId: string, incidentId: string, evidenceIds: string[] }) => Promise<void>} linkIncidentEvidence
 */

export {};
