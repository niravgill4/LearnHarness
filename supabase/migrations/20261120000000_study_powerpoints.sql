-- The server signs uploads to individual objects and owns conversion state.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('study-powerpoints', 'study-powerpoints', false, 52428800,
  array['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/json'])
on conflict (id) do nothing;
