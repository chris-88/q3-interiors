-- Videos with a recorded voice (sales video 2 cut to Chris's voice-over, 2026-12-11): a video that
-- plays once may carry an AAC stereo voice track. Written only by the publish command, as before;
-- the console plays such a video with sound and controls. The 30 MB file limit is unchanged.

alter table public.ad_variants
  add column has_audio boolean not null default false;

-- Only a video that plays once has a voice; loops and stills stay silent.
alter table public.ad_variants add constraint ad_variants_audio_once check (
  not has_audio or (export_type = 'video' and playback = 'once'));

comment on column public.ad_variants.has_audio is
  'Video variants that play once: true when the MP4 carries a recorded voice (AAC stereo).';
