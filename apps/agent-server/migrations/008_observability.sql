-- Cost-per-session tracking for the extraction pipeline (Live API usage is
-- not included; these are the post-session text/embedding calls).
ALTER TABLE sessions ADD COLUMN extraction_input_tokens integer;
ALTER TABLE sessions ADD COLUMN extraction_output_tokens integer;
ALTER TABLE sessions ADD COLUMN extraction_cost_usd numeric(10, 6);
