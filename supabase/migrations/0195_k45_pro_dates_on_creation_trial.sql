-- Add the one additional K45 Pro dummy PIN. Its existing T&A creation
-- command includes dates only, with no expiry-mode flag.
begin;
alter table app.k45_expiry_diagnostic
  drop constraint k45_expiry_diagnostic_pin_check,
  add constraint k45_expiry_diagnostic_pin_check check (pin between 9901 and 9906);
commit;
