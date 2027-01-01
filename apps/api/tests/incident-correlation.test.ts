import {
  describe,
  expect,
  it
} from "vitest";

import {
  correlateIncident,
  DEFAULT_CORRELATION_WINDOW_MS,
  type DeploymentSourceForCorrelation,
  type DeploymentStatusForCorrelation,
  type IncidentForCorrelation
} from "../src/incidents/correlate-incident.js";

// -----------------------------------------------------------------------------
// Shared fixtures
// -----------------------------------------------------------------------------

const incidentStart = new Date(
  "2026-12-19T12:00:00.000Z"
);

const incident: IncidentForCorrelation = {
  id: 101,
  endpointId: 500,
  startedAt: incidentStart
};

const mapping: DeploymentSourceForCorrelation = {
  id: 20,
  endpointId: 500,
  installationRecordId: "installation-A",
  repositoryId: "987654321",
  repositoryFullName: "acme/commitopsy",
  environment: "production",
  createdAt: new Date("2026-12-19T08:00:00.000Z"),
  retiredAt: null
};

// Creates a deployment status with sensible defaults.
// Individual tests can override any field.
function makeStatus(
  overrides: Partial<DeploymentStatusForCorrelation> = {}
): DeploymentStatusForCorrelation {
  return {
    id: 1,
    installationRecordId: "installation-A",
    repositoryId: "987654321",
    repositoryFullName: "acme/commitopsy",
    sourceEventId: "status-1",
    deploymentId: "deployment-1",
    deploymentEnvironment: "production",
    deploymentState: "success",
    commitSha: "a".repeat(40),
    occurredAt: new Date("2026-12-19T11:45:00.000Z"),
    receivedAt: new Date("2026-12-19T11:50:00.000Z"),
    ...overrides,

    // Deployment creation time is distinct from status occurrence time.
    // Explicit null values are preserved for incomplete-evidence tests.
    deploymentCreatedAt:
      overrides.deploymentCreatedAt === undefined
        ? new Date("2026-12-19T11:30:00.000Z")
        : overrides.deploymentCreatedAt
  };
}

// -----------------------------------------------------------------------------
// Deterministic incident correlation tests
// -----------------------------------------------------------------------------

