-- v4.8 «الحركة والتعبير»: the viewer's movement profile travels with the draft.
-- Nullable: a draft saved before this migration, or by a viewer who never opened the tab, simply has none.
-- (A published record carries its movement inside record_json; profiles.appearance_key covers both, so a
--  movement-only change is a new revision. Nothing about existing rows changes.)
ALTER TABLE drafts ADD COLUMN movement_json TEXT;
