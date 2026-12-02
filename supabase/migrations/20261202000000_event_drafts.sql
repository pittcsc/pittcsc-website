alter table csc.events
  alter column starts_at drop not null,
  alter column ends_at drop not null,
  drop constraint events_location_check,
  drop constraint events_status_check,
  drop constraint events_sync_status_check,
  add constraint events_status_check check (status in ('draft', 'active', 'cancelled')),
  add constraint events_sync_status_check
    check (sync_status in ('not_published', 'pending', 'synced', 'failed', 'disabled')),
  add constraint events_location_check check (char_length(btrim(location)) <= 500),
  add constraint events_publication_check check (
    (status = 'draft' and sync_status = 'not_published' and calendar_url = '' and synced_at is null)
    or (status <> 'draft' and sync_status <> 'not_published'
      and starts_at is not null and ends_at is not null and char_length(btrim(location)) > 0)
  );

alter table csc.event_audit
  drop constraint event_audit_event_id_fkey,
  add constraint event_audit_event_id_fkey foreign key (event_id) references csc.events(id) on delete cascade,
  drop constraint event_audit_action_check,
  add constraint event_audit_action_check check (action in (
    'created', 'updated', 'draft_created', 'draft_updated', 'published', 'cancelled',
    'sync_succeeded', 'sync_failed', 'sync_disabled'
  ));
