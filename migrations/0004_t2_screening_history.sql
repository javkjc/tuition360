ALTER TABLE tuition360_assessment_sessions
  ADD COLUMN recommendation_curriculum_version_id TEXT
  REFERENCES tuition360_curriculum_versions(id);

ALTER TABLE tuition360_enrolments
  ADD COLUMN source_screening_id TEXT
  REFERENCES tuition360_assessment_sessions(id);

ALTER TABLE tuition360_report_versions
  ADD COLUMN recommendation_curriculum_version_id TEXT
  REFERENCES tuition360_curriculum_versions(id);

CREATE INDEX IF NOT EXISTS tuition360_enrolments_source_screening_idx
  ON tuition360_enrolments(source_screening_id);

CREATE INDEX IF NOT EXISTS tuition360_assessment_sessions_recommendation_idx
  ON tuition360_assessment_sessions(recommendation_curriculum_version_id);

CREATE INDEX IF NOT EXISTS tuition360_reports_recommendation_idx
  ON tuition360_report_versions(recommendation_curriculum_version_id);
