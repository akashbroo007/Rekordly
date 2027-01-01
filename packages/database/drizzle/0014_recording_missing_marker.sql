-- ponytail: moving recording files (backup/external drive) must not destroy
-- Library metadata. The reconcile pass now sets missing_at instead of deleting
-- the row; when the file comes back the marker is cleared and the recording is
-- visible/playable again, with title, tags, notes and progress intact.
ALTER TABLE `recordings` ADD COLUMN `missing_at` text;
