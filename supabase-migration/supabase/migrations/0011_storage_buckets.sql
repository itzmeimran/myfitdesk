-- Storage buckets, extracted from storage.buckets on the source project.
-- Run before 0008's storage.objects policies would ever be exercised
-- (policy creation itself doesn't require the bucket to exist, but keeping
-- buckets defined early avoids any confusion when reading the migration set
-- top to bottom).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types, avif_autodetection)
VALUES
  ('gym-logos', 'gym-logos', true, NULL, NULL, false),
  ('member-avatars', 'member-avatars', true, 5242880, ARRAY['image/webp','application/pdf'], false),
  ('expense-receipts', 'expense-receipts', false, 5242880, ARRAY['image/webp','image/jpeg','image/png','application/pdf'], false)
ON CONFLICT (id) DO NOTHING;
