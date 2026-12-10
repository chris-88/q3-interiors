-- Long videos that play once (the first sales video, 2026-12-11): an ad variant's video is either
-- a short loop (1 to 15 seconds, as before) or a video that plays through once and holds its last
-- frame (up to 10 minutes). Written only by the publish command, as before; the bucket's 30 MB
-- file limit is unchanged.

alter table public.ad_variants
  add column playback text not null default 'loop' check (playback in ('loop', 'once'));

alter table public.ad_variants drop constraint ad_variants_duration_ms_check;
alter table public.ad_variants add constraint ad_variants_duration_ms_check check (
  duration_ms is null
  or (playback = 'loop' and duration_ms between 1000 and 15000)
  or (playback = 'once' and duration_ms between 1000 and 600000));

-- Only a video plays once; a still image keeps the default.
alter table public.ad_variants add constraint ad_variants_playback_video check (
  playback = 'loop' or export_type = 'video');

comment on column public.ad_variants.playback is
  'Video variants: loop (a short repeating loop) or once (plays through once and holds its last frame).';
