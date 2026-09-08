CREATE INDEX tuition360_activity_records_student_occurred_idx
  ON tuition360_activity_records (student_id, json_extract(payload, '$.occurredAt') DESC, id);

CREATE INDEX tuition360_reports_enrolment_idx
  ON tuition360_report_versions (enrolment_id);
