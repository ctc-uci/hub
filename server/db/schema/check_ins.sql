CREATE TYPE check_ins_status AS ENUM ('checked_in', 'waitlisted');

CREATE TABLE check_ins (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    patron_id INTEGER NOT NULL,
    service_id INTEGER NOT NULL,
    unit_id INTEGER,
    time_slot_id INTEGER,
    status check_ins_status NOT NULL,
    checked_in_at TIMESTAMPTZ NOT NULL,
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    checked_in_by INTEGER NOT NULL,
    ticket_given_at TIMESTAMPTZ,
    ticket_given_by INTEGER,
    
    CONSTRAINT ck_started_ended CHECK (
        (started_at IS NULL AND ended_at IS NULL)
        OR
        (started_at IS NOT NULL AND (ended_at IS NULL OR ended_at >= started_at))
    ),
    CONSTRAINT ck_ticket_given_at_and_by CHECK (
        (ticket_given_at IS NOT NULL AND ticket_given_by IS NOT NULL)
    ),
    CONSTRAINT ck_unit_and_time_slot_id CHECK (
        unit_id IS NULL and time_slot_id IS NULL
    ),
    CONSTRAINT ck_waitlisted_unassigned CHECK (
        (check_ins_status != "waitlisted")
        OR
        (unit_id IS NULL AND time_slot_id IS NULL)
    ),

    CONSTRAINT fk_patron_id FOREIGN KEY (patron_id) REFERENCES patrons(id),
    CONSTRAINT fk_service_id FOREIGN KEY (service_id) REFERENCES services(id),
    CONSTRAINT fk_unit_id FOREIGN KEY (unit_id, service_id) REFERENCES service_units(id, service_id),
    CONSTRAINT fk_time_slot_id FOREIGN KEY (time_slot_id, service_id) REFERENCES time_slots(id, service_id),
    CONSTRAINT fk_checked_in_by FOREIGN KEY (checked_in_by) REFERENCES users(id),
    CONSTRAINT fk_ticket_given_by FOREIGN KEY (ticket_given_by) REFERENCES users(id),
    CONSTRAINT uq_slot_unit UNIQUE (time_slot_id, unit_id),
);

CREATE INDEX IF NOT EXISTS idx_check_ins_patron_id ON check_ins (patron_id);
CREATE INDEX IF NOT EXISTS idx_check_ins_service_id ON check_ins (service_id);