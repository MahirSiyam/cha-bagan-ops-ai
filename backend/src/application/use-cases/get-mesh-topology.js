import {
  EDGE_PATH_EDGES,
  OFFICIAL_SERVICES,
} from '../../domain/value-objects/service-topology.js';

/**
 * Returns official service mesh topology (no I/O).
 */
export function createGetMeshTopology() {
  return async function getMeshTopology() {
    return {
      services: OFFICIAL_SERVICES.map((node) => ({ ...node })),
      edges: EDGE_PATH_EDGES.map((edge) => ({ ...edge })),
    };
  };
}