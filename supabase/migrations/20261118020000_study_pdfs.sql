-- Private originals. Signed uploads and server reads are scoped by the app.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('study-pdfs', 'study-pdfs', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;
