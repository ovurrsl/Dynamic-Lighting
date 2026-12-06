-- Drop the licensing schema.
--
-- The application no longer issues tokens, counts seats, or stores presets
-- in Postgres. Profiles live in the browser. Historical migrations above
-- this file stay as history; do not edit them. Apply this file once in the
-- SQL editor (or `supabase db push`) on any database that ran the earlier
-- migrations.
--
-- Dropped objects:
--   function public.claim_activation(varchar, varchar, varchar)
--   function public.record_activation(varchar, varchar, varchar)
--   table public.presets
--   table public.activations
--   table public.licences

drop function if exists public.claim_activation(varchar, varchar, varchar);
drop function if exists public.record_activation(varchar, varchar, varchar);

drop table if exists public.presets;
drop table if exists public.activations;
drop table if exists public.licences;
