CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE time_slots (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id INTEGER REFERENCES services(id) NOT NULL,
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE(id, service_id),
  UNIQUE(service_id, slot_date, start_time),
  EXCLUDE USING gist (
    service_id WITH =,
    tsrange(slot_date + start_time, slot_date + end_time, '[)') WITH &&
  ),
  CHECK (end_time > start_time)
);
