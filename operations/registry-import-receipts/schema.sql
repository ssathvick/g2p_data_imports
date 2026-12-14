-- Review against your Registry schema before staging. Role grants are deployment specific.
CREATE TABLE IF NOT EXISTS public.import_file_row_saves (
    document_id varchar NOT NULL REFERENCES public.g2p_registry_documents(document_id) ON DELETE CASCADE,
    record_number integer NOT NULL CHECK (record_number > 0),
    correlation_id varchar(32) NOT NULL,
    PRIMARY KEY (document_id, record_number)
);
ALTER TABLE public.import_file_process_queue
    ADD COLUMN IF NOT EXISTS row_save_tracking boolean NOT NULL DEFAULT false;