describe("Deterministic incident correlation", () => {

  // ---------------------------------------------------------------------------
  // Installation provenance
  // ---------------------------------------------------------------------------

  it("does not use a legacy mapping without installation provenance", () => {
    const legacyMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      installationRecordId: null
    };

    const result = correlateIncident({
      incident,
      mappings: [legacyMapping],
      deploymentStatuses: [
        makeStatus()
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_verified_deployment_mapping"
    });
  });

  it("does not use a legacy deployment event without installation provenance", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          installationRecordId: null
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  it("does not associate an event from an installation unrelated to the mapping", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          installationRecordId: "installation-B"
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  it("does not combine failure and success statuses from different installations", () => {
    const previousMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      id: 20,
      installationRecordId: "installation-A",
      repositoryId: "987654321",
      createdAt: new Date("2026-12-19T08:00:00.000Z"),
      retiredAt: new Date("2026-12-19T11:47:00.000Z")
    };

    const currentMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      id: 21,
      installationRecordId: "installation-B",
      repositoryId: "987654321",
      createdAt: new Date("2026-12-19T11:47:00.000Z"),
      retiredAt: null
    };

    const deploymentCreatedAt = new Date(
      "2026-12-19T11:20:00.000Z"
    );

    const result = correlateIncident({
      incident,
      mappings: [
        previousMapping,
        currentMapping
      ],
      deploymentStatuses: [
        makeStatus({
          id: 1,
          installationRecordId: "installation-A",
          sourceEventId: "trusted-failure",
          deploymentId: "shared-deployment",
          deploymentState: "failure",
          deploymentCreatedAt,
          occurredAt: new Date(
            "2026-12-19T11:46:00.000Z"
          )
        }),
        makeStatus({
          id: 2,
          installationRecordId: "installation-B",
          sourceEventId: "foreign-success",
          deploymentId: "shared-deployment",
          deploymentState: "success",
          deploymentCreatedAt,
          occurredAt: new Date(
            "2026-12-19T11:46:30.000Z"
          )
        })
      ]
    });

    // The success from installation B must not override the failure
    // belonging to installation A.
    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_active_mapping_at_deployment_time"
    });
  });


  // ---------------------------------------------------------------------------
  // Successful association
  // ---------------------------------------------------------------------------

  it("associates exactly one successful deployment inside the correlation window", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus()
      ]
    });

    expect(result).toMatchObject({
      outcome: "associated",
      ruleVersion: "deployment-window-v2",
      correlationWindowMs: DEFAULT_CORRELATION_WINDOW_MS,
      deployment: {
        mappingId: 20,
        deploymentId: "deployment-1",
        deploymentStatusId: "status-1",
        repositoryId: "987654321",
        repositoryFullName: "acme/commitopsy",
        environment: "production",
        commitSha: "a".repeat(40),
        deploymentCreatedAt: new Date(
          "2026-12-19T11:30:00.000Z"
        ),
        successfulStatusAt: new Date(
          "2026-12-19T11:45:00.000Z"
        )
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Missing mapping and deployment evidence
  // ---------------------------------------------------------------------------

  it("returns unmatched when there is no endpoint deployment mapping", () => {
    const result = correlateIncident({
      incident,
      mappings: [],
      deploymentStatuses: [
        makeStatus()
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_deployment_mapping"
    });
  });

  it("returns unmatched when a successful status is outside the time window", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          deploymentCreatedAt: new Date(
            "2026-12-19T11:10:00.000Z"
          ),
          occurredAt: new Date(
            "2026-12-19T11:20:00.000Z"
          )
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  it("uses a 15-minute window by default", () => {
    expect(DEFAULT_CORRELATION_WINDOW_MS).toBe(15 * 60 * 1000);
  });

  it.each([
    ["1 ms before the window", -15 * 60 * 1000 - 1, false],
    ["at the window start", -15 * 60 * 1000, true],
    ["1 ms inside the window", -15 * 60 * 1000 + 1, true],
    ["1 ms before the incident", -1, true],
    ["at the incident", 0, true],
    ["1 ms after the incident", 1, false]
  ])(
    "decides by the time a success occurred: %s",
    (_label, offset, associated) => {
      const occurredAt = new Date(incidentStart.getTime() + offset);

      expect(
        correlateIncident({
          incident,
          mappings: [mapping],
          deploymentStatuses: [makeStatus({ occurredAt })]
        })
      ).toMatchObject(
        associated
          ? {
              outcome: "associated",
              correlationWindowMs: 900_000,
              // The deployment itself may predate the window.
              deployment: { successfulStatusAt: occurredAt }
            }
          : {
              outcome: "unmatched",
              reason: "no_successful_deployment_in_window"
            }
      );
    }
  );

  // ---------------------------------------------------------------------------
  // Deployment status ordering
  // ---------------------------------------------------------------------------

  it("does not associate an old success when a later status is failure", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          id: 1,
          sourceEventId: "status-success",
          deploymentState: "success",
          occurredAt: new Date(
            "2026-12-19T11:46:00.000Z"
          )
        }),
        makeStatus({
          id: 2,
          sourceEventId: "status-failure",
          deploymentState: "failure",
          occurredAt: new Date(
            "2026-12-19T11:50:00.000Z"
          )
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  it("uses source timestamps instead of array or delivery order", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          id: 2,
          sourceEventId: "later-success",
          deploymentState: "success",
          occurredAt: new Date(
            "2026-12-19T11:50:00.000Z"
          )
        }),
        makeStatus({
          id: 1,
          sourceEventId: "earlier-failure",
          deploymentState: "failure",
          occurredAt: new Date(
            "2026-12-19T11:46:00.000Z"
          )
        })
      ]
    });

    expect(result).toMatchObject({
      outcome: "associated",
      deployment: {
        deploymentStatusId: "later-success",
        successfulStatusAt: new Date(
          "2026-12-19T11:50:00.000Z"
        )
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Mapping history
  // ---------------------------------------------------------------------------

  it("does not associate a deployment using a mapping created after deployment creation", () => {
    const lateMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      createdAt: new Date(
        "2026-12-19T11:35:00.000Z"
      )
    };

    const result = correlateIncident({
      incident,
      mappings: [lateMapping],
      deploymentStatuses: [
        makeStatus({
          deploymentCreatedAt: new Date(
            "2026-12-19T11:30:00.000Z"
          ),
          occurredAt: new Date(
            "2026-12-19T11:45:00.000Z"
          )
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_active_mapping_at_deployment_time"
    });
  });

  it("does not associate a deployment created after its mapping was retired", () => {
    const retiredMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      retiredAt: new Date(
        "2026-12-19T11:25:00.000Z"
      )
    };

    const result = correlateIncident({
      incident,
      mappings: [retiredMapping],
      deploymentStatuses: [
        makeStatus({
          deploymentCreatedAt: new Date(
            "2026-12-19T11:30:00.000Z"
          ),
          occurredAt: new Date(
            "2026-12-19T11:45:00.000Z"
          )
        })
      ]
    });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_active_mapping_at_deployment_time"
    });
  });

  it("uses the historical mapping that was active at deployment creation time", () => {
    const previousMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      id: 20,
      installationRecordId: "installation-old",
      repositoryId: "old-repository",
      repositoryFullName: "acme/old-service",
      createdAt: new Date(
        "2026-12-19T08:00:00.000Z"
      ),
      retiredAt: new Date(
        "2026-12-19T11:47:00.000Z"
      )
    };

    const currentMapping: DeploymentSourceForCorrelation = {
      ...mapping,
      id: 21,
      installationRecordId: "installation-new",
      repositoryId: "new-repository",
      repositoryFullName: "acme/new-service",
      createdAt: new Date(
        "2026-12-19T11:47:00.000Z"
      ),
      retiredAt: null
    };

    const result = correlateIncident({
      incident,
      mappings: [
        previousMapping,
        currentMapping
      ],
      deploymentStatuses: [
        makeStatus({
          repositoryId: "old-repository",
          installationRecordId: "installation-old",
          repositoryFullName: "acme/old-service",
          deploymentId: "historical-deployment",
          sourceEventId: "historical-status",
          deploymentCreatedAt: new Date(
            "2026-12-19T11:20:00.000Z"
          ),
          occurredAt: new Date(
            "2026-12-19T11:45:00.000Z"
          )
        })
      ]
    });

    // The deployment was created while the previous mapping was active.
    // Its successful status arrived later, but before the mapping was retired.
    expect(result).toMatchObject({
      outcome: "associated",
      deployment: {
        mappingId: 20,
        deploymentId: "historical-deployment",
        deploymentStatusId: "historical-status",
        repositoryId: "old-repository",
        repositoryFullName: "acme/old-service",
        environment: "production",
        deploymentCreatedAt: new Date(
          "2026-12-19T11:20:00.000Z"
        ),
        successfulStatusAt: new Date(
          "2026-12-19T11:45:00.000Z"
        )
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Ambiguous deployment evidence
  // ---------------------------------------------------------------------------

  it("returns ambiguous when multiple deployments qualify", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          id: 1,
          deploymentId: "deployment-A",
          sourceEventId: "status-A"
        }),
        makeStatus({
          id: 2,
          deploymentId: "deployment-B",
          sourceEventId: "status-B",
          occurredAt: new Date(
            "2026-12-19T11:48:00.000Z"
          )
        })
      ]
    });

    expect(result).toEqual({
      outcome: "ambiguous",
      reason: "multiple_successful_deployments",
      deploymentIds: [
        "deployment-A",
        "deployment-B"
      ]
    });
  });

  it("returns ambiguous when two different states have the same latest timestamp", () => {
    const timestamp = new Date(
      "2026-12-19T11:45:00.000Z"
    );

    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          id: 1,
          deploymentState: "success",
          occurredAt: timestamp
        }),
        makeStatus({
          id: 2,
          deploymentState: "failure",
          occurredAt: timestamp
        })
      ]
    });

    expect(result).toEqual({
      outcome: "ambiguous",
      reason: "conflicting_status_order",
      deploymentIds: ["deployment-1"]
    });
  });


  it("keeps the selected latest status identity when timestamps and states tie", () => {
  const timestamp = new Date(
    "2026-12-19T11:45:00.000Z"
  );

  const result = correlateIncident({
    incident,
    mappings: [mapping],
    deploymentStatuses: [
      makeStatus({
        id: 1,
        sourceEventId: "earlier-row",
        deploymentState: "success",
        occurredAt: timestamp
      }),
      makeStatus({
        id: 2,
        sourceEventId: "later-row",
        deploymentState: "success",
        occurredAt: timestamp
      })
    ]
  });

  expect(result).toMatchObject({
    outcome: "associated",
    deployment: {
      deploymentStatusId: "later-row",
      successfulStatusAt: timestamp
    }
  });
});

  // ---------------------------------------------------------------------------
  // Insufficient evidence
  // ---------------------------------------------------------------------------

  it("returns insufficient evidence when a relevant status has no source timestamp", () => {
    const result = correlateIncident({
      incident,
      mappings: [mapping],
      deploymentStatuses: [
        makeStatus({
          occurredAt: null
        })
      ]
    });

    expect(result).toMatchObject({
      outcome: "insufficient_evidence",
      reason: "deployment_status_missing_timestamp_or_identity",
      affectedEventIds: [1]
    });
  });

  // ---------------------------------------------------------------------------
  // Input validation
  // ---------------------------------------------------------------------------

  it("rejects a correlation window greater than 24 hours", () => {
    expect(() =>
      correlateIncident({
        incident,
        mappings: [mapping],
        deploymentStatuses: [],
        windowMs: 25 * 60 * 60 * 1000
      })
    ).toThrow(RangeError);
  });
});