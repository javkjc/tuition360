import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleParentReport } from "../worker/parent-report.ts";

const validToken = "synthetic-parent-report-token";
const validHash = createHash("sha256").update(validToken).digest("hex");

function payload(value) {
  return { payload: JSON.stringify(value) };
}

function createParentReportD1({ crossStudent = false } = {}) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("tuition360_parent_report_access")) {
                if (values[0] !== validHash) return null;
                return {
                  report_version_id: "RPV-synthetic",
                  student_id: crossStudent ? "STU-foreign" : "STU-synthetic",
                  guardian_id: "GRD-synthetic",
                  expires_at: "2099-01-01T00:00:00.000Z",
                  status: "sent",
                };
              }
              if (sql.includes("tuition360_report_versions")) {
                return values[1] === "STU-synthetic" ? payload({ id: "RPV-synthetic", studentId: "STU-synthetic", status: "current", role: "internal" }) : null;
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
    report: { id: "RPV-synthetic", studentId: "STU-synthetic", status: "current" },
    student: { id: "STU-synthetic", initial: "S" },
    guardian: { relationship: "Guardian" },
    recommendation: null,
    decision: null,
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
