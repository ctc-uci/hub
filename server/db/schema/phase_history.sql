-- Table: public.phase_history

-- DROP TABLE IF EXISTS public.phase_history;

CREATE TABLE IF NOT EXISTS public.phase_history (
  id INT GENERATED ALWAYS AS IDENTITY,
  patron_id INT NOT NULL,
  phase public.patron_phases NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  changed_by INT NOT NULL,

  CONSTRAINT phase_history_pkey PRIMARY KEY (id),
  CONSTRAINT phase_history_patron_id_fkey
    FOREIGN KEY (patron_id)
    REFERENCES public.patrons (id),
  CONSTRAINT phase_history_changed_by_fkey
    FOREIGN KEY (changed_by)
    REFERENCES public.users (id)
)

TABLESPACE pg_default;

-- Supports per-patron history lookups (ordered by time) and FK checks on patrons.
CREATE INDEX IF NOT EXISTS phase_history_patron_id_changed_at_idx
  ON public.phase_history (patron_id, changed_at);
