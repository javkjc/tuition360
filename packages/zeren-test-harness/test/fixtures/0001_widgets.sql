-- Deliberately not a Tuition360 table — proves the harness has no schema
-- assumptions of its own by applying a schema for an entirely different,
-- fictional domain (an HRMS/inventory-shaped "widgets owned by owners").
CREATE TABLE owners (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE widgets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES owners(id)
);
