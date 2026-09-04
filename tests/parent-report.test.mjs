import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleParentReport } from "../worker/parent-report.ts";

const validToken = "synthetic-parent-report-token";
const validHash = createHash("sha256").update(validToken).digest("hex");

function payload(value) {
  return { payload: JSON.stringify(value) };
}

function createParentReportD1({ crossStudent = false, status = "sent", expiresAt = "2099-01-01T00:00:00.000Z", reportVersionId = "RPV-synthetic", reportStatus = "current", guardianId = "GRD-synthetic", reportType = null, recommendationDefinitionId = null, recommendationVersionId = null, sessionId = null, hasRecommendedEnrolment = false } = {}) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("tuition360_parent_report_access")) {
                if (values[0] !== validHash) return null;
                if (status === "revoked") return null;
                return {
                  report_version_id: reportVersionId,
                  student_id: crossStudent ? "STU-foreign" : "STU-synthetic",
                  guardian_id: guardianId,
                  expires_at: expiresAt,
                  status,
                };
              }
              if (sql.includes("tuition360_report_versions")) {
                return values[0] === "RPV-synthetic" && values[1] === "STU-synthetic" ? payload({ id: reportVersionId, studentId: "STU-synthetic", status: reportStatus, role: "internal", type: reportType, recommendationCurriculumDefinitionId: recommendationDefinitionId, recommendationCurriculumVersionId: recommendationVersionId, sessionId }) : null;
              }
              if (sql.includes("tuition360_curriculum_definitions")) {
                return values[0] === recommendationDefinitionId ? payload({ id: recommendationDefinitionId, name: "Synthetic curriculum" }) : null;
              }
              if (sql.includes("tuition360_enrolments")) {
                return hasRecommendedEnrolment && values[0] === sessionId && values[1] === "STU-synthetic" && values[2] === recommendationVersionId ? { id: "ENR-recommended" } : null;
              }
              if (sql.includes("tuition360_students")) {
                return values[0] === "STU-synthetic" ? payload({ id: "STU-synthetic", initial: "S", email: "internal@example.invalid" }) : null;
              }
              if (sql.includes("tuition360_guardians")) {
                return values[0] === "GRD-synthetic" && values[1] === "STU-synthetic" ? payload({ id: "GRD-synthetic", studentId: "STU-synthetic", relationship: "Guardian", phone: "+65 0000 0000" }) : null;
              }
              return null;
            },
          };
        },
      };
    },
  };
}

test("parent report returns only the intended safe fields for a valid token", async () => {
  const response = await handleParentReport(
    new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`),
    createParentReportD1(),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    report: {
      id: "RPV-synthetic",
      studentId: "STU-synthetic",
      type: null,
      status: "current",
      recommendationCurriculumDefinitionId: null,
      recommendationCurriculumVersionId: null,
      sessionId: null,
    },
    student: { id: "STU-synthetic", initial: "S" },
    guardian: { relationship: "Guardian" },
    recommendation: null,
    decision: null,
    actionableRecommendation: false,
  });
});

test("invalid and cross-student parent report tokens fail safely", async () => {
  const invalid = await handleParentReport(
    new Request("https://tuition.example.invalid/api/parent/report/not-valid"),
    createParentReportD1(),
  );
  assert.equal(invalid.status, 404);

  const crossStudent = await handleParentReport(
    new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`),
    createParentReportD1({ crossStudent: true }),
  );
  assert.equal(crossStudent.status, 404);
});

test("parent decision mutations require same-origin and a supported choice", async () => {
  const crossOrigin = await handleParentReport(
    new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`, {
      method: "POST",
      headers: { Origin: "https://attacker.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "accepted" }),
    }),
    createParentReportD1(),
  );
  assert.equal(crossOrigin.status, 403);

  const invalidChoice = await handleParentReport(
    new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`, {
      method: "POST",
      headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "escalate" }),
    }),
    createParentReportD1(),
  );
  assert.equal(invalidChoice.status, 400);
});

test("production parent report rejects expired and revoked shares", async () => {
  for (const options of [{ expiresAt: "2020-01-01T00:00:00.000Z" }, { status: "revoked" }]) {
    const response = await handleParentReport(
      new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`),
      createParentReportD1(options),
    );
    assert.equal(response.status, 404, JSON.stringify(options));
  }
});

test("parent shares remain bound to the current exact report and guardian", async () => {
  for (const options of [{ reportStatus: "superseded" }, { reportVersionId: "RPV-other" }, { guardianId: "GRD-other" }]) {
    const response = await handleParentReport(
      new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`),
      createParentReportD1(options),
    );
    assert.equal(response.status, 404, JSON.stringify(options));
  }
});

test("parent actionability requires an exact screening recommendation enrolment", async () => {
  const response = await handleParentReport(
    new Request(`https://tuition.example.invalid/api/parent/report/${validToken}`),
    createParentReportD1({ reportType: "screening_evaluation", recommendationDefinitionId: "CUR-synthetic", recommendationVersionId: "CV-synthetic", sessionId: "SES-synthetic", hasRecommendedEnrolment: true }),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.actionableRecommendation, true);
});
