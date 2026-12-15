-- An index for each link between tables that had none. Without one, deleting a
-- control, a risk or a person's audit entries made the database read the whole
-- linked table to check nothing pointed at it, and that grows with the data.
create index if not exists audit_log_actor_idx on audit_log (actor_id);
create index if not exists risk_controls_control_idx on risk_controls (control_id);
create index if not exists tasks_risk_idx on tasks (risk_id);
create index if not exists vendor_controls_control_idx on vendor_controls (control_id);
create index if not exists vendor_risks_risk_idx on vendor_risks (risk_id);
create index if not exists training_controls_control_idx on training_controls (control_id);
create index if not exists objective_controls_control_idx on objective_controls (control_id);
create index if not exists objective_risks_risk_idx on objective_risks (risk_id);
create index if not exists party_controls_control_idx on party_controls (control_id);
create index if not exists review_controls_control_idx on review_controls (control_id);
create index if not exists communication_controls_control_idx on communication_controls (control_id);
