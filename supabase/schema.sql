begin;

create schema if not exists jonny_private;
revoke all on schema jonny_private from public, anon, authenticated;

create table public.jonny_slots (
  slot_id text primary key check (
    (slot_id collate "C") ~ '^(2026-12-(2[2-9]|3[01])|2027-01-0[1-3])-(noon|pm|eve)$'
  ),
  booked boolean not null default false
);

insert into public.jonny_slots (slot_id)
select to_char(date '2026-12-22' + day_offset, 'YYYY-MM-DD') || '-' || period
from generate_series(0, 12) as dates(day_offset)
cross join (values ('noon'), ('pm'), ('eve')) as periods(period);

create table jonny_private.bookings (
  slot_id text primary key references public.jonny_slots (slot_id),
  request_id uuid not null,
  booker_name text not null check (char_length(booker_name) between 1 and 60),
  note text check (char_length(note) <= 160),
  created_at timestamptz not null default clock_timestamp()
);

alter table public.jonny_slots enable row level security;
alter table jonny_private.bookings enable row level security;
revoke all on public.jonny_slots from public, anon, authenticated;
revoke all on jonny_private.bookings from public, anon, authenticated;
grant select on public.jonny_slots to anon;
create policy jonny_availability_read on public.jonny_slots for select to anon using (true);

create function public.book_jonny_slot(
  p_slot_id text, p_request_id uuid, p_name text, p_note text, p_website text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booked boolean;
  v_starts_at timestamptz;
  v_name text;
  v_note text;
begin
  if p_request_id is null or p_name is null or char_length(p_name) > 60
     or char_length(p_note) > 160 or p_website is distinct from '' then
    return 'invalid';
  end if;
  v_name := regexp_replace(p_name, '^[[:space:]　]+|[[:space:]　]+$', '', 'g');
  v_note := nullif(btrim(p_note), '');
  if v_name = '' or v_name ~ '[[:cntrl:]]' then
    return 'invalid';
  end if;

  select booked into v_booked
  from public.jonny_slots where slot_id = p_slot_id for update;
  if not found then
    return 'invalid_slot';
  end if;
  if v_booked then
    if exists (
      select 1 from jonny_private.bookings
      where slot_id = p_slot_id and request_id = p_request_id
    ) then
      return 'confirmed';
    end if;
    return 'taken';
  end if;

  v_starts_at := (
    left(p_slot_id, 10)::date
    + case split_part(p_slot_id, '-', 4)
        when 'noon' then time '12:00'
        when 'pm' then time '15:00'
        else time '18:00'
      end
  ) at time zone 'Asia/Shanghai';
  if v_starts_at <= clock_timestamp() then
    return 'expired';
  end if;

  insert into jonny_private.bookings (slot_id, request_id, booker_name, note)
  values (p_slot_id, p_request_id, v_name, v_note);
  update public.jonny_slots set booked = true where slot_id = p_slot_id;
  return 'confirmed';
end;
$$;

revoke all on function public.book_jonny_slot(text, uuid, text, text, text)
from public, anon, authenticated;
grant execute on function public.book_jonny_slot(text, uuid, text, text, text) to anon;

alter publication supabase_realtime add table public.jonny_slots;

commit;
